/**
 * Derived (`computed`) read-only views over `store$`: filtered customer
 * search results, today's transactions/count, the full/unsynced collected-
 * transaction history (for the collection-limit check), and total customer
 * count. Screens read these via `useSelector` instead of deriving the same
 * logic ad hoc.
 */
import { computed } from '@legendapp/state';

import { getDepositCustomerKey } from '@/utils/customerKey';
import { isToday } from '@/utils/isToday';
import { isValidOutboxItem } from './outboxPolicy';

import { store$ } from './store';

export const filteredCustomers$ = computed(() => {
  const query = store$.searchQuery.get().toLowerCase().trim();

  // Guard against null/malformed persisted records so a single bad entry can't
  // crash the list on load.
  const customers = Object.values(store$.customers.get()).filter(
    (customer) => customer && typeof customer.customerName === 'string',
  );

  if (!query) {
    return customers;
  }

  return customers.filter(
    (customer) =>
      customer.customerName.toLowerCase().includes(query) ||
      String(customer.accountNumber ?? '').includes(query),
  );
});

/**
 * Today's Transactions
 */
export const todaysTransactions$ = computed(() => {
  const outbox = store$.outbox.get();

  return Object.values(outbox)
    // Drop null/malformed persisted items before dereferencing their fields.
    .filter((item) => isValidOutboxItem(item) && isToday(item.createdAt))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((item) => ({
      ...item.payload,
      customerKey: item.customerKey,
      openingBalance: item.openingBalance,
      createdAt: item.createdAt,
      status: item.status,
      error: item.error,
      permanent: item.permanent,
    }));
});
/**
 * Deposits needing attention, from any day: every failed one, plus anything
 * unsent from before today. A plain function rather than `computed`, so "today"
 * is worked out on each read. Today's pending ones are normal and left out.
 */
export function getNotSyncedDeposits() {
  return Object.values(store$.outbox.get())
    .filter(
      (item) =>
        isValidOutboxItem(item) &&
        item.status !== 'synced' &&
        (item.status === 'failed' || !isToday(item.createdAt)),
    )
    .map((item) => ({ ...item }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Today's Transaction Count
 */
export const todaysTransactionCount$ = computed(() => {
  return todaysTransactions$.get().length;
});

// Total customer count
export const totalCustomerCount$ = computed(() => {
  return Object.keys(store$.customers.get()).length;
});

/**
 * Customers with a deposit collected today
 *
 * Keyed by `getCustomerKey`, for highlighting rows in the Users list.
 * Excludes permanently-failed items (refused too often / unsupported bank) —
 * same exclusion collectedTransactions$ uses, since no money actually moved.
 */
export const customersCollectedTodayKeys$ = computed(() => {
  const keys = new Set<string>();

  todaysTransactions$.get().forEach((item) => {
    if (item.status === 'failed' && item.permanent) {
      return;
    }
    keys.add(getDepositCustomerKey(item, item.customerKey));
  });

  return keys;
});

/**
 * Today's Transaction Count For One Customer+Scheme
 *
 * Feeds the per-customer daily deposit cap (utils/transactionLimitPerUser.ts).
 * Scoped to the customer row (accountNumber+schemeId, utils/customerKey.ts) the
 * deposit was collected from — a customer with multiple schemes
 * gets a separate daily count per scheme. Same permanent-failure exclusion as
 * customersCollectedTodayKeys$, since a dead-letter-rejected deposit never
 * actually happened. Reads the live value (not a computed) so a call from
 * userDetail.tsx right before submit sees any deposit queued since the last
 * render, the same way pendingOutboxCount$.peek() is used there.
 */
export function getCustomerTransactionCountToday(customerKey: string): number {
  return todaysTransactions$.peek().filter((item) => {
    if (item.status === 'failed' && item.permanent) {
      return false;
    }
    return getDepositCustomerKey(item, item.customerKey) === customerKey;
  }).length;
}

/**
 * Pending Outbox Count
 *
 * Feeds the offline-deposit-limit check (utils/offlineTransactionLimit.ts).
 * Counts every outbox item that is still unsynced and may yet sync: `pending`,
 * `syncing`, and retryable (non-permanent) `failed` items. Only `synced` items
 * and permanent rejections are excluded — the same filter store/actions.ts uses
 * for optimistic balances. Unlike todaysTransactions$, there is no date filter:
 * the limit is about outstanding unsynced deposits, not today's activity.
 */
export const pendingOutboxCount$ = computed(() => {
  return Object.values(store$.outbox.get()).filter(
    (item) =>
      isValidOutboxItem(item) &&
      item.status !== 'synced' &&
      !(item.status === 'failed' && item.permanent),
  ).length;
});

/**
 * Collected Transactions (full history)
 *
 * Every valid, non-permanently-failed outbox transaction ever queued — not
 * scoped to today, unlike todaysTransactions$. Used by
 * utils/collectionLimit.ts's sumCollectedSinceLastDeposit as the full local
 * reconstruction of the agent's collected total when no server collection
 * summary is cached yet (offline, not fetched, or the last fetch failed).
 */
export const collectedTransactions$ = computed(() => {
  const outbox = store$.outbox.get();

  return Object.values(outbox)
    .filter(
      (item) => isValidOutboxItem(item) && !(item.status === 'failed' && item.permanent),
    )
    .map((item) => ({
      collectedAmount: item.payload.collectedAmount,
      createdAt: item.createdAt,
    }));
});

/**
 * Unsynced Transactions
 *
 * Deposits the cached server collection summary cannot include: not yet synced
 * (same definition pendingOutboxCount$ uses), or synced after that summary was
 * fetched. Added on top of it (utils/collectionLimit.ts's
 * resolveCollectedAmount) so every collected deposit counts toward the limit.
 */
export const unsyncedTransactions$ = computed(() => {
  const outbox = store$.outbox.get();
  const fetchedAt = store$.collectionSummary.get()?.fetchedAt;

  return Object.values(outbox)
    .filter((item) => {
      if (!isValidOutboxItem(item)) return false;
      if (item.status === 'synced') {
        return (
          fetchedAt !== undefined &&
          item.syncedAt !== undefined &&
          item.syncedAt >= fetchedAt
        );
      }
      return !(item.status === 'failed' && item.permanent);
    })
    .map((item) => ({
      collectedAmount: item.payload.collectedAmount,
      createdAt: item.createdAt,
    }));
});
