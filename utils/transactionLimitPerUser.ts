/**
 * Caps how many deposits the agent may record for the SAME customer+scheme on
 * the SAME calendar day (from the login/authenticateMe response). Unlike
 * offlineTransactionLimit, `0` here means "no restriction" — only a value
 * greater than 0 is enforced; a missing/invalid limit also fails open. Used by
 * `app/userDetail.tsx`.
 */
export const TRANSACTION_LIMIT_PER_USER_EXCEEDED_MESSAGE =
  'You have already collected the maximum allowed deposits from this customer today.';

export interface TransactionLimitPerUserResult {
  allowed: boolean;
  remaining: number | null;
  limit: number | null;
}

export function evaluateTransactionLimitPerUser(
  transactionLimitPerUser: number | null | undefined,
  collectedCountToday: number,
  additionalCount = 0,
): TransactionLimitPerUserResult {
  if (
    transactionLimitPerUser === null ||
    transactionLimitPerUser === undefined ||
    !Number.isInteger(transactionLimitPerUser) ||
    transactionLimitPerUser <= 0
  ) {
    return { allowed: true, remaining: null, limit: null };
  }

  const collected = Number(collectedCountToday || 0);
  const additional = Number(additionalCount || 0);
  const remaining = Math.max(0, transactionLimitPerUser - collected);
  const allowed = collected + additional <= transactionLimitPerUser;

  return { allowed, remaining, limit: transactionLimitPerUser };
}
