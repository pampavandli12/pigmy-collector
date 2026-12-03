const mockAddTransaction = jest.fn();

jest.mock('../providers/AuthProvider', () => {
  // A real recent past date: under the cumulative-since-last-bank-deposit
  // model this is the summation lower bound, not just a grace-period
  // sentinel, so it must be close enough to "now" that the fixtures below
  // (createdAt: Date.now()) land on or after it, while staying within
  // graceDays so the unrelated grace-period check still passes. Computed
  // inline (not via an outer helper) because jest.mock factories can't
  // reference out-of-scope variables.
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const year = yesterday.getFullYear();
  const month = String(yesterday.getMonth() + 1).padStart(2, '0');
  const day = String(yesterday.getDate()).padStart(2, '0');

  return {
    useAuth: () => ({
      user: {
        lastDepositDate: `${year}-${month}-${day}`,
        graceDays: 3,
        limitAmount: 50000,
      },
    }),
  };
});
jest.mock('../store/actions', () => ({
  actions: { addTransaction: mockAddTransaction },
}));
jest.mock('../utils/snackbar', () => ({
  showSnackbar: jest.fn(),
}));
jest.mock('../components/TransactionForm', () => {
  const { Button, Text } = require('react-native-paper');
  return {
    TransactionForm: ({ handleConfirm }: { handleConfirm: () => void }) => (
      <>
        <Text>Deposit Details</Text>
        <Button onPress={handleConfirm}>Test Confirm</Button>
      </>
    ),
  };
});
jest.mock('../components/TransactionSuccess', () => ({
  TransactionSuccess: () => null,
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'transaction-id' }));

import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { PaperProvider } from 'react-native-paper';
import UserDetail from '../app/userDetail';
import { store$ } from '../store/store';
import { COLLECTION_LIMIT_EXCEEDED_MESSAGE } from '../utils/collectionLimit';
import { showSnackbar } from '../utils/snackbar';
import { INVALID_DEPOSIT_MESSAGE } from '../types/user';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <PaperProvider>{children}</PaperProvider>
);

beforeEach(() => {
  jest.clearAllMocks();
  store$.outbox.set({});
  store$.collectionSummary.set(null);
});

test('blocks the deposit form when the collection limit is already reached', () => {
  store$.outbox.set({
    'tx-1': {
      payload: {
        transactionId: 'tx-1',
        userId: 1,
        agentCode: 1,
        bankCode: 'B',
        collectedAmount: 50000,
        schemename: 'Pigmy Deposit',
        schemeId: '38',
        collectiontype: 'cash',
        customerName: 'Customer',
        accountNumber: '3',
      },
      status: 'synced',
      retryCount: 0,
      createdAt: Date.now(),
    },
  });

  const screen = render(<UserDetail />, { wrapper });

  expect(screen.getByText(COLLECTION_LIMIT_EXCEEDED_MESSAGE)).toBeTruthy();
  expect(screen.queryByText('Deposit Details')).toBeNull();
});

test('blocks confirmation when a new deposit would exceed the limit', () => {
  store$.outbox.set({
    'tx-1': {
      payload: {
        transactionId: 'tx-1',
        userId: 1,
        agentCode: 1,
        bankCode: 'B',
        collectedAmount: 49000,
        schemename: 'Pigmy Deposit',
        schemeId: '38',
        collectiontype: 'cash',
        customerName: 'Customer',
        accountNumber: '3',
      },
      status: 'synced',
      retryCount: 0,
      createdAt: Date.now(),
    },
  });

  const useStateSpy = jest.spyOn(React, 'useState');
  useStateSpy
    .mockImplementationOnce(() => [null, jest.fn()])
    .mockImplementationOnce(() => ['1001', jest.fn()])
    .mockImplementationOnce(() => ['Pigmy Deposit', jest.fn()])
    .mockImplementationOnce(() => ['January 1, 2026', jest.fn()])
    .mockImplementationOnce(() => [false, jest.fn()]);

  const screen = render(<UserDetail />, { wrapper });
  fireEvent.press(screen.getByText('Test Confirm'));

  expect(mockAddTransaction).not.toHaveBeenCalled();
  expect(showSnackbar).toHaveBeenCalledWith(
    COLLECTION_LIMIT_EXCEEDED_MESSAGE,
    { type: 'error', duration: 6000 },
  );

  useStateSpy.mockRestore();
});

