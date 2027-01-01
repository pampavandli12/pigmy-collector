jest.mock('../contexts/PrinterContext', () => ({
  usePrinter: () => ({
    isConnected: true,
    connectedDevice: { name: 'Printer', address: 'AA', paired: true, connected: true },
    availableDevices: [],
    isScanning: false,
    scanForDevices: jest.fn(),
    pairPrinter: jest.fn(),
    connectToPrinter: jest.fn(),
    disconnectPrinter: jest.fn(),
    requestPermissions: jest.fn(),
    getDefaultPrinter: jest.fn(() => null),
    setDefaultPrinter: jest.fn(),
    connectToDefaultPrinter: jest.fn().mockResolvedValue(true),
  }),
}));
jest.mock('expo-sms', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(false),
  sendSMSAsync: jest.fn(),
}));
jest.mock('../utils/ReceiptPrinter', () => ({
  ReceiptPrinter: { printReceipt: jest.fn().mockResolvedValue(true) },
}));
jest.mock('../utils/receiptPdf', () => ({
  buildReceiptPdfDocument: jest.fn(() => ({ filename: 'receipt.pdf' })),
  generateReceiptPdf: jest.fn().mockResolvedValue({
    uri: 'file:///receipt.pdf',
    filename: 'receipt.pdf',
  }),
}));
jest.mock('../utils/whatsappReceipt', () => ({
  getReceiptSharingUnavailableMessage: jest.fn().mockReturnValue(null),
  getWhatsAppReceiptErrorMessage: jest
    .fn()
    .mockReturnValue('Unable to create or share the receipt on WhatsApp.'),
  hasUsablePhoneNumber: (phone: string) =>
    /^\d{10,15}$/.test(String(phone ?? '').replace(/\D/g, '')),
  isShareCancellationError: jest.fn().mockReturnValue(false),
  shareReceiptToWhatsApp: jest.fn().mockResolvedValue(undefined),
  WhatsAppUnavailableError: class WhatsAppUnavailableError extends Error {},
}));
jest.mock('../providers/AuthProvider', () => ({
  useAuth: () => ({
    user: {
      agentCode: 1,
      agentName: 'Agent',
      bankCode: 'BANK',
      bankName: 'Pigmy Bank',
      accessToken: 'token',
      phoneNumber: '9876543210',
      bankType: 'peocit',
      schemes: [{ schemeId: '38', schemeName: 'Pigmy Deposit' }],
    },
    beginTrustedHandoff: jest.fn(),
    endTrustedHandoff: jest.fn(),
  }),
}));

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Picker } from '@react-native-picker/picker';
import * as SMS from 'expo-sms';
import { useState } from 'react';
import { HelperText, IconButton, PaperProvider } from 'react-native-paper';
import { Linking, StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { AppSnackbar } from '../components/AppSnackbar';
import PrinterManager from '../components/PrinterManager';
import { TransactionForm } from '../components/TransactionForm';
import { TransactionSuccess } from '../components/TransactionSuccess';
import { ReceiptPrinter } from '../utils/ReceiptPrinter';
import { generateReceiptPdf } from '../utils/receiptPdf';
import { useSnackbarStore } from '../store/snackbarStore';
import { showSnackbar } from '../utils/snackbar';
import { shareReceiptToWhatsApp } from '../utils/whatsappReceipt';
import { getReceiptSharingUnavailableMessage } from '../utils/whatsappReceipt';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <PaperProvider>{children}</PaperProvider>
);

test('renders global snackbar messages', () => {
  showSnackbar('Visible failure', { type: 'error' });
  const screen = render(<AppSnackbar />, { wrapper });
  expect(screen.getByText('Visible failure')).toBeTruthy();
});

