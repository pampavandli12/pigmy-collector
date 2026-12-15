import { evaluateTransactionLimitPerUser } from '../utils/transactionLimitPerUser';

test('allows deposits when no limit is configured', () => {
  expect(evaluateTransactionLimitPerUser(null, 5)).toEqual({
    allowed: true,
    remaining: null,
    limit: null,
  });
  expect(evaluateTransactionLimitPerUser(undefined, 5)).toEqual({
    allowed: true,
    remaining: null,
    limit: null,
  });
  expect(evaluateTransactionLimitPerUser(-1, 5)).toEqual({
    allowed: true,
    remaining: null,
    limit: null,
  });
  expect(evaluateTransactionLimitPerUser(1.5, 5)).toEqual({
    allowed: true,
    remaining: null,
    limit: null,
  });
});

test('a limit of zero means unlimited, unlike offlineTransactionLimit', () => {
  expect(evaluateTransactionLimitPerUser(0, 0)).toEqual({
    allowed: true,
    remaining: null,
    limit: null,
  });
  expect(evaluateTransactionLimitPerUser(0, 10, 1)).toEqual({
    allowed: true,
    remaining: null,
    limit: null,
  });
});

test('a limit of one allows only a single deposit for the customer that day', () => {
  expect(evaluateTransactionLimitPerUser(1, 0, 1)).toEqual({
    allowed: true,
    remaining: 1,
    limit: 1,
  });
  expect(evaluateTransactionLimitPerUser(1, 1, 1)).toEqual({
    allowed: false,
    remaining: 0,
    limit: 1,
  });
});

test('allows depositing up to the configured limit', () => {
  expect(evaluateTransactionLimitPerUser(3, 2)).toEqual({
    allowed: true,
    remaining: 1,
    limit: 3,
  });
  expect(evaluateTransactionLimitPerUser(3, 2, 1)).toEqual({
    allowed: true,
    remaining: 1,
    limit: 3,
  });
});

test('blocks depositing past the configured limit', () => {
  // Already at the limit with no new deposit being added is not itself a
  // violation; the check only fires once a new deposit would push over it.
  expect(evaluateTransactionLimitPerUser(3, 3).allowed).toBe(true);
  expect(evaluateTransactionLimitPerUser(3, 3, 1)).toEqual({
    allowed: false,
    remaining: 0,
    limit: 3,
  });
  expect(evaluateTransactionLimitPerUser(3, 2, 2)).toEqual({
    allowed: false,
    remaining: 1,
    limit: 3,
  });
});
