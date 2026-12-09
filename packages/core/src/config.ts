import { z } from 'zod';
import { type Cidr, parseCidr } from './net';
import { secretKeyBytes } from './secret-box';

export type HectorEnv = 'production' | 'development' | 'test';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';

export interface Config {
  env: HectorEnv;
  publicUrl: string;
  publicOrigin: string;
  rpId: string;
  httpPort: number;
  databaseUrlApp: string | undefined;
  databaseUrlAuth: string | undefined;
  databaseUrlMigrate: string | undefined;
  dbPoolMax: number;
  logLevel: LogLevel;
  logFormat: 'json' | 'pretty';
  trustedProxies: Cidr[];
  rpName: string;
  bodyLimitBytes: number;
  rateIpPerMin: number;
  shutdownDrainMs: number;
  shutdownTimeoutMs: number;
  migrationsDir: string | undefined;
  secretKey: string | undefined;
  webDir: string | undefined;
  integrationsDir: string | undefined;
  providersFile: string | undefined;
  maxToolSteps: number;
  internalToken: string | undefined;
  brokerUrl: string | undefined;
  brokerPort: number;
  egressUrl: string | undefined;
  egressPort: number;
  egressTestOriginMap: Record<string, string>;
  sandbox: SandboxConfig;
  push: PushConfig;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushConfig {
  vapid: VapidConfig | undefined;
  expoAccessToken: string | undefined;
}

export interface SandboxConfig {
  enabled: boolean;
  namespace: string;
  image: string | undefined;
  storageClass: string | undefined;
  runtimeClassName: string | undefined;
  poolVolumes: number;
  poolPods: number;
  browserTestOrigins: string[];
}

export type Command = 'serve' | 'migrate' | 'admin' | 'broker' | 'egress';

export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`invalid configuration: ${issues.join('; ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

const originIssue = 'must be an http(s) origin without a path, query, hash or credentials';

function httpUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
}

function isBareOrigin(value: string): boolean {
  const url = httpUrl(value);
  return (
    url !== null &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === ''
  );
}

function integerVar(min: number, max: number, def: string) {
  const error = `must be an integer between ${min} and ${max}`;
  return z
    .string({ error })
    .regex(/^-?\d+$/, { error })
    .refine(
      (value) => {
        const parsed = Number(value);
        return parsed >= min && parsed <= max;
      },
      { error },
    )
    .default(def);
}

function splitProxies(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

function parseOriginMap(value: string): Record<string, string> | null {
  const map: Record<string, string> = {};
  for (const pair of splitProxies(value)) {
    const [from = '', to = '', ...rest] = pair.split('=');
    if (rest.length > 0 || !isBareOrigin(from) || !isBareOrigin(to)) return null;
    map[new URL(from).origin] = new URL(to).origin;
  }
  return map;
}

function base64UrlBytes(length: number) {
  const error = `must be unpadded base64url of ${length} bytes`;
  return z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, { error })
    .refine((value) => Buffer.from(value, 'base64url').length === length, { error });
}

function isVapidSubject(value: string): boolean {
  return value.startsWith('mailto:') || httpUrl(value)?.protocol === 'https:';
}

const postgresUrl = z.string().regex(/^postgres(ql)?:\/\//, {
  error: 'must start with postgres:// or postgresql://',
});

const envSchema = z
  .object({
    HECTOR_ENV: z
      .enum(['production', 'development', 'test'], {
        error: 'must be production, development or test',
      })
      .default('production'),
    HECTOR_PUBLIC_URL: z.string({ error: 'is required' }).refine(isBareOrigin, { error: originIssue }),
    HECTOR_HTTP_PORT: integerVar(1, 65535, '8080'),
    HECTOR_MAX_TOOL_STEPS: integerVar(1, 200, '25'),
    HECTOR_DATABASE_URL_APP: postgresUrl.optional(),
    HECTOR_DATABASE_URL_AUTH: postgresUrl.optional(),
    HECTOR_DATABASE_URL_MIGRATE: postgresUrl.optional(),
    HECTOR_DB_POOL_MAX: integerVar(1, 100, '10'),
    HECTOR_LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'], {
        error: 'must be one of fatal, error, warn, info, debug or trace',
      })
      .default('info'),
    HECTOR_LOG_FORMAT: z.enum(['json', 'pretty'], { error: 'must be json or pretty' }).default('json'),
    HECTOR_TRUSTED_PROXIES: z
      .string()
      .default('')
      .refine((value) => splitProxies(value).every((item) => parseCidr(item) !== null), {
        error: 'must be a comma-separated list of CIDRs',
      }),
    HECTOR_RP_NAME: z
      .string()
      .min(1, { error: 'must be 1 to 64 characters' })
      .max(64, { error: 'must be 1 to 64 characters' })
      .default('Hector'),
    HECTOR_BODY_LIMIT_BYTES: integerVar(1024, 104_857_600, '1048576'),
    HECTOR_RATE_IP_PER_MIN: integerVar(1, 100_000, '300'),
    HECTOR_SHUTDOWN_DRAIN_MS: integerVar(0, 60_000, '5000'),
    HECTOR_SHUTDOWN_TIMEOUT_MS: integerVar(1000, 300_000, '20000'),
    HECTOR_MIGRATIONS_DIR: z.string().optional(),
    HECTOR_WEB_DIR: z.string().optional(),
    HECTOR_INTEGRATIONS_DIR: z.string().optional(),
    HECTOR_PROVIDERS_FILE: z.string().optional(),
    HECTOR_INTERNAL_TOKEN: z.string().min(32, { error: 'must be at least 32 characters' }).optional(),
    HECTOR_BROKER_URL: z.string().refine(isBareOrigin, { error: originIssue }).optional(),
    HECTOR_BROKER_PORT: integerVar(1, 65535, '8081'),
    HECTOR_EGRESS_URL: z.string().refine(isBareOrigin, { error: originIssue }).optional(),
    HECTOR_EGRESS_PORT: integerVar(1, 65535, '8090'),
    HECTOR_EGRESS_TEST_ORIGIN_MAP: z
      .string()
      .default('')
      .refine((value) => parseOriginMap(value) !== null, {
        error: 'must be a comma-separated list of origin=origin pairs',
      }),
    HECTOR_SANDBOX_ENABLED: z.enum(['true', 'false'], { error: 'must be true or false' }).default('false'),
    HECTOR_SANDBOX_NAMESPACE: z
      .string()
      .regex(/^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/, { error: 'must be a Kubernetes namespace name' })
      .default('hector-sandbox'),
    HECTOR_SANDBOX_IMAGE: z.string().optional(),
    HECTOR_SANDBOX_STORAGE_CLASS: z.string().optional(),
    HECTOR_SANDBOX_RUNTIME_CLASS: z
      .string()
      .regex(/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/, { error: 'must be a Kubernetes label value' })
      .optional(),
    HECTOR_SANDBOX_POOL_VOLUMES: integerVar(0, 100, '3'),
    HECTOR_SANDBOX_POOL_PODS: integerVar(0, 20, '2'),
    HECTOR_SANDBOX_BROWSER_TEST_ORIGINS: z
      .string()
      .default('')
      .refine((value) => splitProxies(value).every(isBareOrigin), {
        error: 'must be a comma-separated list of origins',
      }),
    HECTOR_VAPID_PUBLIC_KEY: base64UrlBytes(65).optional(),
    HECTOR_VAPID_PRIVATE_KEY: base64UrlBytes(32).optional(),
    HECTOR_VAPID_SUBJECT: z.string().refine(isVapidSubject, { error: 'must be a mailto: or https: URL' }).optional(),
    HECTOR_EXPO_ACCESS_TOKEN: z.string().optional(),
    HECTOR_SECRET_KEY: z
      .string()
      .refine(
        (value) => {
          const bytes = secretKeyBytes(value);
          return bytes !== null && bytes.length === 32;
        },
        { error: 'must be base64 of exactly 32 bytes' },
      )
      .optional(),
  })
  .superRefine((data, ctx) => {
    const url = httpUrl(data.HECTOR_PUBLIC_URL);
    if (data.HECTOR_ENV === 'production' && url?.protocol === 'http:') {
      ctx.addIssue({
        code: 'custom',
        message: 'must use https when HECTOR_ENV is production',
        path: ['HECTOR_PUBLIC_URL'],
      });
    }
    if (data.HECTOR_SANDBOX_ENABLED === 'true' && data.HECTOR_SANDBOX_IMAGE === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'is required when HECTOR_SANDBOX_ENABLED is true',
        path: ['HECTOR_SANDBOX_IMAGE'],
      });
    }
    if ((data.HECTOR_VAPID_PUBLIC_KEY === undefined) !== (data.HECTOR_VAPID_PRIVATE_KEY === undefined)) {
      const [missing, present] =
        data.HECTOR_VAPID_PUBLIC_KEY === undefined
          ? ['HECTOR_VAPID_PUBLIC_KEY', 'HECTOR_VAPID_PRIVATE_KEY']
          : ['HECTOR_VAPID_PRIVATE_KEY', 'HECTOR_VAPID_PUBLIC_KEY'];
      ctx.addIssue({ code: 'custom', message: `is required when ${present} is set`, path: [missing] });
    }
    if (
      data.HECTOR_VAPID_PUBLIC_KEY !== undefined &&
      data.HECTOR_VAPID_SUBJECT === undefined &&
      !isVapidSubject(data.HECTOR_PUBLIC_URL)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'is required when HECTOR_PUBLIC_URL is not https',
        path: ['HECTOR_VAPID_SUBJECT'],
      });
    }
  });

export function loadConfig(env: Record<string, string | undefined>): Config {
  const normalized: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && value !== '') normalized[key] = value;
  }
  const parsed = envSchema.safeParse(normalized);
  if (!parsed.success) {
    const issues: string[] = [];
    const seen = new Set<string>();
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? 'configuration');
      if (seen.has(name)) continue;
      seen.add(name);
      issues.push(`${name}: ${issue.message}`);
    }
    throw new ConfigError(issues);
  }
  const raw = parsed.data;
  const url = httpUrl(raw.HECTOR_PUBLIC_URL);
  if (url === null) throw new ConfigError([`HECTOR_PUBLIC_URL: ${originIssue}`]);
  return {
    env: raw.HECTOR_ENV,
    publicUrl: url.origin,
    publicOrigin: url.origin,
    rpId: url.hostname,
    httpPort: Number(raw.HECTOR_HTTP_PORT),
    databaseUrlApp: raw.HECTOR_DATABASE_URL_APP,
    databaseUrlAuth: raw.HECTOR_DATABASE_URL_AUTH,
    databaseUrlMigrate: raw.HECTOR_DATABASE_URL_MIGRATE,
    dbPoolMax: Number(raw.HECTOR_DB_POOL_MAX),
    logLevel: raw.HECTOR_LOG_LEVEL,
    logFormat: raw.HECTOR_LOG_FORMAT,
    trustedProxies: splitProxies(raw.HECTOR_TRUSTED_PROXIES).flatMap((item) => {
      const cidr = parseCidr(item);
      return cidr === null ? [] : [cidr];
    }),
    rpName: raw.HECTOR_RP_NAME,
    bodyLimitBytes: Number(raw.HECTOR_BODY_LIMIT_BYTES),
    rateIpPerMin: Number(raw.HECTOR_RATE_IP_PER_MIN),
    shutdownDrainMs: Number(raw.HECTOR_SHUTDOWN_DRAIN_MS),
    shutdownTimeoutMs: Number(raw.HECTOR_SHUTDOWN_TIMEOUT_MS),
    migrationsDir: raw.HECTOR_MIGRATIONS_DIR,
    secretKey: raw.HECTOR_SECRET_KEY,
    webDir: raw.HECTOR_WEB_DIR,
    integrationsDir: raw.HECTOR_INTEGRATIONS_DIR,
    providersFile: raw.HECTOR_PROVIDERS_FILE,
    maxToolSteps: Number(raw.HECTOR_MAX_TOOL_STEPS),
    internalToken: raw.HECTOR_INTERNAL_TOKEN,
    brokerUrl: raw.HECTOR_BROKER_URL === undefined ? undefined : new URL(raw.HECTOR_BROKER_URL).origin,
    brokerPort: Number(raw.HECTOR_BROKER_PORT),
    egressUrl: raw.HECTOR_EGRESS_URL === undefined ? undefined : new URL(raw.HECTOR_EGRESS_URL).origin,
    egressPort: Number(raw.HECTOR_EGRESS_PORT),
    egressTestOriginMap: parseOriginMap(raw.HECTOR_EGRESS_TEST_ORIGIN_MAP) ?? {},
    sandbox: {
      enabled: raw.HECTOR_SANDBOX_ENABLED === 'true',
      namespace: raw.HECTOR_SANDBOX_NAMESPACE,
      image: raw.HECTOR_SANDBOX_IMAGE,
      storageClass: raw.HECTOR_SANDBOX_STORAGE_CLASS,
      runtimeClassName: raw.HECTOR_SANDBOX_RUNTIME_CLASS,
      poolVolumes: Number(raw.HECTOR_SANDBOX_POOL_VOLUMES),
      poolPods: Number(raw.HECTOR_SANDBOX_POOL_PODS),
      browserTestOrigins: splitProxies(raw.HECTOR_SANDBOX_BROWSER_TEST_ORIGINS).map((origin) => new URL(origin).origin),
    },
    push: {
      vapid:
        raw.HECTOR_VAPID_PUBLIC_KEY === undefined || raw.HECTOR_VAPID_PRIVATE_KEY === undefined
          ? undefined
          : {
              publicKey: raw.HECTOR_VAPID_PUBLIC_KEY,
              privateKey: raw.HECTOR_VAPID_PRIVATE_KEY,
              subject: raw.HECTOR_VAPID_SUBJECT ?? url.origin,
            },
      expoAccessToken: raw.HECTOR_EXPO_ACCESS_TOKEN,
    },
  };
}

const commandRequirements: Record<Command, { variable: string; value: (config: Config) => string | undefined }[]> = {
  serve: [
    { variable: 'HECTOR_DATABASE_URL_APP', value: (config) => config.databaseUrlApp },
    { variable: 'HECTOR_DATABASE_URL_AUTH', value: (config) => config.databaseUrlAuth },
    { variable: 'HECTOR_SECRET_KEY', value: (config) => config.secretKey },
    { variable: 'HECTOR_INTERNAL_TOKEN', value: (config) => config.internalToken },
    { variable: 'HECTOR_BROKER_URL', value: (config) => config.brokerUrl },
  ],
  migrate: [{ variable: 'HECTOR_DATABASE_URL_MIGRATE', value: (config) => config.databaseUrlMigrate }],
  admin: [{ variable: 'HECTOR_DATABASE_URL_AUTH', value: (config) => config.databaseUrlAuth }],
  broker: [
    { variable: 'HECTOR_DATABASE_URL_AUTH', value: (config) => config.databaseUrlAuth },
    { variable: 'HECTOR_INTERNAL_TOKEN', value: (config) => config.internalToken },
  ],
  egress: [
    { variable: 'HECTOR_DATABASE_URL_AUTH', value: (config) => config.databaseUrlAuth },
    { variable: 'HECTOR_SECRET_KEY', value: (config) => config.secretKey },
  ],
};

export function requireFor(config: Config, command: Command): void {
  const issues = commandRequirements[command]
    .filter((requirement) => requirement.value(config) === undefined)
    .map((requirement) => `${requirement.variable}: required for ${command}`);
  if (issues.length > 0) throw new ConfigError(issues);
}