test('keeps transaction confirmation disabled until values match', () => {
  const screen = render(
    <TransactionForm
      customer={{ id: '1', name: 'Customer', agentCode: 2, bankCode: 'B', balance: 10, account: '3' }}
      amount='100'
      setAmount={jest.fn()}
      scheme='Pigmy Deposit'
      setScheme={jest.fn()}
      date='July 18, 2026'
      handleConfirm={jest.fn()}
      isTransactionLoading={false}
    />,
    { wrapper },
  );
  expect(
    screen.getByRole('button', { name: 'Confirm + Save' }).props
      .accessibilityState.disabled,
  ).toBe(true);
});

test('leaves the scheme picker editable when schemeLocked is omitted', () => {
  const screen = render(
    <TransactionForm
      customer={{ id: '1', name: 'Customer', agentCode: 2, bankCode: 'B', balance: 10, account: '3' }}
      amount='100'
      setAmount={jest.fn()}
      scheme=''
      setScheme={jest.fn()}
      date='July 18, 2026'
      handleConfirm={jest.fn()}
      isTransactionLoading={false}
    />,
    { wrapper },
  );
  expect(screen.getByTestId('scheme-picker-container').props.pointerEvents).toBe(
    'auto',
  );
});

test('disables the scheme picker when schemeLocked is true', () => {
  const screen = render(
    <TransactionForm
      customer={{ id: '1', name: 'Customer', agentCode: 2, bankCode: 'B', balance: 10, account: '3' }}
      amount='100'
      setAmount={jest.fn()}
      scheme='38'
      setScheme={jest.fn()}
      schemeLocked
      date='July 18, 2026'
      handleConfirm={jest.fn()}
      isTransactionLoading={false}
    />,
    { wrapper },
  );
  expect(screen.UNSAFE_getByType(Picker).props.selectedValue).toBe('38');
  expect(screen.getByTestId('scheme-picker-container').props.pointerEvents).toBe(
    'none',
  );
});

const QuickAmountForm = () => {
  const [amount, setAmount] = useState('');
  return (
    <TransactionForm
      customer={{ id: '1', name: 'Customer', agentCode: 2, bankCode: 'B', balance: 10, account: '3' }}
      amount={amount}
      setAmount={setAmount}
      scheme='Pigmy Deposit'
      setScheme={jest.fn()}
      date='July 18, 2026'
      handleConfirm={jest.fn()}
      isTransactionLoading={false}
    />
  );
};

test.each(['100', '200', '500'])(
  'quick amount %s fills both amount fields and enables confirmation',
  (quickAmount) => {
    const screen = render(<QuickAmountForm />, { wrapper });

    fireEvent.press(
      screen.getByRole('button', { name: `Select ₹${quickAmount}` }),
    );

    expect(screen.getByLabelText('Amount').props.value).toBe(quickAmount);
    expect(screen.getByLabelText('Reconfirm Amount').props.value).toBe(
      quickAmount,
    );
    expect(
      screen.getByRole('button', { name: 'Confirm + Save' }).props
        .accessibilityState.disabled,
    ).toBe(false);
  },
);

test('keeps confirm disabled for zero and accepts equivalent positive amounts', () => {
  const screen = render(<QuickAmountForm />, { wrapper });
  const confirm = () => screen.getByRole('button', { name: 'Confirm + Save' });
  const mismatchVisible = () =>
    screen
      .UNSAFE_getAllByType(HelperText)
      .every((helper) => helper.props.visible === true);

  fireEvent.changeText(screen.getByLabelText('Amount'), '100');
  expect(confirm().props.accessibilityState.disabled).toBe(true);
  expect(mismatchVisible()).toBe(false);

  fireEvent.changeText(screen.getByLabelText('Amount'), '0');
  fireEvent.changeText(screen.getByLabelText('Reconfirm Amount'), '0.00');
  expect(confirm().props.accessibilityState.disabled).toBe(true);

  fireEvent.changeText(screen.getByLabelText('Amount'), '100');
  fireEvent.changeText(screen.getByLabelText('Reconfirm Amount'), '100.0');
  expect(confirm().props.accessibilityState.disabled).toBe(false);
  expect(mismatchVisible()).toBe(false);

  fireEvent.changeText(screen.getByLabelText('Reconfirm Amount'), '50');
  expect(confirm().props.accessibilityState.disabled).toBe(true);
  expect(mismatchVisible()).toBe(true);
});

