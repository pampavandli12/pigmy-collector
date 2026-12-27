/**
 * Deposit entry for one customer: enforces the collection-limit, grace-period,
 * offline-backlog, and per-customer daily-transaction-count gates, builds a
 * `DepositDraft` via the agent's bank adapter (`services/banks/registry.ts`),
 * and queues it through `actions.addTransaction` — all before any network
 * call (see the outbox model in AGENTS.md / README.md).
 */
import { TransactionForm } from "@/components/TransactionForm";
import { TransactionSuccess } from "@/components/TransactionSuccess";
import { useAuth } from "@/providers/AuthProvider";
import {
  getRegisteredBankAdapter,
  UNSUPPORTED_BANK_DEPOSIT_MESSAGE,
} from "@/services/banks/registry";
import { actions } from "@/store/actions";
import {
  collectedTransactions$,
  getCustomerTransactionCountToday,
  pendingOutboxCount$,
  unsyncedTransactions$,
} from "@/store/selectors";
import { store$ } from "@/store/store";
import {
  INVALID_DEPOSIT_MESSAGE,
  SCHEME_REQUIRED_MESSAGE,
  transactionPayloadSchema,
  UNABLE_TO_SAVE_DEPOSIT_MESSAGE,
} from "@/types/user";
import {
  COLLECTION_LIMIT_EXCEEDED_MESSAGE,
  evaluateCollectionLimit,
  resolveCollectedAmount,
} from "@/utils/collectionLimit";
import { getCustomerKey } from "@/utils/customerKey";
import { parseDepositAmount } from "@/utils/depositAmount";
import { getErrorMessage } from "@/utils/errors";
import {
  evaluateGracePeriod,
  GRACE_PERIOD_EXCEEDED_MESSAGE,
} from "@/utils/gracePeriod";
import {
  evaluateOfflineTransactionLimit,
  OFFLINE_TRANSACTION_LIMIT_EXCEEDED_MESSAGE,
} from "@/utils/offlineTransactionLimit";
import { showSnackbar } from "@/utils/snackbar";
import {
  evaluateTransactionLimitPerUser,
  TRANSACTION_LIMIT_PER_USER_EXCEEDED_MESSAGE,
} from "@/utils/transactionLimitPerUser";
import { useSelector } from "@legendapp/state/react";
import { useNetInfo } from "@react-native-community/netinfo";
import * as Crypto from "expo-crypto";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, View } from "react-native";
import { Button, Icon, IconButton, Text } from "react-native-paper";
import { SafeAreaView } from "react-native-safe-area-context";

interface TransactionSuccessSnapshot {
  amount: number;
  openingBalance: number;
  totalBalance: number;
}

