jest.mock('../services/user', () => ({ fetchTodaysTransactions: jest.fn() }));
jest.mock('../utils/snackbar', () => ({ showSnackbar: jest.fn() }));

import { fetchTodaysTransactions } from '../services/user';
import { resetOutboxSyncState } from '../store/syncCoordinator';
import { store$ } from '../store/store';
import { reconcileVoidedTransactions } from '../store/transactionReconciliation';
import { showSnackbar } from '../utils/snackbar';

const payload = {
  transactionId: 'tx-1', userId: 1, agentCode: 2, bankCode: 'B',
  collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38', collectiontype: 'cash',
  customerName: 'Customer', accountNumber: '3',
};

beforeEach(() => {
  jest.clearAllMocks();
  resetOutboxSyncState();
  store$.outbox.set({});
});

test('removes a synced transaction missing from the server list', async () => {
  (fetchTodaysTransactions as jest.Mock).mockResolvedValue([]);
  store$.outbox['tx-1'].set({
    payload, status: 'synced', retryCount: 0, createdAt: Date.now(),
  });

  await reconcileVoidedTransactions({ agentCode: 2, bankCode: 'B' });

  expect(store$.outbox['tx-1'].peek()).toBeUndefined();
});

test('keeps a synced transaction present in the server list', async () => {
  (fetchTodaysTransactions as jest.Mock).mockResolvedValue([
    { transactionId: 'tx-1', accountNumber: '3', customerName: 'Customer', collectedAmount: 100 },
  ]);
  store$.outbox['tx-1'].set({
    payload, status: 'synced', retryCount: 0, createdAt: Date.now(),
  });

  await reconcileVoidedTransactions({ agentCode: 2, bankCode: 'B' });

  expect(store$.outbox['tx-1'].peek()).toBeDefined();
});

test('leaves pending, syncing, and failed items untouched even if absent from the server list', async () => {
  (fetchTodaysTransactions as jest.Mock).mockResolvedValue([]);
  store$.outbox.set({
    pending: { payload: { ...payload, transactionId: 'pending' }, status: 'pending', retryCount: 0, createdAt: Date.now() },
    syncing: { payload: { ...payload, transactionId: 'syncing' }, status: 'syncing', retryCount: 0, createdAt: Date.now() },
    failed: { payload: { ...payload, transactionId: 'failed' }, status: 'failed', retryCount: 1, createdAt: Date.now() },
  });

  await reconcileVoidedTransactions({ agentCode: 2, bankCode: 'B' });

  expect(Object.keys(store$.outbox.peek())).toEqual(['pending', 'syncing', 'failed']);
});

test('leaves a synced transaction from a previous day untouched', async () => {
  (fetchTodaysTransactions as jest.Mock).mockResolvedValue([]);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  store$.outbox['tx-1'].set({
    payload, status: 'synced', retryCount: 0, createdAt: yesterday.getTime(),
  });

  await reconcileVoidedTransactions({ agentCode: 2, bankCode: 'B' });

  expect(store$.outbox['tx-1'].peek()).toBeDefined();
});

test('leaves the outbox untouched and shows an error snackbar when the fetch fails', async () => {
  (fetchTodaysTransactions as jest.Mock).mockRejectedValue(new Error('Network Error'));
  store$.outbox['tx-1'].set({
    payload, status: 'synced', retryCount: 0, createdAt: Date.now(),
  });

  await reconcileVoidedTransactions({ agentCode: 2, bankCode: 'B' });

  expect(store$.outbox['tx-1'].peek()).toBeDefined();
  expect(showSnackbar).toHaveBeenCalledWith(
    'Unable to check for voided transactions.',
    { type: 'error' },
  );
});
