import { HttpError } from '@hector/core';
import { and, eq, isNull, runners, type Tx } from '@hector/db';
import { PursuitMaxMinutes, PursuitMaxSteps, PursuitSettings, type PursuitSettingsInput } from '@hector/protocol';
import { z } from 'zod';
import { readSetting } from '../settings/instance';

export const defaultPursuitSettings: PursuitSettings = {
  enabled: true,
  pursuitRunner: 'sandbox',
  pursuitModel: null,
  perDay: 3,
};

export interface PursuitInstanceSettings {
  pursuitsPaused: boolean;
  maxSteps: number;
  maxMinutes: number;
}

export const defaultPursuitInstanceSettings: PursuitInstanceSettings = {
  pursuitsPaused: false,
  maxSteps: 60,
  maxMinutes: 30,
};

export const pursuitSettingKeys = {
  pursuitsPaused: 'pursuitsPaused',
  maxSteps: 'pursuitMaxSteps',
  maxMinutes: 'pursuitMaxMinutes',
} as const;

const StoredPursuitSettings = z.object({
  enabled: PursuitSettings.shape.enabled.catch(defaultPursuitSettings.enabled),
  pursuitRunner: PursuitSettings.shape.pursuitRunner.catch(defaultPursuitSettings.pursuitRunner),
  pursuitModel: PursuitSettings.shape.pursuitModel.catch(defaultPursuitSettings.pursuitModel),
  perDay: PursuitSettings.shape.perDay.catch(defaultPursuitSettings.perDay),
});

export function pursuitSettingsFrom(userSettings: Record<string, unknown>): PursuitSettings {
  const stored = StoredPursuitSettings.safeParse(userSettings.pursuits ?? {});
  return stored.success ? stored.data : defaultPursuitSettings;
}

export function mergePursuitSettings(current: PursuitSettings, input: PursuitSettingsInput): PursuitSettings {
  const changes = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  return PursuitSettings.parse({ ...current, ...changes });
}

export async function isOwnPersonalRunner(tx: Tx, userId: string, runnerId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: runners.id })
    .from(runners)
    .where(
      and(
        eq(runners.id, runnerId),
        eq(runners.ownerId, userId),
        eq(runners.kind, 'personal'),
        isNull(runners.revokedAt),
      ),
    )
    .limit(1);
  return rows[0] !== undefined;
}

export async function assertOwnPersonalRunner(tx: Tx, userId: string, runnerId: string): Promise<void> {
  if (!(await isOwnPersonalRunner(tx, userId, runnerId))) {
    throw new HttpError(400, 'validation_failed', 'pursuitRunner must be one of your runners');
  }
}

export async function readPursuitInstanceSettings(tx: Tx): Promise<PursuitInstanceSettings> {
  return {
    pursuitsPaused:
      (await readSetting(tx, pursuitSettingKeys.pursuitsPaused, z.boolean())) ??
      defaultPursuitInstanceSettings.pursuitsPaused,
    maxSteps:
      (await readSetting(tx, pursuitSettingKeys.maxSteps, PursuitMaxSteps)) ?? defaultPursuitInstanceSettings.maxSteps,
    maxMinutes:
      (await readSetting(tx, pursuitSettingKeys.maxMinutes, PursuitMaxMinutes)) ??
      defaultPursuitInstanceSettings.maxMinutes,
  };
}
