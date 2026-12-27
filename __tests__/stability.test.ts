jest.mock('../services/user', () => ({ fetchCustomers: jest.fn(), fetchCollections: jest.fn(), createTransaction: jest.fn(), fetchTodaysTransactions: jest.fn() }));
jest.mock('../utils/snackbar', () => ({ showSnackbar: jest.fn() }));

import NetInfo from '@react-native-community/netinfo';
import { createTransaction, fetchCollections, fetchCustomers, fetchTodaysTransactions } from '../services/user';
import { actions } from '../store/actions';
import { MAX_SERVER_REJECTIONS } from '../store/outboxPolicy';
import { collectedTransactions$, unsyncedTransactions$ } from '../store/selectors';
import { activateAgentStore, store$ } from '../store/store';
import { processOutbox, stopOutboxSync } from '../store/syncEngine';
import { reconcileVoidedTransactions } from '../store/transactionReconciliation';
import { authenticateMeResponseSchema, loginResponseSchema, tokenRefreshResponseSchema } from '../types/auth';
import { collectionSummarySchema, serverTransactionListSchema } from '../types/user';
import { resolveCollectedAmount } from '../utils/collectionLimit';

const payload = { transactionId: 't', userId: 1, agentCode: 2, bankCode: 'B', collectedAmount: 100, schemename: 'P', schemeId: '38', collectiontype: 'cash', customerName: 'A', accountNumber: '3', bankType: 'banksoft' };
const customer = { accountNumber: '3', customerName: 'A', currentBalance: 600, lastDepositDate: '', schemeId: '38', agentCode: 2, bankCode: 'B', mobilenumber: null, userId: 1 };
const httpError = (status: number) => Object.assign(new Error(`status ${status}`), { response: { status } });
const queue = (extra: object = {}) => store$.outbox.t.set({ payload, status: 'pending', retryCount: 0, createdAt: Date.now(), ...extra });
const stored = () => store$.outbox.t.peek();

// Each call makes the backed-off item due again and runs one sync pass.
async function attempt(times: number) {
  for (let i = 0; i < times; i++) {
    if (stored().status === 'failed' && !stored().permanent) store$.outbox.t.nextRetryAt.set(Date.now() - 1);
    await processOutbox();
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  (NetInfo.fetch as jest.Mock).mockResolvedValue({ isConnected: true, isInternetReachable: true });
  store$.customers.set({ '3:38': { ...customer } });
  store$.outbox.set({});
  store$.collectionSummary.set(null);
  store$.isRefreshingCustomers.set(false);
  store$.isRefreshingCollectionSummary.set(false);
});
afterEach(() => {
  stopOutboxSync();
  jest.useRealTimers();
});

describe('failed deposits are retried', () => {
  test.each([
    ['there is no connection', new Error('Network Error')],
    ['the login has expired', httpError(401)],
    ['the server is unreachable', httpError(503)],
  ])('never rejects a deposit because %s', async (_reason, error) => {
    (createTransaction as jest.Mock).mockRejectedValue(error);
    queue();
    await attempt(MAX_SERVER_REJECTIONS + 5);

    expect(createTransaction).toHaveBeenCalledTimes(MAX_SERVER_REJECTIONS + 5);
    expect(stored().permanent).toBe(false);
    expect(store$.customers['3:38'].currentBalance.peek()).toBe(600);
  });

  test.each([400, 404, 500])('rejects a deposit only after the server refuses it many times (%s)', async (status) => {
    (createTransaction as jest.Mock).mockRejectedValue(httpError(status));
    queue();
    await attempt(MAX_SERVER_REJECTIONS - 1);
    expect(stored().permanent).toBe(false);
    expect(store$.customers['3:38'].currentBalance.peek()).toBe(600);

    await attempt(1);
    expect(stored()).toMatchObject({ permanent: true, balanceReverted: true });
    expect(store$.customers['3:38'].currentBalance.peek()).toBe(500);
  });

  test('sends a deposit that an older version had given up on', async () => {
    (createTransaction as jest.Mock).mockResolvedValue({});
    queue({ status: 'failed', retryCount: 5, retryHeld: true, permanent: false });
    await processOutbox();

    expect(stored().status).toBe('synced');
  });

  test('does not spin while offline with a retry overdue', async () => {
    jest.useFakeTimers();
    (NetInfo.fetch as jest.Mock).mockResolvedValue({ isConnected: false });
    queue({ status: 'failed', retryCount: 1, nextRetryAt: Date.now() - 1000 });
    await processOutbox();
    await jest.advanceTimersByTimeAsync(10_000);

    expect(NetInfo.fetch).toHaveBeenCalledTimes(1);
  });

  test('manual retry sends waiting deposits and starts the rejection count again', async () => {
    (createTransaction as jest.Mock).mockResolvedValue({});
    queue({ status: 'failed', retryCount: 9, rejectionCount: 9, nextRetryAt: Date.now() + 600_000 });
    actions.retryFailedTransactions();
    await new Promise(process.nextTick);

    expect(stored()).toMatchObject({ status: 'synced', rejectionCount: 0 });
  });
});