test('manual amount edits preserve mismatch validation', () => {
  const screen = render(<QuickAmountForm />, { wrapper });

  fireEvent.press(screen.getByRole('button', { name: 'Select ₹100' }));
  fireEvent.changeText(screen.getByLabelText('Amount'), '125');

  expect(screen.getByLabelText('Amount').props.value).toBe('125');
  expect(screen.getByLabelText('Reconfirm Amount').props.value).toBe('100');
  expect(
    screen.getByRole('button', { name: 'Confirm + Save' }).props
      .accessibilityState.disabled,
  ).toBe(true);
});

test('shows an SMS error through the snackbar', async () => {
  const screen = render(
    <>
      <TransactionSuccess
        customerName='Customer'
        mobilenumber='9123456780'
        openingBalance={100}
        totalBalance={200}
      />
      <AppSnackbar />
    </>,
    { wrapper },
  );
  fireEvent.press(screen.getByText('Send SMS'));
  await waitFor(() =>
    expect(
      screen.getByText('SMS is not available on this device.'),
    ).toBeTruthy(),
  );
});

test('opens SMS composer with bank name and post-transaction balance', async () => {
  const isAvailableAsync = SMS.isAvailableAsync as jest.Mock;
  const sendSMSAsync = SMS.sendSMSAsync as jest.Mock;
  sendSMSAsync.mockClear();
  isAvailableAsync.mockResolvedValueOnce(true);

  const screen = render(
    <TransactionSuccess
      customerName='Customer'
      customerId='2053'
      accountNumber='60001'
      amount='₹100'
      openingBalance={900}
      totalBalance={1000}
      scheme='Pigmy Deposit'
      date='July 24, 2026'
      mobilenumber='9123456780'
    />,
    { wrapper },
  );

  fireEvent.press(screen.getByText('Send SMS'));

  await waitFor(() => expect(sendSMSAsync).toHaveBeenCalledTimes(1));
  expect(sendSMSAsync).toHaveBeenCalledWith(
    ['9123456780'],
    expect.stringContaining('Pigmy Bank'),
  );
  const smsBody = sendSMSAsync.mock.calls[0][1];
  expect(smsBody).toContain('₹100');
  expect(smsBody).toContain('Total Balance: ₹1,000.00');
  expect(smsBody).toContain('Account No: 60001');
});

test('strips punctuation from the phone number before sending SMS', async () => {
  const isAvailableAsync = SMS.isAvailableAsync as jest.Mock;
  const sendSMSAsync = SMS.sendSMSAsync as jest.Mock;
  sendSMSAsync.mockClear();
  isAvailableAsync.mockResolvedValueOnce(true);

  const screen = render(
    <TransactionSuccess
      customerName='Customer'
      customerId='2053'
      accountNumber='60001'
      amount='₹100'
      openingBalance={900}
      totalBalance={1000}
      scheme='Pigmy Deposit'
      date='July 24, 2026'
      mobilenumber='9123-456 780'
    />,
    { wrapper },
  );

  fireEvent.press(screen.getByText('Send SMS'));

  await waitFor(() => expect(sendSMSAsync).toHaveBeenCalledTimes(1));
  expect(sendSMSAsync).toHaveBeenCalledWith(
    ['9123456780'],
    expect.any(String),
  );
});

