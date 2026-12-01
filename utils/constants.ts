/**
 * Central config: the API base URL, every backend endpoint path, and the
 * SecureStore/MMKV key names used across the app. Keep new endpoints and
 * storage keys here rather than inlining them at call sites.
 */
export const API_BASE_URL = "https://client-service.pigmyconnect.in";

export const API_ENDPOINTS = {
  LOGIN: `/pigmyMobile/v2/login`,
  REFRESH_TOKEN: "/pigmyMobile/v2/login/refresh",
  AUTHENTICATE_ME: "/pigmyMobile/v2/login/authenticate",
  FETCH_CUSTOMERS: "/pigmyMobile/v2/user",
  FETCH_COLLECTIONS: "/pigmyMobile/v2/transaction/fetchCollections",
  // GET — same path as ADD_TRANSACTION (POST); kept as a separate constant
  // intentionally rather than reused, since the two are different verbs.
  FETCH_TRANSACTIONS: "/pigmyMobile/v2/transaction",
  ADD_TRANSACTION: "/pigmyMobile/v2/transaction",
  ADD_TRANSACTION_PEOCIT: "/pigmyMobile/v2/transaction/peocit",
  ADD_TRANSACTION_SLEDGER: "/pigmyMobile/v2/transaction/sledger",
} as const;
export const SECURE_STORE_KEY = "userInfo";
export const AGENT_ACCOUNTS_SECURE_STORE_KEY = "agentAccounts";
export const PIN_SECURE_STORE_KEY = "appPin";
export const PIN_SALT_SECURE_STORE_KEY = "appPinSalt";
export const PIN_ATTEMPT_SECURE_STORE_KEY = "appPinAttempts";
export const MMKV_ENCRYPTION_KEY = "mmkvEncryptionKey";
export const DEFAULT_PRINTER_STORAGE_KEY = "defaultPrinter";
