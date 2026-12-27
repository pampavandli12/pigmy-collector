# Stability audit and fix plan

Audited `master` at `b0280d9` on 27 December 2026. `fix/app-issues` was not merged at that point.

## Status (27 December 2026)

Changes are on `fix/stability-audit`, which now includes `fix/app-issues`. Typecheck, lint and tests
pass. Nothing has been tried on a device or against the live server.

| Item | State |
|---|---|
| 1, 3, 4, 5, 7 | Fixed |
| 2 | Changed with item 1: a single 4xx no longer discards a deposit. Items already discarded stay rejected but are now listed on Home. |
| 11 | Fixed (needed so the dialog tracking below cannot get stuck) |
| Low: permission dialog locks the app | Fixed: 2 minutes of grace while one of the app's own dialogs is open |
| Low: switched agent's deposits wait to sync | Fixed |
| 6, 8, 9, 10, 12 to 16, other Low items | Open |

Retry rule now in use: a deposit is retried for as long as it takes when the server cannot be reached
(no response, 401, 408, 429, 502, 503, 504). After 20 refusals (any other 4xx or 5xx, roughly four
hours of retrying) it is rejected and removed from the customer's balance. Retry now resets the count.

The findings below describe the code as audited, before these changes.

The most serious problems are not crashes. They are ways a collected deposit can fail to reach the
server without the agent being able to see it or fix it.

**How each finding was checked**

- **Reproduced**: a temporary test showed the behaviour.
- **Code**: follows directly from reading the code, not run.
- **Unconfirmed**: depends on device or backend behaviour I could not check.

## Critical: deposits lost, or agents locked out

### 1. A failed deposit is never retried, and there is no retry button (Reproduced)
After 5 network failures (about 8 minutes of backoff) an item is marked `retryHeld` and is never
sent again, even after the connection returns. `actions.retryFailedTransactions`
(`store/actions.ts:172`) has no caller.

Held items still count as pending (`store/selectors.ts`), so with a low offline limit the agent is
then blocked from collecting at all, with a message telling them to sync.

**Fix:** never give up on network errors and 5xx (cap the delay at 15 minutes), sync again when the
app returns to the foreground, and add a Retry button. Release must also revive items already held
on agents' phones.

### 2. Any 4xx response discards the deposit for good (Reproduced: 401, 403, 404, 409)
`store/outboxPolicy.ts:56` treats every 4xx except 408 and 429 as a permanent rejection. That
includes an expired login (401) and a missing route during a bad deploy (404). The amount is also
removed from the customer's balance.

**Fix:** treat only validation errors (400, 422) as permanent. Retry 401 after login, retry 403 and
404. Handle 409 as the backend defines it (see questions below). Revive items already marked
permanent with a 401 or 404 message.

### 3. Unsent deposits from earlier days are invisible (Code)
Home lists only today's items (`store/selectors.ts:39`). A pending or failed deposit disappears from
the screen at midnight.

**Fix:** a "Not synced" section that always shows every unsent item, with its reason.

### 4. One new field from the backend can lock out every agent (Reproduced)
Response schemas are `.strict()` (`types/auth.ts`), so an added field fails validation:

- `authenticate`: nobody can unlock the app.
- `refresh`: the session ends and agents are logged out.
- `login`: nobody can log in.

**Fix:** remove `.strict()` from server response schemas so unknown fields are ignored.

## High: wrong data or a dead end

### 5. The collection limit stops counting synced deposits (Reproduced)
The server total is fetched when the Users tab loads. Once a deposit syncs it leaves the "unsynced"
sum but is not in that cached total, so the collected amount drops and the limit can be exceeded.
See `utils/collectionLimit.ts:79` and `app/(tabs)/users.tsx:98`.

**Fix:** keep counting local deposits synced after the summary was fetched, and refetch after a sync.

### 6. Pull-to-refresh on Home can delete a real deposit (Reproduced)
A deposit that syncs while the voided-transaction check is fetching is missing from the server list
and is removed locally (`store/transactionReconciliation.ts:28`).

**Fix:** only remove items that were already synced before the request started.

### 7. Switching agents during a refresh mixes their data (Reproduced)
`syncCustomers` (`store/actions.ts:70`) writes into whichever agent is active when the response
arrives. The same pattern in the collection summary and the voided-transaction check could show one
agent's totals to another, or delete the second agent's deposits.

**Fix:** remember the agent before the request and discard the response if it changed.

### 8. A forgotten PIN can only be solved by reinstalling (Code)
`app/pinUnlock.tsx` has no way out. Reinstalling deletes unsent deposits.

