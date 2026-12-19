---
title: Spotify account link — api slice
service: api
last_updated: 2026-12-11
status: Approved
---

# PLAN: Spotify account link — `api` (`api/plan.md`)

## Scope

`api` owns all of the following:

- the Spotify Web API client;
- the `SpotifyAccountLink` model and its migration;
- the `spotify_client_id` Setting;
- the PKCE state and the access-token cache in Redis;
- the GraphQL surface of `../spec.md` § GraphQL Contract Delta.

It does **not** read the user's library (`159`), acquire anything (`160`), or render any copy:
`web` translates every key. `worker`, `music` and the queues are untouched.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `enum SpotifyAccountLinkState`, `model SpotifyAccountLink` (`@@map("spotify_account_links")`), `User.spotifyAccountLink SpotifyAccountLink?` |
| `prisma/migrations/<ts>_spotify_account_link/` | New | The table, the enum, the FK with `ON DELETE CASCADE` |
| `prisma/seeds/settings.ts` | Modified | `{ key: 'spotify_client_id', value: '' }` |
| `src/settings/settings.catalog.ts` | Modified | `spotify_client_id: { kind: 'string' }` (not in `MASKED_SETTING_KEYS`) |
| `src/clients/spotify-web-api/client.ts` | New | `SpotifyWebApiClient`: `exchangeCode`, `refresh`, `me`, the 429/quota/timeout rules |
| `src/clients/spotify-web-api/errors.ts` | New | `SpotifyApiError` with a `kind`: `invalid_grant`, `access_denied`, `user_not_allowed`, `quota_exceeded`, `unavailable` |
| `src/clients/spotify-web-api/pkce.ts` | New | Verifier (43–128 chars, RFC 7636 alphabet), S256 challenge, `state`, authorize-URL builder, redirect-URI constant, scope list |
| `src/clients/spotify-web-api/types.ts` | New | Raw token response and `/me` shapes |
| `src/spotify-account/spotify-account.module.ts` | New | Imports Prisma, Redis, Settings, Media (capabilities) |
| `src/spotify-account/spotify-account.service.ts` | New | `start`, `complete`, `check`, `unlink`, `get` (REQ-2..REQ-9) |
| `src/spotify-account/spotify-token.service.ts` | New | `accessToken(userId)`: Redis cache, single-flight refresh, rotation, `invalid_grant` → `EXPIRED`. Exported for `159`. |
| `src/spotify-account/spotify-account.resolver.ts` | New | One query, four mutations, user principal only |
| `src/spotify-account/redirect-url.ts` | New | Parses the pasted address into `{ code, state }`, `{ error, state }` or invalid |
| `src/spotify-account/entities/spotify-account-link.entity.ts` | New | `SpotifyAccountLink`, `SpotifyLinkStart`, registered enum |
| `src/media/entities/media-capabilities.entity.ts`, `src/media/media-capabilities.service.ts` | Modified | `spotifyLinkAvailable` |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | The ten `error.music.spotify_*` keys of the spec's table (`spotify_not_configured`, `spotify_link_url_invalid`, `spotify_link_expired`, `spotify_link_denied`, `spotify_account_taken`, `spotify_user_not_allowed`, `spotify_unavailable`, `spotify_quota_exceeded`, `spotify_not_linked`, `spotify_reauth_required`) |
| `src/app.module.ts` | Modified | Register `SpotifyAccountModule` |

## Existing code to reuse

- `src/clients/request-gate.ts`: one `RequestGate` on the client, shared by every user, because
  the quota belongs to the Client ID. Its `pause(ms)` is the hold after a 429. Use 60 starts per
  30 s for now; `159` may tune it. Do not write another throttle.
- `src/clients/retry-after.ts`: `boundedRetryAfterMs(res, 30_000, 5_000)`.
- `src/clients/itunes/client.ts` / `src/clients/discogs/client.ts`: the client shape to copy
  (`@Injectable`, `Logger`, `AbortSignal.timeout`, `logger.debug(\`… ${path} ${res.status}\`)`).
  Log the path, never the query string or the body.
- `src/i18n/i18n-error.ts` (`i18nError.badRequest/conflict/forbidden/notFound/serviceUnavailable`)
  and `src/i18n/error-keys.ts` build every thrown error. The stored `lastErrorKey` is the same key
  string.
- `MediaCapabilitiesService.assertMusicEnabled()` for REQ-9, and `read()` for the new flag:
  `music_enabled === 'true' && (spotify_client_id ?? '').trim() !== ''`.
