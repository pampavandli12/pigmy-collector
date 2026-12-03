import { isCustomerCollectedToday } from '../utils/customerCollection';

function formatLocalDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

test('reports collected when the customer key is in the collected-today set', () => {
  expect(
    isCustomerCollectedToday('', 'acc:scheme', new Set(['acc:scheme'])),
  ).toBe(true);
});

test('falls back to lastDepositDate when the key is absent from the set', () => {
  expect(
    isCustomerCollectedToday(formatLocalDate(new Date()), 'acc:scheme', new Set()),
  ).toBe(true);
});

test('reports not collected when neither source says today', () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  expect(
    isCustomerCollectedToday(formatLocalDate(yesterday), 'acc:scheme', new Set()),
  ).toBe(false);
});

test('reports not collected for an empty or unparseable lastDepositDate', () => {
  expect(isCustomerCollectedToday('', 'acc:scheme', new Set())).toBe(false);
  expect(isCustomerCollectedToday('not-a-date', 'acc:scheme', new Set())).toBe(false);
});
