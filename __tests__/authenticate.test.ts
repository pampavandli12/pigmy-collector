jest.mock('../services/axios', () => ({
  api: { get: jest.fn() },
}));

import { api } from '../services/axios';
import { authenticateAgent } from '../services/authenticate';
import { authenticateMeResponseSchema } from '../types/auth';

const mockedApi = api as jest.Mocked<typeof api>;

const authenticateResponse = {
  limitAmount: 50000,
  isAgentRevoked: false,
  lastDepositDate: '2026-06-19',
  graceDays: 0,
  offlineTransactionLimit: 5,
  transactionLimitPerUser: 0,
};

beforeEach(() => jest.clearAllMocks());

test('parses the authenticate-me response shape', () => {
  expect(authenticateMeResponseSchema.parse(authenticateResponse)).toEqual(
    authenticateResponse,
  );
});

test('defaults offlineTransactionLimit to null when the backend omits it', () => {
  const { offlineTransactionLimit: _omitted, ...withoutLimit } = authenticateResponse;
  expect(authenticateMeResponseSchema.parse(withoutLimit)).toEqual({
    ...withoutLimit,
    offlineTransactionLimit: null,
  });
});

test('defaults transactionLimitPerUser to null when the backend omits it', () => {
  const { transactionLimitPerUser: _omitted, ...withoutLimit } = authenticateResponse;
  expect(authenticateMeResponseSchema.parse(withoutLimit)).toEqual({
    ...withoutLimit,
    transactionLimitPerUser: null,
  });
});

test('fetches agent status with the stored phone number and refresh token header', async () => {
  mockedApi.get.mockResolvedValueOnce({ data: authenticateResponse });

  await expect(
    authenticateAgent('9738115260', 'some-refresh-token'),
  ).resolves.toEqual(authenticateResponse);
  expect(mockedApi.get).toHaveBeenCalledWith(
    '/pigmyMobile/v2/login/authenticate',
    {
      params: { phoneNumber: '9738115260' },
      headers: { refresh_token: 'some-refresh-token' },
    },
  );
});

test('omits the refresh_token header when no refresh token is available', async () => {
  mockedApi.get.mockResolvedValueOnce({ data: authenticateResponse });

  await expect(authenticateAgent('9738115260', null)).resolves.toEqual(
    authenticateResponse,
  );
  expect(mockedApi.get).toHaveBeenCalledWith(
    '/pigmyMobile/v2/login/authenticate',
    { params: { phoneNumber: '9738115260' }, headers: undefined },
  );
});

test('rejects malformed authenticate-me responses', async () => {
  mockedApi.get.mockResolvedValueOnce({
    data: { limitAmount: 50000, isAgentRevoked: false },
  });
  await expect(
    authenticateAgent('9738115260', 'some-refresh-token'),
  ).rejects.toThrow();
});
