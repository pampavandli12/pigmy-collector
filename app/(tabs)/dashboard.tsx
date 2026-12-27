/**
 * The Home tab: today's collection total/limit, synced-vs-pending status
 * counts, and a list of today's transactions (`todaysTransactions$`), backed
 * by both the live outbox and a `fetchCollections` summary call. Pull-to-
 * refresh also reconciles the outbox against the server's own list of
 * today's transactions, removing any locally-synced deposit an admin has
 * voided (`reconcileVoidedTransactions`).
 */
import { AgentAccountSwitcher } from "@/components/AgentAccountSwitcher";
import { CustomerAvatar } from "@/components/CustomerAvatar";
import { NotSyncedDeposits } from "@/components/NotSyncedDeposits";
import { usePrinter } from "@/contexts/PrinterContext";
import { useCustomerPhotosBatch } from "@/hooks/useCustomerPhoto";
import { useReceiptSharing } from "@/hooks/useReceiptSharing";
import { useAuth } from "@/providers/AuthProvider";
import { buildCustomerPhotoKey } from "@/services/customerPhoto";
import { fetchCollections } from "@/services/user";
import { getActiveAgentId, store$ } from "@/store/store";
import { todaysTransactions$, totalCustomerCount$ } from "@/store/selectors";
import { reconcileVoidedTransactions } from "@/store/transactionReconciliation";
import { CollectionSummary, SyncStatus } from "@/types/user";
import { buildReceiptData } from "@/utils/receiptBuilder";
import { ReceiptPrinter } from "@/utils/ReceiptPrinter";
import { getDepositCustomerKey } from "@/utils/customerKey";
import { showSnackbar } from "@/utils/snackbar";
import { hasUsablePhoneNumber } from "@/utils/whatsappReceipt";
import { useSelector } from "@legendapp/state/react";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { Card, Icon, IconButton, Text } from "react-native-paper";

const syncStatusPresentation: Record<
  SyncStatus,
  { label: string; icon: string; color: string; backgroundColor: string }
> = {
  synced: {
    label: "Synced",
    icon: "check-circle",
    color: "#2E7D32",
    backgroundColor: "#E8F5E9",
  },
  pending: {
    label: "Pending",
    icon: "clock-outline",
    color: "#9A6700",
    backgroundColor: "#FFF8E1",
  },
  syncing: {
    label: "Syncing",
    icon: "sync",
    color: "#1565C0",
    backgroundColor: "#E3F2FD",
  },
  failed: {
    label: "Failed",
    icon: "alert-circle",
    color: "#C62828",
    backgroundColor: "#FFEBEE",
  },
};

const emptySummary: CollectionSummary = {
  totalTransactions: 0,
  totalAmountCollected: 0,
};

function formatCollectionAmount(amount: number) {
  return amount.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
  });
}