test('prints bank and agent details without the customer phone number', async () => {
  const printReceipt = ReceiptPrinter.printReceipt as jest.Mock;
  printReceipt.mockClear();
  printReceipt.mockResolvedValueOnce(true);

  const screen = render(
    <TransactionSuccess
      customerName='Customer'
      customerId='2053'
      accountNumber='60001'
      amount='₹100'
      openingBalance={900}
      totalBalance={1000}
      mobilenumber='9123456780'
    />,
    { wrapper },
  );

  fireEvent.press(screen.getByText('Print Receipt'));

  await waitFor(() => expect(printReceipt).toHaveBeenCalledTimes(1));
  const receiptData = printReceipt.mock.calls[0][0];
  expect(receiptData).toEqual(
    expect.objectContaining({
      bankName: 'Pigmy Bank',
      collectorName: 'Agent',
      collectorPhone: '9876543210',
      customerName: 'Customer',
      accountNo: '60001',
      openingBalance: 900,
      receivedAmount: 100,
      totalBalance: 1000,
    }),
  );
  expect(JSON.stringify(receiptData)).not.toContain('9123456780');
});

test('shows a snackbar when receipt printing fails', async () => {
  const printReceipt = ReceiptPrinter.printReceipt as jest.Mock;
  printReceipt.mockClear();
  printReceipt.mockResolvedValueOnce(false);

  const screen = render(
    <>
      <TransactionSuccess openingBalance={100} totalBalance={200} />
      <AppSnackbar />
    </>,
    { wrapper },
  );

  fireEvent.press(screen.getByText('Print Receipt'));

  await waitFor(() =>
    expect(screen.getByText('Failed to print receipt.')).toBeTruthy(),
  );
});

test('keeps success actions and Done available in the responsive layout', () => {
  const screen = render(
    <TransactionSuccess openingBalance={100} totalBalance={200} />,
    { wrapper },
  );

  expect(screen.getByText('Send SMS')).toBeTruthy();
  expect(screen.getByText('Print Receipt')).toBeTruthy();
  expect(screen.getByText('Send to WhatsApp')).toBeTruthy();
  expect(screen.getByText('Done')).toBeTruthy();
});

test('disables SMS and WhatsApp when the customer has no valid phone number', () => {
  const screen = render(
    <TransactionSuccess
      mobilenumber=''
      openingBalance={100}
      totalBalance={200}
    />,
    { wrapper },
  );

  expect(
    screen.getByRole('button', { name: 'Send SMS' }).props.accessibilityState
      .disabled,
  ).toBe(true);
  expect(
    screen.getByRole('button', { name: 'Send to WhatsApp' }).props
      .accessibilityState.disabled,
  ).toBe(true);
});

test('generates and shares a PDF receipt through WhatsApp', async () => {
  const generate = generateReceiptPdf as jest.Mock;
  const share = shareReceiptToWhatsApp as jest.Mock;
  generate.mockClear();
  share.mockClear();

  const screen = render(
    <TransactionSuccess
      customerName='Customer'
      customerId='2053'
      accountNumber='60001'
      amount='₹100'
      openingBalance={900}
      totalBalance={1000}
      scheme='Pigmy Deposit'
      date='July 30, 2026'
      mobilenumber='9123456780'
    />,
    { wrapper },
  );

  fireEvent.press(screen.getByText('Send to WhatsApp'));

  await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  expect(generate.mock.calls[0][0]).toEqual(
    expect.objectContaining({
      accountNo: '60001',
      receivedAmount: 100,
      totalBalance: 1000,
    }),
  );
  expect(share).toHaveBeenCalledWith(
    expect.objectContaining({
      pdfUri: 'file:///receipt.pdf',
      phone: '9123456780',
      filename: 'receipt.pdf',
    }),
  );
});

test('coalesces rapid WhatsApp receipt taps into one share operation', async () => {
  const share = shareReceiptToWhatsApp as jest.Mock;
  let finishShare: (() => void) | undefined;
  share.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finishShare = resolve;
      }),
  );

  const screen = render(
    <TransactionSuccess
      customerName='Customer'
      accountNumber='60001'
      mobilenumber='9123456780'
      openingBalance={900}
      totalBalance={1000}
    />,
    { wrapper },
  );

  const button = screen.getByText('Send to WhatsApp');
  fireEvent.press(button);
  fireEvent.press(button);

  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  await act(async () => finishShare?.());
});

