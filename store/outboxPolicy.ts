/**
 * Outbox item validation and retry policy: guards against malformed
 * persisted entries, computes exponential backoff delays
 * (`retryDelayMs`, capped), and decides when a deposit is given up on. A
 * deposit is retried for as long as it takes unless the server has refused it
 * `MAX_SERVER_REJECTIONS` times, or it can never be sent (unsupported bank).
 */
import { isUnsupportedBankTypeError } from '@/services/banks/errors';
import { OutboxItem } from '@/types/user';

const OUTBOX_STATUSES = new Set(['pending', 'syncing', 'failed', 'synced']);

export function isValidOutboxItem(item: unknown): item is OutboxItem {
  if (!item || typeof item !== 'object') {
    return false;
  }

  const candidate = item as Partial<OutboxItem>;
  const payload = candidate.payload;

  return (
    Boolean(payload && typeof payload === 'object') &&
    typeof payload?.transactionId === 'string' &&
    payload.transactionId.length > 0 &&
    typeof candidate.createdAt === 'number' &&
    Number.isFinite(candidate.createdAt) &&
    typeof candidate.retryCount === 'number' &&
    OUTBOX_STATUSES.has(candidate.status ?? '')
  );
}

export function shouldRemoveOutboxItem(
  item: unknown,
  _now = Date.now(),
) {
  return !isValidOutboxItem(item);
}

export const MAX_SERVER_REJECTIONS = 20;
const MAX_RETRY_DELAY_MS = 15 * 60 * 1000;

export function retryDelayMs(retryCount: number) {
  const delay = 30_000 * 2 ** Math.max(0, retryCount - 1);
  return Math.min(delay, MAX_RETRY_DELAY_MS);
}

export function httpStatus(error: unknown) {
  if (!error || typeof error !== 'object' || !('response' in error)) {
    return undefined;
  }

  const status = (error as { response?: { status?: unknown } }).response?.status;
  return typeof status === 'number' ? status : undefined;
}

// Statuses that mean "not now" rather than "no": an expired login, a timeout,
// throttling, or a server that could not be reached behind its gateway.
const TEMPORARY_STATUSES = new Set([401, 408, 429, 502, 503, 504]);

/** Whether the server received this deposit and refused it. */
export function isServerRejection(error: unknown) {
  const status = httpStatus(error);
  return status !== undefined && status >= 400 && !TEMPORARY_STATUSES.has(status);
}

export function canAutoRetry(item: OutboxItem, now = Date.now()) {
  if (item.permanent) return false;
  return !(typeof item.nextRetryAt === 'number' && item.nextRetryAt > now);
}

export function buildSyncFailure(
  item: OutboxItem,
  message: string,
  error: unknown,
  now = Date.now(),
): Partial<OutboxItem> {
  const retryCount = item.retryCount + 1;
  const rejectionCount =
    (item.rejectionCount ?? 0) + (isServerRejection(error) ? 1 : 0);
  const permanent =
    isUnsupportedBankTypeError(error) || rejectionCount >= MAX_SERVER_REJECTIONS;

  return {
    status: 'failed',
    retryCount,
    rejectionCount,
    error: message,
    nextRetryAt: permanent ? undefined : now + retryDelayMs(retryCount),
    retryHeld: permanent,
    permanent,
  };
}