describe('server responses may gain fields', () => {
  test.each([
    ['login', loginResponseSchema, { agentName: 'A', agentCode: 1, bankCode: 'B', bankName: 'Bank', phoneNumber: '9', lastDepositDate: null, limitAmount: null, graceDays: null, refreshToken: 'r', accessToken: 'a', bankType: 'banksoft', schemes: [{ schemeID: '1', schemeName: 'P', extra: 1 }] }],
    ['refresh', tokenRefreshResponseSchema, { refreshToken: 'r', accessToken: 'a' }],
    ['authenticate', authenticateMeResponseSchema, { limitAmount: null, isAgentRevoked: false, lastDepositDate: null, graceDays: null }],
    ['collection summary', collectionSummarySchema, { totalTransactions: 0, totalAmountCollected: 0 }],
    ['transaction list', serverTransactionListSchema, [{ trasactionId: 't', accountNumber: '3', customerName: 'A', collectedAmount: 1, extra: 1 }]],
  ])('%s', (_name, schema, response) => {
    const body = Array.isArray(response) ? response : { ...response, somethingNew: true };
    const parsed = schema.parse(body);
    expect(JSON.stringify(parsed)).not.toMatch(/somethingNew|extra/);
  });
});

describe('collection limit', () => {
  const collected = () => resolveCollectedAmount(store$.collectionSummary.peek(), collectedTransactions$.get(), unsyncedTransactions$.get(), null);

  test('keeps counting a deposit that syncs after the server total was fetched', async () => {
    (fetchCollections as jest.Mock).mockResolvedValue({ totalTransactions: 1, totalAmountCollected: 50 });
    (createTransaction as jest.Mock).mockResolvedValue({});
    await actions.syncCollectionSummary(2, 'B', 0);
    queue();
    await processOutbox();

    expect(collected()).toBe(150);
  });

  test('does not count a deposit twice once a newer total includes it', async () => {
    (createTransaction as jest.Mock).mockResolvedValue({});
    queue();
    await processOutbox();
    jest.useFakeTimers().setSystemTime(Date.now() + 1000);
    (fetchCollections as jest.Mock).mockResolvedValue({ totalTransactions: 1, totalAmountCollected: 100 });
    await actions.syncCollectionSummary(2, 'B', 0);

    expect(collected()).toBe(100);
  });
});

describe('switching agents during a request', () => {
  const agent = (agentCode: number) => ({ agentCode, bankCode: 'B' }) as never;
  function deferred(mock: unknown) {
    let resolve!: (value: unknown) => void;
    (mock as jest.Mock).mockReturnValue(new Promise((done) => { resolve = done; }));
    return (value: unknown) => resolve(value);
  }

  beforeEach(() => activateAgentStore(agent(1)));

  test('discards the previous agent customer list', async () => {
    const respond = deferred(fetchCustomers);
    const request = actions.syncCustomers(1, 'B');
    activateAgentStore(agent(2));
    respond([{ ...customer, accountNumber: 'FIRST-AGENT', agentCode: 1 }]);
    await request;

    expect(store$.customers.peek()).toEqual({});
  });

  test('discards the previous agent collection total', async () => {
    const respond = deferred(fetchCollections);
    const request = actions.syncCollectionSummary(1, 'B', 0);
    activateAgentStore(agent(2));
    respond({ totalTransactions: 1, totalAmountCollected: 999 });
    await request;

    expect(store$.collectionSummary.peek()).toBeNull();
  });

  test('does not delete the next agent deposits with the previous agent list', async () => {
    const respond = deferred(fetchTodaysTransactions);
    const request = reconcileVoidedTransactions({ agentCode: 1, bankCode: 'B' });
    await new Promise(process.nextTick);
    activateAgentStore(agent(3));
    queue({ status: 'synced' });
    respond([]);
    await request;

    expect(stored()).toBeDefined();
  });
});
