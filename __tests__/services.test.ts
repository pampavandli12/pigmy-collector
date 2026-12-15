jest.mock('../services/axios', () => ({
  api: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../utils/snackbar', () => ({ showSnackbar: jest.fn() }));

import { api } from '../services/axios';
import { userLogin } from '../services/login';
import { banksoftAdapter } from '../services/banks/banksoft';
import { peocitAdapter } from '../services/banks/peocit';
import { sledgerAdapter } from '../services/banks/sledger';
import {
  createTransaction,
  fetchCollections,
  fetchCustomers,
  fetchTodaysTransactions,
} from '../services/user';
import { loginResponseSchema } from '../types/auth';
import { buildCustomerPhotoKey } from '../services/customerPhoto';

const mockedApi = api as jest.Mocked<typeof api>;

const latestLoginResponse = {
  agentName: 'suresh',
  agentCode: 3,
  bankCode: 'AGT123',
  bankName: 'Vijayanagara Cooperative Bank',
  phoneNumber: '9110803870',
  lastDepositDate: '2026-08-06',
  limitAmount: 50000,
  graceDays: 0,
  offlineTransactionLimit: 0,
  transactionLimitPerUser: 0,
  bankType: 'peocit',
  schemes: [{ schemeID: '38', schemeName: 'Pigmy Deposit' }],
  refreshToken:
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI5MTEwODAzODcwIiwiaWF0IjoxNzg4MzY5MTY4LCJleHAiOjE3ODgzNjk1Njh9.N0pxDQlTwzj0RXXJXaY82Kg0aEVWi8DePJ-CVGoHj98',
  accessToken:
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI5MTEwODAzODcwIiwiaWF0IjoxNzg4MzY5MTY4LCJleHAiOjE3ODgzNjk0Njh9.hk9TRrLPmv7Mji9qPwck47iosm799PJjm7qreb4IIQk',
};

beforeEach(() => jest.clearAllMocks());

const storedLoginUser = {
  ...latestLoginResponse,
  schemes: [{ schemeId: '38', schemeName: 'Pigmy Deposit' }],
};

test('parses the latest login API response shape', () => {
  expect(loginResponseSchema.parse(latestLoginResponse)).toEqual(storedLoginUser);
});

test('defaults offlineTransactionLimit to null when the login response omits it', () => {
  const { offlineTransactionLimit: _omitted, ...withoutLimit } = latestLoginResponse;
  expect(loginResponseSchema.parse(withoutLimit)).toEqual({
    ...storedLoginUser,
    offlineTransactionLimit: null,
  });
});

test('defaults transactionLimitPerUser to null when the login response omits it', () => {
  const { transactionLimitPerUser: _omitted, ...withoutLimit } = latestLoginResponse;
  expect(loginResponseSchema.parse(withoutLimit)).toEqual({
    ...storedLoginUser,
    transactionLimitPerUser: null,
  });
});

test('posts normalized login credentials', async () => {
  mockedApi.post.mockResolvedValueOnce({ data: latestLoginResponse });
  await expect(userLogin('9110803870', 'secret')).resolves.toEqual(
    storedLoginUser,
  );
  expect(mockedApi.post).toHaveBeenCalledWith('/pigmyMobile/v2/login', {
    mobileNumber: '9110803870',
    password: 'secret',
  });
});

test('rejects an incomplete login response', async () => {
  mockedApi.post.mockResolvedValueOnce({ data: { accessToken: 'token' } });
  await expect(userLogin('9876543210', 'secret')).rejects.toThrow();
});

test('fetches customers with agent and bank parameters', async () => {
  mockedApi.get.mockResolvedValueOnce({ data: [] });
  await expect(fetchCustomers({ agentCode: 7, bankCode: 'B1' })).resolves.toEqual([]);
  expect(mockedApi.get).toHaveBeenCalledWith('/pigmyMobile/v2/user', {
    params: { agentCode: 7, bankCode: 'B1' },
  });
});

test('skips malformed customer records instead of failing the whole list', async () => {
  const validCustomer = {
    accountNumber: '2',
    customerName: 'Valid Customer',
    currentBalance: 100,
    lastDepositDate: '2026-08-01',
    schemeId: 'S1',
    agentCode: 7,
    bankCode: 'B1',
    mobilenumber: '9876543210',
    userId: 42,
  };
  // One malformed record (missing required fields) must not blank the list — the
  // valid record is still returned.
  mockedApi.get.mockResolvedValueOnce({
    data: [{ accountNumber: '1' }, validCustomer],
  });
  await expect(
    fetchCustomers({ agentCode: 7, bankCode: 'B1' }),
  ).resolves.toEqual([validCustomer]);
});

test('preserves a leading-zero accountNumber from the server instead of coercing it to a number', async () => {
  // The backend sends accountNumber as a string (e.g. "0104") that can have
  // leading zeros; coercing it to a number would silently strip them.
  const customerWithLeadingZeroAccountNumber = {
    accountNumber: '0104',
    customerName: 'PEERSAB N',
    currentBalance: 200,
    lastDepositDate: '23.02.23',
    schemeId: '017D',
    agentCode: 11,
    bankCode: 'AGT123',
    mobilenumber: '',
    userId: 2155,
  };
  mockedApi.get.mockResolvedValueOnce({ data: [customerWithLeadingZeroAccountNumber] });
  await expect(
    fetchCustomers({ agentCode: 11, bankCode: 'AGT123' }),
  ).resolves.toEqual([customerWithLeadingZeroAccountNumber]);
});

test('accepts a null mobilenumber instead of dropping the whole customer record', async () => {
  const customerWithNoPhone = {
    accountNumber: '3',
    customerName: 'No Phone Customer',
    currentBalance: 50,
    lastDepositDate: '2026-08-01',
    schemeId: 'S1',
    agentCode: 7,
    bankCode: 'B1',
    mobilenumber: null,
    userId: 43,
  };
  mockedApi.get.mockResolvedValueOnce({ data: [customerWithNoPhone] });
  await expect(
    fetchCustomers({ agentCode: 7, bankCode: 'B1' }),
  ).resolves.toEqual([customerWithNoPhone]);
});

test('shows a visible snackbar when customer records are skipped', async () => {
  const { showSnackbar } = jest.requireMock('../utils/snackbar') as {
    showSnackbar: jest.Mock;
  };
  mockedApi.get.mockResolvedValueOnce({ data: [{ accountNumber: '1' }] });
  await fetchCustomers({ agentCode: 7, bankCode: 'B1' });
  expect(showSnackbar).toHaveBeenCalledWith(
    '1 customer record could not be loaded.',
    { type: 'error' },
  );
});

test('fetches collection summary with agent, bank, and grace day parameters', async () => {
  const { getItemAsync } = jest.requireMock('expo-secure-store') as {
    getItemAsync: jest.Mock;
  };
  getItemAsync.mockResolvedValue(null);
  mockedApi.get.mockResolvedValueOnce({
    data: { totalTransactions: 1, totalAmountCollected: 1500 },
  });
  await expect(
    fetchCollections({ agentCode: 11, bankCode: 'AGT123', graceDays: 2 }),
  ).resolves.toEqual({
    totalTransactions: 1,
    totalAmountCollected: 1500,
  });
  expect(mockedApi.get).toHaveBeenCalledWith(
    '/pigmyMobile/v2/transaction/fetchCollections',
    { params: { agentCode: 11, bankCode: 'AGT123', graceDays: 2 } },
  );
});

test('fetches today\'s server transactions and renames trasactionId to transactionId', async () => {
  mockedApi.get.mockResolvedValueOnce({
    data: [
      {
        trasactionId: '1f038acd-2165-46b4-b329-fc8a4294aaf3',
        accountNumber: '33',
        customerName: 'ALLI PIRA  SO PE',
        collectedAmount: 200,
      },
    ],
  });
  await expect(
    fetchTodaysTransactions({ agentCode: 4, bankCode: 'AGT123' }),
  ).resolves.toEqual([
    {
      transactionId: '1f038acd-2165-46b4-b329-fc8a4294aaf3',
      accountNumber: '33',
      customerName: 'ALLI PIRA  SO PE',
      collectedAmount: 200,
    },
  ]);
  expect(mockedApi.get).toHaveBeenCalledWith('/pigmyMobile/v2/transaction', {
    params: { agentCode: 4, bankCode: 'AGT123' },
  });
});

test('rejects the whole today\'s-transactions response when a row is malformed', async () => {
  // A skipped "malformed" row here would look identical to a voided
  // transaction and get deleted locally, so this must throw rather than
  // silently drop the bad row (unlike fetchCustomers).
  mockedApi.get.mockResolvedValueOnce({
    data: [{ accountNumber: '33', customerName: 'ALLI PIRA  SO PE', collectedAmount: 200 }],
  });
  await expect(
    fetchTodaysTransactions({ agentCode: 4, bankCode: 'AGT123' }),
  ).rejects.toThrow();
});

test('builds a peocit payload with final amount and a banksoft payload without it', () => {
  const draft = {
    transactionId: 'tx',
    userId: 1,
    agentCode: 2,
    bankCode: 'B1',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '101',
    openingBalance: 500,
    agentName: 'Agent',
    vpncode: '390879',
  };

  expect(peocitAdapter.buildPayload(draft)).toEqual({
    transactionId: 'tx',
    userId: 1,
    agentCode: 2,
    bankCode: 'B1',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '101',
    bankType: 'peocit',
    agentName: 'Agent',
    finalAmount: 2000,
    vpncode: '390879',
  });

  const banksoftPayload = banksoftAdapter.buildPayload(draft);
  expect(banksoftPayload).toEqual({
    transactionId: 'tx',
    userId: 1,
    agentCode: 2,
    bankCode: 'B1',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '101',
    bankType: 'banksoft',
    agentName: 'Agent',
  });
  expect(banksoftPayload).not.toHaveProperty('finalAmount');
});

test('builds a sledger payload with branch code and no final amount', () => {
  const draft = {
    transactionId: 'tx',
    userId: 1,
    agentCode: 2,
    bankCode: 'B1',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '101',
    openingBalance: 500,
    agentName: 'Agent',
    branchCode: '001',
  };

  const sledgerPayload = sledgerAdapter.buildPayload(draft);
  expect(sledgerPayload).toEqual({
    transactionId: 'tx',
    userId: 1,
    agentCode: 2,
    bankCode: 'B1',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '101',
    bankType: 'sledger',
    agentName: 'Agent',
    branchCode: '001',
  });
  expect(sledgerPayload).not.toHaveProperty('finalAmount');
});

test('preserves a leading-zero account number through every bank adapter and the photo cache key', () => {
  const draft = {
    transactionId: 'tx',
    userId: 1,
    agentCode: 2,
    bankCode: 'B1',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '0101',
    openingBalance: 500,
    agentName: 'Agent',
    vpncode: '390879',
    branchCode: '001',
  };

  expect(banksoftAdapter.toRequest(banksoftAdapter.buildPayload(draft)).accountNumber).toBe(
    '0101',
  );
  expect(peocitAdapter.toRequest(peocitAdapter.buildPayload(draft)).accountNumber).toBe('0101');
  expect(sledgerAdapter.toRequest(sledgerAdapter.buildPayload(draft)).accountNumber).toBe(
    '0101',
  );
  expect(buildCustomerPhotoKey({ bankCode: 'B1', accountNumber: '0101' })).toBe('B1:0101');
});

test('posts banksoft transactions with scheme id and without peocit fields', async () => {
  const payload = {
    transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
    collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38', collectiontype: 'cash',
    customerName: 'Customer', accountNumber: '3',
    bankType: 'banksoft', agentName: 'Agent', finalAmount: 250,
  };
  mockedApi.post.mockResolvedValueOnce({ data: { ok: true } });
  await expect(createTransaction(payload)).resolves.toEqual({ ok: true });
  expect(mockedApi.post).toHaveBeenCalledWith('/pigmyMobile/v2/transaction', {
    userId: 1,
    agentCode: 2,
    agentName: 'Agent',
    bankCode: 'B1',
    collectedAmount: 100,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer',
    accountNumber: '3',
    transactionId: 'tx',
  });
});

test('posts older transactions without a bank type to the banksoft endpoint', async () => {
  const payload = {
    transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
    collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38', collectiontype: 'cash',
    customerName: 'Customer', accountNumber: '3', agentName: 'Agent',
  };
  mockedApi.post.mockResolvedValueOnce({ data: { ok: true } });
  await createTransaction(payload);
  expect(mockedApi.post).toHaveBeenCalledWith(
    '/pigmyMobile/v2/transaction',
    expect.objectContaining({ schemeId: '38', transactionId: 'tx' }),
  );
});

test('does not post an incomplete banksoft transaction', async () => {
  await expect(
    createTransaction({
      transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
      collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38',
      collectiontype: 'cash', customerName: 'Customer', accountNumber: '3',
      bankType: 'banksoft',
    }),
  ).rejects.toThrow('Banksoft transaction is missing agent name.');
  expect(mockedApi.post).not.toHaveBeenCalled();
});

test('posts peocit transactions to the peocit endpoint', async () => {
  const payload = {
    transactionId: '3c00c185-0579-4cac-a144-660950138fd7',
    userId: 2152,
    agentCode: 1001,
    agentName: 'Pampapathi Vandli',
    bankCode: 'PEO123',
    collectedAmount: 1500,
    finalAmount: 2000,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer_101',
    accountNumber: '101',
    bankType: 'peocit',
    vpncode: '390879',
  };
  mockedApi.post.mockResolvedValueOnce({ data: { ok: true } });
  await createTransaction(payload);
  expect(mockedApi.post).toHaveBeenCalledWith('/pigmyMobile/v2/transaction/peocit', {
    userId: 2152,
    agentCode: 1001,
    agentName: 'Pampapathi Vandli',
    bankCode: 'PEO123',
    collectedAmount: 1500,
    finalAmount: 2000,
    schemename: 'Pigmy Deposit',
    schemeId: '38',
    collectiontype: 'cash',
    customerName: 'Customer_101',
    accountNumber: '101',
    transactionId: '3c00c185-0579-4cac-a144-660950138fd7',
    vpncode: '390879',
  });
});

test('posts sledger transactions to the sledger endpoint without schemename and with a string account number', async () => {
  const payload = {
    transactionId: '3c00c185-0579-4cac-a144-660950138fd7',
    userId: 1,
    agentCode: 1,
    agentName: 'SledgerAgent1',
    bankCode: 'SLD123',
    collectedAmount: 1500,
    schemename: 'Pigmy Deposit',
    schemeId: 'PD001',
    collectiontype: 'cash',
    customerName: 'Customer_101',
    accountNumber: '101',
    bankType: 'sledger',
    branchCode: '001',
  };
  mockedApi.post.mockResolvedValueOnce({ data: { ok: true } });
  await createTransaction(payload);
  expect(mockedApi.post).toHaveBeenCalledWith('/pigmyMobile/v2/transaction/sledger', {
    userId: 1,
    agentCode: 1,
    agentName: 'SledgerAgent1',
    bankCode: 'SLD123',
    collectedAmount: 1500,
    schemeId: 'PD001',
    collectiontype: 'cash',
    customerName: 'Customer_101',
    accountNumber: '101',
    transactionId: '3c00c185-0579-4cac-a144-660950138fd7',
    branchCode: '001',
  });
});

test('does not post an incomplete sledger transaction', async () => {
  await expect(
    createTransaction({
      transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
      collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38',
      collectiontype: 'cash', customerName: 'Customer', accountNumber: '3',
      bankType: 'sledger', agentName: 'Agent',
    }),
  ).rejects.toThrow('Sledger transaction is missing agent name or branch code.');
  expect(mockedApi.post).not.toHaveBeenCalled();
});

test('does not post an incomplete peocit transaction', async () => {
  await expect(
    createTransaction({
      transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
      collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38',
      collectiontype: 'cash', customerName: 'Customer', accountNumber: '3',
      bankType: 'peocit',
    }),
  ).rejects.toThrow(
    'Peocit transaction is missing agent name, final amount, or vpn code.',
  );
  expect(mockedApi.post).not.toHaveBeenCalled();
});

test('does not post a peocit transaction missing only the vpn code', async () => {
  await expect(
    createTransaction({
      transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
      collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38',
      collectiontype: 'cash', customerName: 'Customer', accountNumber: '3',
      bankType: 'peocit', agentName: 'Agent', finalAmount: 250,
    }),
  ).rejects.toThrow(
    'Peocit transaction is missing agent name, final amount, or vpn code.',
  );
  expect(mockedApi.post).not.toHaveBeenCalled();
});

test('does not post an empty bank type as a banksoft transaction', async () => {
  await expect(
    createTransaction({
      transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
      collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38',
      collectiontype: 'cash', customerName: 'Customer', accountNumber: '3',
      bankType: '',
    }),
  ).rejects.toThrow('Unsupported bank type: ');
  expect(mockedApi.post).not.toHaveBeenCalled();
});

test('does not post a transaction for an unsupported bank type', async () => {
  await expect(
    createTransaction({
      transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B1',
      collectedAmount: 100, schemename: 'Pigmy Deposit', schemeId: '38',
      collectiontype: 'cash', customerName: 'Customer', accountNumber: '3',
      bankType: 'other',
    }),
  ).rejects.toThrow('Unsupported bank type: other');
  expect(mockedApi.post).not.toHaveBeenCalled();
});
