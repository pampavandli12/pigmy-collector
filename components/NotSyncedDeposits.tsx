/**
 * The Home tab's list of deposits that have not reached the server and need
 * attention: every failed one, and any still waiting from an earlier day (the
 * recent transactions list only shows today's).
 */
import { actions } from '@/store/actions';
import { getNotSyncedDeposits } from '@/store/selectors';
import { OutboxItem } from '@/types/user';
import { showSnackbar } from '@/utils/snackbar';
import { useSelector } from '@legendapp/state/react';
import NetInfo from '@react-native-community/netinfo';
import { StyleSheet, View } from 'react-native';
import { Button, Card, Text } from 'react-native-paper';

function describe(item: OutboxItem) {
  if (item.permanent) return `Rejected: ${item.error}`;
  if (item.status === 'failed') return `Will retry: ${item.error}`;
  return item.status === 'syncing' ? 'Syncing…' : 'Waiting to sync';
}

async function retry() {
  const network = await NetInfo.fetch();
  if (network.isConnected !== true || network.isInternetReachable === false) {
    showSnackbar("You're offline. Deposits will sync when you reconnect.", {
      type: 'error',
    });
    return;
  }
  actions.retryFailedTransactions();
}

export function NotSyncedDeposits() {
  const deposits = useSelector(() => getNotSyncedDeposits());
  if (deposits.length === 0) return null;

  return (
    <Card style={styles.card}>
      <Card.Content>
        <Text variant='titleMedium' style={styles.title}>
          Not synced ({deposits.length})
        </Text>
        {deposits.map((item) => (
          <View key={item.payload.transactionId} style={styles.row}>
            <View style={styles.details}>
              <Text variant='bodyLarge'>{item.payload.customerName}</Text>
              <Text variant='bodySmall' style={styles.muted}>
                Acct {item.payload.accountNumber} ·{' '}
                {new Date(item.createdAt).toLocaleDateString()}
              </Text>
              <Text variant='bodySmall' style={styles.reason}>
                {describe(item)}
              </Text>
            </View>
            <Text variant='titleMedium'>
              ₹{item.payload.collectedAmount}
            </Text>
          </View>
        ))}
        {deposits.some((item) => !item.permanent) && (
          <Button mode='contained' icon='sync' onPress={retry} style={styles.button}>
            Retry now
          </Button>
        )}
      </Card.Content>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    borderLeftWidth: 4,
    borderLeftColor: '#C62828',
    marginBottom: 16,
  },
  title: { color: '#C62828', fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  details: { flex: 1, marginRight: 12 },
  muted: { color: '#666' },
  reason: { color: '#C62828' },
  button: { marginTop: 16 },
});
