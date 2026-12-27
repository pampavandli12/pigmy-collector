let mockPrinterConnected = true;
const mockBeginTrustedHandoff = jest.fn();
const mockEndTrustedHandoff = jest.fn();

jest.mock('../providers/AuthProvider', () => {
  const user = { agentCode: 2, bankCode: 'B', bankName: 'Test Bank', agentName: 'Agent', phoneNumber: '9000000000', graceDays: 3 };
  return {
    useAuth: () => ({
      user,
      beginTrustedHandoff: mockBeginTrustedHandoff,
      endTrustedHandoff: mockEndTrustedHandoff,
    }),
  };
});
jest.mock('../contexts/PrinterContext', () => ({
  usePrinter: () => ({ isConnected: mockPrinterConnected }),
}));
jest.mock('../components/AgentAccountSwitcher', () => ({ AgentAccountSwitcher: () => null }));
jest.mock('../store/actions', () => ({ actions: { retryFailedTransactions: jest.fn() } }));
jest.mock('../services/user', () => ({
  fetchCollections: jest.fn().mockResolvedValue({ totalTransactions: 0, totalAmountCollected: 0 }),
}));
jest.mock('../store/transactionReconciliation', () => ({ reconcileVoidedTransactions: jest.fn() }));
jest.mock('expo-sms', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  sendSMSAsync: jest.fn().mockResolvedValue({ result: 'sent' }),
}));
jest.mock('../utils/receiptPdf', () => ({
  generateReceiptPdf: jest.fn().mockResolvedValue({ uri: 'file://receipt.pdf', filename: 'receipt.pdf' }),
}));
jest.mock('../utils/whatsappReceipt', () => ({
  ...jest.requireActual('../utils/whatsappReceipt'),
  getReceiptSharingUnavailableMessage: () => null,
  shareReceiptToWhatsApp: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/ReceiptPrinter', () => ({
  ReceiptPrinter: { printReceipt: jest.fn().mockResolvedValue(true) },
}));

import NetInfo from '@react-native-community/netinfo';
import { act, fireEvent, render } from '@testing-library/react-native';
import * as SMS from 'expo-sms';
import { PaperProvider } from 'react-native-paper';
import Dashboard from '../app/(tabs)/dashboard';
import { actions } from '../store/actions';
import { store$ } from '../store/store';
import { OutboxItem } from '../types/user';
import { ReceiptPrinter } from '../utils/ReceiptPrinter';
import { generateReceiptPdf } from '../utils/receiptPdf';
import { shareReceiptToWhatsApp } from '../utils/whatsappReceipt';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <PaperProvider>{children}</PaperProvider>
);

const customer = {
  accountNumber: '3', customerName: 'Customer', currentBalance: 900, lastDepositDate: '', schemeId: '', agentCode: 2, bankCode: 'B', mobilenumber: '98765 43210', userId: 1,
};

function queueDeposit(overrides: Partial<OutboxItem> = {}) {
  store$.outbox.tx.set({
    payload: { transactionId: 'tx', userId: 1, agentCode: 2, bankCode: 'B', collectedAmount: 100, schemename: 'Pigmy', schemeId: '38', collectiontype: 'cash', customerName: 'Customer', accountNumber: '3' },
    status: 'synced',
    retryCount: 0,
    createdAt: Date.now(),
    customerKey: '3:',
    openingBalance: 500,
    ...overrides,
  });
}

async function press(label: string) {
  const screen = render(<Dashboard />, { wrapper });
  await act(async () => {
    fireEvent.press(screen.queryByLabelText(label) ?? screen.getByText(label));
  });
  return screen;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPrinterConnected = true;
  store$.outbox.set({});
  store$.customers.set({ '3:': customer });
});

test('sends an SMS receipt with the balance as of that deposit', async () => {
  queueDeposit();
  await press('Send SMS receipt');

  expect(SMS.sendSMSAsync).toHaveBeenCalledWith(
    ['9876543210'],
    expect.stringContaining('Total Balance: ₹600.00. Thank you for banking with Test Bank.'),
  );
  expect(mockBeginTrustedHandoff).toHaveBeenCalledTimes(1);
  expect(mockEndTrustedHandoff).toHaveBeenCalledTimes(1);
});

test('shares and prints the same receipt, with the previous balance', async () => {
  queueDeposit();
  await press('Send WhatsApp receipt');
  await press('Print receipt');

  const receipt = expect.objectContaining({ openingBalance: 500, totalBalance: 600, accountNo: '3' });
  expect(generateReceiptPdf).toHaveBeenCalledWith(receipt);
  expect(ReceiptPrinter.printReceipt).toHaveBeenCalledWith(receipt);
  expect(shareReceiptToWhatsApp).toHaveBeenCalledWith(
    expect.objectContaining({ phone: '98765 43210', pdfUri: 'file://receipt.pdf' }),
  );
});

test('finds the customer and current balance for a deposit saved before customerKey existed', async () => {
  queueDeposit({ customerKey: undefined, openingBalance: undefined });
  await press('Send SMS receipt');

  expect(SMS.sendSMSAsync).toHaveBeenCalledWith(
    ['9876543210'],
    expect.stringContaining('Total Balance: ₹900.00.'),
  );
});

test('leaves the balance out when it is unknown', async () => {
  queueDeposit({ openingBalance: undefined });
  store$.customers.set({});
  await press('Print receipt');

  expect(ReceiptPrinter.printReceipt).toHaveBeenCalledWith(
    expect.objectContaining({ totalBalance: null }),
  );
});

test('allows sharing when the printer is disconnected', () => {
  mockPrinterConnected = false;
  queueDeposit();
  const screen = render(<Dashboard />, { wrapper });

  expect(screen.getByLabelText('Send SMS receipt')).toBeEnabled();
  expect(screen.getByLabelText('Send WhatsApp receipt')).toBeEnabled();
  expect(screen.getByLabelText('Print receipt')).toBeDisabled();
});

test.each([
  ['the customer has no phone number', () => { queueDeposit(); store$.customers.set({ '3:': { ...customer, mobilenumber: null } }); }],
  ['the server rejected the deposit', () => queueDeposit({ status: 'failed', permanent: true })],
])('disables sharing when %s', (_reason, arrange) => {
  arrange();
  const screen = render(<Dashboard />, { wrapper });

  expect(screen.getByLabelText('Send SMS receipt')).toBeDisabled();
  expect(screen.getByLabelText('Send WhatsApp receipt')).toBeDisabled();
});

const yesterday = () => Date.now() - 24 * 60 * 60 * 1000;

test('lists deposits from earlier days that have not synced, and retries them', async () => {
  (NetInfo.fetch as jest.Mock).mockResolvedValue({ isConnected: true });
  queueDeposit({ status: 'pending', createdAt: yesterday() });
  const screen = await press('Retry now');

  expect(screen.getByText('Not synced (1)')).toBeTruthy();
  expect(screen.getByText('Waiting to sync')).toBeTruthy();
  expect(actions.retryFailedTransactions).toHaveBeenCalledTimes(1);
});

test('shows why a deposit was rejected and offers no retry for it', () => {
  queueDeposit({ status: 'failed', permanent: true, error: 'status 400', createdAt: yesterday() });
  const screen = render(<Dashboard />, { wrapper });

  expect(screen.getByText('Rejected: status 400')).toBeTruthy();
  expect(screen.queryByText('Retry now')).toBeNull();
});

test.each(['synced', 'pending'] as const)('leaves out a %s deposit made today', (status) => {
  queueDeposit({ status });
  const screen = render(<Dashboard />, { wrapper });

  expect(screen.queryByText(/Not synced/)).toBeNull();
});
