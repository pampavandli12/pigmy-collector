/**
 * Detects deposits that synced locally but were later voided by an admin
 * (server-side) and removes them from the outbox so they stop appearing in
 * today's transaction history. Only ever deletes a `synced`, same-day item,
 * and only after a successfully-fetched, successfully-validated server list
 * confirms its transactionId is absent — any fetch/parse failure aborts
 * without touching the outbox, to avoid false-positive deletions of real
 * transactions. Deliberately kept separate from `cleanupOutbox` in
 * `store/syncEngine.ts`, which only removes structurally malformed records
 * (always safe) and never confirmed-voided ones (depends on a network call
 * succeeding).
 */
import { fetchTodaysTransactions } from "@/services/user";
import type { OutboxItem } from "@/types/user";
import { isToday } from "@/utils/isToday";
import { showSnackbar } from "@/utils/snackbar";
import { getActiveAgentId, store$ } from "./store";
import { waitForOutboxIdle } from "./syncCoordinator";

function isVoided(item: OutboxItem, serverIds: Set<string>) {
  return (
    item.status === "synced" &&
    isToday(item.createdAt) &&
    !serverIds.has(item.payload.transactionId)
  );
}

export async function reconcileVoidedTransactions({
  agentCode,
  bankCode,
}: {
  agentCode: number;
  bankCode: string;
}) {
  const agentId = getActiveAgentId();
  await waitForOutboxIdle();

  let serverTransactions;
  try {
    serverTransactions = await fetchTodaysTransactions({ agentCode, bankCode });
  } catch (error) {
    console.warn("Failed to fetch today's transactions for void check:", error);
    showSnackbar("Unable to check for voided transactions.", { type: "error" });
    return;
  }

  // The outbox now belongs to another agent, whose deposits would all look voided.
  if (getActiveAgentId() !== agentId) return;

  const serverIds = new Set(serverTransactions.map((t) => t.transactionId));

  const outbox = store$.outbox.peek();
  const retained = Object.fromEntries(
    Object.entries(outbox).filter(([, item]) => !isVoided(item, serverIds)),
  ) as Record<string, OutboxItem>;

  if (Object.keys(retained).length !== Object.keys(outbox).length) {
    store$.outbox.set(retained);
  }
}
