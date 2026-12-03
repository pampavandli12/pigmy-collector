/**
 * Whether a customer already had a deposit collected today — checked against
 * today's local outbox entries first (instant, covers an offline/unsynced
 * deposit) and falling back to the server-confirmed `lastDepositDate`.
 */
import { parseDepositDate } from './gracePeriod';
import { isToday } from './isToday';

export function isCustomerCollectedToday(
  lastDepositDate: string,
  customerKey: string,
  collectedTodayKeys: Set<string>,
): boolean {
  if (collectedTodayKeys.has(customerKey)) {
    return true;
  }

  const depositDate = parseDepositDate(lastDepositDate);
  return depositDate ? isToday(depositDate.getTime()) : false;
}
