/**
 * Enforces the agent's per-agent collection limit (from the authenticate
 * response): how much cash the agent can hold since they last physically
 * deposited it at the bank (`AuthUser.lastDepositDate`), not a calendar-day
 * cap. Fails open — a missing/invalid `limitAmount` means no limit is
 * enforced — so bad or absent backend data never blocks a deposit. Used by
 * `app/userDetail.tsx` and `app/(tabs)/users.tsx` before a deposit is queued.
 *
 * The collected total itself prefers the server's `fetchCollections` summary
 * (cached in `store$.collectionSummary`) plus any not-yet-synced local
 * deposits on top, falling back to a full local outbox reconstruction when no
 * summary is cached yet (offline, not fetched, or the last fetch failed) —
 * see `resolveCollectedAmount` below.
 */
import { CollectionSummary } from '@/types/user';
import { parseDepositDate } from './gracePeriod';

export const COLLECTION_LIMIT_EXCEEDED_MESSAGE =
  'Collection limit exceeded. Please deposit the collected amount to the bank.';

export interface CollectionLimitResult {
  allowed: boolean;
  remaining: number | null;
  limitAmount: number | null;
}

export function evaluateCollectionLimit(
  limitAmount: number | null | undefined,
  collectedAmount: number,
  additionalAmount = 0,
): CollectionLimitResult {
  if (
    limitAmount === null ||
    limitAmount === undefined ||
    !Number.isFinite(limitAmount) ||
    limitAmount < 0
  ) {
    return { allowed: true, remaining: null, limitAmount: null };
  }

  const collected = Number(collectedAmount || 0);
  const additional = Number(additionalAmount || 0);
  const remaining = Math.max(0, limitAmount - collected);
  const allowed =
    additional > 0
      ? collected + additional <= limitAmount
      : collected < limitAmount;

  return {
    allowed,
    remaining,
    limitAmount,
  };
}

// Sums transactions created on or after `lastDepositDate` (local midnight of
// that calendar day — a transaction from the same day as the deposit still
// counts, since only day-granularity is available). A missing/unparseable
// `lastDepositDate` sums every transaction instead of failing open, so the
// limit still applies from the agent's very first collection.
export function sumCollectedSinceLastDeposit(
  transactions: { collectedAmount: number; createdAt: number }[],
  lastDepositDate: string | null | undefined,
): number {
  const depositDate = lastDepositDate ? parseDepositDate(lastDepositDate) : null;

  return transactions.reduce((total, item) => {
    if (depositDate && item.createdAt < depositDate.getTime()) {
      return total;
    }
    return total + Number(item.collectedAmount || 0);
  }, 0);
}

// Prefers the server-confirmed collection summary when one is cached, adding
// only the local deposits the server can't know about yet (not yet synced)
// so nothing already reflected in `totalAmountCollected` is double-counted.
// Falls back to a full local reconstruction when no summary is cached.
export function resolveCollectedAmount(
  collectionSummary: CollectionSummary | null,
  allLocalTransactions: { collectedAmount: number; createdAt: number }[],
  unsyncedLocalTransactions: { collectedAmount: number; createdAt: number }[],
  lastDepositDate: string | null | undefined,
): number {
  if (!collectionSummary) {
    return sumCollectedSinceLastDeposit(allLocalTransactions, lastDepositDate);
  }

  return (
    collectionSummary.totalAmountCollected +
    sumCollectedSinceLastDeposit(unsyncedLocalTransactions, lastDepositDate)
  );
}
