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
