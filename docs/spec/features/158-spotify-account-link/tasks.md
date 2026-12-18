---
title: Spotify account link — Tasks
last_updated: 2026-12-11
status: Draft
---

# TASKS: Spotify account link (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]`, `[music]` or `[infra]` task. No container, queue or environment variable
changes; the Client ID is a Setting (Article XIII).

File ownership inside a service, which is what makes the `[P]` marks safe:

- `api`:
  - T002 owns `prisma/`, `src/settings/settings.catalog.ts`, `src/i18n/error-keys.ts` and
    `messages.en.ts`. It adds **every** key of the spec's error table at once.
  - T003 owns `src/clients/spotify-web-api/` only.
  - T004 and T005 own `src/spotify-account/` and run in sequence.
  - T005 alone touches `src/media/` and `src/app.module.ts`.
- `web`:
  - T006 owns `messages/{en,es}.json`, `src/types/` and `src/actions/spotify-account.ts`, and
    writes every string and key the slice needs.
  - T007 touches only `src/components/settings/`.
  - T008 touches only `src/app/(dashboard)/music/spotify/` and `src/components/music/spotify/`.
  - T007 and T008 only reference T006's keys, so two agents never edit the catalogs at once.

## Tasks

### Group 0 — contract docs

- [ ] **T001** `[docs]` Append a `## 158 — Spotify account link` section to
      `docs/spec/graphql-contract.md`, copied from `spec.md` § GraphQL Contract Delta:
      - `SpotifyAccountLinkState`, `SpotifyAccountLink`, `SpotifyLinkStart`;
      - `MediaCapabilities.spotifyLinkAvailable`;
      - `Query.spotifyAccount` and the four mutations;
      - the note that `checkSpotifyLink` answers failures as state, and `lastError` is
        `DownloadError` with `stage: "spotify"`;
      - the redirect-URI constant;
      - the error table (`error.media.type_disabled` and the ten `error.music.spotify_*` keys).

      → none

      *Done when:* `grep -c "spotifyLinkAvailable\|completeSpotifyLink\|error.music.spotify_" docs/spec/graphql-contract.md`
      is at least 3, and the section's SDL matches the spec's delta.

### Group 1 — `api`

T003 is independent of the schema and runs beside T002.

- [ ] **T002** `[api]` Schema, Setting and error keys, per `api/plan.md` steps 1 and 9:
      - `prisma/schema.prisma`: `enum SpotifyAccountLinkState`, `model SpotifyAccountLink`
        (`spotify_account_links`, `userId` unique with cascade, `accountId` unique,
        `refreshToken String? @db.Text`), and the back-relation on `User`;
      - the `spotify_account_link` migration;
      - `spotify_client_id` = `''` in `prisma/seeds/settings.ts`, and
        `spotify_client_id: { kind: 'string' }` in `settings.catalog.ts`, not masked;
      - the ten `error.music.spotify_*` keys in `src/i18n/error-keys.ts` and their English text in
        `messages.en.ts`.

      → T001

      *Done when:* `bin/cli api npx prisma migrate status` reports no pending migration,
      `bin/cli api npx --no tsc --noEmit` passes, and
      `bin/mysql -e "select value from settings where \`key\`='spotify_client_id'"` returns an
      empty value after a seed. (NFR-4.)
- [ ] **T003** `[api]` `[P]` Spotify Web API client in `src/clients/spotify-web-api/`
      (`client.ts`, `errors.ts`, `pkce.ts`, `types.ts`), per `api/plan.md` steps 2–3:
      - PKCE S256 and the authorize URL, with the four scopes and `show_dialog=true`;
      - `exchangeCode`/`refresh`/`me` with a 10 s timeout through one shared `RequestGate`;
      - the 429/`QUOTA_EXCEEDED`/`Retry-After` over 30 s/403/5xx mapping onto `SpotifyApiError`
        kinds;
      - logs of method, path and status only;
      - `client.spec.ts` and `pkce.spec.ts` from `api/plan.md` § Tests.

      → T001

      *Done when:* both specs pass in `bin/npm api test`, including:
      - one request on `QUOTA_EXCEEDED`;
      - exactly 3 retries on a plain 429;
      - the RFC 7636 test vector;
      - no captured log line containing the stub token or `code`.

      Each case is checked to fail with its rule removed. (AC-11.)
