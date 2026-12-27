import * as SecureStore from 'expo-secure-store';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React from 'react';
import { AppState } from 'react-native';
import {
  AuthProvider,
  SessionEndedError,
  VerificationRequiredError,
  useAuth,
} from '../providers/AuthProvider';
import { authenticateAgent } from '../services/authenticate';
import { notifyUnauthorized } from '../services/authSession';
import { getAgentAccountId, saveAndActivateAccount } from '../services/authStorage';
import { authUserSchema } from '../types/auth';
import { resetPinAttempts } from '../utils/appPin';
import { withSystemDialog } from '../utils/systemDialog';

jest.mock('../services/authenticate', () => ({
  authenticateAgent: jest.fn(),
}));

// Isolate the auth provider from the sync/network subsystem (which transitively
// loads axios and its fetch adapter). AuthProvider only needs stopOutboxSync here.
jest.mock('../store/syncEngine', () => ({
  stopOutboxSync: jest.fn(),
  processOutbox: jest.fn(),
  cleanupOutbox: jest.fn(),
}));

const mockedAuthenticateAgent = authenticateAgent as jest.MockedFunction<
  typeof authenticateAgent
>;

const user = {
  agentCode: 1,
  agentName: 'Agent',
  bankCode: 'BANK',
  bankName: 'Pigmy Bank',
  phoneNumber: '9876543210',
  lastDepositDate: '2026-06-19',
  limitAmount: 50000,
  graceDays: 0,
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  bankType: 'peocit',
  schemes: [{ schemeId: '38', schemeName: 'Pigmy Deposit' }],
  offlineTransactionLimit: 5,
  transactionLimitPerUser: 1,
};

beforeEach(() => {
  jest.clearAllMocks();
  resetPinAttempts();
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(null);
  mockedAuthenticateAgent.mockResolvedValue({
    limitAmount: 50000,
    isAgentRevoked: false,
    lastDepositDate: '2026-06-19',
    graceDays: 0,
    offlineTransactionLimit: 5,
    transactionLimitPerUser: 1,
  });
});

test('validates complete authentication users', () => {
  expect(authUserSchema.parse(user)).toEqual(user);
  expect(() => authUserSchema.parse({ ...user, accessToken: '' })).toThrow();
});

test('restores a valid stored user in the locked state', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.isAuthenticated).toBe(true));
  expect(result.current.user).toEqual(user);
  expect(result.current.authStatus).toBe('locked');
  expect(mockedAuthenticateAgent).toHaveBeenCalledWith(
    '9876543210',
    'refresh-token',
  );
});

test('logs out revoked agents when the lock screen loads', async () => {
  mockedAuthenticateAgent.mockResolvedValueOnce({
    limitAmount: 50000,
    isAgentRevoked: true,
    lastDepositDate: '2026-06-19',
    graceDays: 0,
    offlineTransactionLimit: 5,
    transactionLimitPerUser: 1,
  });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('unauthenticated'));
  expect(result.current.user).toBeNull();
  expect(result.current.sessionNotice).toMatchObject({
    expiredAgentName: 'Agent',
    reason: 'revoked',
  });
});

test('sets up a PIN and keeps it when logging out', async () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  await act(async () => result.current.login(user));
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('userInfo', JSON.stringify(user));
  expect(result.current.authStatus).toBe('pinSetupRequired');
  await act(async () => result.current.setupPin('123456'));
  // The PIN is stored as a per-install-salted hash (not the plain unsalted
  // digest) — assert the storage format rather than a fixed hash value.
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    'appPinSalt',
    expect.stringMatching(/^[0-9a-f]{32}$/),
  );
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    'appPin',
    expect.stringMatching(/^[0-9a-f]{64}$/),
  );
  expect(result.current.authStatus).toBe('unlocked');
  await act(async () => result.current.logout());
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('userInfo');
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalledWith('appPin');
});

test('unlocks only when the stored PIN matches', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  await expect(result.current.unlockWithPin('000000')).resolves.toBe(false);
  expect(result.current.authStatus).toBe('locked');
  await act(async () => {
    await expect(result.current.unlockWithPin('123456')).resolves.toBe(true);
  });
  expect(result.current.authStatus).toBe('unlocked');
});

test('unlockWithPin ends the session when the agent is revoked at the moment of unlock', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  // The boot-time check above already consumed the default (not revoked)
  // response; the admin reset is only reflected on this next call, at the
  // moment the agent actually submits their PIN.
  mockedAuthenticateAgent.mockResolvedValueOnce({
    limitAmount: 50000,
    isAgentRevoked: true,
    lastDepositDate: '2026-06-19',
    graceDays: 0,
    offlineTransactionLimit: 5,
    transactionLimitPerUser: 1,
  });

  await act(async () => {
    await expect(result.current.unlockWithPin('123456')).rejects.toThrow(
      SessionEndedError,
    );
  });
  expect(result.current.authStatus).toBe('unauthenticated');
  expect(result.current.user).toBeNull();
  expect(result.current.sessionNotice).toMatchObject({ reason: 'revoked' });
});

