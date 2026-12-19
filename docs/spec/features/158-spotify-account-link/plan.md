---
title: Spotify account link — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-11
status: Approved
---

# PLAN: Spotify account link (`plan.md`)

## Approach

`api` gains two new pieces, and `web` renders what they expose.

- **`src/clients/spotify-web-api/`** is the Spotify Web API client. It does PKCE, the token
  exchange, the refresh and `GET /me`, and owns NFR-3's 429/quota/timeout rules. `159` and `160`
  call the same client, so those rules live there and not in the module.
- **`src/spotify-account/`** is the module. It owns the `SpotifyAccountLink` model, the PKCE
  state in Redis, the access-token cache, and the four mutations and one query.

The names are chosen to avoid the two existing Spotify pieces, which have nothing to do with
accounts. `src/clients/spotify-embed/` reads `129`'s public embed page.
`src/music-playlists/spotify-link.service.ts` resolves a *pasted Spotify link* (`129` 0.2.0,
`152`). A new `SpotifyLinkService` or a `clients/spotify/` folder would sit right next to them
and get confused with them.

Reused, not rebuilt:

- `src/clients/request-gate.ts` (`RequestGate`). Its `pause(ms)` is the installation-wide hold
  after a 429. The quota belongs to the Client ID, which every user shares, so one user's 429 must
  hold everyone's calls.
- `src/clients/retry-after.ts` (`boundedRetryAfterMs`) reads `Retry-After`.
- `src/i18n/i18n-error.ts` + `src/i18n/error-keys.ts` + `src/i18n/messages.en.ts` build every
  keyed error.
- `MediaCapabilitiesService.assertMusicEnabled()` raises `error.media.type_disabled` for music.
  `MediaCapabilitiesService.read()` gains `spotifyLinkAvailable`.
- `RedisService` (`ioredis`) holds the PKCE state and the access token. The idioms are the
  `SET … EX … NX` pattern of `src/uploads/upload-tickets.service.ts` and `GETDEL` for single use.
- The `settings` catalog + seed + `MusicPanel` path: `spotify_client_id` is an ordinary
  `string` Setting, unmasked (spec § Contract).
- The per-user resolver guard of `src/music-devices/music-devices.resolver.ts`: the `userId()`
  helper refuses the service principal.
- `DownloadError` is the `lastError` shape, with `stage: "spotify"`.
- In `web`: the `/music/devices` page shape, `CopyTextButton` (`components/music/devices/`),
  `formatDate`/`formatDateTime` (`src/lib/format.ts`) and `getMediaCapabilities`.

The alternative of receiving the redirect on an HTTPS route of `web` was rejected by the user in
the spec (Context, Out of Scope). The loopback paste-back is the only flow.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the Setting, the client and the GraphQL surface `web` calls |
| 2 | `web` | Renders `spotifyAccount`/`spotifyLinkAvailable` and calls the four mutations |
| 3 | `[docs]` | `docs/spec/graphql-contract.md` gains the delta, the root `CLAUDE.md` pipeline table and `services/api/CLAUDE.md` gain a `158` note |

`web` may start in parallel with `api` once this plan is approved, because the contract is frozen
in `spec.md`. It can only be checked against a running `api` after step 1.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Implementers will
be tempted to change these and must not:

- **`checkSpotifyLink` does not throw for a Spotify failure.** It returns the link with `state`
  and `lastError` set. Throwing would look more natural inside the resolver. But `web` then loses
  the stored state it has to render, and `159`'s sync records failures the same way.
- **`completeSpotifyLink` *does* throw.** No link exists yet, so there is nothing to store an error
  on. A failed completion leaves the caller's previous link, if any, exactly as it was.
- **`unlinkSpotify` returns `true` even with no link, and works with music disabled.**
- **`expiresAt` is `linkedAt` + 6 calendar months**, computed by `api`. `web` never recomputes it
  from `linkedAt`. `web` does decide the 14-day advance notice from `expiresAt`, because it is
  presentation only.
- **`spotifyAccount` answers `null` with music disabled**, rather than throwing. The `/music`
  header reads it on every render.
- **The redirect URI is a constant on both sides** (`http://127.0.0.1:43117/perceptor/spotify-callback`),
  not a Setting and not a GraphQL field.
- **`spotify_client_id` is a `string` Setting, not `secret`, and is not masked.** It is not a
  secret, and masking it would hide from the administrator which app the installation is using.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, re-brief `api` and
`web` (Article VIII).

## Migrations