- [ ] **T004** `[api]` Link logic in `src/spotify-account/`, per `api/plan.md` steps 4–6:
      - `redirect-url.ts`;
      - `spotify-token.service.ts`: Redis cache, per-user single-flight refresh, rotation stored
        before use, `invalid_grant` → `EXPIRED` + token cleared + Redis key deleted;
      - `spotify-account.service.ts`: `start`/`complete`/`check`/`unlink`/`get`, with the state
        consumed by `GETDEL` before the exchange, `account_taken` checked and `P2002` caught,
        `check` never throwing for a Spotify failure, `unlink` working with music disabled, and
        `expiresAt` six calendar months on;
      - the three specs `redirect-url.spec.ts`, `spotify-token.service.spec.ts` and
        `spotify-account.service.spec.ts` from `api/plan.md` § Tests.

      → T002, T003

      *Done when:* the three specs pass in `bin/npm api test`, covering:
      - a used, unknown or foreign `state`;
      - the state consumed on a failed exchange;
      - single-flight;
      - NFR-2 rotation;
      - `invalid_grant`;
      - `FAILED` with the tokens kept;
      - `EXPIRED` making no HTTP call;
      - an empty Client ID;
      - music disabled.

      (AC-3, AC-6, AC-7, AC-8, AC-9, AC-10, AC-14 logic; NFR-2, NFR-5.)
