/** The re-lock PIN entry screen, shown when `authStatus` is `locked` (app backgrounded/foregrounded with a PIN already set). */
import { PinScreenLayout } from '@/components/PinScreenLayout';
import {
  SessionEndedError,
  VerificationRequiredError,
  useAuth,
} from '@/providers/AuthProvider';
import { PinLockoutError } from '@/utils/appPin';
import { showSnackbar } from '@/utils/snackbar';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Button, Text, TextInput } from 'react-native-paper';

const normalizePin = (value: string) => value.replace(/\D/g, '').slice(0, 6);

export default function PinUnlock() {
  const { unlockWithPin } = useAuth();
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  // On a successful unlock, `Stack.Protected` swaps this screen out before
  // `finally` runs below — guard against setting state on the unmounted
  // component.
  const mountedRef = useRef(true);
  useEffect(() => {
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleUnlock = async () => {
    if (!/^\d{6}$/.test(pin)) {
      setError('Enter your six-digit PIN.');
      return;
    }

    setChecking(true);
    setError('');
    try {
      const unlocked = await unlockWithPin(pin);
      if (!unlocked) {
        setPin('');
        setError('Incorrect PIN. Please try again.');
      }
    } catch (error) {
      if (error instanceof VerificationRequiredError) {
        // Not a wrong PIN — the mandatory server check couldn't complete.
        // verifyAgentOnLockScreen already showed the specific (offline vs.
        // server error) message; keep the PIN entered so the agent can just
        // retry once connectivity/the backend recovers.
        return;
      }
      setPin('');
      if (error instanceof PinLockoutError) {
        setError(error.message);
        return;
      }
      if (error instanceof SessionEndedError) {
        // authStatus has already moved on (deactivateAccount ran); the
        // SessionFallbackDialog explains why, so no local message here.
        return;
      }
      showSnackbar('Unable to verify your PIN. Please try again.', {
        type: 'error',
      });
    } finally {
      if (mountedRef.current) {
        setChecking(false);
      }
    }
  };

  return (
    <PinScreenLayout
      title='Enter App PIN'
      description='Enter your six-digit PIN to continue.'
    >
      <TextInput
        label='6-digit PIN'
        value={pin}
        onChangeText={(value) => {
          setPin(normalizePin(value));
          setError('');
        }}
        keyboardType='number-pad'
        secureTextEntry
        maxLength={6}
        autoFocus
        style={styles.input}
        testID='pin-unlock-input'
        onSubmitEditing={handleUnlock}
      />
      <Text variant='bodySmall' style={styles.error}>
        {error}
      </Text>
      <Button
        mode='contained'
        onPress={handleUnlock}
        loading={checking}
        disabled={checking || pin.length !== 6}
        style={styles.button}
      >
        Unlock
      </Button>
    </PinScreenLayout>
  );
}

const styles = StyleSheet.create({
  input: {
    backgroundColor: '#fff',
  },
  error: {
    color: '#B00020',
    marginTop: 8,
    minHeight: 20,
    textAlign: 'center',
  },
  button: {
    borderRadius: 25,
    height: 56,
    justifyContent: 'center',
    marginTop: 12,
  },
});
