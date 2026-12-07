import { startRegistration } from '@simplewebauthn/browser';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Button, Text, TextInput, View } from 'react-native';
import { describeError } from '../src/api';
import { api, webDevice } from '../src/app-context';
import { screen } from '../src/styles';
import { toRegistrationOptions } from '../src/webauthn';

export default function RecoverScreen() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function recover(): Promise<void> {
    const normalized = code.trim();
    setBusy(true);
    setError(null);
    try {
      const options = await api.recoveryOptions(normalized);
      const registration = await startRegistration({ optionsJSON: toRegistrationOptions(options.options) });
      const result = await api.recoveryVerify({
        challengeId: options.challengeId,
        code: normalized,
        response: { ...registration },
        device: webDevice(),
      });
      setRemaining(result.remainingRecoveryCodes);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  if (remaining !== null) {
    return (
      <View style={screen.container}>
        <Text style={screen.heading}>New passkey created</Text>
        <Text style={screen.body}>Remaining recovery codes: {remaining}</Text>
        <Button title="Continue" onPress={() => router.replace('/threads')} />
      </View>
    );
  }

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Recover access</Text>
      <Text style={screen.muted}>Enter one of your recovery codes to register a new passkey.</Text>
      <TextInput
        style={screen.input}
        placeholder="Recovery code"
        autoCapitalize="characters"
        autoCorrect={false}
        value={code}
        onChangeText={setCode}
      />
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      <Button
        title={busy ? 'Waiting for passkey…' : 'Recover'}
        onPress={recover}
        disabled={busy || code.trim().length === 0}
      />
    </View>
  );
}
