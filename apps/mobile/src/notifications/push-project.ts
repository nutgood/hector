export interface ExpoAppConstants {
  expoConfig?: { extra?: unknown } | null;
  easConfig?: { projectId?: unknown } | null;
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function extraProjectId(extra: unknown): unknown {
  if (typeof extra !== 'object' || extra === null || !('eas' in extra)) {
    return undefined;
  }
  const eas: unknown = extra.eas;
  return typeof eas === 'object' && eas !== null && 'projectId' in eas ? eas.projectId : undefined;
}

export function easProjectId(constants: ExpoAppConstants): string | undefined {
  return nonEmpty(extraProjectId(constants.expoConfig?.extra)) ?? nonEmpty(constants.easConfig?.projectId);
}