export default function Dashboard() {
  const { user } = useAuth();
  const { isConnected } = usePrinter();
  const [refreshing, setRefreshing] = useState(false);
  const [fetchedSummary, setFetchedSummary] = useState<{
    agent: string;
    summary: CollectionSummary;
  } | null>(null);
  const [printingId, setPrintingId] = useState<string | null>(null);

  const [sharingId, setSharingId] = useState<string | null>(null);
  const { sendSms, sendWhatsApp } = useReceiptSharing();

  const transactions = useSelector(todaysTransactions$);
  const customers = useSelector(store$.customers);
  const totalCustomerCount = useSelector(totalCustomerCount$);
  const photosByKey = useCustomerPhotosBatch(
    transactions.map((transaction) => ({
      bankCode: transaction.bankCode,
      accountNumber: transaction.accountNumber,
    })),
  );

  // Depend on the agentCode/bankCode/graceDays primitives, not the `user`
  // object itself: AuthProvider hands out a brand-new `user` reference on
  // every token refresh (services/authRefresh.ts's proactive refresh), and
  // depending on `user` directly turned this into a refresh -> refetch ->
  // refresh infinite loop (useFocusEffect re-runs whenever its callback's
  // identity changes).
  const agentCode = user?.agentCode;
  const bankCode = user?.bankCode;
  const graceDays = user?.graceDays;
  const agentKey = `${bankCode}:${agentCode}`;
  const collectionSummary =
    fetchedSummary?.agent === agentKey ? fetchedSummary.summary : emptySummary;

  const loadCollectionSummary = useCallback(async () => {
    if (agentCode === undefined || !bankCode) {
      return;
    }

    const requestedBy = getActiveAgentId();
    try {
      const summary = await fetchCollections({
        agentCode,
        bankCode,
        graceDays: graceDays ?? 0,
      });
      if (getActiveAgentId() !== requestedBy) return;
      setFetchedSummary({ agent: `${bankCode}:${agentCode}`, summary });
    } catch {
      showSnackbar("Unable to refresh collection summary.", { type: "error" });
    }
  }, [agentCode, bankCode, graceDays]);

  useFocusEffect(
    useCallback(() => {
      void loadCollectionSummary();
    }, [loadCollectionSummary]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadCollectionSummary(),
        agentCode !== undefined && bankCode
          ? reconcileVoidedTransactions({ agentCode, bankCode })
          : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  }, [loadCollectionSummary, agentCode, bankCode]);

  const findCustomer = useCallback(
    (transaction: (typeof transactions)[number]) =>
      customers[
        getDepositCustomerKey(transaction, transaction.customerKey)
      ] ??
      // Older records have no customerKey, and their schemeId may not match.
      Object.values(customers).find(
        (customer) =>
          customer?.userId === transaction.userId &&
          customer.accountNumber === transaction.accountNumber,
      ),
    [customers],
  );

  // One receipt for printing and sharing. The balances are those at the time of
  // the deposit; older records only know the customer's current balance.
  const createReceiptData = useCallback(
    (transaction: (typeof transactions)[number]) => {
      const { openingBalance, collectedAmount } = transaction;
      const currentBalance = findCustomer(transaction)?.currentBalance;

      return buildReceiptData({
        amount: collectedAmount,
        customerId: String(transaction.userId),
        accountNumber: transaction.accountNumber,
        schemeId: transaction.schemeId,
        date: new Date(transaction.createdAt).toLocaleString(),
        scheme: transaction.schemename,
        customerName: transaction.customerName,
        openingBalance,
        totalBalance:
          openingBalance !== undefined
            ? openingBalance + collectedAmount
            : currentBalance !== undefined
              ? Number(currentBalance)
              : null,
        bankName: user?.bankName,
        collectorName: user?.agentName,
        collectorPhone: user?.phoneNumber,
      });
    },
    [findCustomer, user],
  );

  const handlePrintReceipt = useCallback(
    async (transaction: (typeof transactions)[number]) => {
      setPrintingId(transaction.transactionId);
      try {
        const success = await ReceiptPrinter.printReceipt(
          createReceiptData(transaction),
        );
        showSnackbar(
          success ? "Receipt printed successfully." : "Failed to print receipt.",
          { type: success ? "success" : "error" },
        );
      } finally {
        setPrintingId(null);
      }
    },
    [createReceiptData],
  );

  const handleSendSms = useCallback(
    (transaction: (typeof transactions)[number]) => {
      const receiptData = createReceiptData(transaction);

      return sendSms({
        phone: findCustomer(transaction)?.mobilenumber ?? "",
        customerName: transaction.customerName,
        amount: `₹${transaction.collectedAmount}`,
        scheme: transaction.schemename,
        date: new Date(transaction.createdAt).toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
        }),
        accountNumber: transaction.accountNumber,
        totalBalance:
          typeof receiptData.totalBalance === "number"
            ? receiptData.totalBalance
            : null,
      });
    },
    [createReceiptData, findCustomer, sendSms],
  );

  const handleSendWhatsApp = useCallback(
    async (transaction: (typeof transactions)[number]) => {
      setSharingId(transaction.transactionId);
      try {
        await sendWhatsApp({
          phone: findCustomer(transaction)?.mobilenumber ?? "",
          customerName: transaction.customerName,
          amount: `₹${transaction.collectedAmount}`,
          scheme: transaction.schemename,
          receiptData: createReceiptData(transaction),
        });
      } finally {
        setSharingId(null);
      }
    },
    [createReceiptData, findCustomer, sendWhatsApp],
  );

  return (
    <View style={styles.container}>
      <ScrollView
        style={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        <AgentAccountSwitcher />
        <Card style={styles.collectionCard}>
          <Card.Content>
            <View style={styles.collectionHeader}>
              <Icon source="wallet" size={24} color="#fff" />
              <Text variant="titleMedium" style={styles.collectionLabel}>
                Total Collection
              </Text>
            </View>
            <Text variant="displaySmall" style={styles.collectionAmount}>
              ₹{formatCollectionAmount(collectionSummary.totalAmountCollected)}
            </Text>
          </Card.Content>
        </Card>

        <View style={styles.statsRow}>
          <Card style={styles.statCard}>
            <Card.Content style={styles.statContent}>
              <View style={styles.transactionContent}>
                <Text variant="titleLarge" style={styles.statValue}>
                  {collectionSummary.totalTransactions}
                </Text>
                <Text variant="bodySmall" style={styles.statLabel}>
                  Total Transactions
                </Text>
              </View>

              <View style={styles.customerContent}>
                <Text variant="titleLarge" style={styles.statValue}>
                  {totalCustomerCount}
                </Text>
                <Text variant="bodySmall" style={styles.statLabel}>
                  Total Customers
                </Text>
              </View>
            </Card.Content>
          </Card>
        </View>

        <NotSyncedDeposits />

        <View style={styles.transactionsHeader}>
          <Text variant="titleLarge" style={styles.transactionsTitle}>
            Recent Transactions
          </Text>
        </View>

        <View style={styles.transactionsList}>
          {transactions.map((transaction) => {
            const status = syncStatusPresentation[transaction.status];
            // A rejected deposit never happened, so don't confirm it to the customer.
            const canShare =
              !(transaction.status === "failed" && transaction.permanent) &&
              hasUsablePhoneNumber(findCustomer(transaction)?.mobilenumber);

            return (
              <View
                key={transaction.transactionId}
                style={styles.transactionItem}
              >
                <CustomerAvatar
                  name={transaction.customerName}
                  size={48}
                  bankCode={transaction.bankCode}
                  accountNumber={transaction.accountNumber}
                  photoUri={
                    photosByKey[
                      buildCustomerPhotoKey({
                        bankCode: transaction.bankCode,
                        accountNumber: transaction.accountNumber,
                      })
                    ] ?? null
                  }
                  style={styles.transactionAvatar}
                />
                <View style={styles.transactionInfo}>
                  <Text variant="titleMedium" style={styles.transactionName}>
                    {transaction.customerName}
                  </Text>
                  <Text variant="bodySmall" style={styles.transactionDate}>
                    {new Date(transaction.createdAt).toLocaleDateString()}
                  </Text>
                </View>
                <View style={styles.transactionRight}>
                  <Text variant="titleMedium" style={styles.transactionAmount}>
                    +{transaction.collectedAmount.toFixed(2)}
                  </Text>
                  <Text variant="bodySmall" style={styles.collectionType}>
                    {transaction.collectiontype}
                  </Text>
                  <View
                    style={[
                      styles.syncBadge,
                      { backgroundColor: status.backgroundColor },
                    ]}
                    accessible
                    accessibilityLabel={`Sync status: ${status.label}`}
                  >
                    <Icon source={status.icon} size={14} color={status.color} />
                    <Text
                      variant="labelSmall"
                      style={[
                        styles.transactionStatus,
                        { color: status.color },
                      ]}
                    >
                      {status.label}
                    </Text>
                  </View>
                  <View style={styles.receiptActions}>
                    <IconButton
                      icon="message-outline"
                      iconColor="#007AFF"
                      size={20}
                      disabled={!canShare}
                      onPress={() => handleSendSms(transaction)}
                      style={styles.receiptButton}
                      accessibilityLabel="Send SMS receipt"
                    />
                    <IconButton
                      icon="whatsapp"
                      iconColor="#25D366"
                      size={20}
                      loading={sharingId === transaction.transactionId}
                      disabled={!canShare || sharingId !== null}
                      onPress={() => handleSendWhatsApp(transaction)}
                      style={styles.receiptButton}
                      accessibilityLabel="Send WhatsApp receipt"
                    />
                    <IconButton
                      icon="printer"
                      size={20}
                      disabled={!isConnected || printingId !== null}
                      onPress={() => handlePrintReceipt(transaction)}
                      style={styles.receiptButton}
                      accessibilityLabel="Print receipt"
                    />
                  </View>
                </View>
              </View>
            );
          })}
          {transactions.length === 0 && (
            <View style={{ alignItems: "center", marginTop: 32 }}>
              <Text variant="bodyMedium" style={{ color: "#666" }}>
                No transactions yet
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F5F5F5",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: "#F5F5F5",
  },
  headerTitle: {
    fontWeight: "700",
    color: "#000",
  },
  content: {
    flex: 1,
    paddingHorizontal: 16,
  },
  collectionCard: {
    backgroundColor: "#4A90E2",
    borderRadius: 16,
    marginTop: 16,
    marginBottom: 16,
    elevation: 2,
  },
  collectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  collectionLabel: {
    color: "#fff",
    marginLeft: 8,
    fontWeight: "500",
  },
  collectionAmount: {
    color: "#fff",
    fontWeight: "700",
    marginBottom: 12,
  },
  statsRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 16,
  },
  statCard: {
    flex: 1,
    backgroundColor: "#fff",
    borderRadius: 12,
    elevation: 1,
  },
  statContent: {
    alignItems: "center",
    justifyContent: "space-between",
    display: "flex",
    flexDirection: "row",
    gap: 8,
  },
  statIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#FFF3E0",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  statIconContainerGreen: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#E8F5E9",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 12,
  },
  statValue: {
    fontWeight: "700",
    color: "#000",
    marginBottom: 4,
  },
  statLabel: {
    color: "#666",
    fontSize: 14,
  },
  actionButtonsRow: {
    flexDirection: "row",
    gap: 16,
    marginBottom: 24,
  },
  actionButtonContent: {
    flexDirection: "row-reverse",
  },
  actionButtonLabel: {
    fontSize: 16,
    fontWeight: "600",
  },
  transactionsHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  transactionsTitle: {
    fontWeight: "700",
    color: "#000",
  },
  transactionsList: {
    gap: 12,
    marginBottom: 24,
  },
  transactionItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    padding: 16,
    borderRadius: 12,
    elevation: 1,
  },
  transactionAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    marginRight: 12,
  },
  transactionInfo: {
    flex: 1,
  },
  transactionName: {
    fontWeight: "600",
    color: "#000",
    marginBottom: 4,
  },
  transactionDate: {
    color: "#666",
  },
  transactionRight: {
    alignItems: "flex-end",
  },
  transactionAmount: {
    fontWeight: "700",
    color: "#4A90E2",
    marginBottom: 4,
  },
  transactionStatus: {
    fontWeight: "500",
    marginLeft: 4,
  },
  collectionType: {
    color: "#666",
    marginBottom: 4,
  },
  syncBadge: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  receiptActions: {
    flexDirection: "row",
    marginTop: 4,
  },
  receiptButton: {
    margin: 0,
  },
  transactionContent: {
    flex: 1,
    alignItems: "center",
    padding: 12,
    borderRadius: 8,
  },
  customerContent: {
    flex: 1,
    alignItems: "center",
    padding: 12,
    borderRadius: 8,
  },
});
