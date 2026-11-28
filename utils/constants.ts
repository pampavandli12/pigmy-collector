/**
 * Central config: the resolved API base URL (dev falls back to an emulator/
 * simulator loopback address; production requires an explicit https URL),
 * every backend endpoint path, and the SecureStore/MMKV key names used
 * across the app. Keep new endpoints and storage keys here rather than
 * inlining them at call sites.
 */
import { Platform } from "react-native";

const DEV_API_PORT = 1010;

export function resolveApiBaseUrl({
  configured,
  isDev,
  platformOs,
}: {
  configured: string | undefined;
  isDev: boolean;
  platformOs: string;
}) {
  const value = configured?.trim();
  if (isDev) {
    if (value) return value;
    const host = platformOs === "android" ? "10.0.2.2" : "localhost";
    return `http://${host}:${DEV_API_PORT}`;
  }

  if (!value || !/^https:\/\//i.test(value)) {
    throw new Error(
      "EXPO_PUBLIC_API_BASE_URL must be an https URL in production builds.",
    );
  }

  return value;
}

export const API_BASE_URL = resolveApiBaseUrl({
  configured: process.env.EXPO_PUBLIC_API_BASE_URL,
  isDev: __DEV__,
  platformOs: Platform.OS,
});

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
