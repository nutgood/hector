import type { Provider, ProviderKind } from '@hector/protocol';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../../src/app-context';
import { useAppData } from '../../../src/chat-ui/app-data';
import { errorText, ordinal } from '../../../src/chat-ui/format';
import type { ApiKeyUpdate, ProviderDraft } from '../../../src/settings-api';
import {
  createProvider,
  deleteProvider,
  fetchProviders,
  parseModels,
  updateProvider,
  validateProviderDraft,
} from '../../../src/settings-api';
import { SettingsPage } from '../../../src/settings-ui/settings-page';
import {
  Badge,
  Button,
  EmptyState,
  Index,
  IndexRow,
  Segmented,
  Sheet,
  StatusDot,
  Switch,
  Text,
  TextField,
  useIsWide,
  useTheme,
  useToast,
} from '../../../src/ui';

const KINDS: { value: ProviderKind; label: string }[] = [
  { value: 'openai_compatible', label: 'OpenAI-compatible' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
];

const KIND_LABELS: Record<ProviderKind, string> = {
  openai_compatible: 'openai-compatible',
  openai: 'api.openai.com',
  anthropic: 'api.anthropic.com',
};

type KeyMode = 'keep' | 'replace' | 'clear';

type FormState = {
  id: string | null;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  hasKey: boolean;
  keyMode: KeyMode;
  apiKey: string;
  modelsText: string;
  enabled: boolean;
};

function emptyForm(): FormState {
  return {
    id: null,
    name: '',
    kind: 'openai_compatible',
    baseUrl: '',
    hasKey: false,
    keyMode: 'replace',
    apiKey: '',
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
    hasKey: provider.hasApiKey,
    keyMode: provider.hasApiKey ? 'keep' : 'replace',
    apiKey: '',
    modelsText: provider.models.join('\n'),
    enabled: provider.enabled,
  };
}

function keyUpdate(form: FormState): ApiKeyUpdate {
  if (form.keyMode === 'clear') {
    return { action: 'clear' };
  }
  const value = form.apiKey.trim();
  return form.keyMode === 'replace' && value.length > 0 ? { action: 'set', value } : { action: 'keep' };
}

function ProviderRow({ provider, index, onPress }: { provider: Provider; index: number; onPress: () => void }) {
  const { space } = useTheme();
  const wide = useIsWide();
  const edit = (
    <Text variant="meta" tone="ink2">
      Edit →
    </Text>
  );
  return (
    <IndexRow
      id={`PV-${ordinal(index)}`}
      title={provider.name}
      prominent
      description={provider.baseUrl ?? KIND_LABELS[provider.kind]}
      monoDescription
      detail={provider.models.join(' · ')}
      onPress={onPress}
      accessibilityLabel={`Edit ${provider.name}`}
      trailing={
        <View style={[styles.rowTrailing, { gap: wide ? space.xl : space.md }]}>
          <View style={[styles.rowStatus, { gap: space.sm }]}>
            <StatusDot label={provider.enabled ? 'enabled' : 'disabled'} tone={provider.enabled ? 'success' : 'ink3'} />
            <View>
              <Badge
                label={provider.hasApiKey ? 'key set' : 'no key'}
                tone={provider.hasApiKey ? 'neutral' : 'danger'}
              />
            </View>
            {wide ? null : edit}
          </View>
          {wide ? edit : null}
        </View>
      }
    />
  );
}

function KeyField({ form, patch }: { form: FormState; patch: (updates: Partial<FormState>) => void }) {
  const { c, space, border, layout } = useTheme();
  if (form.keyMode === 'replace' || !form.hasKey) {
    return (
      <View style={{ gap: space.sm }}>
        <TextField
          label="API key"
          placeholder={form.hasKey ? 'New key' : 'Optional for local servers'}
          mono
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          value={form.apiKey}
          onChangeText={(apiKey) => patch({ apiKey })}
        />
        {form.hasKey ? (
          <Button
            label="Keep the current key"
            variant="ghost"
            size="sm"
            onPress={() => patch({ keyMode: 'keep', apiKey: '' })}
          />
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label" tone="ink2">
        API key
      </Text>
      <View
        style={[
          styles.keyBox,
          {
            height: layout.inputHeight,
            borderWidth: border.hairline,
            borderColor: c.line,
            backgroundColor: c.sunken,
            paddingLeft: space.lg,
            paddingRight: space.xs + 2,
            gap: space.sm,
          },
        ]}
      >
        <Text variant="mono" tone={form.keyMode === 'clear' ? 'danger' : 'ink2'} style={styles.flex}>
          {form.keyMode === 'clear' ? 'cleared on save' : '•••• set'}
        </Text>
        <View style={[styles.keyActions, { gap: space.sm }]}>
          {form.keyMode === 'clear' ? (
            <Button label="Undo" variant="secondary" size="sm" onPress={() => patch({ keyMode: 'keep' })} />
          ) : (
            <>
              <Button label="Replace" variant="secondary" size="sm" onPress={() => patch({ keyMode: 'replace' })} />
              <Button label="Clear" variant="danger" size="sm" onPress={() => patch({ keyMode: 'clear' })} />
            </>
          )}
        </View>
      </View>
    </View>
  );
}

function ProviderSheetFooter({
  canDelete,
  confirming,
  busy,
  onSave,
  onDelete,
}: {
  canDelete: boolean;
  confirming: boolean;
  busy: boolean;
  onSave: () => void;
  onDelete: () => void;
}) {
  const wide = useIsWide();
  const { space } = useTheme();
  const save = (
    <Button
      label="Save"
      loading={busy && !confirming}
      onPress={onSave}
      fill={!wide}
      style={wide ? styles.saveWide : undefined}
    />
  );
  const remove = canDelete ? (
    <Button
      label={confirming ? 'Confirm delete' : 'Delete provider'}
      variant="ghost-danger"
      loading={busy && confirming}
      onPress={onDelete}
      style={wide ? undefined : styles.deleteNarrow}
    />
  ) : null;
  if (!wide) {
    return (
      <View style={[styles.footerStack, { gap: space.sm }]}>
        {save}
        {remove}
      </View>
    );
  }
  return (
    <>
      {remove}
      <View style={styles.flex} />
      {save}
    </>
  );
}

export default function ProvidersScreen() {
  const { space } = useTheme();
  const toast = useToast();
  const { me, reloadModels } = useAppData();
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setProviders(await fetchProviders(api));
      setListError(null);
    } catch (cause) {
      setListError(errorText(cause));
    }
  }, []);

  useEffect(() => {
    if (me?.role === 'admin') {
      void reload();
    }
  }, [me?.role, reload]);

  function open(next: FormState): void {
    setForm(next);
    setFormErrors([]);
    setConfirmDelete(false);
  }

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
      setFormErrors(problems);
      return;
    }
    setBusy(true);
    setFormErrors([]);
    try {
      if (form.id === null) {
        const key = form.apiKey.trim();
        await createProvider(api, draft, key.length === 0 ? null : key);
      } else {
        await updateProvider(api, form.id, draft, keyUpdate(form));
      }
      setForm(null);
      toast(`saved · ${draft.name}`);
      await reload();
      void reloadModels().catch(() => undefined);
    } catch (cause) {
      setFormErrors([errorText(cause)]);
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    if (form?.id === null || form === null) {
      return;
    }
    setBusy(true);
    try {
      await deleteProvider(api, form.id);
      toast(`deleted · ${form.name}`);
      setForm(null);
      await reload();
      void reloadModels().catch(() => undefined);
    } catch (cause) {
      setFormErrors([errorText(cause)]);
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  if (me !== null && me.role !== 'admin') {
    return <Redirect href="/settings" />;
  }

  return (
    <SettingsPage
      title="Model providers"
      lede="Where Hector sends requests. Each provider serves one or more models."
      backLabel="settings"
      action={<Button label="Add provider" arrow onPress={() => open(emptyForm())} />}
    >
      <View style={{ gap: space.md }}>
        {providers !== null && providers.length === 0 ? (
          <EmptyState
            label="No providers"
            title="Nothing configured yet."
            body="Add an OpenAI-compatible server such as omlx or llama.cpp, or a hosted API."
          />
        ) : (
          <Index>
            {(providers ?? []).map((provider, index) => (
              <ProviderRow
                key={provider.id}
                provider={provider}
                index={index}
                onPress={() => open(editForm(provider))}
              />
            ))}
          </Index>
        )}
        {listError !== null ? (
          <Text variant="meta" tone="danger">
            {listError}
          </Text>
        ) : null}
      </View>

      <Sheet
        visible={form !== null}
        onDismiss={() => setForm(null)}
        title={form?.id === null ? 'New provider' : `Edit · ${form?.name ?? ''}`}
        footer={
          <ProviderSheetFooter
            canDelete={form?.id !== null}
            confirming={confirmDelete}
            busy={busy}
            onSave={() => void submit()}
            onDelete={() => (confirmDelete ? void remove() : setConfirmDelete(true))}
          />
        }
      >
        {form !== null ? (
          <>
            <View style={{ gap: space.sm }}>
              <Text variant="label" tone="ink2">
                Kind
              </Text>
              <Segmented options={KINDS} value={form.kind} onChange={(kind) => patch({ kind })} />
            </View>
            <TextField label="Name" value={form.name} onChangeText={(name) => patch({ name })} />
            {form.kind === 'openai_compatible' ? (
              <TextField
                label="Base URL"
                placeholder="http://127.0.0.1:8080/v1"
                mono
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                value={form.baseUrl}
                onChangeText={(baseUrl) => patch({ baseUrl })}
              />
            ) : null}
            <KeyField form={form} patch={patch} />
            <TextField
              label="Models"
              hint="One model id per line"
              mono
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              value={form.modelsText}
              onChangeText={(modelsText) => patch({ modelsText })}
            />
            <View style={[styles.switchRow, { gap: space.lg }]}>
              <View style={styles.flex}>
                <Text variant="monoStrong">Enabled</Text>
                <Text variant="meta" tone="ink3">
                  Disabled providers are skipped in every chain
                </Text>
              </View>
              <Switch
                value={form.enabled}
                onValueChange={(enabled) => patch({ enabled })}
                accessibilityLabel="Enabled"
              />
            </View>
            {formErrors.length > 0 ? (
              <View style={{ gap: space.xs }}>
                {formErrors.map((problem) => (
                  <Text key={problem} variant="meta" tone="danger">
                    {problem}
                  </Text>
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </Sheet>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowTrailing: { flexDirection: 'row', alignItems: 'flex-start' },
  rowStatus: { alignItems: 'flex-end' },
  saveWide: { minWidth: 160 },
  deleteNarrow: { alignSelf: 'center' },
  footerStack: { flex: 1, alignItems: 'stretch' },
  keyBox: { flexDirection: 'row', alignItems: 'center' },
  keyActions: { flexDirection: 'row', alignItems: 'center' },
  switchRow: { flexDirection: 'row', alignItems: 'center' },
});
