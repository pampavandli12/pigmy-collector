/**
 * Root layout: wires `AuthProvider`/`PrinterProvider`, loads fonts, and
 * gates every route group with `<Stack.Protected>` on `authStatus` (login,
 * PIN setup/unlock, and the authenticated tabs/userDetail/printer screens
 * are mutually exclusive route trees). Also mounts the global snackbar,
 * error boundary, and session-ended fallback dialog.
 */
import { AuthProvider, useAuth } from '@/providers/AuthProvider';
import { SessionFallbackDialog } from '@/components/SessionFallbackDialog';
import {
  Roboto_400Regular,
  Roboto_500Medium,
  Roboto_700Bold,
  useFonts,
} from '@expo-google-fonts/roboto';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { MD3LightTheme, PaperProvider } from 'react-native-paper';
import { AppSnackbar } from '../components/AppSnackbar';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { PrinterProvider } from '../contexts/PrinterContext';
import { initCrashReporting } from '../utils/crashReporting';

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync();

// As early as possible, before any provider mounts, so startup crashes are
// captured too.
initCrashReporting();

const theme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: '#007AFF',
    secondary: '#5856D6',
  },
  fonts: {
    ...MD3LightTheme.fonts,
    bodyLarge: {
      ...MD3LightTheme.fonts.bodyLarge,
      fontFamily: 'Roboto_400Regular',
    },
    bodyMedium: {
      ...MD3LightTheme.fonts.bodyMedium,
      fontFamily: 'Roboto_400Regular',
    },
    bodySmall: {
      ...MD3LightTheme.fonts.bodySmall,
      fontFamily: 'Roboto_400Regular',
    },
    labelLarge: {
      ...MD3LightTheme.fonts.labelLarge,
      fontFamily: 'Roboto_500Medium',
    },
    labelMedium: {
      ...MD3LightTheme.fonts.labelMedium,
      fontFamily: 'Roboto_500Medium',
    },
    labelSmall: {
      ...MD3LightTheme.fonts.labelSmall,
      fontFamily: 'Roboto_500Medium',
    },
    titleLarge: {
      ...MD3LightTheme.fonts.titleLarge,
      fontFamily: 'Roboto_700Bold',
    },
    titleMedium: {
      ...MD3LightTheme.fonts.titleMedium,
      fontFamily: 'Roboto_500Medium',
    },
    titleSmall: {
      ...MD3LightTheme.fonts.titleSmall,
      fontFamily: 'Roboto_500Medium',
    },
    headlineLarge: {
      ...MD3LightTheme.fonts.headlineLarge,
      fontFamily: 'Roboto_700Bold',
    },
    headlineMedium: {
      ...MD3LightTheme.fonts.headlineMedium,
      fontFamily: 'Roboto_700Bold',
    },
    headlineSmall: {
      ...MD3LightTheme.fonts.headlineSmall,
      fontFamily: 'Roboto_700Bold',
    },
  },
};

const InitialLayout = () => {
  const { authStatus, isAuthenticated, isUnlocked } = useAuth();
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={!isAuthenticated}>
        <Stack.Screen name='index' options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={authStatus === 'pinSetupRequired'}>
        <Stack.Screen name='pinSetup' options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={authStatus === 'locked'}>
        <Stack.Screen name='pinUnlock' options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={isAuthenticated && isUnlocked}>
        <Stack.Screen name='(tabs)' options={{ headerShown: false }} />
        <Stack.Screen name='userDetail' options={{ headerShown: false }} />
        <Stack.Screen name='printer' options={{ headerShown: false }} />
      </Stack.Protected>
    </Stack>
  );
};

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Roboto_400Regular,
    Roboto_500Medium,
    Roboto_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <PaperProvider theme={theme}>
      <ErrorBoundary>
        <PrinterProvider>
          <AuthProvider>
            <InitialLayout />
            <SessionFallbackDialog />
          </AuthProvider>
        </PrinterProvider>
      </ErrorBoundary>
      <AppSnackbar />
    </PaperProvider>
  );
}
