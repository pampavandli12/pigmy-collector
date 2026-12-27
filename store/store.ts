/**
 * The Legend State observable `store$` (customers, outbox, search/UI state)
 * and its per-agent MMKV persistence. Storage keys are scoped per active
 * agent (`activateAgentStore`) so switching accounts never leaks one agent's
 * customers/outbox into another's.
 */
import { observable } from '@legendapp/state';

import { mmkv } from './persistence';

import { CollectionSummary, Customer, OutboxItem } from '@/types/user';
import { AuthUser } from '@/types/auth';
import { getAgentAccountId } from '@/services/authStorage';

interface AppState {
  // Keyed by `utils/customerKey.ts`'s `getCustomerKey(accountNumber, schemeId)`,
  // never bare accountNumber — one account can hold multiple schemes.
  customers: Record<string, Customer>;

  outbox: Record<string, OutboxItem>;

  searchQuery: string;

  isRefreshingCustomers: boolean;

  lastCustomerSync: number | null;

  // Server-confirmed collection summary, cached so the collection-limit check
  // (utils/collectionLimit.ts) can prefer it over a local outbox
  // reconstruction. Not persisted — cheap to refetch, and the local fallback
  // already covers "no network yet this session."
  collectionSummary: (CollectionSummary & { fetchedAt?: number }) | null;

  isRefreshingCollectionSummary: boolean;
}

function loadStorage<T>(key: string, fallback: T): T {
  try {
    const value = mmkv.getString(key);

    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

let activeStoragePrefix: string | null = null;
let activeAgentId: string | null = null;
let isHydrating = false;

function scopedKey(name: string) {
  return `${activeStoragePrefix}:${name}`;
}

function removeStorage(key: string) {
  const storage = mmkv as typeof mmkv & { delete?: (name: string) => void };
  if (typeof storage.remove === 'function') storage.remove(key);
  else storage.delete?.(key);
}

export const store$ = observable<AppState>({
  customers: {},

  outbox: {},

  searchQuery: '',

  isRefreshingCustomers: false,

  lastCustomerSync: null,

  collectionSummary: null,

  isRefreshingCollectionSummary: false,
});

store$.customers.onChange(({ value }) => {
  if (activeStoragePrefix && !isHydrating) {
    mmkv.set(scopedKey('customers'), JSON.stringify(value));
  }
});

store$.outbox.onChange(({ value }) => {
  if (activeStoragePrefix && !isHydrating) {
    mmkv.set(scopedKey('outbox'), JSON.stringify(value));
  }
});

store$.lastCustomerSync.onChange(({ value }) => {
  if (activeStoragePrefix && !isHydrating) {
    // Persist as a JSON string so it round-trips through `loadStorage`'s
    // getString + JSON.parse on rehydration. Writing a raw number would be
    // unreadable by getString and silently reset to null every launch.
    value === null
      ? removeStorage(scopedKey('lastCustomerSync'))
      : mmkv.set(scopedKey('lastCustomerSync'), JSON.stringify(value));
  }
});

export function activateAgentStore(user: AuthUser, migrateLegacy = false) {
  const nextPrefix = `agent:${getAgentAccountId(user)}`;
  if (activeStoragePrefix === nextPrefix) return;

  const hasScopedData = mmkv.getString(`${nextPrefix}:customers`) !== undefined;
  const customers = hasScopedData
    ? loadStorage<Record<string, Customer>>(`${nextPrefix}:customers`, {})
    : migrateLegacy
      ? loadStorage<Record<string, Customer>>('customers', {})
      : {};
  const outbox = hasScopedData
    ? loadStorage<Record<string, OutboxItem>>(`${nextPrefix}:outbox`, {})
    : migrateLegacy
      ? loadStorage<Record<string, OutboxItem>>('outbox', {})
      : {};

  activeStoragePrefix = nextPrefix;
  activeAgentId = getAgentAccountId(user);
  isHydrating = true;
  store$.customers.set(customers);
  store$.outbox.set(outbox);
  store$.searchQuery.set('');
  store$.isRefreshingCustomers.set(false);
  store$.collectionSummary.set(null);
  store$.isRefreshingCollectionSummary.set(false);
  store$.lastCustomerSync.set(
    loadStorage<number | null>(scopedKey('lastCustomerSync'), null),
  );
  isHydrating = false;

  mmkv.set(scopedKey('customers'), JSON.stringify(customers));
  mmkv.set(scopedKey('outbox'), JSON.stringify(outbox));
  if (migrateLegacy && !hasScopedData) {
    removeStorage('customers');
    removeStorage('outbox');
  }
}

export function getActiveAgentId() {
  return activeAgentId;
}

export function updateAgentOutboxItem(
  accountId: string,
  transactionId: string,
  update: Partial<OutboxItem>,
) {
  const key = `agent:${accountId}:outbox`;
  const outbox = loadStorage<Record<string, OutboxItem>>(key, {});
  const item = outbox[transactionId];
  if (!item) return;
  outbox[transactionId] = { ...item, ...update };
  mmkv.set(key, JSON.stringify(outbox));
}
