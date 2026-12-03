import {
  evaluateCollectionLimit,
  resolveCollectedAmount,
  sumCollectedSinceLastDeposit,
} from '../utils/collectionLimit';

test('allows collections when no limit is configured', () => {
  expect(evaluateCollectionLimit(null, 10000, 5000)).toEqual({
    allowed: true,
    remaining: null,
    limitAmount: null,
  });
  expect(evaluateCollectionLimit(undefined, 10000)).toEqual({
    allowed: true,
    remaining: null,
    limitAmount: null,
  });
});

test('allows collections up to the configured limit', () => {
  expect(evaluateCollectionLimit(50000, 0, 50000)).toEqual({
    allowed: true,
    remaining: 50000,
    limitAmount: 50000,
  });
  expect(evaluateCollectionLimit(50000, 49000, 1000)).toEqual({
    allowed: true,
    remaining: 1000,
    limitAmount: 50000,
  });
});

test('blocks collections that exceed the configured limit', () => {
  expect(evaluateCollectionLimit(50000, 50000)).toEqual({
    allowed: false,
    remaining: 0,
    limitAmount: 50000,
  });
  expect(evaluateCollectionLimit(50000, 49000, 1001)).toEqual({
    allowed: false,
    remaining: 1000,
    limitAmount: 50000,
  });
});

test('treats invalid limits as unlimited', () => {
  expect(evaluateCollectionLimit(-1, 1000)).toEqual({
    allowed: true,
    remaining: null,
    limitAmount: null,
  });
});

function daysAgo(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.getTime();
}

test('sumCollectedSinceLastDeposit sums every transaction when lastDepositDate is missing or unparseable', () => {
  const transactions = [
    { collectedAmount: 100, createdAt: daysAgo(10) },
    { collectedAmount: 200, createdAt: daysAgo(1) },
  ];

  expect(sumCollectedSinceLastDeposit(transactions, null)).toBe(300);
  expect(sumCollectedSinceLastDeposit(transactions, undefined)).toBe(300);
  expect(sumCollectedSinceLastDeposit(transactions, 'not-a-date')).toBe(300);
});

test('sumCollectedSinceLastDeposit excludes transactions from before lastDepositDate', () => {
  const transactions = [
    { collectedAmount: 100, createdAt: daysAgo(10) },
    { collectedAmount: 200, createdAt: daysAgo(1) },
  ];
  const lastDepositDate = new Date();
  lastDepositDate.setDate(lastDepositDate.getDate() - 5);
  const formatted = lastDepositDate.toISOString().slice(0, 10);

  expect(sumCollectedSinceLastDeposit(transactions, formatted)).toBe(200);
});

test('resolveCollectedAmount falls back to the local reconstruction when no server summary is cached', () => {
  const allLocalTransactions = [
    { collectedAmount: 100, createdAt: daysAgo(10) },
    { collectedAmount: 200, createdAt: daysAgo(1) },
  ];

  expect(
    resolveCollectedAmount(null, allLocalTransactions, [], null),
  ).toBe(300);
});

test('resolveCollectedAmount adds only unsynced local transactions on top of a cached server summary', () => {
  const unsyncedLocalTransactions = [{ collectedAmount: 2000, createdAt: daysAgo(0) }];

  expect(
    resolveCollectedAmount(
      { totalTransactions: 3, totalAmountCollected: 49000 },
      // An already-synced local transaction must not be double-counted once a
      // server summary is cached.
      [{ collectedAmount: 49000, createdAt: daysAgo(1) }],
      unsyncedLocalTransactions,
      null,
    ),
  ).toBe(51000);
});
