# 02 · Authentication, sessions, abuse protection, audit (M0)

Threat model: `SPEC.md` §10. Decisions D4–D15, D18.

## Secrets and tokens

`services/api/src/auth/tokens.ts`:

| Kind | Format | Storage |
|---|---|---|
| access token | `hct_a_` + base64url(32 random bytes) | `session_tokens.token_hash` = SHA-256 of the full string |
| refresh token | `hct_r_` + base64url(32 random bytes) | same |
| invite token | `hci_` + base64url(32 random bytes) | `invites.token_hash` |
| recovery code | 16 Crockford base32 chars from 10 random bytes, displayed `XXXX-XXXX-XXXX-XXXX` | `recovery_codes.code_hash` = SHA-256 of the normalized form (uppercase, `-` and whitespace removed, `O`→`0`, `I`/`L`→`1`) |

Randomness: `crypto.getRandomValues`. Comparisons happen by hash lookup in SQL, so no timing-sensitive
string compares exist in app code.

Constants (`auth/constants.ts`): `ACCESS_TTL_MS = 15 min`, `REFRESH_TTL_MS = 30 d`,
`DEVICE_TTL_MS = 90 d`, `CHALLENGE_TTL_MS = 5 min`, `LAST_SEEN_WRITE_INTERVAL_MS = 5 min`,
`RECOVERY_CODE_COUNT = 10`, `INVITE_MAX_TTL_HOURS = 24`.

## WebAuthn (D14)

Library: `@simplewebauthn/server`. Options:
- registration: `rpName = HECTOR_RP_NAME`, `rpID`, `userID` = 16 bytes of `users.id`, `userName` = email ?? display name,
  `userDisplayName` = display name, `attestationType: 'none'`, `authenticatorSelection: { residentKey: 'required', userVerification: 'required' }`,
  `supportedAlgorithmIDs: [-7, -8, -257]`, `excludeCredentials` = the user's existing passkeys, `timeout: 300000`.
- authentication: `rpID`, `allowCredentials: []` (discoverable), `userVerification: 'required'`, `timeout: 300000`.
- verification: `expectedOrigin` = public origin, `expectedRPID`, `requireUserVerification: true`.

Challenges: the flow picks the challenge id first (`crypto.randomUUID()`), builds the options (which
generate the challenge string), then `storeChallenge({id, challenge: options.challenge, purpose, userId?, inviteId?})`
inserts the `webauthn_challenges` row (expires in 5 min). `consumeChallenge(id, purpose)` runs
`update webauthn_challenges set consumed_at = $now where id = $1 and purpose = $2 and consumed_at is null and expires_at > $now returning *`.
No row → 400 `challenge_invalid`. A challenge is consumed **before** verifying the response, so a
failed verification burns it.

## Flows

All bodies are zod schemas in `@hector/protocol` (`04-api.md`). `device` in requests is
`{ name: string(1..80), client: 'web'|'native'|'cli' }`.