test('unlockWithPin ends the session when it was deactivated mid-verification (e.g. a refresh failure)', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  // Simulate the axios interceptor's handleAuthResponseError already having
  // ended the session (non-transient refresh failure / repeat 401) as a side
  // effect, before the original AUTHENTICATE_ME call rejects back up.
  mockedAuthenticateAgent.mockImplementationOnce(async () => {
    await notifyUnauthorized(getAgentAccountId(user));
    throw new Error('Request failed with status code 401');
  });

  await act(async () => {
    await expect(result.current.unlockWithPin('123456')).rejects.toThrow(
      SessionEndedError,
    );
  });
  expect(result.current.authStatus).toBe('unauthenticated');
  expect(result.current.user).toBeNull();
});

test('unlockWithPin blocks unlocking when verification cannot be completed (e.g. offline)', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  // The verify call is mandatory: a thrown error (network/server/schema) must
  // NOT silently grant access. The PIN was correct and the session stays put
  // on the lock screen so the agent can retry once back online.
  mockedAuthenticateAgent.mockRejectedValueOnce(new Error('Network Error'));

  await act(async () => {
    await expect(result.current.unlockWithPin('123456')).rejects.toThrow(
      VerificationRequiredError,
    );
  });
  expect(result.current.authStatus).toBe('locked');
  expect(result.current.user).not.toBeNull();
});

test('logs out a revoked agent at boot even before a PIN has been set', async () => {
  mockedAuthenticateAgent.mockResolvedValueOnce({
    limitAmount: 50000,
    isAgentRevoked: true,
    lastDepositDate: '2026-06-19',
    graceDays: 0,
    offlineTransactionLimit: 5,
    transactionLimitPerUser: 1,
  });
  // No 'appPin' entry — this agent never finished PIN setup.
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(key === 'userInfo' ? JSON.stringify(user) : null),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('unauthenticated'));
  expect(result.current.user).toBeNull();
  expect(result.current.sessionNotice).toMatchObject({ reason: 'revoked' });
});

test('switchAccount blocks switching when verification cannot be completed', async () => {
  const values = new Map<string, string>();
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(values.get(key) ?? null),
  );
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(
    (key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    },
  );
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation((key: string) => {
    values.delete(key);
    return Promise.resolve();
  });

  const other = {
    ...user,
    agentCode: 2,
    agentName: 'Other',
    phoneNumber: '9876543211',
    accessToken: 'other-access',
    refreshToken: 'other-refresh',
  };
  await saveAndActivateAccount(user);
  await saveAndActivateAccount(other);
  values.set('appPin', '123456');

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  await act(async () => {
    await expect(result.current.unlockWithPin('123456')).resolves.toBe(true);
  });
  expect(result.current.authStatus).toBe('unlocked');

  mockedAuthenticateAgent.mockRejectedValueOnce(new Error('Network Error'));

  await act(async () => {
    await expect(
      result.current.switchAccount(getAgentAccountId(user)),
    ).rejects.toThrow(VerificationRequiredError);
  });
  // Must not be left "unlocked" showing the unverified target account.
  expect(result.current.authStatus).toBe('locked');
});

test('switchAccount ends the session when the target account turns out to be revoked', async () => {
  const values = new Map<string, string>();
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(values.get(key) ?? null),
  );
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(
    (key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    },
  );
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation((key: string) => {
    values.delete(key);
    return Promise.resolve();
  });

  const other = {
    ...user,
    agentCode: 2,
    agentName: 'Other',
    phoneNumber: '9876543211',
    accessToken: 'other-access',
    refreshToken: 'other-refresh',
  };
  await saveAndActivateAccount(user);
  await saveAndActivateAccount(other);
  values.set('appPin', '123456');

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  await act(async () => {
    await expect(result.current.unlockWithPin('123456')).resolves.toBe(true);
  });
  expect(result.current.authStatus).toBe('unlocked');

  mockedAuthenticateAgent.mockResolvedValueOnce({
    limitAmount: 50000,
    isAgentRevoked: true,
    lastDepositDate: '2026-06-19',
    graceDays: 0,
    offlineTransactionLimit: 5,
    transactionLimitPerUser: 1,
  });

  await act(async () => {
    await expect(
      result.current.switchAccount(getAgentAccountId(user)),
    ).rejects.toThrow(SessionEndedError);
  });
  expect(result.current.sessionNotice).toMatchObject({ reason: 'revoked' });
});

