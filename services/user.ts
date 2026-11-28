/**
 * Core customer/transaction API calls: fetching the agent's customer list
 * (tolerant of malformed individual records), collection summary, and
 * today's server-side transactions (used to detect admin-voided deposits),
 * and posting a queued deposit through the right `services/banks/` adapter.
 */
import {
  collectionSummarySchema,
  Customer,
  customerSchema,
  serverTransactionListSchema,
  ServerTransaction,
  SyncableTransactionPayload,
} from "@/types/user";
import { API_ENDPOINTS } from "@/utils/constants";
import { showSnackbar } from "@/utils/snackbar";
import { api } from "./axios";
import { getBankAdapter } from "./banks/registry";

export const fetchCustomers = async ({
  agentCode,
  bankCode,
}: {
  agentCode: number;
  bankCode: string;
}): Promise<Customer[]> => {
  const response = await api.get(API_ENDPOINTS.FETCH_CUSTOMERS, {
    params: {
      agentCode,
      bankCode,
    },
  });

  // Parse per-record so a single malformed customer from the backend cannot
  // blank the entire customer list. Keep the valid rows, drop and count the bad
  // ones.
  const raw = Array.isArray(response.data) ? response.data : [];
  const customers: Customer[] = [];
  let skipped = 0;
  for (const item of raw) {
    const parsed = customerSchema.safeParse(item);
    if (parsed.success) {
      customers.push(parsed.data);
    } else {
      skipped += 1;
    }
  }

  if (skipped > 0) {
    console.warn(
      `Skipped ${skipped} malformed customer record(s) from the server.`,
    );
    // Silently dropping records left the agent with no way to know a customer
    // was missing from their list; surface a visible (if unobtrusive) signal.
    showSnackbar(
      `${skipped} customer record${skipped === 1 ? "" : "s"} could not be loaded.`,
      { type: "error" },
    );
  }

  return customers;
};

export const fetchCollections = async ({
  agentCode,
  bankCode,
  graceDays,
}: {
  agentCode: number;
  bankCode: string;
  graceDays: number;
}) => {
  const response = await api.get(API_ENDPOINTS.FETCH_COLLECTIONS, {
    params: { agentCode, bankCode, graceDays },
  });
  return collectionSummarySchema.parse(response.data);
};

export const fetchTodaysTransactions = async ({
  agentCode,
  bankCode,
}: {
  agentCode: number;
  bankCode: string;
}): Promise<ServerTransaction[]> => {
  const response = await api.get(API_ENDPOINTS.FETCH_TRANSACTIONS, {
    params: { agentCode, bankCode },
  });
  // Strict parse (throws on any invalid row) — unlike fetchCustomers, a
  // skipped "malformed" row here would look identical to a voided
  // transaction and get deleted locally, so any validation failure must
  // abort the whole reconciliation pass instead of silently dropping rows.
  return serverTransactionListSchema.parse(response.data);
};

export const createTransaction = async (
  payload: SyncableTransactionPayload,
) => {
  console.log("Creating transaction with payload:", payload);
  const adapter = getBankAdapter(payload);
  const response = await api.post(adapter.endpoint, adapter.toRequest(payload));
  return response.data;
};
