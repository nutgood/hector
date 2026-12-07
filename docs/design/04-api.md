# 04 · HTTP API (M0)

Base path `/api/v1`. JSON only (`application/json`), camelCase, timestamps as ISO 8601 UTC strings.
Every request and response body has a zod schema in `@hector/protocol` (`packages/protocol/src/*.ts`),
named exactly as below. Handlers parse with these schemas; nothing else defines shapes. WebAuthn JSON
payloads (`options`, `response`) are typed as the `@simplewebauthn/server` JSON types and validated
loosely (`z.record(z.string(), z.unknown())`), because the library validates them in depth.

## Shared shapes (`packages/protocol/src/common.ts`)

```ts
DeviceInput      = { name: string(1..80, trimmed), client: 'web' | 'native' | 'cli' }
User             = { id: uuid, displayName: string, email: string | null, role: 'admin' | 'member', status: 'active' | 'disabled', createdAt: string }
SessionInfo      = { deviceId: uuid, accessExpiresAt: string, refreshExpiresAt: string, accessToken?: string, refreshToken?: string }
Device           = { id, name, client, userAgent, createdAt, lastSeenAt, lastSeenIp, expiresAt, revokedAt: string | null, revokedReason: string | null, current: boolean }
Passkey          = { id, name, deviceType: 'singleDevice' | 'multiDevice', backedUp: boolean, transports: string[], createdAt, lastUsedAt: string | null }
Invite           = { id, name, email: string | null, role, createdAt, expiresAt, usedAt: string | null, revokedAt: string | null, createdBy: uuid | null }
AuditEvent       = { id, at, action, actorUserId, subjectUserId, deviceId, ip, userAgent, notify, data }
ErrorBody        = { error: { code: string, message: string, requestId: string, details?: unknown } }
Page<T>          = { items: T[], nextCursor: string | null }
```

## Endpoints

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/healthz` | — | — | `{ok:true}` |
| GET | `/readyz` | — | — | `{ok:true}` / 503 |
| POST | `/api/v1/auth/invite/options` | — | `InviteOptionsRequest {token}` | `InviteOptionsResponse {challengeId, options, invite:{name, role}}` |
| POST | `/api/v1/auth/invite/verify` | — | `InviteVerifyRequest {challengeId, token, response, device}` | `InviteVerifyResponse {user, recoveryCodes, session}` |
| POST | `/api/v1/auth/login/options` | — | `{}` | `LoginOptionsResponse {challengeId, options}` |
| POST | `/api/v1/auth/login/verify` | — | `LoginVerifyRequest {challengeId, response, device}` | `LoginVerifyResponse {user, session}` |
| POST | `/api/v1/auth/recovery/options` | — | `RecoveryOptionsRequest {code}` | `RecoveryOptionsResponse {challengeId, options}` |
| POST | `/api/v1/auth/recovery/verify` | — | `RecoveryVerifyRequest {challengeId, code, response, device}` | `RecoveryVerifyResponse {user, session, remainingRecoveryCodes}` |
| POST | `/api/v1/auth/refresh` | refresh token | `RefreshRequest {refreshToken?}` | `RefreshResponse {session}` |
| POST | `/api/v1/auth/logout` | session | — | 204 |
| GET | `/api/v1/me` | session | — | `MeResponse {user}` |
| PATCH | `/api/v1/me` | session | `UpdateMeRequest {displayName}` | `MeResponse` |
| GET | `/api/v1/me/devices` | session | — | `{items: Device[]}` |
| DELETE | `/api/v1/me/devices/:id` | session | — | 204 (audit `session.revoked`); 404 if not the user's |
| GET | `/api/v1/me/passkeys` | session | — | `{items: Passkey[]}` |
| POST | `/api/v1/me/passkeys/options` | session | `{}` | `AddPasskeyOptionsResponse {challengeId, options}` |
| POST | `/api/v1/me/passkeys/verify` | session | `AddPasskeyVerifyRequest {challengeId, response, name?}` | `{passkey: Passkey}` |
| PATCH | `/api/v1/me/passkeys/:id` | session | `RenamePasskeyRequest {name}` | `{passkey}` |
| DELETE | `/api/v1/me/passkeys/:id` | session | — | 204; 409 `last_passkey` if it's the only one |
| POST | `/api/v1/me/recovery-codes` | session | `{}` | `{recoveryCodes: string[]}` |
| GET | `/api/v1/audit` | session | `?cursor&limit(1..100, default 50)` | `Page<AuditEvent>` (RLS: own events) |
| GET | `/api/v1/admin/users` | admin | — | `{items: User[]}` |
| POST | `/api/v1/admin/users/:id/disable` | admin | — | `{user}`; revokes all the user's devices (`user_disabled`); 409 `conflict` when disabling self |
| POST | `/api/v1/admin/users/:id/enable` | admin | — | `{user}` |
| GET | `/api/v1/admin/invites` | admin | — | `{items: Invite[]}` |
| POST | `/api/v1/admin/invites` | admin | `CreateInviteRequest {name(1..80), email?, role, ttlHours?(1..24, default 24)}` | `CreateInviteResponse {invite, token, url}` (`url` = `${publicUrl}/invite#${token}`) |
| DELETE | `/api/v1/admin/invites/:id` | admin | — | 204 (sets `revoked_at`); 409 if already used |
| GET | `/api/v1/admin/audit` | admin | `?cursor&limit` | `Page<AuditEvent>` (all) |
| POST | `/api/v1/admin/signout-all` | admin | — | 204; revokes every device of every user (`signout_all`), including the caller's |
| GET | `/api/v1/ws` | session | upgrade | see 02-auth § WebSocket |

Audit pagination: order `at desc, id desc`. The cursor is base64url of `"<at ISO>|<id>"`. An invalid
cursor → 400 `validation_failed`.

User-scoped reads and writes (`/me/*`, `/audit`, `/admin/invites`, `/admin/audit`) go through
`withUser` on the app pool. Pre-auth flows, token and session operations, `admin/users/*` status
changes and `signout-all` go through the auth store (D8).
