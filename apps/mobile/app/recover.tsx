import { errorText } from '@hector/client/format';
import { startRegistration } from '@simplewebauthn/browser';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { api, webDevice } from '../src/app-context';
import { Actions, AuthLayout, ErrorLine, Hero, Lede, webHost } from '../src/auth-ui/auth-layout';
import { Button, TextField } from '../src/ui';
import { toRegistrationOptions } from '../src/webauthn';

export default function RecoverScreen() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function recover(): Promise<void> {
    const normalized = code.trim();
    if (normalized.length === 0) {
      return;
    }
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
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  if (remaining !== null) {
    return (
      <AuthLayout host={webHost()} status="passkey created">
        <Hero text={'New passkey created.'} />
        <Lede
          text={`You have ${remaining} recovery ${remaining === 1 ? 'code' : 'codes'} left. Each one still works once.`}
        />
        <Actions>
          <Button label="Continue" arrow onPress={() => router.replace('/threads')} />
        </Actions>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout host={webHost()} status="recovery">
      <Hero text={'Recover access.'} />
      <Lede text={'Enter one of your recovery codes. You will then create a new passkey on this device.'} />
      <TextField
        label="Recovery code"
        placeholder="XXXX-XXXX-XXXX"
        mono
        autoCapitalize="characters"
        autoCorrect={false}
        value={code}
        onChangeText={setCode}
        onSubmitEditing={() => void recover()}
        style={{ maxWidth: 400 }}
      />
      <Actions>
        <Button
          label="Create a new passkey"
          arrow
          loading={busy}
          disabled={code.trim().length === 0}
          onPress={() => void recover()}
        />
        <Button label="Back to sign-in" variant="ghost" onPress={() => router.replace('/sign-in')} />
      </Actions>
      <ErrorLine message={error} />
    </AuthLayout>
  );
}