test('refuses a zero deposit before it can be queued', () => {
  const useStateSpy = jest.spyOn(React, 'useState');
  useStateSpy
    .mockImplementationOnce(() => [null, jest.fn()])
    .mockImplementationOnce(() => ['0', jest.fn()])
    .mockImplementationOnce(() => ['38', jest.fn()])
    .mockImplementationOnce(() => ['January 1, 2026', jest.fn()])
    .mockImplementationOnce(() => [false, jest.fn()]);

  const screen = render(<UserDetail />, { wrapper });
  fireEvent.press(screen.getByText('Test Confirm'));

  expect(mockAddTransaction).not.toHaveBeenCalled();
  expect(showSnackbar).toHaveBeenCalledWith(INVALID_DEPOSIT_MESSAGE, {
    type: 'error',
  });

  useStateSpy.mockRestore();
});

test('does not block the deposit form when the full limit was collected before the last bank deposit', () => {
  const beforeLastDeposit = new Date();
  beforeLastDeposit.setDate(beforeLastDeposit.getDate() - 10);

  store$.outbox.set({
    'tx-old': {
      payload: {
        transactionId: 'tx-old',
        userId: 1,
        agentCode: 1,
        bankCode: 'B',
        collectedAmount: 50000,
        schemename: 'Pigmy Deposit',
        schemeId: '38',
        collectiontype: 'cash',
        customerName: 'Customer',
        accountNumber: '3',
      },
      status: 'synced',
      retryCount: 0,
      createdAt: beforeLastDeposit.getTime(),
    },
  });

  const screen = render(<UserDetail />, { wrapper });

  expect(screen.queryByText(COLLECTION_LIMIT_EXCEEDED_MESSAGE)).toBeNull();
  expect(screen.getByText('Deposit Details')).toBeTruthy();
});

test('accumulates collections across multiple days since the last bank deposit', () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  store$.outbox.set({
    'tx-yesterday': {
      payload: {
        transactionId: 'tx-yesterday',
        userId: 1,
        agentCode: 1,
        bankCode: 'B',
        collectedAmount: 30000,
        schemename: 'Pigmy Deposit',
        schemeId: '38',
        collectiontype: 'cash',
        customerName: 'Customer',
        accountNumber: '3',
      },
      status: 'synced',
      retryCount: 0,
      createdAt: yesterday.getTime(),
    },
    'tx-today': {
      payload: {
        transactionId: 'tx-today',
        userId: 1,
        agentCode: 1,
        bankCode: 'B',
        collectedAmount: 20000,
        schemename: 'Pigmy Deposit',
        schemeId: '38',
        collectiontype: 'cash',
        customerName: 'Customer',
        accountNumber: '3',
      },
      status: 'synced',
      retryCount: 0,
      createdAt: Date.now(),
    },
  });

  const screen = render(<UserDetail />, { wrapper });

  expect(screen.getByText(COLLECTION_LIMIT_EXCEEDED_MESSAGE)).toBeTruthy();
});

test('blocks the deposit form when a cached server summary alone reaches the limit', () => {
  store$.collectionSummary.set({ totalTransactions: 1, totalAmountCollected: 50000 });

  const screen = render(<UserDetail />, { wrapper });

  expect(screen.getByText(COLLECTION_LIMIT_EXCEEDED_MESSAGE)).toBeTruthy();
});

test('adds an unsynced local deposit on top of a cached server summary', () => {
  store$.collectionSummary.set({ totalTransactions: 1, totalAmountCollected: 49000 });
  store$.outbox.set({
    'tx-unsynced': {
      payload: {
        transactionId: 'tx-unsynced',
        userId: 1,
        agentCode: 1,
        bankCode: 'B',
        collectedAmount: 2000,
        schemename: 'Pigmy Deposit',
        schemeId: '38',
        collectiontype: 'cash',
        customerName: 'Customer',
        accountNumber: '3',
      },
      status: 'pending',
      retryCount: 0,
      createdAt: Date.now(),
    },
  });

  const screen = render(<UserDetail />, { wrapper });

  expect(screen.getByText(COLLECTION_LIMIT_EXCEEDED_MESSAGE)).toBeTruthy();
});
