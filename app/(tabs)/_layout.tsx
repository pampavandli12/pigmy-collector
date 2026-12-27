/**
 * The bottom-tab shell (Home/Users/Settings), and where outbox sync is
 * triggered: once on mount (recovering anything left mid-sync by a prior
 * app kill) and again whenever connectivity returns.
 */
import { processOutbox } from '@/store/syncEngine';
import { captureException } from '@/utils/crashReporting';
import NetInfo from '@react-native-community/netinfo';
import { useCallback, useEffect, useState } from 'react';
import { AppState, InteractionManager, StyleSheet } from 'react-native';
import {
  BottomNavigation,
  BottomNavigationRoute,
  useTheme,
} from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import Dashboard from './dashboard';
import Support from './support';
import Users from './users';

const routes: BottomNavigationRoute[] = [
  {
    key: 'dashboard',
    title: 'Home',
    focusedIcon: 'home',
    unfocusedIcon: 'home-outline',
  },
  {
    key: 'users',
    title: 'Users',
    focusedIcon: 'account-group',
    unfocusedIcon: 'account-group-outline',
  },
  {
    key: 'help',
    title: 'Settings',
    focusedIcon: 'cog',
    unfocusedIcon: 'cog-outline',
  },
];

const renderScene = BottomNavigation.SceneMap({
  dashboard: Dashboard,
  users: Users,
  help: Support,
});

const barStyle = {
  backgroundColor: '#fff',
  // Soft top elevation instead of a hard divider line — reads more like MD3.
  elevation: 8,
  shadowColor: '#1A2233',
  shadowOffset: { width: 0, height: -2 },
  shadowOpacity: 0.06,
  shadowRadius: 8,
};

export default function TabsLayout() {
  const theme = useTheme();
  const [index, setIndex] = useState(0);
  const [preloadUsers, setPreloadUsers] = useState(false);

  // Tint the MD3 active-tab pill to match the app's chip palette
  // (light blue pill, deep blue icon/label) so the bar reads as one system.
  const navTheme = {
    ...theme,
    colors: {
      ...theme.colors,
      secondaryContainer: '#EAF2FC',
      onSecondaryContainer: '#2C5A8C',
    },
  };

  useEffect(() => {
    // Drain once on mount: this also recovers any item left `syncing` by a prior
    // app kill (recovery runs inside the pass even while offline).
    void processOutbox();

    const unsubscribe = NetInfo.addEventListener((state) => {
      try {
        if (state.isConnected) {
          // Retry the existing queue when connectivity returns. Cleanup runs inside
          // the pass; processOutbox handles its own errors, so no unhandled
          // rejection escapes here.
          void processOutbox();
        }
      } catch (error) {
        captureException(error, { listener: 'tabs.netinfo' });
      }
    });

    // Retry timers do not fire reliably while the app is in the background.
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void processOutbox();
    });

    return () => {
      unsubscribe();
      appState.remove();
    };
  }, []);

  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      setPreloadUsers(true);
    });
    return () => task.cancel();
  }, []);

  const getLazy = useCallback(
    ({ route }: { route: BottomNavigationRoute }) =>
      route.key === 'users' ? !preloadUsers : undefined,
    [preloadUsers],
  );

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <BottomNavigation
        navigationState={{ index, routes }}
        onIndexChange={setIndex}
        renderScene={renderScene}
        getLazy={getLazy}
        barStyle={barStyle}
        theme={navTheme}
        activeColor='#2C5A8C'
        inactiveColor='#8A96A6'
        labeled={true}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
});