- [ ] **T005** `[api]` GraphQL surface, per `api/plan.md` steps 7–8, 10:
      - `entities/spotify-account-link.entity.ts` (with the enum registered);
      - `spotify-account.resolver.ts`, with the `userId(principal)` guard and
        `@MaxLength(4096)` on `redirectedUrl`;
      - `spotify-account.module.ts`, exporting `SpotifyTokenService`, registered in
        `app.module.ts`;
      - `MediaCapabilities.spotifyLinkAvailable` in the entity and `read()`;
      - `spotify-account.resolver.spec.ts`: the serialised result does not contain the refresh
        token, and the service principal is refused;
      - the capability case in `media-capabilities.service.spec.ts`.

      → T004

      *Done when:* `bin/cli api npx --no tsc --noEmit` and `bin/npm api test` pass,
      `bin/comments api` passes, and `git diff services/api/src/schema.gql` shows exactly the
      spec's delta. `{ mediaCapabilities { spotifyLinkAvailable } spotifyAccount }` answers
      `false`/`null` on a fresh database. (AC-1's capability half, AC-14, AC-15.)

### Group 2 — `web`

Everything here depends on T005: the contract must be produced before anyone consumes it.

- [ ] **T006** `[web]` Types, actions and messages, per `web/plan.md` steps 1, 2 and 9:
      - `src/types/spotify-account.ts` (with `SPOTIFY_REDIRECT_URI` byte-identical to `api`'s);
      - `MediaCapabilities.spotifyLinkAvailable` in `src/types/media.ts` and the capabilities
        query;
      - `src/actions/spotify-account.ts`: five actions returning `{ ok, data | key, message }`,
        with `getSpotifyAccount` returning `null` on any error;
      - every `music.spotify.*`, `settings.music.spotify*` and `error.music.spotify_*` string in
        `messages/es.json` (the spec's exact Spanish) and `messages/en.json`.

      → T005

      *Done when:* `bin/cli web npx --no tsc --noEmit` passes, and the two catalogs carry the same
      key set: `bin/cli web node scripts/check-messages.mjs` exits 0.
- [ ] **T007** `[web]` `[P]` Settings → Música: `src/components/settings/MusicSpotifyPanel.tsx`
      (four numbered steps, the redirect URI with `CopyTextButton` imported from
      `components/music/devices/`, the `spotify_client_id` input), rendered by `SettingsForm.tsx`
      after `MusicArtworkPanel` and saved through the existing settings path.

      → T006

      *Done when:* typecheck passes, and on the dev stack Settings → Música shows the field and
      the URI. Pasting the copied URI reads exactly
      `http://127.0.0.1:43117/perceptor/spotify-callback`, and saving a value makes
      `spotifyLinkAvailable` true while `music_enabled` is on. (AC-1.)
- [ ] **T008** `[web]` `[P]` `/music/spotify`, per `web/plan.md` steps 4–7:
      - `page.tsx` with the music, availability and admin gates;
      - `SpotifyLinkFlow.tsx`: `window.open` in a new tab with a fallback link, the paste box that
        keeps its text on error, "Volver a empezar" on `spotify_link_expired`, and the message
        replacing the button on `spotify_not_configured`;
      - `SpotifyAccountCard.tsx`: state badge, dates through `formatDate`/`formatDateTime`,
        translated `lastError`, Comprobar shown inline, Desvincular with confirmation, and the
        link flow again while `EXPIRED`;
      - `SpotifyExpiryNotice.tsx`: `EXPIRED`, or within 14 days of `expiresAt`.

      → T006

      *Done when:* typecheck passes, and on the dev stack `/music/spotify` renders:
      - the no-link state;
      - a pasted invalid address showing `spotify_link_url_invalid` under the box with the text
        kept;
      - 404 for a non-admin with no Client ID;
      - the hint for an admin.

      (AC-7 screen; the rest is in T011's live pass.)
- [ ] **T009** `[web]` `/music`:
      - `page.tsx` fetches `getSpotifyAccount()` beside the capabilities and renders
        `SpotifyExpiryNotice` above the library;
      - `MusicLibraryToolbar.tsx` gains a Spotify `Link` beside Playlists, with the same class
        string, a `lucide-react` icon, and a `spotifyEntryVisible = spotifyLinkAvailable ||
        user.isAdmin` prop.

      → T008

      *Done when:* typecheck passes. With
      `bin/mysql -e "update spotify_account_links set linkedAt = now() - interval 170 day"`, both
      `/music` and `/music/spotify` show the advance notice. The entry is hidden for a non-admin
      with no Client ID. (AC-12.)

### Group 3 — verification and docs

- [ ] **T010** `[docs]` Update the docs:
      - root `CLAUDE.md`: a `158` sentence in the **Search catalog** / **Register title** music
        prose (per-user Spotify link via Web API + PKCE paste-back, `spotify_client_id` Setting,
        nothing read yet), the spec number in that row's spec column, and `spotify_client_id` in
        the Environment bullet about third-party keys being Settings;
      - `services/api/CLAUDE.md`: a `## Spotify account link (158)` section covering:
        - `clients/spotify-web-api/` versus `spotify-embed/` and `music-playlists/spotify-link.service.ts`;
        - `SpotifyTokenService` as the only way to get an access token (single-flight, rotation);
        - the Redis keys;
        - the shared `RequestGate`;
      - `services/web/CLAUDE.md`: the `/music/spotify` route;
      - a `docs/spec/history.md` entry with the measured typecheck/test counts.

      → T005, T009

      *Done when:* `grep -n "158" CLAUDE.md services/api/CLAUDE.md services/web/CLAUDE.md docs/spec/history.md`
      finds each file, and `bin/comments` passes.
- [ ] **T011** `[docs]` Walk the acceptance criteria. Run `plan.md` § Verification's commands,
      then its manual pass, which needs a real Personal-tier Spotify app owned by a Premium
      account, one allowed and one non-allowed Spotify user, and two Perceptor users. AC-2 to
      AC-10, AC-13 and AC-15 are only reachable that way; a criterion that cannot be run is left
      unticked with its blocker named for `/pending-acs`. Tick each box reached in `spec.md`, set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md`, and
      `status: Done` here.

      → T010

      *Done when:* every AC is either ticked or carries a named blocker, and
      `grep "^status" docs/spec/features/158-spotify-account-link/**/*.md` shows no `Draft` or
      `Approved`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
