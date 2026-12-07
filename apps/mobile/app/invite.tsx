import type { InviteOptionsResponse } from '@hector/protocol';
import { InviteToken } from '@hector/protocol';
import { startRegistration } from '@simplewebauthn/browser';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button, Text, View } from 'react-native';
import { describeError } from '../src/api';
import { api, webDevice } from '../src/app-context';
import { screen } from '../src/styles';
import { toRegistrationOptions } from '../src/webauthn';

export default function InviteScreen() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteOptionsResponse | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const raw = location.hash.startsWith('#') ? location.hash.slice(1) : location.hash;
    const parsed = InviteToken.safeParse(raw);
    if (!parsed.success) {
      setError('This invite link is not valid.');
      return;
    }
    setToken(parsed.data);
    void api.inviteOptions(parsed.data).then(setInvite, (cause: unknown) => setError(describeError(cause)));
  }, []);

  async function redeem(): Promise<void> {
    if (token === null || invite === null) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const registration = await startRegistration({ optionsJSON: toRegistrationOptions(invite.options) });
      const result = await api.inviteVerify({
        challengeId: invite.challengeId,
        token,
        response: { ...registration },
        device: webDevice(),
      });
      setRecoveryCodes(result.recoveryCodes);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  if (recoveryCodes !== null) {
    return (
      <View style={screen.container}>
        <Text style={screen.heading}>Save your recovery codes</Text>
        <Text style={screen.muted}>These codes are shown once. Each one can replace a lost passkey.</Text>
        {recoveryCodes.map((code) => (
          <Text key={code} style={screen.code}>
            {code}
          </Text>
        ))}
        <Button title="I saved them" onPress={() => router.replace('/threads')} />
      </View>
    );
  }

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Join Hector</Text>
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      {invite !== null ? (
        <Text style={screen.body}>
          You were invited as {invite.invite.name} ({invite.invite.role}).
        </Text>
      ) : error !== null ? null : (
        <Text style={screen.muted}>Loading invite…</Text>
      )}
      {invite !== null ? (
        <Button title={busy ? 'Waiting for passkey…' : 'Create passkey'} onPress={redeem} disabled={busy} />
      ) : null}
    </View>
  );
}
