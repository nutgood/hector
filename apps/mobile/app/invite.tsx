import type { InviteOptionsResponse } from '@hector/protocol';
import { InviteToken } from '@hector/protocol';
import { startRegistration } from '@simplewebauthn/browser';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, webDevice } from '../src/app-context';
import { Actions, AuthLayout, ErrorLine, Hero, Lede, webHost } from '../src/auth-ui/auth-layout';
import { errorText, ordinal } from '../src/chat-ui/format';
import { Badge, Button, Checkbox, Ellipsis, Panel, Section, Text, useIsWide, useTheme, useToast } from '../src/ui';
import { toRegistrationOptions } from '../src/webauthn';

function codesText(codes: string[]): string {
  return `${codes.map((code, index) => `${ordinal(index)}  ${code}`).join('\n')}\n`;
}

function downloadCodes(codes: string[]): void {
  const url = URL.createObjectURL(new Blob([codesText(codes)], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hector-recovery-codes.txt';
  link.click();
  URL.revokeObjectURL(url);
}

function RecoveryCodes({ codes, onContinue }: { codes: string[]; onContinue: () => void }) {
  const { space } = useTheme();
  const wide = useIsWide();
  const codeSize = wide ? undefined : styles.compactCode;
  const toast = useToast();
  const [stored, setStored] = useState(false);

  async function copyAll(): Promise<void> {
    try {
      await navigator.clipboard.writeText(codesText(codes));
      toast('copied · recovery codes');
    } catch {
      toast('copy failed · use download instead');
    }
  }

  return (
    <AuthLayout host={webHost()} status="passkey created">
      <Section label="Recovery codes">
        <Text variant="title">Store these somewhere safe.</Text>
        <Text variant="body" tone="ink2">
          Each one works once. If you lose this device, a code lets you add a new passkey.
        </Text>
      </Section>
      <Panel style={{ paddingVertical: space.lg, paddingHorizontal: wide ? space.xl : space.lg }}>
        <View style={styles.grid}>
          {codes.map((code, index) => (
            <View key={code} style={[styles.cell, { gap: wide ? space.md : space.sm, paddingVertical: space.xs + 2 }]}>
              <Text variant="mono" tone="ink3" style={codeSize}>
                {ordinal(index)}
              </Text>
              <Text variant="monoStrong" selectable numberOfLines={1} style={codeSize}>
                {code}
              </Text>
            </View>
          ))}
        </View>
      </Panel>
      <View style={[styles.row, { gap: space.md }]}>
        <Button label="Copy all" variant="secondary" size="sm" onPress={() => void copyAll()} />
        <Button label="Download .txt" variant="secondary" size="sm" onPress={() => downloadCodes(codes)} />
      </View>
      <Checkbox label="I've stored these codes" checked={stored} onChange={setStored} />
      <Actions>
        <Button label="Continue" arrow disabled={!stored} onPress={onContinue} />
      </Actions>
    </AuthLayout>
  );
}

export default function InviteScreen() {
  const router = useRouter();
  const { space } = useTheme();
  const [token, setToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteOptionsResponse | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const raw = location.hash.startsWith('#') ? location.hash.slice(1) : location.hash;
    const parsed = InviteToken.safeParse(raw);
    if (!parsed.success) {
      setError('This invite link is not valid · invalid_invite');
      return;
    }
    setToken(parsed.data);
    void api.inviteOptions(parsed.data).then(setInvite, (cause: unknown) => setError(errorText(cause)));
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
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  if (recoveryCodes !== null) {
    return <RecoveryCodes codes={recoveryCodes} onContinue={() => router.replace('/threads')} />;
  }

  return (
    <AuthLayout host={webHost()}>
      {invite !== null ? (
        <>
          <Hero text={`You're invited, ${invite.invite.name.trim().split(/\s+/)[0] ?? invite.invite.name}.`} />
          <View style={[styles.row, { gap: space.md }]}>
            <Text variant="meta" tone="ink3">
              role
            </Text>
            <Badge label={invite.invite.role} tone="accent" />
          </View>
          <Lede text={'Create a passkey on this device to finish your account. No password, nothing to remember.'} />
          <Actions>
            <Button label="Create a passkey" arrow loading={busy} onPress={() => void redeem()} />
          </Actions>
        </>
      ) : error === null ? (
        <Ellipsis variant="meta" />
      ) : (
        <>
          <Hero text={"This invite can't be used."} />
          <Lede text={'Ask whoever runs your Hector server for a new invite link.'} />
        </>
      )}
      <ErrorLine message={error} />
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '50%', flexDirection: 'row', alignItems: 'center' },
  compactCode: { fontSize: 12, lineHeight: 18 },
});
