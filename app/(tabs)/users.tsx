/**
 * The Users tab: searchable/voice-searchable customer list
 * (`filteredCustomers$`) with batch-loaded avatars, pull-to-refresh sync,
 * and the grace-period/collection-limit gate before navigating to
 * `userDetail` for a new deposit.
 */
import { useSelector } from '@legendapp/state/react';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  ListRenderItem,
  Platform,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import {
  ActivityIndicator,
  IconButton,
  Searchbar,
  Text,
} from 'react-native-paper';

import { CustomerListItem } from '@/components/CustomerListItem';
import { store$ } from '@/store/store';

import {
  collectedTransactions$,
  customersCollectedTodayKeys$,
  filteredCustomers$,
  unsyncedTransactions$,
} from '@/store/selectors';

import { useCustomerVoiceSearch } from '@/hooks/useCustomerVoiceSearch';
import { useCustomerPhotosBatch } from '@/hooks/useCustomerPhoto';
import { useAuth } from '@/providers/AuthProvider';
import { actions } from '@/store/actions';
import { buildCustomerPhotoKey } from '@/services/customerPhoto';
import { Customer } from '@/types/user';
import {
  COLLECTION_LIMIT_EXCEEDED_MESSAGE,
  evaluateCollectionLimit,
  resolveCollectedAmount,
} from '@/utils/collectionLimit';
import { isCustomerCollectedToday } from '@/utils/customerCollection';
import { getCustomerKey } from '@/utils/customerKey';
import {
  evaluateGracePeriod,
  GRACE_PERIOD_EXCEEDED_MESSAGE,
} from '@/utils/gracePeriod';
import { showSnackbar } from '@/utils/snackbar';

