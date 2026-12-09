import { expect, test } from 'bun:test';
import { type Command, ConfigError, loadConfig, type PushConfig, requireFor } from './config';

function capture(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

function captureConfigError(fn: () => unknown): ConfigError {
  const error = capture(fn);
  expect(error).toBeInstanceOf(ConfigError);
  return error as ConfigError;
}

const minimal = { HECTOR_PUBLIC_URL: 'https://example.com' };
const secretKey = 'QEb0qMe4/eyM+9uAoJICUwa23GwTft4N8y1dAmK/OjA=';
const internalToken = 'x'.repeat(32);
const vapidPublic = Buffer.alloc(65, 4).toString('base64url');
const vapidPrivate = Buffer.alloc(32, 9).toString('base64url');
const vapidKeys = { HECTOR_VAPID_PUBLIC_KEY: vapidPublic, HECTOR_VAPID_PRIVATE_KEY: vapidPrivate };

test('minimal production config applies every default', () => {
  expect(loadConfig(minimal)).toEqual({
    env: 'production',
    publicUrl: 'https://example.com',
    publicOrigin: 'https://example.com',
    rpId: 'example.com',
    httpPort: 8080,
    databaseUrlApp: undefined,
    databaseUrlAuth: undefined,
    databaseUrlMigrate: undefined,
    dbPoolMax: 10,
    logLevel: 'info',
    logFormat: 'json',
    trustedProxies: [],
    rpName: 'Hector',
    bodyLimitBytes: 1048576,
    rateIpPerMin: 300,
    shutdownDrainMs: 5000,
    shutdownTimeoutMs: 20000,
    migrationsDir: undefined,
    secretKey: undefined,
    webDir: undefined,
    integrationsDir: undefined,
    providersFile: undefined,
    maxToolSteps: 25,
    internalToken: undefined,
    brokerUrl: undefined,
    brokerPort: 8081,
    egressUrl: undefined,
    egressPort: 8090,
    egressTestOriginMap: {},
    sandbox: {
      enabled: false,
      namespace: 'hector-sandbox',
      image: undefined,
      storageClass: undefined,
      runtimeClassName: undefined,
      poolVolumes: 3,
      poolPods: 2,
      browserTestOrigins: [],
    },
    push: { vapid: undefined, expoAccessToken: undefined },
  });
});

test('every value can be overridden', () => {
  const config = loadConfig({
    HECTOR_ENV: 'development',
    HECTOR_PUBLIC_URL: 'https://dev.example.com:8443',
    HECTOR_HTTP_PORT: '9090',
    HECTOR_MAX_TOOL_STEPS: '200',
    HECTOR_DATABASE_URL_APP: 'postgres://app@localhost/hector',
    HECTOR_DATABASE_URL_AUTH: 'postgresql://auth@localhost/hector',
    HECTOR_DATABASE_URL_MIGRATE: 'postgres://owner@localhost/hector',
    HECTOR_DB_POOL_MAX: '25',
    HECTOR_LOG_LEVEL: 'debug',
    HECTOR_LOG_FORMAT: 'pretty',
    HECTOR_TRUSTED_PROXIES: '10.0.0.0/8,::1/128',
    HECTOR_RP_NAME: 'Family',
    HECTOR_BODY_LIMIT_BYTES: '2048',
    HECTOR_RATE_IP_PER_MIN: '50',
    HECTOR_SHUTDOWN_DRAIN_MS: '1000',
    HECTOR_SHUTDOWN_TIMEOUT_MS: '30000',
    HECTOR_MIGRATIONS_DIR: './migrations',
    HECTOR_SECRET_KEY: secretKey,
    HECTOR_WEB_DIR: './web',
    HECTOR_INTERNAL_TOKEN: internalToken,
    HECTOR_BROKER_URL: 'http://hector-broker:8081/',
    HECTOR_BROKER_PORT: '9091',
    HECTOR_EGRESS_URL: 'http://hector-egress:8090/',
    HECTOR_EGRESS_PORT: '9092',
    HECTOR_EGRESS_TEST_ORIGIN_MAP:
      'https://caldav.fastmail.com=http://fake-caldav.smoke.svc:8080/, https://a.example=https://b.example',
    HECTOR_SANDBOX_ENABLED: 'true',
    HECTOR_SANDBOX_NAMESPACE: 'sandboxes',
    HECTOR_SANDBOX_IMAGE: 'hector-sandbox:dev',
    HECTOR_SANDBOX_BROWSER_TEST_ORIGINS: 'http://127.0.0.1:8099',
    HECTOR_SANDBOX_STORAGE_CLASS: 'fast',
    HECTOR_SANDBOX_RUNTIME_CLASS: 'gvisor',
    HECTOR_SANDBOX_POOL_VOLUMES: '5',
    HECTOR_SANDBOX_POOL_PODS: '1',
    HECTOR_INTEGRATIONS_DIR: './integrations',
    HECTOR_PROVIDERS_FILE: '/etc/hector/providers/providers.json',
  });
  expect(config).toEqual({
    env: 'development',
    publicUrl: 'https://dev.example.com:8443',
    publicOrigin: 'https://dev.example.com:8443',
    rpId: 'dev.example.com',
    httpPort: 9090,
    databaseUrlApp: 'postgres://app@localhost/hector',
    databaseUrlAuth: 'postgresql://auth@localhost/hector',
    databaseUrlMigrate: 'postgres://owner@localhost/hector',
    dbPoolMax: 25,
    logLevel: 'debug',
    logFormat: 'pretty',
    trustedProxies: [
      { family: 4, bytes: Uint8Array.from([10, 0, 0, 0]), prefix: 8 },
      { family: 6, bytes: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), prefix: 128 },
    ],
    rpName: 'Family',
    bodyLimitBytes: 2048,
    rateIpPerMin: 50,
    shutdownDrainMs: 1000,
    shutdownTimeoutMs: 30000,
    migrationsDir: './migrations',
    secretKey,
    webDir: './web',
    integrationsDir: './integrations',
    providersFile: '/etc/hector/providers/providers.json',
    maxToolSteps: 200,
    internalToken,
    brokerUrl: 'http://hector-broker:8081',
    brokerPort: 9091,
    egressUrl: 'http://hector-egress:8090',
    egressPort: 9092,
    egressTestOriginMap: {
      'https://caldav.fastmail.com': 'http://fake-caldav.smoke.svc:8080',
      'https://a.example': 'https://b.example',
    },
    sandbox: {
      enabled: true,
      namespace: 'sandboxes',
      image: 'hector-sandbox:dev',
      storageClass: 'fast',
      runtimeClassName: 'gvisor',
      poolVolumes: 5,
      poolPods: 1,
      browserTestOrigins: ['http://127.0.0.1:8099'],
    },
    push: { vapid: undefined, expoAccessToken: undefined },
  });
});