### Invite redeem (sign-up)
1. `POST /api/v1/auth/invite/options {token}`: rate-limit `invite:ip`. Look up the invite by hash where
   `used_at is null and revoked_at is null and expires_at > now`. If not found → 400 `invite_invalid`.
   Create an `invite` challenge with `invite_id` (and `user_id` null). **The new user's id is the challenge
   id**: the challenge's `user_id` column can't hold it (the FK points at a user who doesn't exist yet), and
   registration responses carry no user handle. Build the options with `userID` = the 16 bytes of the
   challenge id and return `{ challengeId, options, invite: { name, role } }`.
2. `POST /api/v1/auth/invite/verify {challengeId, token, response, device}`: rate-limit `invite:ip`.
   Consume the challenge (purpose `invite`). Verify the registration. In **one transaction** (auth pool):
   `update invites set used_at = now, used_by = <challengeId> where id = challenge.invite_id and token_hash = hash(token) and used_at is null and revoked_at is null and expires_at > now returning *`
   (0 rows → 400 `invite_invalid`), insert the user (id = challengeId, role and display_name from the invite,
   email from the invite), the passkey, 10 recovery codes and the device + tokens. After commit: audit
   `invite.redeemed`, `auth.passkey_added` (notify), `auth.session_created` (notify).
   Response: `{ user, recoveryCodes: string[10], session }`.

### Login
1. `POST /api/v1/auth/login/options {}`: rate-limit `auth:ip`. Create a `login` challenge. Return `{ challengeId, options }`.
2. `POST /api/v1/auth/login/verify {challengeId, response, device}`: rate-limit `auth:ip`. Consume the
   challenge. Find the passkey by `response.id`. If missing → audit `auth.login_failed` (`reason: unknown_credential`)
   and 401 `passkey_invalid`. If the user is disabled → 401 `passkey_invalid` (audit reason `user_disabled`).
   Check the `authfail:<userId>:<ip>` bucket **without** consuming; empty → 429. Require
   `response.response.userHandle` to decode to the passkey's user id. Verify. On failure: consume one
   token from `authfail:<userId>:<ip>`, audit `auth.login_failed`, return 401 `passkey_invalid`. On success:
   update `sign_count`, `last_used_at`, create the device and tokens, and audit `auth.session_created` (notify).
   Response: `{ user, session }`.
   A counter regression (new > 0 and ≤ stored) is a verification failure with audit reason `counter_regression`.

### Add passkey (signed in)
`POST /api/v1/me/passkeys/options {}` → `add_passkey` challenge for the current user, with `excludeCredentials`.
`POST /api/v1/me/passkeys/verify {challengeId, response, name?}` → consume (the challenge's `user_id` must equal the
session user, else `challenge_invalid`), verify, insert, audit `auth.passkey_added` (notify). Returns the passkey.

### Recovery
1. `POST /api/v1/auth/recovery/options {code}`: rate-limit `recovery:ip`. Find an unused code by hash whose
   user is active. If none → audit `auth.recovery_failed`, 400 `recovery_invalid`. Rate-limit
   `recovery:user:<id>`. Create a `recovery` challenge with that `user_id`. Return registration `{ challengeId, options }`.
2. `POST /api/v1/auth/recovery/verify {challengeId, code, response, device}`: rate-limit `recovery:ip`. Consume
   the challenge. Verify the registration. In one transaction: `update recovery_codes set used_at = now where code_hash = $h and user_id = challenge.user_id and used_at is null returning id`
   (0 rows → 400 `recovery_invalid`), insert the passkey, and create the device + tokens. Audit `auth.recovery_used` (notify)
   and `auth.passkey_added` (notify). Response: `{ user, session, remainingRecoveryCodes: number }`.

### Recovery codes regenerate
`POST /api/v1/me/recovery-codes` → deletes the user's codes, inserts 10 new ones, audit
`auth.recovery_regenerated` (notify), returns `{ recoveryCodes }`.

## Sessions (D5, D6)

`createDeviceSession(tx, {userId, device, ip, userAgent, now})` inserts the device
(`expires_at = now + DEVICE_TTL`), one access token (`now + ACCESS_TTL`) and one refresh token
(`min(now + REFRESH_TTL, device.expires_at)`), and returns
`{ deviceId, accessToken, refreshToken, accessExpiresAt, refreshExpiresAt }`.

Session in responses (`SessionInfo`):
- `client: 'native'|'cli'` → `{ deviceId, accessToken, refreshToken, accessExpiresAt, refreshExpiresAt }`.
- `client: 'web'` → `{ deviceId, accessExpiresAt, refreshExpiresAt }`, plus `Set-Cookie` for both tokens.

Cookies: in production `__Host-hector_at` and `__Host-hector_rt`, `HttpOnly; Secure; SameSite=Strict; Path=/`,
with `Max-Age` equal to the token lifetime. When the public URL is `http:` (dev only), the names are
`hector_at`/`hector_rt` without `Secure`.

### Authenticating a request (`requireSession`)
Token source: `Authorization: Bearer hct_a_…` if the header is present (cookies ignored), otherwise the
access cookie. Look up by hash, joining device and user:
`kind = 'access' and expires_at > now and device.revoked_at is null and device.expires_at > now and user.status = 'active'`.
No match → 401 `unauthorized` (expired-but-known token → 401 `session_expired`, so clients know to refresh).
Set `c.var.auth = { userId, role, deviceId, via: 'bearer'|'cookie' }`. Update `devices.last_seen_at/ip` only
when the stored value is older than `LAST_SEEN_WRITE_INTERVAL_MS`.

`requireAdmin` = `requireSession` + `role === 'admin'` else 403 `forbidden`.

### Refresh
`POST /api/v1/auth/refresh {refreshToken?}`: the token comes from the body (native/cli) or the refresh cookie (web).
Rate-limit `auth:ip`. In one transaction:
1. Select the refresh row by hash `for update`, joined to device and user. Not found → 401 `unauthorized`.
2. If `used_at` is set → revoke the device (`refresh_reuse`), audit `auth.refresh_reused` (notify) after commit, 401 `refresh_reused`.
3. If expired, device revoked or expired, or user disabled → 401 `session_expired`.
4. Set `used_at = now`, insert a new access token and refresh token (same device, same expiry rules), and update last-seen.
Response: `{ session }` in the same format as login, for the device's `client`.

### Logout and revocation
`POST /api/v1/auth/logout` (requires a session) → revoke the current device (`logout`) and clear cookies. 204.
Revoking a device sets `revoked_at`/`revoked_reason`. Its tokens stop working immediately, because every
lookup joins the device.

## CSRF (D7)
Middleware on `/api/*` for methods other than GET/HEAD/OPTIONS:
1. If `Authorization: Bearer` is present → pass.
2. If an `Origin` header is present: it must equal the public origin, else 403 `csrf_failed`.
3. If `Origin` is absent and the request has a `hector_at`/`hector_rt` cookie (either naming) → 403 `csrf_failed`.
The `client: 'web'` + no-Origin rule is enforced in the auth handlers: 400 `bad_request`.

## WebSocket
`GET /api/v1/ws` (upgrade). Auth: bearer header, or cookie, in which case `Origin` must equal the public origin
(else 403 before upgrade). On open, send `{"type":"hello","userId","deviceId"}`. On `{"type":"ping"}`, reply with
`{"type":"pong"}`. Every 60 s, re-validate the access token. If it's invalid, close with code 4401 and reason
`session_expired`. Any other message → close 4400. Max message 64 KiB.
Revalidation checks the access token the socket opened with, so a socket lives at most until that token expires
(15 min). Clients refresh, then reconnect when they get 4401; a reconnect after refresh is expected, not an error.

## Rate limits (D10)

### Layer 1: in-memory, per pod (`http/ip-rate-limit.ts`)
A token bucket per client IP: capacity = `HECTOR_RATE_IP_PER_MIN`, refill = that value / 60 per second.
Each request costs 1. When empty → 429 `rate_limited` with `Retry-After` (whole seconds, ≥ 1). Uses the
injected clock. The map is capped at 50 000 keys: when full, drop the entries that are fully refilled; if
it's still full, drop the oldest-updated 10%.

### Layer 2: Postgres (`auth/rate-limit.ts`)
`take(key, rule, cost = 1): Promise<{ allowed: boolean; retryAfterSec: number }>` and
`peek(key, rule)` (same result, without consuming). Atomic SQL (auth pool), with `$now` from the clock:

```sql
insert into rate_buckets (key, tokens, updated_at) values ($key, $capacity - $cost, $now)
on conflict (key) do update set
  tokens = greatest(-$capacity,
    least($capacity, rate_buckets.tokens + greatest(0, extract(epoch from ($now - rate_buckets.updated_at))) * $refillPerSec) - $cost),
  updated_at = $now
returning tokens
```
`allowed = tokens >= 0`. `retryAfterSec = tokens >= 0 ? 0 : ceil(-tokens / refillPerSec)`. Denied calls
still consume tokens, so hammering keeps the bucket empty (backoff).

| Rule | Key | Capacity | Refill |
|---|---|---|---|
| `authIp` | `auth:ip:<ip>` | 30 | 30 per 10 min |
| `inviteIp` | `invite:ip:<ip>` | 10 | 10 per hour |
| `recoveryIp` | `recovery:ip:<ip>` | 5 | 5 per hour |
| `recoveryUser` | `recovery:user:<userId>` | 5 | 5 per hour |
| `authFail` | `authfail:<userId>:<ip>` | 10 | 10 per hour |

Denied → 429 `rate_limited` + `Retry-After`. Stale-bucket cleanup is a scheduler job (M4).

## Audit (D9, D18)

`audit.write(event)` in `services/api/src/audit.ts` inserts through the auth pool, never inside the
transaction it describes, and logs+swallows its own failures (an audit failure never turns a success
into a 500). Fields: `action, actorUserId?, subjectUserId?, deviceId?, ip?, userAgent?, notify?, data?`.

Actions: `auth.session_created`, `auth.login_failed`, `auth.passkey_added`, `auth.passkey_removed`,
`auth.passkey_renamed`, `auth.recovery_used`, `auth.recovery_failed`, `auth.recovery_regenerated`,
`auth.refresh_reused`, `auth.logout`, `session.revoked`, `invite.created`, `invite.redeemed`,
`invite.revoked`, `user.disabled`, `user.enabled`, `admin.signout_all`.
`data` never holds tokens, codes, challenges or public keys.
