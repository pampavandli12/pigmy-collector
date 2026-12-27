import { z } from "zod";

/**
 * Zod schemas and inferred types for customers and deposit transactions,
 * including the per-bank-type discriminated union (`transactionPayloadSchema`)
 * that `banksoft`/`peocit`/`sledger` payloads validate against, and the
 * looser `SyncableTransactionPayload` shape persisted in the outbox.
 */
export interface Customer {
  accountNumber: string;
  customerName: string;
  currentBalance: number;
  lastDepositDate: string;
  schemeId: string;

  agentCode: number;
  bankCode: string;
  // Nullable: a customer with no phone on file must not disqualify the whole
  // record from customerSchema (see services/user.ts's per-record parsing).
  mobilenumber: string | null;
  userId: number;
  // Only present for sledger-bankType agents; other banks' records omit it.
  branchCode?: string;
  // Only present for peocit-bankType agents; other banks' records omit it.
  vpncode?: string;
}

export interface SyncableTransactionPayload {
  transactionId: string;
  userId: number;
  agentCode: number;
  bankCode: string;
  collectedAmount: number;
  schemename: string;
  schemeId: string;
  collectiontype: string;
  customerName: string;
  accountNumber: string;
  bankType?: string;
  agentName?: string;
  finalAmount?: number;
  branchCode?: string;
  vpncode?: string;
}

export type SyncStatus = "pending" | "syncing" | "failed" | "synced";

export interface OutboxItem {
  payload: SyncableTransactionPayload;

  status: SyncStatus;

  retryCount: number;

  error?: string;

  createdAt: number;

  nextRetryAt?: number;

  retryHeld?: boolean;

  // True once the deposit is given up on: the server refused it too many times,
  // or it can never be sent (unsupported bank). A manual retry skips these.
  permanent?: boolean;

  // How many times the server received this deposit and refused it.
  rejectionCount?: number;

  // When the server accepted it. A server collection total fetched before then
  // does not include this deposit.
  syncedAt?: number;

  // True once the balance this transaction added at queue time has been
  // subtracted back out after a `permanent` failure. Guards
  // revertCustomerBalanceForFailedTransaction against double-reverting if a
  // permanent item is ever re-processed.
  balanceReverted?: boolean;

  // Local-only, never sent to the server. `customerKey` is the customer row the
  // deposit was collected from: the payload's schemeId is the one picked on the
  // form, which differs when the customer's own schemeId is blank or unknown.
  // `openingBalance` is that row's balance before this deposit, so a resent
  // receipt matches the original. Both are absent on older records.
  customerKey?: string;
  openingBalance?: number;
}

export const INVALID_DEPOSIT_MESSAGE = "Enter an amount greater than zero.";
export const UNABLE_TO_SAVE_DEPOSIT_MESSAGE = "Unable to save this deposit.";
export const SCHEME_REQUIRED_MESSAGE = "Select a scheme.";

export const customerSchema = z.object({
  // The server sends this as a string (e.g. "0101") that can have leading
  // zeros; coercing it to a number would silently strip them, so it's kept
  // as a string end-to-end (store, deposits, outbox, every bank adapter).
  accountNumber: z.string().min(1),
  customerName: z.string().min(1),
  currentBalance: z.number().finite(),
  lastDepositDate: z.string(),
  schemeId: z.string(),
  agentCode: z.number().int(),
  bankCode: z.string().min(1),
  // A customer with no phone on file legitimately has a missing/null value
  // here; requiring it would drop the entire record (see services/user.ts).
  // hasUsablePhoneNumber/normalizeWhatsAppNumber already gate SMS/WhatsApp use
  // at the point of use, so no format validation belongs here.
  mobilenumber: z.string().nullable(),
  userId: z.number().int(),
  branchCode: z.string().optional(),
  vpncode: z.string().optional(),
});

export const customerListSchema = z.array(customerSchema);

const transactionFields = {
  transactionId: z.string().min(1),
  userId: z.number().int(),
  agentCode: z.number().int(),
  bankCode: z.string().min(1),
  collectedAmount: z.number().finite().positive(),
  schemename: z.string().min(1),
  schemeId: z.string().min(1),
  collectiontype: z.string().min(1),
  customerName: z.string().min(1),
  accountNumber: z.string().min(1),
};

export const banksoftTransactionSchema = z
  .object({
    ...transactionFields,
    bankType: z.literal("banksoft"),
    agentName: z.string().min(1),
  })
  .strict();

export const peocitTransactionSchema = z
  .object({
    ...transactionFields,
    bankType: z.literal("peocit"),
    agentName: z.string().min(1),
    finalAmount: z.number().finite(),
    vpncode: z.string().min(1),
  })
  .strict();

export const sledgerTransactionSchema = z
  .object({
    ...transactionFields,
    bankType: z.literal("sledger"),
    agentName: z.string().min(1),
    branchCode: z.string().min(1),
  })
  .strict();

export const transactionPayloadSchema = z.discriminatedUnion("bankType", [
  banksoftTransactionSchema,
  peocitTransactionSchema,
  sledgerTransactionSchema,
]);

export type TransactionPayload = z.infer<typeof transactionPayloadSchema>;

export type LocalTransaction = TransactionPayload & {
  date: string;
};

export const collectionSummarySchema = z
  .object({
    totalTransactions: z.number().int().nonnegative(),
    totalAmountCollected: z.number().nonnegative(),
  });

export type CollectionSummary = z.infer<typeof collectionSummarySchema>;

// `trasactionId` is the backend's own (typo'd) field name; its value is the
// same client-generated transactionId sent with every deposit, so it's
// renamed on the way in rather than propagating the typo into app-level
// types.
const serverTransactionSchema = z
  .object({
    trasactionId: z.string().min(1),
    accountNumber: z.string().min(1),
    customerName: z.string().min(1),
    collectedAmount: z.number().finite(),
  })
  .transform(({ trasactionId, ...rest }) => ({
    transactionId: trasactionId,
    ...rest,
  }));

export const serverTransactionListSchema = z.array(serverTransactionSchema);

export type ServerTransaction = z.infer<typeof serverTransactionSchema>;