const invalidCases: [string, Record<string, string>, string][] = [
  ['HECTOR_ENV invalid', { HECTOR_ENV: 'staging', HECTOR_PUBLIC_URL: 'https://example.com' }, 'HECTOR_ENV'],
  ['HECTOR_PUBLIC_URL missing', { HECTOR_ENV: 'development' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL with path', { HECTOR_PUBLIC_URL: 'https://example.com/app' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL with query', { HECTOR_PUBLIC_URL: 'https://example.com/?x=1' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL with hash', { HECTOR_PUBLIC_URL: 'https://example.com#frag' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL with credentials', { HECTOR_PUBLIC_URL: 'https://user:pw@example.com' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL not a url', { HECTOR_PUBLIC_URL: 'example.com' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL wrong scheme', { HECTOR_PUBLIC_URL: 'ftp://example.com' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_PUBLIC_URL http in production', { HECTOR_PUBLIC_URL: 'http://example.com' }, 'HECTOR_PUBLIC_URL'],
  ['HECTOR_SANDBOX_ENABLED invalid', { ...minimal, HECTOR_SANDBOX_ENABLED: 'yes' }, 'HECTOR_SANDBOX_ENABLED'],
  ['HECTOR_SANDBOX_IMAGE missing', { ...minimal, HECTOR_SANDBOX_ENABLED: 'true' }, 'HECTOR_SANDBOX_IMAGE'],
  ['HECTOR_SANDBOX_NAMESPACE invalid', { ...minimal, HECTOR_SANDBOX_NAMESPACE: 'Bad_NS' }, 'HECTOR_SANDBOX_NAMESPACE'],
  [
    'HECTOR_SANDBOX_RUNTIME_CLASS invalid',
    { ...minimal, HECTOR_SANDBOX_RUNTIME_CLASS: 'gVisor!' },
    'HECTOR_SANDBOX_RUNTIME_CLASS',
  ],
  ['HECTOR_MAX_TOOL_STEPS zero', { ...minimal, HECTOR_MAX_TOOL_STEPS: '0' }, 'HECTOR_MAX_TOOL_STEPS'],
  ['HECTOR_MAX_TOOL_STEPS too big', { ...minimal, HECTOR_MAX_TOOL_STEPS: '201' }, 'HECTOR_MAX_TOOL_STEPS'],
  ['HECTOR_MAX_TOOL_STEPS float', { ...minimal, HECTOR_MAX_TOOL_STEPS: '1.5' }, 'HECTOR_MAX_TOOL_STEPS'],
  ['HECTOR_HTTP_PORT zero', { ...minimal, HECTOR_HTTP_PORT: '0' }, 'HECTOR_HTTP_PORT'],
  ['HECTOR_HTTP_PORT too big', { ...minimal, HECTOR_HTTP_PORT: '65536' }, 'HECTOR_HTTP_PORT'],
  ['HECTOR_HTTP_PORT text', { ...minimal, HECTOR_HTTP_PORT: '12abc' }, 'HECTOR_HTTP_PORT'],
  ['HECTOR_HTTP_PORT float', { ...minimal, HECTOR_HTTP_PORT: '1.5' }, 'HECTOR_HTTP_PORT'],
  [
    'HECTOR_DATABASE_URL_APP wrong scheme',
    { ...minimal, HECTOR_DATABASE_URL_APP: 'mysql://x' },
    'HECTOR_DATABASE_URL_APP',
  ],
  [
    'HECTOR_DATABASE_URL_AUTH wrong scheme',
    { ...minimal, HECTOR_DATABASE_URL_AUTH: 'postgresql' },
    'HECTOR_DATABASE_URL_AUTH',
  ],
  [
    'HECTOR_DATABASE_URL_MIGRATE wrong scheme',
    { ...minimal, HECTOR_DATABASE_URL_MIGRATE: 'sqlite://x' },
    'HECTOR_DATABASE_URL_MIGRATE',
  ],
  ['HECTOR_DB_POOL_MAX zero', { ...minimal, HECTOR_DB_POOL_MAX: '0' }, 'HECTOR_DB_POOL_MAX'],
  ['HECTOR_DB_POOL_MAX too big', { ...minimal, HECTOR_DB_POOL_MAX: '101' }, 'HECTOR_DB_POOL_MAX'],
  ['HECTOR_LOG_LEVEL invalid', { ...minimal, HECTOR_LOG_LEVEL: 'verbose' }, 'HECTOR_LOG_LEVEL'],
  ['HECTOR_LOG_FORMAT invalid', { ...minimal, HECTOR_LOG_FORMAT: 'text' }, 'HECTOR_LOG_FORMAT'],
  ['HECTOR_TRUSTED_PROXIES invalid cidr', { ...minimal, HECTOR_TRUSTED_PROXIES: 'nonsense' }, 'HECTOR_TRUSTED_PROXIES'],
  [
    'HECTOR_TRUSTED_PROXIES bad prefix',
    { ...minimal, HECTOR_TRUSTED_PROXIES: '10.0.0.0/33' },
    'HECTOR_TRUSTED_PROXIES',
  ],
  ['HECTOR_RP_NAME too long', { ...minimal, HECTOR_RP_NAME: 'x'.repeat(65) }, 'HECTOR_RP_NAME'],
  ['HECTOR_BODY_LIMIT_BYTES too small', { ...minimal, HECTOR_BODY_LIMIT_BYTES: '1023' }, 'HECTOR_BODY_LIMIT_BYTES'],
  ['HECTOR_BODY_LIMIT_BYTES too big', { ...minimal, HECTOR_BODY_LIMIT_BYTES: '104857601' }, 'HECTOR_BODY_LIMIT_BYTES'],
  ['HECTOR_RATE_IP_PER_MIN zero', { ...minimal, HECTOR_RATE_IP_PER_MIN: '0' }, 'HECTOR_RATE_IP_PER_MIN'],
  ['HECTOR_RATE_IP_PER_MIN too big', { ...minimal, HECTOR_RATE_IP_PER_MIN: '100001' }, 'HECTOR_RATE_IP_PER_MIN'],
  ['HECTOR_SHUTDOWN_DRAIN_MS negative', { ...minimal, HECTOR_SHUTDOWN_DRAIN_MS: '-1' }, 'HECTOR_SHUTDOWN_DRAIN_MS'],
  ['HECTOR_SHUTDOWN_DRAIN_MS too big', { ...minimal, HECTOR_SHUTDOWN_DRAIN_MS: '60001' }, 'HECTOR_SHUTDOWN_DRAIN_MS'],
  [
    'HECTOR_SHUTDOWN_TIMEOUT_MS too small',
    { ...minimal, HECTOR_SHUTDOWN_TIMEOUT_MS: '999' },
    'HECTOR_SHUTDOWN_TIMEOUT_MS',
  ],
  [
    'HECTOR_SHUTDOWN_TIMEOUT_MS too big',
    { ...minimal, HECTOR_SHUTDOWN_TIMEOUT_MS: '300001' },
    'HECTOR_SHUTDOWN_TIMEOUT_MS',
  ],
  ['HECTOR_SECRET_KEY not base64', { ...minimal, HECTOR_SECRET_KEY: 'not base64!' }, 'HECTOR_SECRET_KEY'],
  ['HECTOR_SECRET_KEY not canonical', { ...minimal, HECTOR_SECRET_KEY: 'AB==' }, 'HECTOR_SECRET_KEY'],
  [
    'HECTOR_SECRET_KEY too short',
    { ...minimal, HECTOR_SECRET_KEY: Buffer.alloc(31, 7).toString('base64') },
    'HECTOR_SECRET_KEY',
  ],
  [
    'HECTOR_SECRET_KEY too long',
    { ...minimal, HECTOR_SECRET_KEY: Buffer.alloc(33, 7).toString('base64') },
    'HECTOR_SECRET_KEY',
  ],
  ['HECTOR_INTERNAL_TOKEN too short', { ...minimal, HECTOR_INTERNAL_TOKEN: 'x'.repeat(31) }, 'HECTOR_INTERNAL_TOKEN'],
  ['HECTOR_BROKER_URL with path', { ...minimal, HECTOR_BROKER_URL: 'http://broker:8081/rpc' }, 'HECTOR_BROKER_URL'],
  ['HECTOR_BROKER_URL wrong scheme', { ...minimal, HECTOR_BROKER_URL: 'ws://broker:8081' }, 'HECTOR_BROKER_URL'],
  ['HECTOR_BROKER_PORT zero', { ...minimal, HECTOR_BROKER_PORT: '0' }, 'HECTOR_BROKER_PORT'],
  ['HECTOR_BROKER_PORT too big', { ...minimal, HECTOR_BROKER_PORT: '65536' }, 'HECTOR_BROKER_PORT'],
  ['HECTOR_EGRESS_URL with path', { ...minimal, HECTOR_EGRESS_URL: 'http://egress:8090/fetch' }, 'HECTOR_EGRESS_URL'],
  ['HECTOR_EGRESS_PORT zero', { ...minimal, HECTOR_EGRESS_PORT: '0' }, 'HECTOR_EGRESS_PORT'],
  [
    'HECTOR_EGRESS_TEST_ORIGIN_MAP without target',
    { ...minimal, HECTOR_EGRESS_TEST_ORIGIN_MAP: 'https://caldav.fastmail.com' },
    'HECTOR_EGRESS_TEST_ORIGIN_MAP',
  ],
  [
    'HECTOR_EGRESS_TEST_ORIGIN_MAP with path',
    { ...minimal, HECTOR_EGRESS_TEST_ORIGIN_MAP: 'https://caldav.fastmail.com=http://fake:8080/dav' },
    'HECTOR_EGRESS_TEST_ORIGIN_MAP',
  ],
  [
    'HECTOR_VAPID_PRIVATE_KEY missing',
    { ...minimal, HECTOR_VAPID_PUBLIC_KEY: vapidPublic },
    'HECTOR_VAPID_PRIVATE_KEY',
  ],
  [
    'HECTOR_VAPID_PUBLIC_KEY missing',
    { ...minimal, HECTOR_VAPID_PRIVATE_KEY: vapidPrivate },
    'HECTOR_VAPID_PUBLIC_KEY',
  ],
  [
    'HECTOR_VAPID_PUBLIC_KEY wrong length',
    { ...minimal, ...vapidKeys, HECTOR_VAPID_PUBLIC_KEY: vapidPrivate },
    'HECTOR_VAPID_PUBLIC_KEY',
  ],
  [
    'HECTOR_VAPID_PRIVATE_KEY not base64url',
    { ...minimal, ...vapidKeys, HECTOR_VAPID_PRIVATE_KEY: `${vapidPrivate.slice(0, -1)}=` },
    'HECTOR_VAPID_PRIVATE_KEY',
  ],
  [
    'HECTOR_VAPID_SUBJECT wrong scheme',
    { ...minimal, HECTOR_VAPID_SUBJECT: 'http://example.com' },
    'HECTOR_VAPID_SUBJECT',
  ],
  [
    'HECTOR_VAPID_SUBJECT missing with an http public url',
    { HECTOR_ENV: 'development', HECTOR_PUBLIC_URL: 'http://localhost:8080', ...vapidKeys },
    'HECTOR_VAPID_SUBJECT',
  ],
];

for (const [name, env, variable] of invalidCases) {
  test(`config rejects ${name}`, () => {
    const error = captureConfigError(() => loadConfig(env));
    expect(error.issues.length).toBe(1);
    expect(error.issues[0]?.startsWith(`${variable}: `)).toBeTrue();
    expect(error.message).toBe(`invalid configuration: ${error.issues.join('; ')}`);
  });
}

test('several bad vars produce one issue per var in one ConfigError', () => {
  const error = captureConfigError(() =>
    loadConfig({
      ...minimal,
      HECTOR_ENV: 'staging',
      HECTOR_HTTP_PORT: '12abc',
      HECTOR_DB_POOL_MAX: '0',
      HECTOR_LOG_FORMAT: 'text',
    }),
  );
  expect(error.issues.map((issue) => issue.split(':')[0])).toEqual([
    'HECTOR_ENV',
    'HECTOR_HTTP_PORT',
    'HECTOR_DB_POOL_MAX',
    'HECTOR_LOG_FORMAT',
  ]);
  expect(error.message).toBe(`invalid configuration: ${error.issues.join('; ')}`);
});

test('http public url is accepted outside production', () => {
  const config = loadConfig({ HECTOR_ENV: 'development', HECTOR_PUBLIC_URL: 'http://localhost:8080' });
  expect(config.publicOrigin).toBe('http://localhost:8080');
  expect(config.rpId).toBe('localhost');
});

test('trailing slash is accepted and stripped from the origin', () => {
  const config = loadConfig({ ...minimal, HECTOR_PUBLIC_URL: 'https://example.com/' });
  expect(config.publicUrl).toBe('https://example.com');
  expect(config.publicOrigin).toBe('https://example.com');
});

test('publicOrigin and rpId derive from the url including a non-default port', () => {
  const config = loadConfig({ ...minimal, HECTOR_PUBLIC_URL: 'https://assist.example.com:8443' });
  expect(config.publicOrigin).toBe('https://assist.example.com:8443');
  expect(config.rpId).toBe('assist.example.com');
});

test('trusted proxies accept whitespace and empty items', () => {
  const config = loadConfig({
    ...minimal,
    HECTOR_TRUSTED_PROXIES: ' 10.0.0.0/8 ,, 192.168.0.0/16, ',
  });
  expect(config.trustedProxies).toEqual([
    { family: 4, bytes: Uint8Array.from([10, 0, 0, 0]), prefix: 8 },
    { family: 4, bytes: Uint8Array.from([192, 168, 0, 0]), prefix: 16 },
  ]);
});

test('an empty string for an optional var counts as unset', () => {
  const config = loadConfig({
    HECTOR_PUBLIC_URL: 'https://example.com',
    HECTOR_DATABASE_URL_APP: '',
    HECTOR_TRUSTED_PROXIES: '',
    HECTOR_LOG_LEVEL: '',
    HECTOR_MIGRATIONS_DIR: '',
    HECTOR_SECRET_KEY: '',
    HECTOR_PROVIDERS_FILE: '',
  });
  expect(config.databaseUrlApp).toBeUndefined();
  expect(config.trustedProxies).toEqual([]);
  expect(config.logLevel).toBe('info');
  expect(config.migrationsDir).toBeUndefined();
  expect(config.secretKey).toBeUndefined();
  expect(config.providersFile).toBeUndefined();
});

const serveUrls = {
  HECTOR_DATABASE_URL_APP: 'postgres://a',
  HECTOR_DATABASE_URL_AUTH: 'postgres://b',
  HECTOR_SECRET_KEY: secretKey,
  HECTOR_INTERNAL_TOKEN: internalToken,
  HECTOR_BROKER_URL: 'http://broker:8081',
};

const pushCases: Record<string, { env: Record<string, string>; expected: PushConfig }> = {
  'vapid subject defaults to the public url': {
    env: { ...minimal, ...vapidKeys },
    expected: {
      vapid: { publicKey: vapidPublic, privateKey: vapidPrivate, subject: 'https://example.com' },
      expoAccessToken: undefined,
    },
  },
  'vapid subject and expo token can be set': {
    env: { ...minimal, ...vapidKeys, HECTOR_VAPID_SUBJECT: 'mailto:ops@example.com', HECTOR_EXPO_ACCESS_TOKEN: 'tok' },
    expected: {
      vapid: { publicKey: vapidPublic, privateKey: vapidPrivate, subject: 'mailto:ops@example.com' },
      expoAccessToken: 'tok',
    },
  },
  'expo token alone leaves web push disabled': {
    env: { ...minimal, HECTOR_EXPO_ACCESS_TOKEN: 'tok' },
    expected: { vapid: undefined, expoAccessToken: 'tok' },
  },
};

for (const [name, tc] of Object.entries(pushCases)) {
  test(`push config ${name}`, () => {
    expect(loadConfig(tc.env).push).toEqual(tc.expected);
  });
}

const requireCases: [string, Command, Record<string, string>, string[]][] = [
  [
    'serve without any url',
    'serve',
    {},
    [
      'HECTOR_DATABASE_URL_APP',
      'HECTOR_DATABASE_URL_AUTH',
      'HECTOR_SECRET_KEY',
      'HECTOR_INTERNAL_TOKEN',
      'HECTOR_BROKER_URL',
    ],
  ],
  [
    'serve with app only',
    'serve',
    { HECTOR_DATABASE_URL_APP: 'postgres://a' },
    ['HECTOR_DATABASE_URL_AUTH', 'HECTOR_SECRET_KEY', 'HECTOR_INTERNAL_TOKEN', 'HECTOR_BROKER_URL'],
  ],
  [
    'serve without broker settings',
    'serve',
    { HECTOR_DATABASE_URL_APP: 'postgres://a', HECTOR_DATABASE_URL_AUTH: 'postgres://b', HECTOR_SECRET_KEY: secretKey },
    ['HECTOR_INTERNAL_TOKEN', 'HECTOR_BROKER_URL'],
  ],
  ['serve with everything', 'serve', serveUrls, []],
  ['migrate without url', 'migrate', {}, ['HECTOR_DATABASE_URL_MIGRATE']],
  ['migrate with url', 'migrate', { HECTOR_DATABASE_URL_MIGRATE: 'postgres://m' }, []],
  ['admin without url', 'admin', {}, ['HECTOR_DATABASE_URL_AUTH']],
  ['admin with auth url', 'admin', { HECTOR_DATABASE_URL_AUTH: 'postgres://b' }, []],
  ['broker without anything', 'broker', {}, ['HECTOR_DATABASE_URL_AUTH', 'HECTOR_INTERNAL_TOKEN']],
  ['broker without token', 'broker', { HECTOR_DATABASE_URL_AUTH: 'postgres://b' }, ['HECTOR_INTERNAL_TOKEN']],
  [
    'broker with everything',
    'broker',
    { HECTOR_DATABASE_URL_AUTH: 'postgres://b', HECTOR_INTERNAL_TOKEN: internalToken },
    [],
  ],
  ['egress without anything', 'egress', {}, ['HECTOR_DATABASE_URL_AUTH', 'HECTOR_SECRET_KEY']],
  ['egress with everything', 'egress', { HECTOR_DATABASE_URL_AUTH: 'postgres://b', HECTOR_SECRET_KEY: secretKey }, []],
];

for (const [name, command, urls, missing] of requireCases) {
  test(`requireFor ${name}`, () => {
    const config = loadConfig({ ...minimal, ...urls });
    const error = capture(() => requireFor(config, command));
    if (missing.length === 0) {
      expect(error).toBeUndefined();
    } else {
      expect(captureConfigError(() => requireFor(config, command)).issues).toEqual(
        missing.map((variable) => `${variable}: required for ${command}`),
      );
    }
  });
}