test('reports an outdated native build without importing receipt modules', async () => {
  const availability = getReceiptSharingUnavailableMessage as jest.Mock;
  const generate = generateReceiptPdf as jest.Mock;
  availability.mockReturnValueOnce('Receipt sharing requires the latest app build.');
  generate.mockClear();

  const screen = render(
    <>
      <TransactionSuccess
        mobilenumber='9123456780'
        openingBalance={100}
        totalBalance={200}
      />
      <AppSnackbar />
    </>,
    { wrapper },
  );

  fireEvent.press(screen.getByText('Send to WhatsApp'));

  await waitFor(() =>
    expect(
      screen.getByText('Receipt sharing requires the latest app build.'),
    ).toBeTruthy(),
  );
  expect(generate).not.toHaveBeenCalled();
});

const renderPrinterManager = () =>
  render(
    <SafeAreaInsetsContext.Provider value={{ top: 24, bottom: 48, left: 0, right: 0 }}>
      <PrinterManager />
    </SafeAreaInsetsContext.Provider>,
  );

test('renders printer connection state and actions', () => {
  const screen = renderPrinterManager();
  expect(screen.getByText('Connected & Ready')).toBeTruthy();
  expect(screen.getByText('Print Test Slip')).toBeTruthy();
});

test('keeps both printer setup footers above the system navigation bar', () => {
  const screen = renderPrinterManager();
  const footerPadding = () =>
    StyleSheet.flatten(screen.getByTestId('printer-footer').props.style).paddingBottom;

  expect(footerPadding()).toBe(64);
  // The header's back arrow returns from "ready" to the device list.
  act(() => screen.UNSAFE_getAllByType(IconButton)[0].props.onPress());
  expect(screen.getByText('Available Devices')).toBeTruthy();
  expect(footerPadding()).toBe(64);
});

const renderPhoneForm = (mobilenumber?: string) =>
  render(
    <TransactionForm
      customer={{ id: '1', name: 'Customer', agentCode: 2, bankCode: 'B', balance: 10, account: '3', mobilenumber }}
      amount=''
      setAmount={jest.fn()}
      scheme='38'
      setScheme={jest.fn()}
      date='July 18, 2026'
      handleConfirm={jest.fn()}
      isTransactionLoading={false}
    />,
    { wrapper },
  );

describe('customer phone number on the deposit card', () => {
  let openURL: jest.SpyInstance;

  beforeEach(() => {
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    useSnackbarStore.setState({ visible: false, message: '' });
  });

  afterEach(() => openURL.mockRestore());

  test('opens the dialer when the number is pressed', async () => {
    const screen = renderPhoneForm('+91 98765-43210');

    await act(async () => {
      fireEvent.press(screen.getByText('+91 98765-43210'));
    });

    expect(openURL).toHaveBeenCalledWith('tel:+919876543210');
    expect(useSnackbarStore.getState().visible).toBe(false);
  });

  test.each([undefined, ''])(
    'shows NA and asks the agent to contact the bank when the number is %p',
    async (mobilenumber) => {
      const screen = renderPhoneForm(mobilenumber);

      expect(screen.getByText('NA')).toBeTruthy();
      await act(async () => {
        fireEvent.press(
          screen.getByRole('button', { name: 'Phone number not available' }),
        );
      });

      expect(openURL).not.toHaveBeenCalled();
      expect(useSnackbarStore.getState().message).toBe(
        'Phone number is not available for this customer. Please contact the bank.',
      );
    },
  );

  test('reports when the dialer cannot be opened', async () => {
    openURL.mockRejectedValue(new Error('No dialer'));
    const screen = renderPhoneForm('9876543210');

    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', { name: 'Call 9876543210' }),
      );
    });

    expect(useSnackbarStore.getState().message).toBe(
      'Unable to open the phone dialer.',
    );
  });
});