function getDisplayDate() {
  return new Date().toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export default function UserDetail() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { user } = useAuth();
  const [transactionSuccess, setTransactionSuccess] =
    useState<TransactionSuccessSnapshot | null>(null);
  // Route params can be string | string[] | undefined (deep link, back-stack
  // restore). Coerce every field defensively so a missing param renders a safe
  // empty state instead of crashing (e.g. `customer.name.charAt(0)`).
  const firstParam = (value: string | string[] | undefined): string =>
    (Array.isArray(value) ? value[0] : value) ?? "";

  const account = firstParam(params.account);
  const accountNumber = account;
  const routeSchemeId = firstParam(params.schemeId);
  const storedCustomer = useSelector(
    store$.customers[getCustomerKey(accountNumber, routeSchemeId)],
  );
  const collectionSummary = useSelector(store$.collectionSummary);
  const allLocalTransactions = useSelector(collectedTransactions$);
  const unsyncedLocalTransactions = useSelector(unsyncedTransactions$);
  const collectedAmount = resolveCollectedAmount(
    collectionSummary,
    allLocalTransactions,
    unsyncedLocalTransactions,
    user?.lastDepositDate,
  );
  const pendingOutboxCount = useSelector(pendingOutboxCount$);
  const netInfo = useNetInfo();
  // Mirrors store/syncEngine.ts isOffline(); unknown connectivity counts as offline.
  const isOnline =
    netInfo.isConnected === true && netInfo.isInternetReachable !== false;

  // Parse customer data from params
  const customer = {
    id: firstParam(params.id),
    name: firstParam(params.name),
    agentCode: Number(firstParam(params.agentCode)),
    bankCode: firstParam(params.bankCode),
    balance:
      storedCustomer?.currentBalance ?? Number(firstParam(params.balance) || 0),
    account,
    mobilenumber: firstParam(params.mobilenumber),
    branchCode: firstParam(params.branchCode),
    vpncode: firstParam(params.vpncode),
  };

  const [amount, setAmount] = useState("");
  const [scheme, setScheme] = useState("");
  // The customer's own schemeId (from fetchCustomers) pre-fills and locks the
  // dropdown only when it matches one of the agent's available schemes;
  // otherwise the dropdown stays empty and freely editable as before.
  const presetScheme = useMemo(
    () =>
      user?.schemes?.find((item) => item.schemeId === storedCustomer?.schemeId),
    [user?.schemes, storedCustomer?.schemeId],
  );

  useEffect(() => {
    if (presetScheme) {
      setScheme(presetScheme.schemeId);
    }
  }, [presetScheme]);
  const [date] = useState(getDisplayDate);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const gracePeriod = evaluateGracePeriod(
    user?.lastDepositDate,
    user?.graceDays,
  );
  const collectionLimit = evaluateCollectionLimit(
    user?.limitAmount,
    collectedAmount,
  );
  const offlineLimit = evaluateOfflineTransactionLimit(
    user?.offlineTransactionLimit,
    pendingOutboxCount,
    0,
    isOnline,
  );
  const blockedMessage = !gracePeriod.allowed
    ? GRACE_PERIOD_EXCEEDED_MESSAGE
    : !collectionLimit.allowed
      ? COLLECTION_LIMIT_EXCEEDED_MESSAGE
      : !offlineLimit.allowed
        ? OFFLINE_TRANSACTION_LIMIT_EXCEEDED_MESSAGE
        : null;

  const handleConfirm = () => {
    if (submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);

    const release = () => {
      submittingRef.current = false;
      setIsSubmitting(false);
    };

    try {
      const currentGracePeriod = evaluateGracePeriod(
        user?.lastDepositDate,
        user?.graceDays,
      );

      if (!currentGracePeriod.allowed) {
        showSnackbar(GRACE_PERIOD_EXCEEDED_MESSAGE, {
          type: "error",
          duration: 6000,
        });
        release();
        return;
      }

      const numericAmount = parseDepositAmount(amount);
      if (numericAmount === null) {
        showSnackbar(INVALID_DEPOSIT_MESSAGE, { type: "error" });
        release();
        return;
      }
      const currentCollectionLimit = evaluateCollectionLimit(
        user?.limitAmount,
        collectedAmount,
        numericAmount,
      );

      if (!currentCollectionLimit.allowed) {
        showSnackbar(COLLECTION_LIMIT_EXCEEDED_MESSAGE, {
          type: "error",
          duration: 6000,
        });
        release();
        return;
      }
      const currentOfflineLimit = evaluateOfflineTransactionLimit(
        user?.offlineTransactionLimit,
        // Read the live count, not the render-time snapshot, so a deposit
        // queued (or a sync) since the last render is accounted for.
        pendingOutboxCount$.peek(),
        1,
        isOnline,
      );

      if (!currentOfflineLimit.allowed) {
        showSnackbar(OFFLINE_TRANSACTION_LIMIT_EXCEEDED_MESSAGE, {
          type: "error",
          duration: 6000,
        });
        release();
        return;
      }
      const currentTransactionLimitPerUser = evaluateTransactionLimitPerUser(
        user?.transactionLimitPerUser,
        // Read the live count, not a render-time snapshot, so a deposit
        // queued for this customer since the last render is accounted for.
        getCustomerTransactionCountToday(
          getCustomerKey(accountNumber, routeSchemeId),
        ),
        1,
      );

      if (!currentTransactionLimitPerUser.allowed) {
        showSnackbar(TRANSACTION_LIMIT_PER_USER_EXCEEDED_MESSAGE, {
          type: "error",
          duration: 6000,
        });
        release();
        return;
      }
      const selectedScheme = user?.schemes?.find(
        (item) => item.schemeId === String(scheme),
      );
      if (!selectedScheme) {
        showSnackbar(SCHEME_REQUIRED_MESSAGE, { type: "error" });
        release();
        return;
      }
      const adapter = getRegisteredBankAdapter(user?.bankType);
      if (!adapter) {
        showSnackbar(UNSUPPORTED_BANK_DEPOSIT_MESSAGE, { type: "error" });
        release();
        return;
      }
      const openingBalance = Number(customer.balance || 0);
      const payload = adapter.buildPayload({
        userId: Number(customer.id),
        agentCode: customer.agentCode,
        bankCode: customer.bankCode,
        collectedAmount: numericAmount,
        schemename: selectedScheme.schemeName,
        schemeId: selectedScheme.schemeId,
        collectiontype: "cash",
        customerName: customer.name,
        accountNumber: customer.account,
        transactionId: Crypto.randomUUID(),
        openingBalance,
        agentName: user?.agentName,
        branchCode: customer.branchCode || undefined,
        vpncode: customer.vpncode || undefined,
      });
      const parsedPayload = transactionPayloadSchema.safeParse(payload);
      if (!parsedPayload.success) {
        showSnackbar(UNABLE_TO_SAVE_DEPOSIT_MESSAGE, { type: "error" });
        release();
        return;
      }
      const saved = actions.addTransaction(parsedPayload.data, {
        customerKey: getCustomerKey(accountNumber, routeSchemeId),
        openingBalance,
      });
      if (!saved) {
        release();
        return;
      }
      setTransactionSuccess({
        amount: numericAmount,
        openingBalance,
        totalBalance: openingBalance + numericAmount,
      });
    } catch (error: unknown) {
      showSnackbar(getErrorMessage(error, UNABLE_TO_SAVE_DEPOSIT_MESSAGE), {
        type: "error",
      });
      release();
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View style={styles.header}>
          <IconButton
            icon="arrow-left"
            size={24}
            iconColor="#000"
            onPress={() => router.back()}
            style={styles.backButton}
          />
          <Text variant="headlineSmall" style={styles.headerTitle}>
            New Deposit
          </Text>
          <View style={styles.headerSpacer} />
        </View>
        {/* Transaction Form */}
        {/*
          A completed deposit takes priority over the "blocked" gate: the deposit
          that pushes today's total up to the limit is itself valid and its
          receipt/print/WhatsApp actions must still be shown. The blocked gate only
          prevents STARTING a new deposit when already over the limit / past grace.
        */}
        {transactionSuccess ? (
          <TransactionSuccess
            customerName={customer.name}
            customerId={customer.id}
            accountNumber={customer.account}
            schemeId={scheme}
            bankCode={customer.bankCode}
            customerAccountNumber={accountNumber}
            amount={`₹${transactionSuccess.amount}`}
            openingBalance={transactionSuccess.openingBalance}
            totalBalance={transactionSuccess.totalBalance}
            scheme={
              user?.schemes?.find((item) => item.schemeId === String(scheme))
                ?.schemeName ?? ""
            }
            date={date}
            mobilenumber={customer.mobilenumber}
            onDone={() => router.back()}
          />
        ) : blockedMessage ? (
          <View style={styles.blockedContainer}>
            <Icon source="alert-circle" size={56} color="#C62828" />
            <Text variant="titleMedium" style={styles.blockedMessage}>
              {blockedMessage}
            </Text>
            <Button mode="contained" onPress={() => router.back()}>
              Back to Users
            </Button>
          </View>
        ) : (
          <TransactionForm
            customer={customer}
            amount={amount}
            setAmount={setAmount}
            scheme={scheme}
            setScheme={setScheme}
            schemeLocked={Boolean(presetScheme)}
            date={date}
            handleConfirm={handleConfirm}
            isTransactionLoading={isSubmitting}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F5F5F5",
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingVertical: 8,
    backgroundColor: "#F5F5F5",
  },
  backButton: {
    margin: 0,
  },
  headerTitle: {
    fontWeight: "700",
    color: "#000",
    flex: 1,
    textAlign: "center",
  },
  headerSpacer: {
    width: 48,
  },
  blockedContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
  },
  blockedMessage: {
    color: "#C62828",
    textAlign: "center",
    marginTop: 16,
    marginBottom: 24,
  },
  content: {
    flex: 1,
    paddingHorizontal: 16,
  },
});
