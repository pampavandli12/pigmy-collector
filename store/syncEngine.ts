/**
 * Drains the outbox: posts each pending/retryable deposit through
 * `createTransaction`, advances it to `synced` or schedules a backoff retry
 * on failure, and reverts the optimistic balance bump for anything that
 * fails permanently. Runs on app start, on reconnect, and after every pass
 * (see `store/syncCoordinator.ts` for the concurrency guard it relies on).
 */
import NetInfo from '@react-native-community/netinfo';

import { createTransaction } from '@/services/user';
import { OutboxItem } from '@/types/user';
import { getErrorMessage } from '@/utils/errors';
import { showSnackbar } from '@/utils/snackbar';

import { revertCustomerBalanceForFailedTransaction } from './customerBalance';
import {
  buildSyncFailure,
  canAutoRetry,
  shouldRemoveOutboxItem,
} from './outboxPolicy';
import { getActiveAgentId, store$, updateAgentOutboxItem } from './store';
import {
  beginOutboxSync,
  endOutboxSync,
  takeOutboxRerun,
} from './syncCoordinator';

function isOffline(network: {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
}) {
  return network.isConnected !== true || network.isInternetReachable === false;
}

function recoverInterruptedSyncs() {
  const outbox = store$.outbox.peek();

  for (const [txId, item] of Object.entries(outbox)) {
    if (item?.status === 'syncing') {
      store$.outbox[txId].status.set('pending');
    }
  }
}

async function runOutboxPass() {
  // Persisted data can outlive schema changes. Remove unrecoverable entries
  // before they can produce empty transaction requests.
  cleanupOutbox();
  // Reset any item left `syncing` by an app kill / crash mid-request so it can be
  // retried. This runs even when offline (before the network check below), so a
  // relaunch always recovers stuck items rather than leaving them frozen.
  recoverInterruptedSyncs();

  const network = await NetInfo.fetch();

  if (isOffline(network)) {
    return;
  }

  const syncAccountId = getActiveAgentId();
  const outbox = store$.outbox.peek();

  const pending = Object.entries(outbox)
    .filter(([, item]) => {
      return (
        item?.status === 'pending' ||
        (item?.status === 'failed' && canAutoRetry(item))
      );
    })
    .sort((a, b) => a[1].createdAt - b[1].createdAt);

  for (const [txId, item] of pending) {
    if (getActiveAgentId() !== syncAccountId) break;
    const notifyOnFailure = item.status !== 'failed';
    try {
      store$.outbox[txId].status.set('syncing');

      // At-least-once delivery: if this POST reaches the server but the response
      // is lost (timeout/crash), the item is retried with the SAME transactionId.
      // Duplicate protection therefore depends on the backend being idempotent on
      // `transactionId` (see the bank adapters' toRequest). This must be confirmed
      // server-side before production.
      await createTransaction(item.payload);

      if (getActiveAgentId() !== syncAccountId) {
        if (syncAccountId) {
          updateAgentOutboxItem(syncAccountId, txId, {
            status: 'synced',
            syncedAt: Date.now(),
            error: undefined,
            nextRetryAt: undefined,
            retryHeld: false,
          });
        }
        break;
      }

      store$.outbox[txId].assign({
        status: 'synced',
        syncedAt: Date.now(),
        error: undefined,
        nextRetryAt: undefined,
        retryHeld: false,
      });
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Sync failed');
      const failure = buildSyncFailure(item, message, error);

      if (getActiveAgentId() !== syncAccountId) {
        if (syncAccountId) {
          updateAgentOutboxItem(syncAccountId, txId, failure);
        }
        break;
      }

      // A permanent failure (refused too often / unsupported bank) will never
      // sync — undo the optimistic balance addition made when it was queued
      // (store/actions.ts), or the customer's shown balance stays inflated by
      // an amount that was never actually collected. Guarded by
      // `balanceReverted` so this can't double-subtract if ever re-processed.
      if (failure.permanent && !item.balanceReverted) {
        revertCustomerBalanceForFailedTransaction(
          item.payload,
          item.createdAt,
          item.customerKey,
        );
        failure.balanceReverted = true;
        // A permanently-rejected transaction is also excluded from the
        // "collected today" highlight and the collection-limit totals
        // (store/selectors.ts) — logged here so a bank-specific backend
        // rejection is visible instead of silently looking like a client bug.
        console.warn(
          'Transaction permanently failed to sync:',
          item.payload.bankType,
          item.payload.transactionId,
          message,
        );
      }

      store$.outbox[txId].assign(failure);

      if (notifyOnFailure || failure.permanent) {
        showSnackbar(`Transaction sync failed: ${message}`, {
          type: 'error',
          // Matches the duration other blocking messages use
          // (GRACE_PERIOD_EXCEEDED_MESSAGE/COLLECTION_LIMIT_EXCEEDED_MESSAGE)
          // for a permanent failure — the default 4s is easy to miss right as
          // the agent navigates from the deposit success screen back to the
          // Users list. Explicit 4000 (not omitted) for the transient case:
          // `showSnackbar` spreads `duration: undefined` straight through to
          // react-native-paper's Snackbar, which defaults to its OWN 7s
          // duration, not this app's 4s one, if the field is left out.
          duration: failure.permanent ? 6000 : 4000,
        });
      }
    }
  }
}

// A single pending timer that wakes the queue when the soonest backed-off item
// becomes due. Without this, a failed item that is still online would sit `failed`
// forever because nothing re-triggers a drain when `nextRetryAt` elapses.
const MIN_RETRY_TIMER_MS = 30_000;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function clearRetryTimer() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleNextRetry() {
  const outbox = store$.outbox.peek();
  let earliest: number | null = null;

  for (const item of Object.values(outbox)) {
    if (!item || item.status !== 'failed' || item.permanent) continue;
    if (typeof item.nextRetryAt !== 'number') continue;
    if (earliest === null || item.nextRetryAt < earliest) {
      earliest = item.nextRetryAt;
    }
  }

  clearRetryTimer();
  if (earliest === null) return;

  // The floor stops an overdue item from re-running the pass in a tight loop
  // while offline, where a pass cannot move its retry time forward.
  const delay = Math.max(MIN_RETRY_TIMER_MS, earliest - Date.now());
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void processOutbox();
  }, delay);
}

export async function processOutbox() {
  if (!beginOutboxSync()) {
    return;
  }

  try {
    do {
      try {
        await runOutboxPass();
      } catch (error) {
        // A pass-level failure (e.g. NetInfo.fetch rejecting) must not become an
        // unhandled rejection or abort the coordinator bookkeeping.
        console.warn('Outbox sync pass failed:', error);
        break;
      }
    } while (takeOutboxRerun());
  } finally {
    endOutboxSync();
    // Re-arm the retry timer for whatever is still due next.
    scheduleNextRetry();
  }
}

// Stop the retry scheduler (e.g. on account switch / logout) so a stale timer
// cannot fire against a different agent's store.
export function stopOutboxSync() {
  clearRetryTimer();
}

// Persist every valid transaction indefinitely. Cleanup only protects the sync
// loop from malformed records left behind by incompatible persisted schemas.
export function cleanupOutbox() {
  const outbox = store$.outbox.peek();
  const retained = Object.fromEntries(
    Object.entries(outbox).filter(([, item]) => !shouldRemoveOutboxItem(item)),
  ) as Record<string, OutboxItem>;

  if (Object.keys(retained).length !== Object.keys(outbox).length) {
    store$.outbox.set(retained);
  }
}
