/**
 * The deposit-entry form rendered by `app/userDetail.tsx`: customer summary,
 * amount input (validated live via `parseDepositAmount`), scheme picker, and
 * the confirm action. Pure presentation — submission/queueing logic lives in
 * the screen, not here.
 */
import { CustomerAvatar } from "@/components/CustomerAvatar";
import { useAuth } from "@/providers/AuthProvider";
import { parseDepositAmount } from "@/utils/depositAmount";
import { showSnackbar } from "@/utils/snackbar";
import { hasUsablePhoneNumber } from "@/utils/whatsappReceipt";
import { Picker } from "@react-native-picker/picker";
import { useMemo, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  Button,
  Card,
  HelperText,
  Icon,
  Text,
  TextInput,
} from "react-native-paper";
import { useSafeAreaInsets } from "react-native-safe-area-context";

interface TransactionFormProps {
  customer: {
    id: string;
    name: string;
    agentCode: number;
    bankCode: string;
    balance: number;
    account: string;
    mobilenumber?: string;
  };
  amount: string;
  setAmount: (value: string) => void;
  scheme: string;
  setScheme: (value: string) => void;
  schemeLocked?: boolean;
  date: string;
  handleConfirm: () => void;
  isTransactionLoading: boolean;
}

export const TransactionForm = ({
  customer,
  amount,
  setAmount,
  scheme,
  setScheme,
  schemeLocked = false,
  date,
  handleConfirm,
  isTransactionLoading,
}: TransactionFormProps) => {
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const [reconfirmAmount, setReconfirmAmount] = useState("");
  const schemeOptions = user?.schemes ?? [];
  const quickAmounts = ["100", "200", "500", "1000", "1500", "2000"];

  const selectQuickAmount = (value: string) => {
    setAmount(value);
    setReconfirmAmount(value);
  };

  const phoneNumber = hasUsablePhoneNumber(customer.mobilenumber)
    ? customer.mobilenumber
    : null;

  const callCustomer = async () => {
    if (!phoneNumber) {
      showSnackbar(
        "Phone number is not available for this customer. Please contact the bank.",
        { type: "info", duration: 6000 },
      );
      return;
    }

    try {
      // Keep only digits and a leading "+"; spaces or dashes don't belong in a tel: URL.
      await Linking.openURL(`tel:${phoneNumber.replace(/(?!^\+)\D/g, "")}`);
    } catch {
      showSnackbar("Unable to open the phone dialer.", { type: "error" });
    }
  };

  const parsedAmount = parseDepositAmount(amount);
  const parsedReconfirmAmount = parseDepositAmount(reconfirmAmount);
  const bothAmountsEntered =
    String(amount ?? "").trim() !== "" &&
    String(reconfirmAmount ?? "").trim() !== "";
  const amountMismatch = useMemo(() => {
    return bothAmountsEntered && parsedAmount !== parsedReconfirmAmount;
  }, [bothAmountsEntered, parsedAmount, parsedReconfirmAmount]);
  const disableConfirm = useMemo(() => {
    return (
      parsedAmount === null ||
      parsedReconfirmAmount === null ||
      parsedAmount !== parsedReconfirmAmount ||
      !scheme
    );
  }, [parsedAmount, parsedReconfirmAmount, scheme]);
  return (
    <View style={styles.keyboardView}>
      <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
        {/* Customer Info Card */}
        <Card style={styles.customerCard}>
          <Card.Content style={styles.customerContent}>
            <CustomerAvatar
              name={customer.name}
              size={45}
              bankCode={customer.bankCode}
              accountNumber={customer.account}
              editable
              style={styles.avatar}
            />
            <View style={styles.customerInfo}>
              <Text variant="titleLarge" style={styles.customerName}>
                {customer.name}
              </Text>
              <Text variant="bodyMedium" style={styles.customerId}>
                Account No: {Number(customer.account)}
              </Text>

              <Text variant="bodyMedium" style={styles.customerId}>
                Current Balance: ₹{customer.balance}
              </Text>
              <Text variant="bodyMedium" style={styles.customerId}>
                Scheme ID: {scheme}
              </Text>

              <Pressable
                onPress={callCustomer}
                accessibilityRole="button"
                accessibilityLabel={
                  phoneNumber
                    ? `Call ${phoneNumber}`
                    : "Phone number not available"
                }
                style={styles.phoneRow}
              >
                <Icon
                  source="phone"
                  size={20}
                  color={phoneNumber ? "#4A90E2" : "#999"}
                />
                <Text
                  variant="bodyMedium"
                  style={phoneNumber ? styles.phoneNumber : styles.customerId}
                >
                  {phoneNumber ?? "NA"}
                </Text>
              </Pressable>
            </View>
          </Card.Content>
        </Card>

        {/* Deposit Details Section */}
        <View style={styles.detailsSection}>
          <Text variant="titleLarge" style={styles.sectionTitle}>
            Deposit Details
          </Text>

          {/* Amount Field */}
          <View style={styles.fieldContainer}>
            <Text variant="bodyMedium" style={styles.fieldLabel}>
              Amount
            </Text>
            <View style={styles.quickAmountRow}>
              {quickAmounts.map((quickAmount) => {
                const isSelected =
                  amount === quickAmount && reconfirmAmount === quickAmount;
                return (
                  <Button
                    key={quickAmount}
                    mode={isSelected ? "contained" : "outlined"}
                    onPress={() => selectQuickAmount(quickAmount)}
                    style={styles.quickAmountButton}
                    contentStyle={styles.quickAmountButtonContent}
                    accessibilityLabel={`Select ₹${quickAmount}`}
                  >
                    ₹{quickAmount}
                  </Button>
                );
              })}
            </View>
            <TextInput
              mode="flat"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              accessibilityLabel="Amount"
              style={styles.amountInput}
              contentStyle={styles.amountInputContent}
              underlineStyle={{ height: 0 }}
            />
            <HelperText
              type="error"
              visible={amountMismatch}
              style={styles.helperText}
            >
              Amount mismatch, Please reconfirm the amount
            </HelperText>
          </View>

          {/* Reconfirm amount field */}
          <View style={styles.fieldContainer}>
            <Text variant="bodyMedium" style={styles.fieldLabel}>
              Reconfirm Amount
            </Text>
            <TextInput
              mode="flat"
              value={reconfirmAmount}
              onChangeText={setReconfirmAmount}
              keyboardType="decimal-pad"
              accessibilityLabel="Reconfirm Amount"
              style={styles.amountInput}
              contentStyle={styles.amountInputContent}
              underlineStyle={{ height: 0 }}
            />
            <HelperText
              type="error"
              visible={amountMismatch}
              style={styles.helperText}
            >
              Amount mismatch, Please reconfirm the amount
            </HelperText>
          </View>
          {/* Scheme Field */}
          <View style={styles.fieldContainer}>
            <Text variant="bodyMedium" style={styles.fieldLabel}>
              Scheme
            </Text>
            <View
              testID="scheme-picker-container"
              style={[
                styles.pickerContainer,
                schemeLocked && styles.pickerContainerLocked,
              ]}
              // `enabled` on the Picker itself is Android-only, so pointerEvents
              // is what actually blocks interaction on iOS too.
              pointerEvents={schemeLocked ? "none" : "auto"}
            >
              <Picker
                testID="scheme-picker"
                selectedValue={scheme}
                onValueChange={(itemValue) =>
                  setScheme(String(itemValue ?? ""))
                }
                enabled={!schemeLocked}
                style={styles.picker}
              >
                <Picker.Item label="Select scheme" value="" />
                {schemeOptions.map((option) => (
                  <Picker.Item
                    key={option.schemeId}
                    label={option.schemeName}
                    value={option.schemeId}
                  />
                ))}
              </Picker>
            </View>
          </View>

          {/* Date Field */}
          <View style={styles.fieldContainer}>
            <Text variant="titleMedium" style={styles.fieldLabel}>
              Date
            </Text>
            <View style={styles.dateContainer}>
              <Text variant="titleMedium" style={styles.dateValue}>
                {date}
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Bottom Button */}
      <View
        style={[
          styles.bottomContainer,
          { paddingBottom: insets.bottom + 16 },
        ]}
      >
        <Button
          mode="contained"
          onPress={handleConfirm}
          disabled={disableConfirm || isTransactionLoading}
          style={styles.confirmButton}
          loading={isTransactionLoading}
          labelStyle={styles.confirmButtonText}
          contentStyle={styles.confirmButtonContent}
        >
          Confirm + Save
        </Button>
      </View>
    </View>
  );
};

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
  content: {
    flex: 1,
    paddingHorizontal: 16,
  },
  customerCard: {
    marginTop: 16,
    marginBottom: 24,
    backgroundColor: "#fff",
    borderRadius: 12,
    elevation: 1,
  },
  customerContent: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
  },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    marginRight: 16,
  },
  customerInfo: {
    flex: 1,
  },
  customerName: {
    fontWeight: "700",
    color: "#000",
    marginBottom: 4,
  },
  customerId: {
    color: "#999",
  },
  phoneRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 8,
    minHeight: 44,
    paddingRight: 12,
  },
  phoneNumber: {
    color: "#4A90E2",
    fontWeight: "600",
  },
  chevron: {
    margin: 0,
  },
  detailsSection: {
    gap: 32,
    marginBottom: 32,
  },
  sectionTitle: {
    fontWeight: "700",
    color: "#000",
  },
  fieldContainer: {
    position: "relative",
  },
  fieldLabel: {
    color: "#999",
    marginBottom: 8,
    fontSize: 14,
  },
  amountInput: {
    backgroundColor: "#fff",
    borderRadius: 8,
    paddingHorizontal: 0,
    height: 60,
  },
  amountInputContent: {
    paddingLeft: 8,
  },
  quickAmountRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
    flexWrap: "wrap",
  },
  quickAmountButton: {
    flex: 1,
    minWidth: "30%",
    borderRadius: 8,
  },
  quickAmountButtonContent: {
    minHeight: 44,
  },
  helperText: {
    bottom: -24,
    left: 0,
    margin: 0,
    position: "absolute",
  },
  dateContainer: {
    backgroundColor: "#fff",
    borderRadius: 8,
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  dateValue: {
    color: "#000",
    fontSize: 16,
  },
  bottomContainer: {
    padding: 16,
    backgroundColor: "#F5F5F5",
  },
  pickerContainer: {
    backgroundColor: "#fff",
    borderRadius: 8,
    height: 60,
    justifyContent: "center",
  },
  pickerContainerLocked: {
    backgroundColor: "#F0F0F0",
  },
  picker: {
    height: 60,
    color: "#000",
  },
  confirmButton: {
    borderRadius: 12,
    backgroundColor: "#4A90E2",
  },
  confirmButtonContent: {
    paddingVertical: 12,
  },
  confirmButtonText: {
    fontSize: 18,
    fontWeight: "600",
  },
});