test('locks the PIN after repeated incorrect attempts', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await expect(result.current.unlockWithPin('000000')).resolves.toBe(false);
  }

  await expect(result.current.unlockWithPin('000000')).rejects.toThrow(
    'Too many incorrect PIN attempts. Try again later.',
  );
  expect(result.current.authStatus).toBe('locked');
});

test('requires PIN setup for a migrated legacy session', async () => {
  const legacyUser = {
    agentCode: 1,
    agentName: 'Agent',
    bankCode: 'BANK',
    bankName: 'Pigmy Bank',
    token: 'legacy-token',
    phoneNumber: '9876543210',
  };
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(key === 'userInfo' ? JSON.stringify(legacyUser) : null),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() =>
    expect(result.current.authStatus).toBe('pinSetupRequired'),
  );
  expect(result.current.user?.accessToken).toBe('legacy-token');
  // Boot now re-verifies even before a PIN is set (closing the gap where a
  // revoked agent could otherwise reach pinSetupRequired unchecked), which
  // also means the profile fields it refreshes are populated from that
  // check's response immediately, rather than staying at their migration
  // defaults until the next unlock.
  expect(mockedAuthenticateAgent).toHaveBeenCalledWith('9876543210', null);
  expect(result.current.user?.limitAmount).toBe(50000);
});

test('a fresh API login is unlocked when the device already has a PIN', async () => {
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(key === 'appPin' ? '123456' : null),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('unauthenticated'));
  await act(async () => result.current.login(user));
  expect(result.current.authStatus).toBe('unlocked');
});

test('locks onto the fallback account when the active agent is revoked', async () => {
  const values = new Map<string, string>();
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(values.get(key) ?? null),
  );
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(
    (key: string, value: string) => {
      values.set(key, value);
      return Promise.resolve();
    },
  );
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation((key: string) => {
    values.delete(key);
    return Promise.resolve();
  });

  const fallback = {
    ...user,
    agentCode: 2,
    agentName: 'Fallback',
    phoneNumber: '9876543211',
    accessToken: 'fallback-access',
    refreshToken: 'fallback-refresh',
  };
  const active = {
    ...user,
    agentCode: 3,
    agentName: 'Active',
    phoneNumber: '9876543212',
    accessToken: 'active-access',
    refreshToken: 'active-refresh',
  };
  await saveAndActivateAccount(fallback);
  await saveAndActivateAccount(active);
  values.set('appPin', '123456');
  mockedAuthenticateAgent.mockResolvedValue({
    limitAmount: 50000,
    isAgentRevoked: true,
    lastDepositDate: '2026-06-19',
    graceDays: 0,
    offlineTransactionLimit: 5,
    transactionLimitPerUser: 1,
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });

  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  expect(result.current.user?.agentName).toBe('Fallback');
  expect(result.current.user?.agentCode).toBe(2);
  expect(result.current.sessionNotice).toMatchObject({
    expiredAgentName: 'Active',
    replacementAgentName: 'Fallback',
    reason: 'revoked',
  });
});

test('locks only after a real absence, not a transient background', async () => {
  const listeners = new Set<(state: string) => void>();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      const typedListener = listener as (state: string) => void;
      listeners.add(typedListener);
      return {
        remove: () => {
          listeners.delete(typedListener);
        },
      };
    });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });

  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  await act(async () => {
    await result.current.unlockWithPin('123456');
  });
  expect(result.current.authStatus).toBe('unlocked');

  await act(async () => {
    listeners.forEach((listener) => listener('inactive'));
  });
  expect(result.current.authStatus).toBe('unlocked');

  // A transient background/foreground (e.g. a Bluetooth/permission system
  // dialog) within the grace window must NOT re-lock the app.
  const nowSpy = jest.spyOn(Date, 'now');
  nowSpy.mockReturnValue(1_000);
  await act(async () => {
    listeners.forEach((listener) => listener('background'));
  });
  expect(result.current.authStatus).toBe('unlocked');

  nowSpy.mockReturnValue(1_500);
  await act(async () => {
    listeners.forEach((listener) => listener('active'));
  });
  expect(result.current.authStatus).toBe('unlocked');

  // A real absence longer than the grace window re-locks on return.
  nowSpy.mockReturnValue(10_000);
  await act(async () => {
    listeners.forEach((listener) => listener('background'));
  });
  expect(result.current.authStatus).toBe('unlocked');

  nowSpy.mockReturnValue(20_000);
  await act(async () => {
    listeners.forEach((listener) => listener('active'));
  });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  nowSpy.mockRestore();
  subscription.mockRestore();
});

