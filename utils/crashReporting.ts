/**
 * Thin wrapper over @sentry/react-native so the rest of the app can report
 * exceptions without caring whether a DSN is configured. Without
 * EXPO_PUBLIC_SENTRY_DSN set, every call here is a no-op (console.error only)
 * so local/dev builds never fail just because Sentry isn't configured yet.
 *
 * init() also installs global handlers for errors and promise rejections
 * that React's own ErrorBoundary can never see (AppState/NetInfo/native
 * module listener callbacks, unhandled rejections) — those are exactly the
 * kind of "crashes with zero trace" this module exists to catch.
 */
import * as Sentry from "@sentry/react-native";

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
let initialized = false;

export function initCrashReporting() {
  if (!dsn) {
    console.warn(
      "EXPO_PUBLIC_SENTRY_DSN is not set; crash reports will only go to the console.",
    );
  } else {
    Sentry.init({ dsn, tracesSampleRate: 0 });
    initialized = true;
  }

  const errorUtils = (
    global as unknown as {
      ErrorUtils?: {
        getGlobalHandler?: () => (error: unknown, isFatal?: boolean) => void;
        setGlobalHandler?: (
          handler: (error: unknown, isFatal?: boolean) => void,
        ) => void;
      };
    }
  ).ErrorUtils;
  const previousHandler = errorUtils?.getGlobalHandler?.();
  errorUtils?.setGlobalHandler?.((error, isFatal) => {
    captureException(error, { isFatal });
    previousHandler?.(error, isFatal);
  });

  // Hermes/RN support the standard web event for a promise rejected with no
  // .catch anywhere in its chain — this is the only way to catch, say, a
  // detached `void someAsyncThing()` call that throws.
  (
    global as unknown as {
      onunhandledrejection?: (event: { reason: unknown }) => void;
    }
  ).onunhandledrejection = (event) => {
    captureException(event.reason, { source: "unhandledrejection" });
  };
}

export function captureException(
  error: unknown,
  extra?: Record<string, unknown>,
) {
  console.error("Captured exception:", error, extra);
  if (initialized) {
    Sentry.captureException(error, { extra });
  }
}

export function addBreadcrumb(message: string, data?: Record<string, unknown>) {
  if (initialized) {
    Sentry.addBreadcrumb({ message, data });
  }
}