- `RedisService`:
  - PKCE: `SET perceptor:spotify:pkce:<state> <json {userId, verifier}> EX 600 NX`, consumed with
    `GETDEL`;
  - access token: `SET perceptor:spotify:access:<userId> <token> EX <expires_in − 60>`, deleted on
    unlink, `EXPIRED` and relink.

  `SET … EX … NX` already appears in `src/uploads/upload-tickets.service.ts`.
- `src/music-devices/music-devices.resolver.ts`: the `userId(principal)` security guard that
  refuses the service principal. Copy it with its doc comment (Article XI security-guard
  exception).
- `SettingsService.getMap()` to read the Client ID.
- `DownloadError` entity for `lastError`. Build it as
  `{ stage: 'spotify', key, params: null, message: messages.en[key] }`, the way other
  `lastError` mappers render their English message.
- Prisma `P2002` on `accountId` maps to `spotify_account_taken`, the same catch as `109`'s
  concurrent register.

## Steps

1. **Schema + migration + seed + catalog.** Run `bin/npm api run prisma:migrate` and name the
   migration `spotify_account_link`.
2. **`pkce.ts`.**
   - Verifier: `crypto.randomBytes(64)` base64url, trimmed to 64 chars.
   - Challenge: `sha256` base64url with no padding.
   - `state`: 32 random bytes base64url.
   - The authorize URL goes to `https://accounts.spotify.com/authorize` with `response_type=code`,
     `client_id`, `redirect_uri` (the constant), `scope` (the four, space-separated),
     `code_challenge_method=S256`, `code_challenge`, `state` and `show_dialog=true`.
3. **`client.ts`.**
   - `exchangeCode(clientId, code, verifier)` and `refresh(clientId, refreshToken)` POST
     form-encoded to `https://accounts.spotify.com/api/token`. There is no client secret: PKCE
     public client.
   - `me(accessToken)` GETs `https://api.spotify.com/v1/me`.
   - Every call goes through `gate.wait('foreground')`, with a 10 s timeout. Errors map as
     follows:
     - a 400 with `error: invalid_grant` → `invalid_grant`;
     - a 403 on `/me` → `user_not_allowed`;
     - another 403 → `unavailable`, with its path logged;
     - a 429 whose body contains `QUOTA_EXCEEDED` → `quota_exceeded`, no retry, and the gate is
       paused for its `Retry-After` when present;
     - another 429 → pause the gate for `Retry-After`, then retry, at most 3 retries;
     - a 429 whose `Retry-After` is over 30 s → pause the gate for the whole duration and fail
       now with `unavailable`;
     - a timeout, network error or 5xx → `unavailable`.

   No body and no URL query is logged.
4. **`spotify-token.service.ts`.** `accessToken(userId)` works as follows:
   1. Return the cached Redis token if one exists.
   2. Otherwise load the row. With no row, throw `spotify_not_linked`. With `refreshToken` null,
      throw `spotify_reauth_required`.
   3. Refresh through a per-user in-process `Map<userId, Promise>` (single-flight).
   4. If the response carries a `refresh_token`, update the row **first** (NFR-2), then cache
      the access token.
   5. On `invalid_grant`, in one update set `state = EXPIRED`,
      `lastErrorKey = spotify_reauth_required` and `refreshToken = null`, delete the Redis key,
      and rethrow.

   Export the service from the module, because `159` injects it.
5. **`redirect-url.ts`.** Parse with `new URL`. Protocol, host, port and pathname must equal the
   constant's. An `error` parameter gives `denied` (whatever its value, the state is still
   consumed). Otherwise `code` and `state` are required, or the address is invalid. Pure function.
6. **`spotify-account.service.ts`.**
   - `start(userId)`: assert music is enabled, then that the Client ID is set (else
     `spotify_not_configured`). Generate the state and verifier, `SET NX`, and return
     `{ authorizeUrl, expiresAt: now+10m }`.
   - `complete(userId, url)`:
     1. Assert music is enabled.
     2. Parse; invalid gives `spotify_link_url_invalid`.
     3. `GETDEL` the state. If it is missing or its `userId` is not the caller, throw
        `spotify_link_expired`.
     4. A `denied` address gives `spotify_link_denied`.
     5. `exchangeCode`, then `me`.
     6. Upsert by `userId` with `{ accountId: me.id… }`. Use Spotify's `account_id` when `/me`
        carries it, else `id`; `spotifyUserId = me.id`. Also set `displayName`, `refreshToken`,
        `state LINKED`, `linkedAt now`, `lastCheckedAt now` and `lastErrorKey null`.
     7. An `accountId` held by another user gives `spotify_account_taken`: check before writing,
        and also catch `P2002`.
     8. Cache the access token.

     Client errors are thrown as their keys: `user_not_allowed` is forbidden, and
     `unavailable`/`quota_exceeded` are service-unavailable. A failure writes nothing to an
     existing link.
   - `check(userId)`:
     - No row gives `spotify_not_linked`.
     - A row already `EXPIRED` with no token is returned as is, without calling Spotify.
     - Otherwise get `accessToken`, then `me`. Success sets `LINKED`, `displayName`,
       `lastCheckedAt` and `lastErrorKey null`. `invalid_grant` is already handled in step 4;
       return the link.
     - Any other client error sets `FAILED` + key (tokens kept) and returns the link.
     - Never throw for a Spotify failure.
   - `unlink(userId)`: `deleteMany({ userId })`, delete the Redis key, return `true`. No music
     check.
   - `get(userId)`: `null` with music disabled or no row. Otherwise the mapped entity, with
     `expiresAt = linkedAt + 6 calendar months` (`setMonth`).
