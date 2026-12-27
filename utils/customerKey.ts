// A single accountNumber can legitimately hold multiple schemes for the same
// customer (e.g. pigmy + RD) — every store/UI lookup on a Customer must use
// this composite key, never accountNumber alone, or one scheme's record
// silently overwrites another's.
export function getCustomerKey(
  accountNumber: string,
  schemeId: string,
): string {
  return `${accountNumber}:${schemeId}`;
}

// The customer row a queued deposit belongs to. Records saved before
// `customerKey` existed only have the payload to go on.
export function getDepositCustomerKey(
  payload: { accountNumber: string; schemeId: string },
  customerKey?: string,
): string {
  return customerKey ?? getCustomerKey(payload.accountNumber, payload.schemeId);
}
