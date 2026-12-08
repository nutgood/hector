import { loadConfigFile, type RunnerConfig, writeConfig } from './config';

export type ModelEntry = RunnerConfig['models'][number];

export function parseModelBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${value} is not a valid URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('the base URL must be http or https');
  if (url.username !== '' || url.password !== '') throw new Error('the base URL must not contain credentials');
  return url.toString().replace(/\/+$/, '');
}

export async function addModel(
  configPath: string,
  input: { id: string; baseUrl: string; apiKey?: string | undefined },
): Promise<void> {
  if (input.id.trim() === '') throw new Error('the model id must not be empty');
  const baseUrl = parseModelBaseUrl(input.baseUrl);
  const config = await loadConfigFile(configPath);
  const models = [...config.models.filter((model) => model.id !== input.id), { id: input.id, baseUrl }];
  await writeConfig(configPath, {
    ...config,
    models,
    ...(input.apiKey === undefined ? {} : { modelsApiKey: input.apiKey }),
  });
}

export async function removeModel(configPath: string, id: string): Promise<boolean> {
  const config = await loadConfigFile(configPath);
  const models = config.models.filter((model) => model.id !== id);
  if (models.length === config.models.length) return false;
  const { modelsApiKey, ...rest } = config;
  await writeConfig(configPath, models.length === 0 ? { ...rest, models } : { ...config, models });
  return true;
}

export async function listModels(configPath: string): Promise<ModelEntry[]> {
  return (await loadConfigFile(configPath)).models;
}