**Fix:** "Forgot PIN" that asks for the account password and keeps local data.

### 9. The app cannot be unlocked offline (Code, intentional today)
`providers/AuthProvider.tsx:507` requires a server check after the correct PIN. An agent with no
signal who leaves the app for a few seconds cannot record a collection.

**Decision needed:** for example, allow offline unlock if the last server check was within 24 hours.
This trades faster revocation for offline use.

## Medium: freezes, slowness and printer problems

| # | Problem | Where | Checked | Fix |
|---|---|---|---|---|
| 10 | Synced deposits are kept forever and the whole list is rewritten on every change. The app slows down over months and may eventually run out of memory. | `store/syncEngine.ts:219` | Code | Remove old synced items, keeping those since the last bank deposit |
| 11 | With Bluetooth off, Printer Setup asks to enable it twice at once. One request never finishes, so "Searching" can spin forever. | `components/PrinterManager.tsx:55`, `ExpoThermalPrinterModule.kt:88` | Code | Make one request and share its result |
| 12 | "Print Receipt" stays tappable while connecting (up to 10 s), and auto-reconnect can run at the same time. | `TransactionSuccess.tsx:152`, `BluetoothConnectionManager.kt:37` | Code | Show loading from the first tap; allow one connect at a time |
| 13 | Connecting to a printer blocks the thread all native modules share, so API calls and unlock stall. | `BluetoothConnectionManager.kt:37` | Code (queue confirmed in `expo-modules-core`) | Run Bluetooth work on its own thread |
| 14 | If the app stays open overnight, yesterday's deposits count toward today's per-customer limit. | `store/selectors.ts` | Reproduced | Work out "today" when read, not cached |
| 15 | Every customer photo for the bank is loaded into memory, on two screens. | `db/customerPhotoDb.ts:128` | Code | Query only the accounts shown |
| 16 | Startup waits for the server check before showing the PIN screen: a long spinner on weak signal. | `providers/AuthProvider.tsx:265` | Code | Show the PIN screen first |

## Low

- Offline unlock attempts are reported to Sentry as errors (PIGMY-COLLECTOR-1, 85 events).
- Sentry stack traces are not symbolicated, so native crashes cannot be read.
- After switching agents, that agent's pending deposits wait for a reconnect or a new deposit.
- After an app restart, a connected printer shows as "Printer / unknown".
- Status bar icons are white on a light background.
- The deposit form drops leading zeros from the account number.
- A system permission dialog left open for more than 3 seconds may lock the app (unconfirmed).

## Crashes already in Sentry

| Issue | State |
|---|---|
| 8 (abort, likely after Confirm + Save), 2, 6 | Likely the picker library. Fix is merged; watch after the next release. |
| 7 (NullPointerException at launch, Android 12/13) | Known Expo splash-screen bug. Not fixed; a patch is optional. |
| 4, 5 (abort) | No readable cause. Symbol upload is needed. |
| 1, 3 (network errors, 404) | Not crashes. |

## Questions for the backend

1. Is the transaction endpoint idempotent on `transactionId`? If not, a lost response creates a
   **duplicate deposit** when the app retries. What status does a duplicate return?
2. Which statuses mean a deposit is rejected for good?
3. Which time zone decides "today" for the transaction list? A mismatch would make the voided check
   delete valid deposits made around midnight.
4. Does `authenticate` reject a `refresh_token` that was rotated a moment earlier? The app can send
   the old one.

### Answers so far

1. `transactionId` is unique for each deposit. Still to confirm: does the server ignore a resend of
   an ID it has already saved, and what status does it return?
2. A deposit the server repeatedly fails to create can be treated as rejected.
3. "Today" means today in Indian Standard Time.
4. Unknown.

## Fix plan

Merge `fix/app-issues` first, because phases 1 and 2 change the same store files. Each phase is one
pull request, with a failing test written before each fix.

| Phase | Items | Goal |
|---|---|---|
| 1 | 1, 2, 3, 4 | No deposit is silently lost; no agent is locked out by a backend change |
| 2 | 5, 6, 7, 14 | Limits and local records are correct |
| 3 | 8, 9, 16 | No dead ends at the PIN screen |
| 4 | 11, 12, 13 | Printing is reliable |
| 5 | 10, 15, Low list | Performance and crash reporting |

Phase 1 should ship on its own as soon as possible.

## Not covered

No testing on a device or against the live server, no security review, no iOS review, and no
dependency upgrade review.
