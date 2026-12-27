/**
 * The write-side API for `store$`: syncing the customer list from the
 * backend (folding in today's unsynced local balances so a pending deposit
 * isn't lost on refresh) and queueing a new deposit (`addTransaction`) —
 * validated, written to the outbox as `pending`, and reflected in the
 * customer's balance immediately, all before any network call.
 */
import { getAgentAccountId } from "@/services/authStorage";
import { isRegisteredBankType } from "@/services/banks/registry";
import { fetchCollections, fetchCustomers } from "@/services/user";
import { getActiveAgentId, store$ } from "./store";

import { Customer, OutboxItem, transactionPayloadSchema } from "@/types/user";
import { getCustomerKey, getDepositCustomerKey } from "@/utils/customerKey";
import { isToday } from "@/utils/isToday";
import { showSnackbar } from "@/utils/snackbar";
import { updateCustomerBalanceForToday } from "./customerBalance";
import { cleanupOutbox, processOutbox } from "./syncEngine";

function getTodaysUnsyncedTotalsByAccount() {
  const outbox = store$.outbox.peek();

  return Object.values(outbox).reduce(
    (acc, item) => {
      // A permanently-failed item (refused too often / unsupported bank) will
      // never sync; its optimistic balance addition has already been reverted
      // (store/syncEngine.ts) and must NOT be added back in here.
      if (
        !item ||
        item.status === "synced" ||
        (item.status === "failed" && item.permanent) ||
        !isToday(item.createdAt)
      ) {
        return acc;
      }

      const key = getDepositCustomerKey(item.payload, item.customerKey);

      acc[key] =
        Number(acc[key] || 0) +
        Number(item.payload.collectedAmount || 0);

      return acc;
    },
    {} as Record<string, number>,
  );
}

function mergeFetchedCustomersWithLocalBalances(customers: Customer[]) {
  const todaysUnsyncedTotals = getTodaysUnsyncedTotalsByAccount();

  return customers.reduce(
    (acc, customer) => {
      const key = getCustomerKey(customer.accountNumber, customer.schemeId);
      const fetchedBalance = Number(customer.currentBalance || 0);
      const unsyncedTotal = todaysUnsyncedTotals[key] || 0;

      acc[key] = {
        ...customer,
        currentBalance: fetchedBalance + unsyncedTotal,
      };

      return acc;
    },
    {} as Record<string, Customer>,
  );
}

export const actions = {
  async syncCustomers(agentCode: number, bankCode: string) {
    if (store$.isRefreshingCustomers.peek()) {
      return;
    }

    store$.isRefreshingCustomers.set(true);
    // A response that arrives after an agent switch belongs to the previous
    // agent; switching already reset the refresh flag for the new one.
    const agentId = getActiveAgentId();

    try {
      const customers = await fetchCustomers({
        agentCode,
        bankCode,
      });
      if (getActiveAgentId() !== agentId) return;
      const mapped = mergeFetchedCustomersWithLocalBalances(customers);

      store$.customers.set(mapped);

      store$.lastCustomerSync.set(Date.now());
    } catch (error) {
      console.warn("Failed to refresh customers:", error);
      showSnackbar("Unable to refresh customers. Showing offline data.", {
        type: "error",
      });
    } finally {
      if (getActiveAgentId() === agentId) {
        store$.isRefreshingCustomers.set(false);
      }
    }
  },

  addTransaction(
    payload: unknown,
    source: Pick<OutboxItem, "customerKey" | "openingBalance"> = {},
  ) {
    const parsed = transactionPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      return false;
    }
    const validPayload = parsed.data;

    if (!isRegisteredBankType(validPayload.bankType)) {
      return false;
    }

    if (
      getActiveAgentId() !== null &&
      getActiveAgentId() !==
        getAgentAccountId({
          agentCode: validPayload.agentCode,
          bankCode: validPayload.bankCode,
        })
    ) {
      showSnackbar("The active agent changed. Please reopen the customer.", {
        type: "error",
      });
      return false;
    }

    const existingTransaction =
      store$.outbox[validPayload.transactionId].peek();

    if (existingTransaction) {
      return false;
    }

    const createdAt = Date.now();

    const transaction: OutboxItem = {
      payload: validPayload,

      status: "pending",

      retryCount: 0,

      createdAt,

      ...source,
    };

    store$.outbox[validPayload.transactionId].set(transaction);
    updateCustomerBalanceForToday(validPayload, createdAt, source.customerKey);

    // Trigger immediate sync attempt
    processOutbox();
    // Remove only malformed persisted records; valid transactions are retained.
    cleanupOutbox();
    return true;
  },

  async syncCollectionSummary(agentCode: number, bankCode: string, graceDays: number) {
    if (store$.isRefreshingCollectionSummary.peek()) {
      return;
    }

    store$.isRefreshingCollectionSummary.set(true);
    const agentId = getActiveAgentId();
    // Taken before the request: counting a deposit twice for a moment is safer
    // than leaving it out of the limit.
    const fetchedAt = Date.now();

    try {
      const summary = await fetchCollections({ agentCode, bankCode, graceDays });
      if (getActiveAgentId() !== agentId) return;
      store$.collectionSummary.set({ ...summary, fetchedAt });
    } catch (error) {
      // Silent: offline/failed is the expected, common case for this background
      // prefetch, and the collection-limit check already falls back to the
      // local outbox when no summary is cached — a user-facing error here
      // would be noisy for a normal offline session.
      console.warn("Failed to refresh collection summary:", error);
    } finally {
      if (getActiveAgentId() === agentId) {
        store$.isRefreshingCollectionSummary.set(false);
      }
    }
  },

  retryFailedTransactions() {
    const outbox = store$.outbox.peek();

    Object.keys(outbox).forEach((txId) => {
      const item = outbox[txId];
      // Deposits that were given up on stay that way.
      if (item?.status === "failed" && !item.permanent) {
        store$.outbox[txId].assign({
          status: "pending",
          retryCount: 0,
          rejectionCount: 0,
          retryHeld: false,
          nextRetryAt: undefined,
          error: undefined,
        });
      }
    });

    // Also sends anything already waiting as `pending`.
    processOutbox();
  },
};