1. `spotify_account_link`: new enum `SpotifyAccountLinkState` (`LINKED`/`EXPIRED`/`FAILED`) and
   table `spotify_account_links`:
   - `userId` unique, FK to `User` with `onDelete: Cascade`;
   - `accountId` unique;
   - `spotifyUserId`;
   - `displayName` nullable;
   - `refreshToken` nullable, `@db.Text`;
   - `state` default `LINKED`;
   - `linkedAt`;
   - `lastCheckedAt` nullable;
   - `lastErrorKey` nullable.
2. Seed: `spotify_client_id` = `''`, create-only like every Setting seed.

No backfill. The table starts empty (NFR-4). Reversible by dropping the table, enum and Setting.
Nothing outside the module reads them.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Two refreshes for one user at once (Comprobar double-click now; `159`'s sync and a Comprobar later). Spotify may rotate the refresh token. | The second refresh sends a token the first one already replaced. Spotify answers `invalid_grant`, the link turns `EXPIRED` and its tokens are deleted. **The user is silently logged out** with nothing wrong on their side. | Single-flight per user in the token service: a refresh in progress is awaited, never started twice. `api` runs as one container, so an in-process map is enough. Unit test: two concurrent `accessToken(userId)` calls make one HTTP refresh. |
| Rotated refresh token not stored before use (NFR-2) | Works until the next refresh, then `invalid_grant` hours later, far from the cause | Persist the new refresh token in the same step that receives it, before caching the access token. Unit test in NFR-5's list. |
| Token leaks into a log | A generic `logger.warn(err)` on a failed `fetch` prints the request body or URL with `code`/`refresh_token` | The client logs `method path status` only (NFR-1). No error object is logged whole. A spec asserts that no captured log line contains the stub token. |
| Token leaks into GraphQL | A Prisma row spread into the entity mapper carries `refreshToken` | The entity has no token field, and the mapper builds the object field by field. The NFR-5 test serialises the resolver result and greps for the token. |
| `state` reused after a failed exchange | A captured address could be replayed | `GETDEL` the state **before** calling Spotify, so a failure also consumes it (REQ-3). The `userId` stored with the state must equal the caller's. |
| `QUOTA_EXCEEDED` retried | Burns the shared quota for every user of the installation | The client checks the 429 body before honouring `Retry-After`. Unit test (AC-11). |
| A long `Retry-After` blocks the request | A Comprobar hangs for minutes, and the GraphQL request times out with no key | A `Retry-After` over 30 s is not waited: the request fails at once with `spotify_unavailable` and the gate is paused for the full duration. Each wait is bounded by `boundedRetryAfterMs`. |
| Clock-based expiry drifts from Spotify's | The notice says "6 months" while Spotify expired it differently | The notice is advisory. The real state comes from `invalid_grant` only (REQ-6). |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/cli web npx --no tsc --noEmit
bin/comments
git diff services/api/src/schema.gql
```

`git diff services/api/src/schema.gql` must show exactly spec § GraphQL Contract Delta: one enum,
three types, one `MediaCapabilities` field, one query, four mutations.

Manual pass. This needs a real Spotify developer app owned by a Premium account, with one
allowed and one non-allowed Spotify user.

1. AC-1: Settings → Música shows the field, the redirect URI and the copy button. Save a Client
   ID, then check `spotifyLinkAvailable` and the `settings` result.
2. AC-2: link as the allowed user. Then
   `docker compose logs api | grep -i -E "refresh_token|access_token|BQ[A-Za-z0-9_-]{20}"` must be
   empty.
3. AC-3: paste the same address again, an address 11 minutes old, and an address issued to user
   A pasted as user B.
4. AC-4: AC-7 in order (non-allowed account, Cancel, second Perceptor user with the same Spotify
   account, `https://open.spotify.com/…`).
5. AC-8: Comprobar, then `bin/cli redis redis-cli DEL` the access-token key, then Comprobar again.
6. AC-9: revoke at `spotify.com/account/apps`, run Comprobar, then
   `bin/mysql -e "select state, refreshToken from spotify_account_links"`, then link again.
7. AC-10: point `api.spotify.com` and `accounts.spotify.com` at `127.0.0.1` in the `api`
   container's `/etc/hosts` (`bin/bash api`), delete the access-token key, run Comprobar, restore
   the file, run Comprobar again.
8. AC-11 is a unit test.
9. AC-12: `bin/mysql -e "update spotify_account_links set linkedAt = now() - interval 170 day"`,
   then reload `/music` and `/music/spotify`.
10. AC-13 to AC-15: Desvincular; with `music_enabled` off; with the Client ID empty; user B's
    `spotifyAccount`.