test('re-verifying from the lock screen never passes through the loading state', async () => {
  const listeners = new Set<(state: string) => void>();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      const typedListener = listener as (state: string) => void;
      listeners.add(typedListener);
      return {
        remove: () => {
          listeners.delete(typedListener);
        },
      };
    });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });

  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  const statusesSeen: string[] = [result.current.authStatus];
  const nowSpy = jest.spyOn(Date, 'now');

  // Even a real absence (past the grace window) while already on the lock
  // screen must re-verify in place — `authStatus` must stay 'locked'
  // throughout, never bouncing through 'loading' (which would unmount the
  // mounted PIN screen and any digits the agent had already typed).
  nowSpy.mockReturnValue(1_000);
  await act(async () => {
    listeners.forEach((listener) => listener('background'));
  });
  statusesSeen.push(result.current.authStatus);

  nowSpy.mockReturnValue(60_000);
  await act(async () => {
    listeners.forEach((listener) => listener('active'));
  });
  statusesSeen.push(result.current.authStatus);

  await waitFor(() => expect(mockedAuthenticateAgent).toHaveBeenCalledTimes(2));
  expect(result.current.authStatus).toBe('locked');
  expect(statusesSeen.every((status) => status === 'locked')).toBe(true);

  nowSpy.mockRestore();
  subscription.mockRestore();
});

test('a trusted handoff (camera/library) never re-locks regardless of duration', async () => {
  const listeners = new Set<(state: string) => void>();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      const typedListener = listener as (state: string) => void;
      listeners.add(typedListener);
      return {
        remove: () => {
          listeners.delete(typedListener);
        },
      };
    });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });

  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  await act(async () => {
    await result.current.unlockWithPin('123456');
  });
  expect(result.current.authStatus).toBe('unlocked');

  const nowSpy = jest.spyOn(Date, 'now');

  // Simulate opening the camera: begin the handoff, background, let an
  // unbounded amount of time pass (far past AUTO_LOCK_GRACE_MS), then return
  // to active and only end the handoff afterwards — exactly the order
  // PhotoSourceDialog uses around launchCameraAsync.
  act(() => {
    result.current.beginTrustedHandoff();
  });

  nowSpy.mockReturnValue(1_000);
  await act(async () => {
    listeners.forEach((listener) => listener('background'));
  });
  expect(result.current.authStatus).toBe('unlocked');

  nowSpy.mockReturnValue(120_000);
  await act(async () => {
    listeners.forEach((listener) => listener('active'));
  });
  expect(result.current.authStatus).toBe('unlocked');

  act(() => {
    result.current.endTrustedHandoff();
  });
  expect(result.current.authStatus).toBe('unlocked');

  // A real background AFTER the handoff ends still locks normally — the
  // suppression must not leak past the handoff it was meant to cover.
  nowSpy.mockReturnValue(130_000);
  await act(async () => {
    listeners.forEach((listener) => listener('background'));
  });
  nowSpy.mockReturnValue(140_000);
  await act(async () => {
    listeners.forEach((listener) => listener('active'));
  });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));

  nowSpy.mockRestore();
  subscription.mockRestore();
});

test.each([
  ['answered within two minutes', 60_000, 'unlocked'],
  ['left open longer than that', 180_000, 'locked'],
])('a permission dialog %s', async (_name, awayMs, expected) => {
  const listeners = new Set<(state: string) => void>();
  const subscription = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, listener) => {
      const typedListener = listener as (state: string) => void;
      listeners.add(typedListener);
      return { remove: () => { listeners.delete(typedListener); } };
    });
  (SecureStore.getItemAsync as jest.Mock).mockImplementation((key: string) =>
    Promise.resolve(
      key === 'userInfo' ? JSON.stringify(user) : key === 'appPin' ? '123456' : null,
    ),
  );
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AuthProvider>{children}</AuthProvider>
  );
  const { result } = renderHook(() => useAuth(), { wrapper });
  await waitFor(() => expect(result.current.authStatus).toBe('locked'));
  await act(async () => {
    await result.current.unlockWithPin('123456');
  });

  const nowSpy = jest.spyOn(Date, 'now');
  let answer!: () => void;
  const dialog = withSystemDialog(() => new Promise<void>((resolve) => { answer = resolve; }));

  nowSpy.mockReturnValue(1_000);
  await act(async () => {
    listeners.forEach((listener) => listener('background'));
  });
  nowSpy.mockReturnValue(1_000 + awayMs);
  // Android can resolve the request before the app reports being active again.
  answer();
  await dialog;
  await act(async () => {
    listeners.forEach((listener) => listener('active'));
  });
  await waitFor(() => expect(result.current.authStatus).toBe(expected));

  nowSpy.mockRestore();
  subscription.mockRestore();
});
