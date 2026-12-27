/**
 * Sends a deposit receipt to the customer by SMS or WhatsApp. Shared by the
 * post-deposit success screen and the dashboard's recent transactions, so both
 * send the same message and protect the hand-off to the other app the same way.
 */
import { useAuth } from '@/providers/AuthProvider';
import type { ReceiptData } from '@/utils/ReceiptPrinter';
import { generateReceiptPdf } from '@/utils/receiptPdf';
import { showSnackbar } from '@/utils/snackbar';
import {
  getReceiptSharingUnavailableMessage,
  getWhatsAppReceiptErrorMessage,
  hasUsablePhoneNumber,
  isShareCancellationError,
  shareReceiptToWhatsApp,
} from '@/utils/whatsappReceipt';
import * as SMS from 'expo-sms';
import { useCallback, useRef, useState } from 'react';

interface ReceiptMessage {
  phone: string;
  customerName: string;
  amount: string;
  scheme: string;
}

export interface SmsReceipt extends ReceiptMessage {
  date: string;
  accountNumber: string;
  // Left out of the message when unknown, so a customer is never told a wrong one.
  totalBalance: number | null;
}

export interface WhatsAppReceipt extends ReceiptMessage {
  receiptData: ReceiptData;
}

function formatIndianCurrency(value: number) {
  return `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function useReceiptSharing() {
  const { user, beginTrustedHandoff, endTrustedHandoff } = useAuth();
  const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
  const whatsAppShareInProgress = useRef(false);

  const sendSms = useCallback(
    async ({
      phone,
      customerName,
      amount,
      scheme,
      date,
      accountNumber,
      totalBalance,
    }: SmsReceipt) => {
      if (!hasUsablePhoneNumber(phone)) return;

      // Strip formatting (spaces/dashes/parens) before handing the number to the
      // native SMS composer — a punctuated string like "091-234 567890" is
      // "usable" per hasUsablePhoneNumber but can fail to route correctly on some
      // devices/carriers. Deliberately NOT reusing normalizeWhatsAppNumber's full
      // reformatting here: it prepends a country code, which would change the
      // digit count of an already-well-formed domestic number and risks breaking
      // SMS sends that work fine today — only the punctuation is the problem.
      const digitsOnlyNumber = phone.replace(/\D/g, '');
      if (!digitsOnlyNumber) return;

      const balance =
        totalBalance === null
          ? ''
          : ` Total Balance: ${formatIndianCurrency(totalBalance)}.`;

      // Handing off to the native SMS composer backgrounds the app for an
      // unbounded amount of time — suppress the PIN auto-lock for the round
      // trip, same as the camera/photo flow, or returning could bounce the
      // agent to the lock screen and lose their place.
      beginTrustedHandoff();
      try {
        const isAvailable = await SMS.isAvailableAsync();
        if (isAvailable) {
          await SMS.sendSMSAsync(
            [digitsOnlyNumber],
            `Dear ${customerName}, ${amount} has been collected successfully towards ${scheme} on ${date}. Account No: ${accountNumber}.${balance} Thank you for banking with ${user?.bankName ?? 'us'}.`,
          );
        } else {
          showSnackbar('SMS is not available on this device.', { type: 'error' });
        }
      } catch {
        showSnackbar('Unable to open the SMS composer.', { type: 'error' });
      } finally {
        endTrustedHandoff();
      }
    },
    [beginTrustedHandoff, endTrustedHandoff, user?.bankName],
  );

  const sendWhatsApp = useCallback(
    async ({
      phone,
      customerName,
      amount,
      scheme,
      receiptData,
    }: WhatsAppReceipt) => {
      if (!hasUsablePhoneNumber(phone) || whatsAppShareInProgress.current) return;

      const unavailableMessage = getReceiptSharingUnavailableMessage();
      if (unavailableMessage) {
        showSnackbar(unavailableMessage, { type: 'error' });
        return;
      }

      whatsAppShareInProgress.current = true;
      setIsSendingWhatsApp(true);
      // Sharing to WhatsApp backgrounds the app for an unbounded amount of
      // time — suppress the PIN auto-lock for the round trip, as above.
      beginTrustedHandoff();
      try {
        const document = await generateReceiptPdf(receiptData);
        await shareReceiptToWhatsApp({
          pdfUri: document.uri,
          phone,
          filename: document.filename,
          message: `Receipt for ${customerName}'s ${scheme} deposit of ${amount}.`,
        });
      } catch (error) {
        if (isShareCancellationError(error)) return;
        showSnackbar(getWhatsAppReceiptErrorMessage(error), { type: 'error' });
      } finally {
        whatsAppShareInProgress.current = false;
        setIsSendingWhatsApp(false);
        endTrustedHandoff();
      }
    },
    [beginTrustedHandoff, endTrustedHandoff],
  );

  return { sendSms, sendWhatsApp, isSendingWhatsApp };
}
