import type { Model } from '@hector/protocol';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button, Text, View } from 'react-native';
import { describeError } from '../../../src/api';
import { api } from '../../../src/app-context';
import { useMe } from '../../../src/session';
import { fetchModelChain, fetchModels, saveModelChain } from '../../../src/settings-api';
import { screen } from '../../../src/styles';

const CHAIN_MAX = 5;

function moved(items: string[], index: number, delta: number): string[] {
  const target = index + delta;
  const item = items[index];
  const other = items[target];
  if (item === undefined || other === undefined) {
    return items;
  }
  const next = [...items];
  next[index] = other;
  next[target] = item;
  return next;
}

function modelLabel(entry: string, models: Model[]): string {
  const found = models.find((model) => model.id === entry);
  return found === undefined ? entry : `${found.providerName} · ${found.modelId}`;
}

export default function SettingsScreen() {
  const router = useRouter();
  const me = useMe();
  const [models, setModels] = useState<Model[]>([]);
  const [chain, setChain] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchModelChain(api), fetchModels(api)]).then(
      ([chainData, modelData]) => {
        if (active) {
          setChain(chainData);
          setSaved(chainData);
          setModels(modelData);
        }
      },
      (cause: unknown) => {
        if (active) {
          setError(describeError(cause));
        }
      },
    );
    return () => {
      active = false;
    };
  }, []);

  function update(next: string[]): void {
    setChain(next);
    setMessage(null);
    setError(null);
  }

  async function save(): Promise<void> {
    if (chain.length === 0) {
      setError('Choose at least one model.');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const next = await saveModelChain(api, chain);
      setChain(next);
      setSaved(next);
      setMessage('Saved.');
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setSaving(false);
    }
  }

  const dirty = JSON.stringify(chain) !== JSON.stringify(saved);
  const available = models.filter((model) => !chain.includes(model.id));

  return (
    <View style={screen.container}>
      <Text style={screen.title}>Settings</Text>
      {me === null ? (
        <Text style={screen.muted}>Loading…</Text>
      ) : (
        <Text style={screen.body}>
          {me.displayName} ({me.role})
        </Text>
      )}
      {me?.role === 'admin' ? <Button title="Providers" onPress={() => router.push('/settings/providers')} /> : null}

      <Text style={screen.heading}>Models</Text>
      {chain.length === 0 ? <Text style={screen.muted}>No models in your fallback chain.</Text> : null}
      {chain.map((entry, index) => (
        <View key={entry} style={{ alignItems: 'center', flexDirection: 'row', gap: 8 }}>
          <Text style={[screen.body, { flex: 1 }]}>
            {index + 1}. {modelLabel(entry, models)}
          </Text>
          <Button title="Up" onPress={() => update(moved(chain, index, -1))} disabled={index === 0} />
          <Button title="Down" onPress={() => update(moved(chain, index, 1))} disabled={index === chain.length - 1} />
          <Button title="Remove" onPress={() => update(chain.filter((item) => item !== entry))} />
        </View>
      ))}
      {adding ? (
        <View style={{ gap: 8 }}>
          {available.length === 0 ? <Text style={screen.muted}>All models are in the chain.</Text> : null}
          {available.map((model) => (
            <Button
              key={model.id}
              title={`Add ${model.providerName} · ${model.modelId}`}
              onPress={() => update([...chain, model.id])}
              disabled={chain.length >= CHAIN_MAX}
            />
          ))}
          <Button title="Done" onPress={() => setAdding(false)} />
        </View>
      ) : (
        <Button
          title="Add model"
          onPress={() => setAdding(true)}
          disabled={chain.length >= CHAIN_MAX || available.length === 0}
        />
      )}
      {error !== null ? <Text style={screen.error}>{error}</Text> : null}
      {message !== null ? <Text style={screen.muted}>{message}</Text> : null}
      <Button title={saving ? 'Saving…' : 'Save'} onPress={save} disabled={saving || !dirty} />
    </View>
  );
}