7. **Resolver.** `spotifyAccount`, `startSpotifyLink`, `completeSpotifyLink(redirectedUrl)`,
   `checkSpotifyLink` and `unlinkSpotify`, each through `userId(principal)`. `redirectedUrl` gets
   `@MaxLength(4096)`.
8. **Capabilities.** Add `spotifyLinkAvailable` to the entity and to `read()`.
9. **Error keys + English messages.**
10. `bin/comments api`, typecheck, tests. Confirm `git diff src/schema.gql` matches the spec.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta: the enum `SpotifyAccountLinkState`, the
types `SpotifyAccountLink` and `SpotifyLinkStart`, `MediaCapabilities.spotifyLinkAvailable`,
`Query.spotifyAccount`, and the four mutations. Use the field names, nullability and every error
condition of the table as written. `lastError` is `DownloadError` with `stage: "spotify"`.

No token, verifier or `state` value is ever a GraphQL field. The authorize URL carries the
challenge and `state` by design.

## Tests

Article IX: every one of these fails silently if broken. Each case must be checked to fail when
its rule is removed (fault injection).

- `src/clients/spotify-web-api/client.spec.ts`:
  - a `QUOTA_EXCEEDED` 429 makes exactly one request (AC-11);
  - a plain 429 is retried 3 times, then gives `unavailable`;
  - a `Retry-After` over 30 s is not waited;
  - a 403 on `/me` gives `user_not_allowed`, a 403 elsewhere gives `unavailable`;
  - `invalid_grant` is recognised;
  - no logged line contains the stub token or the `code` (a spy on `Logger`).
- `src/clients/spotify-web-api/pkce.spec.ts`: the S256 challenge matches RFC 7636's test vector;
  the authorize URL carries the four scopes, `show_dialog=true` and the exact redirect URI.
- `src/spotify-account/redirect-url.spec.ts`:
  - wrong host, port, path or scheme is invalid;
  - `https://open.spotify.com/…` is invalid;
  - an address with `error=access_denied` is denied;
  - an address with a missing `code` is invalid.
- `src/spotify-account/spotify-token.service.spec.ts`:
  - two concurrent `accessToken` calls make one refresh (single-flight);
  - a rotated refresh token is stored before the access token is cached (NFR-2);
  - `invalid_grant` leaves `EXPIRED`, a null `refreshToken` and the Redis key deleted (NFR-5);
  - a cached token makes no HTTP call.
- `src/spotify-account/spotify-account.service.spec.ts`:
  - a used, unknown or other user's `state` gives `spotify_link_expired`;
  - the state is consumed even when the exchange fails;
  - an `accountId` held by another user gives `spotify_account_taken` and writes nothing;
  - `check` turns a client failure into `FAILED` with the tokens kept and does not throw;
  - `check` on an `EXPIRED` row makes no HTTP call;
  - `unlink` with music disabled still deletes;
  - `start` with an empty Client ID gives `spotify_not_configured`;
  - `get` with music disabled gives `null`;
  - `expiresAt` is six months on.
- `src/spotify-account/spotify-account.resolver.spec.ts`: a resolved `SpotifyAccountLink`
  serialised to JSON does not contain the stored refresh token (NFR-5); the service principal is
  refused.
- `src/media/media-capabilities.service.spec.ts` (extend if present): `spotifyLinkAvailable` is
  false with music off or a blank Client ID.

Not owed a test: the entity, the module wiring and the migration. `prisma migrate status` and the
schema diff cover them.

## Done when

```bash
bin/cli api npx --no tsc --noEmit        # 0 errors
bin/npm api test                          # green, new suites included
bin/cli api npx prisma migrate status    # up to date
bin/comments api                          # clean
git diff services/api/src/schema.gql     # exactly the spec's delta
```
