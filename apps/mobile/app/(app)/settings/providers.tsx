import type { Provider, ProviderKind } from '@hector/protocol';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Button, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { describeError } from '../../../src/api';
import { api } from '../../../src/app-context';
import { useMe } from '../../../src/session';
import type { ApiKeyUpdate, ProviderDraft } from '../../../src/settings-api';
import {
  createProvider,
  deleteProvider,
  fetchProviders,
  parseModels,
  updateProvider,
  validateProviderDraft,
} from '../../../src/settings-api';
import { screen } from '../../../src/styles';

const KINDS: { value: ProviderKind; label: string }[] = [
  { value: 'openai_compatible', label: 'OpenAI-compatible' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
];

type FormState = {
  id: string | null;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  clearKey: boolean;
  modelsText: string;
  enabled: boolean;
};

function emptyForm(): FormState {
  return {
    id: null,
    name: '',
    kind: 'openai_compatible',
    baseUrl: '',
    apiKey: '',
    clearKey: false,
    modelsText: '',
    enabled: true,
  };
}

function editForm(provider: Provider): FormState {
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl ?? '',
    apiKey: '',
    clearKey: false,
    modelsText: provider.models.join('\n'),
    enabled: provider.enabled,
  };
}

export default function ProvidersScreen() {
  const me = useMe();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [form, setForm] = useState<FormState | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setProviders(await fetchProviders(api));
      setErrors([]);
    } catch (cause) {
      setErrors([describeError(cause)]);
    }
  }, []);

  useEffect(() => {
    if (me?.role === 'admin') {
      void reload();
    }
  }, [me?.role, reload]);

  function patch(updates: Partial<FormState>): void {
    setForm((current) => (current === null ? current : { ...current, ...updates }));
  }

  async function submit(): Promise<void> {
    if (form === null) {
      return;
    }
    const draft: ProviderDraft = {
      name: form.name.trim(),
      kind: form.kind,
      baseUrl: form.baseUrl.trim(),
      models: parseModels(form.modelsText),
      enabled: form.enabled,
    };
    const problems = validateProviderDraft(draft);
    if (problems.length > 0) {
      setErrors(problems);
      return;
    }
    setBusy(true);
    try {
      if (form.id === null) {
        await createProvider(api, draft, form.apiKey.trim().length === 0 ? null : form.apiKey.trim());
      } else {
        const key: ApiKeyUpdate = form.clearKey
          ? { action: 'clear' }
          : form.apiKey.trim().length > 0
            ? { action: 'set', value: form.apiKey.trim() }
            : { action: 'keep' };
        await updateProvider(api, form.id, draft, key);
      }
      setForm(null);
      await reload();
    } catch (cause) {
      setErrors([describeError(cause)]);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string): Promise<void> {
    setConfirmId(null);
    try {
      await deleteProvider(api, id);
      await reload();
    } catch (cause) {
      setErrors([describeError(cause)]);
    }
  }

  if (me === null) {
    return (
      <View style={screen.container}>
        <Text style={screen.muted}>Loading…</Text>
      </View>
    );
  }
  if (me.role !== 'admin') {
    return <Redirect href="/settings" />;
  }

  return (
    <View style={styles.container}>
      <Text style={screen.title}>Providers</Text>
      {providers.length === 0 ? <Text style={screen.muted}>No providers yet.</Text> : null}
      {providers.map((provider) => (
        <View key={provider.id} style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={screen.body}>
              {provider.name} ({provider.kind}) — {provider.hasApiKey ? 'key set' : 'no key'}
              {provider.enabled ? '' : ' — disabled'}
            </Text>
            <Text style={screen.muted}>{provider.models.join(', ')}</Text>
          </View>
          <Button title="Edit" onPress={() => setForm(editForm(provider))} />
          {confirmId === provider.id ? (
            <Button title="Confirm delete" onPress={() => void remove(provider.id)} />
          ) : (
            <Button title="Delete" color="#b3261e" onPress={() => setConfirmId(provider.id)} />
          )}
        </View>
      ))}
      {errors.map((problem) => (
        <Text key={problem} style={screen.error}>
          {problem}
        </Text>
      ))}

      {form === null ? (
        <Button title="Add provider" onPress={() => setForm(emptyForm())} />
      ) : (
        <View style={styles.form}>
          <Text style={screen.heading}>{form.id === null ? 'New provider' : 'Edit provider'}</Text>
          <TextInput
            style={screen.input}
            placeholder="Name"
            value={form.name}
            onChangeText={(name) => patch({ name })}
          />
          <View style={styles.row}>
            {KINDS.map((kind) => (
              <Button
                key={kind.value}
                title={kind.label}
                color={form.kind === kind.value ? '#2f6fed' : '#9a9a9a'}
                onPress={() => patch({ kind: kind.value })}
              />
            ))}
          </View>
          {form.kind === 'openai_compatible' ? (
            <TextInput
              style={screen.input}
              placeholder="Base URL"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              value={form.baseUrl}
              onChangeText={(baseUrl) => patch({ baseUrl })}
            />
          ) : null}
          <TextInput
            style={screen.input}
            placeholder="API key"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            value={form.apiKey}
            onChangeText={(apiKey) => patch({ apiKey, clearKey: false })}
          />
          {form.id !== null ? (
            <View style={styles.row}>
              <Text style={screen.muted}>
                {form.clearKey
                  ? 'Key will be cleared.'
                  : form.apiKey.trim().length > 0
                    ? 'Key will be replaced.'
                    : 'Empty keeps the current key.'}
              </Text>
              <Button
                title="Clear key"
                color="#b3261e"
                onPress={() => patch({ apiKey: '', clearKey: true })}
                disabled={form.clearKey}
              />
            </View>
          ) : null}
          <TextInput
            style={[screen.input, styles.multiline]}
            placeholder="Models, comma- or newline-separated"
            autoCapitalize="none"
            autoCorrect={false}
            multiline
            value={form.modelsText}
            onChangeText={(modelsText) => patch({ modelsText })}
          />
          <View style={styles.row}>
            <Text style={screen.body}>Enabled</Text>
            <Switch value={form.enabled} onValueChange={(enabled) => patch({ enabled })} />
          </View>
          <Button title={busy ? 'Saving…' : 'Save'} onPress={() => void submit()} disabled={busy} />
          <Button title="Cancel" onPress={() => setForm(null)} disabled={busy} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 12, padding: 24 },
  form: { gap: 12 },
  row: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  multiline: { minHeight: 80 },
});