export default function Users() {
  const customers = useSelector(filteredCustomers$);
  const collectionSummary = useSelector(store$.collectionSummary);
  const allLocalTransactions = useSelector(collectedTransactions$);
  const unsyncedLocalTransactions = useSelector(unsyncedTransactions$);
  const collectedTodayKeys = useSelector(customersCollectedTodayKeys$);
  const photosByKey = useCustomerPhotosBatch(
    customers.map((customer) => ({
      bankCode: customer.bankCode,
      accountNumber: customer.accountNumber,
    })),
  );
  const syncing = useSelector(store$.isRefreshingCustomers);
  const router = useRouter();
  const { user } = useAuth();
  const [searchText, setSearchText] = useState(() =>
    store$.searchQuery.peek(),
  );
  const [hasAttemptedInitialLoad, setHasAttemptedInitialLoad] = useState(false);

  const handleVoiceResult = useCallback((transcript: string) => {
    setSearchText(transcript);
    store$.searchQuery.set(transcript);
  }, []);
  const voiceSearch = useCustomerVoiceSearch(handleVoiceResult);

  useEffect(() => {
    const timeout = setTimeout(() => {
      if (store$.searchQuery.peek() !== searchText) {
        store$.searchQuery.set(searchText);
      }
    }, 150);

    return () => clearTimeout(timeout);
  }, [searchText]);

  // Depend on the agentCode/bankCode primitives, not the `user` object
  // itself: AuthProvider hands out a brand-new `user` reference on every
  // token refresh (services/authRefresh.ts's proactive refresh), and
  // depending on `user` directly turned that into a refresh -> refetch ->
  // refresh infinite loop.
  const agentCode = user?.agentCode;
  const bankCode = user?.bankCode;

  const loadCustomers = useCallback(() => {
    if (agentCode === undefined || !bankCode) {
      return;
    }
    void actions.syncCustomers(agentCode, bankCode);
    void actions.syncCollectionSummary(agentCode, bankCode, user?.graceDays ?? 0);
  }, [agentCode, bankCode, user?.graceDays]);

  useEffect(() => {
    if (agentCode === undefined || !bankCode) {
      return;
    }

    setHasAttemptedInitialLoad(true);
    loadCustomers();
  }, [agentCode, bankCode, loadCustomers]);

  const collectedAmount = resolveCollectedAmount(
    collectionSummary,
    allLocalTransactions,
    unsyncedLocalTransactions,
    user?.lastDepositDate,
  );

  const handleCustomerPress = useCallback(
    (customer: Customer) => {
      const gracePeriod = evaluateGracePeriod(
        user?.lastDepositDate,
        user?.graceDays,
      );

      if (!gracePeriod.allowed) {
        showSnackbar(GRACE_PERIOD_EXCEEDED_MESSAGE, {
          type: 'error',
          duration: 6000,
        });
        return;
      }

      const collectionLimit = evaluateCollectionLimit(
        user?.limitAmount,
        collectedAmount,
      );

      if (!collectionLimit.allowed) {
        showSnackbar(COLLECTION_LIMIT_EXCEEDED_MESSAGE, {
          type: 'error',
          duration: 6000,
        });
        return;
      }

      router.push({
        pathname: '/userDetail',
        params: {
          id: customer.userId.toString(),
          agentCode: customer.agentCode.toString(),
          bankCode: customer.bankCode,
          name: customer.customerName.trim(),
          balance: customer.currentBalance.toString(),
          account: customer.accountNumber,
          schemeId: customer.schemeId,
          // '' is this app's established "no phone on file" sentinel
          // (hasUsablePhoneNumber/TransactionSuccess's default already treat it
          // that way) — route params must be strings, so normalize null here.
          mobilenumber: customer.mobilenumber ?? '',
          branchCode: customer.branchCode ?? '',
          vpncode: customer.vpncode ?? '',
        },
      });
    },
    [router, collectedAmount, user?.graceDays, user?.lastDepositDate, user?.limitAmount],
  );

  const handleSearchChange = useCallback((text: string) => {
    voiceSearch.cancel();
    setSearchText(text);
  }, [voiceSearch]);

  const renderCustomer: ListRenderItem<Customer> = useCallback(
    ({ item }) => (
      <CustomerListItem
        customer={item}
        photoUri={
          photosByKey[
            buildCustomerPhotoKey({
              bankCode: item.bankCode,
              accountNumber: item.accountNumber,
            })
          ] ?? null
        }
        onPress={handleCustomerPress}
        collectedToday={isCustomerCollectedToday(
          item.lastDepositDate,
          getCustomerKey(item.accountNumber, item.schemeId),
          collectedTodayKeys,
        )}
      />
    ),
    [collectedTodayKeys, handleCustomerPress, photosByKey],
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Searchbar
          placeholder='Search customers'
          onChangeText={handleSearchChange}
          value={searchText}
          style={styles.searchbar}
          icon='magnify'
          iconColor='#4A90E2'
          inputStyle={styles.searchInput}
          right={(props) => (
            <IconButton
              {...props}
              icon={voiceSearch.isActive ? 'microphone-off' : 'microphone'}
              iconColor={voiceSearch.isActive ? '#D32F2F' : '#4A90E2'}
              onPress={voiceSearch.start}
              accessibilityLabel={
                voiceSearch.isActive ? 'Cancel voice search' : 'Start voice search'
              }
            />
          )}
        />
      </View>

      <FlatList
        data={customers}
        renderItem={renderCustomer}
        keyExtractor={(customer) => getCustomerKey(customer.accountNumber, customer.schemeId)}
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps='handled'
        initialNumToRender={10}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={32}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android'}
        refreshControl={
          <RefreshControl refreshing={syncing} onRefresh={loadCustomers} />
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            {!hasAttemptedInitialLoad || syncing ? (
              <>
                <ActivityIndicator size='large' color='#4A90E2' />
                <Text variant='bodyLarge' style={styles.loadingText}>
                  Loading customers...
                </Text>
              </>
            ) : (
              <Text variant='bodyLarge' style={styles.emptyText}>
                No customers found
              </Text>
            )}
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F5F5F5',
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },
  searchbar: {
    backgroundColor: '#fff',
    elevation: 0,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 8,
  },
  searchInput: {
    fontSize: 16,
    color: '#4A90E2',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyText: {
    color: '#999',
  },
  loadingText: {
    color: '#666',
    marginTop: 12,
  },
});
