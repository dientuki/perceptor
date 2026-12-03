---
title: Third-party keys entered by the administrator — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-03
status: Implemented
---

# PLAN: Third-party keys entered by the administrator (`plan.md`)

## Approach

Every key moves to the one storage the project already has for an administrator's credentials:
the `Setting` table, read through `SettingsService.getMap()`. Nothing new is invented.

- **OpenSubtitles** follows `121`'s provider credentials exactly. `opensubtitles_api_key` joins
  `opensubtitles_username`/`opensubtitles_password` in `subtitle-providers/registry.ts`'s
  `PROVIDER_SETTING_KEYS.OPENSUBTITLES`, outside `SETTINGS_CATALOG`, written only by
  `SubtitleProvidersService.save`/`remove`. `isConfigured` reads it from the map it already
  receives, which removes the `appKeyPresent` parameter threaded through `isConfigured`,
  `configuredKinds` and `anyProviderConfigured` today: one input fewer, not one more (Article X).
  `OpenSubtitlesClient` reads the key from the same `getMap()` call its `credentials()` already
  makes.
- **fanart.tv** keeps its existing catalog Setting, `fanart_client_key`, and `FanartClient` sends it
  as `api_key`, dropping `client_key`.
- **TheAudioDB** gets a catalog Setting, `theaudiodb_api_key`, seeded `123` with
  `backfillEmpty: false` so an administrator who empties it is not refilled at the next boot.
  `TheAudioDbClient` gains `SettingsService` (as `FanartClient` already has).
- **TMDB** keeps `movie_db_api_key`; only its seed stops reading `TMDB_API_KEY`.

With that, `clients/project-key.ts`, `clients/opensubtitles/key.ts` and `clients/fanart/key.ts` are
deleted, and the Dockerfile, build compose and release workflow lose every key path. The
alternative of keeping an `.env` override for development was rejected by the administrator
(spec REQ-8): one source, Settings.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the seed, the clients and the two new GraphQL fields `web` reads. |
| 2 | `web` | Renders `appKeySet` and sends `appKey`; needs the frozen contract, not the running `api`. |
| 2 | `infra` | Removes the build-time key paths. Independent of both code slices once the contract is frozen: `api` no longer reads `/app/secrets` after step 1, and nothing in `infra` is read by `web`. |
| 3 | `[docs]` | Root and service `CLAUDE.md`, `graphql-contract.md`, history, live pass. |

`web` and `infra` run in parallel after `api`. `infra` must not land on its own before `api`: an
image built without the key file while `api` still reads it would silently disable OpenSubtitles.
On the `music` branch they land together, so the order matters only for the task dependencies.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`.

- **`appKeySet` is non-null and `false` for `SUBDIVX`.** It looks like it should be nullable for a
  kind with no app key; `web` renders the row from one shape for both kinds, and `false` is what it
  shows.
- **`app_key_missing` keeps its key.** Its meaning moves from "the image lacks the key" to "the
  administrator did not enter it"; only the English and Spanish texts change. A new key would
  orphan the existing translations in `web`.
- **No GraphQL field for `theaudiodb_api_key` or `fanart_client_key`.** Both ride the existing
  `settings`/`updateSettings` catalog surface, like every other catalog Setting.

## Migrations

None in Prisma. The production seed (run on every boot) creates `opensubtitles_api_key` (`''`) and
`theaudiodb_api_key` (`'123'`, `backfillEmpty: false`) on an existing installation, and seeds
`movie_db_api_key` as `''` on a fresh one. An existing `movie_db_api_key` row is never touched by
the seed's create-only rule.

Reversibility: rolling back to an image that reads `/app/secrets` restores the old behaviour; the
extra Setting rows are inert to it.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| `theaudiodb_api_key` seeded without `backfillEmpty: false` | An administrator empties it, the next boot refills `123`, TheAudioDB is called again with no error anywhere | `api` seed test asserting an emptied row stays empty across a second seed run |
| `isConfigured` keeps a stale default `appKeyPresent` from the deleted file reader somewhere | OpenSubtitles reads configured with no key and every search fails with `unauthorized` | Remove the parameter entirely; registry test with the three keys present/absent |
| `OpenSubtitlesClient`'s session cache keyed by the key value | Changing the key in Settings reuses a token minted with the old key | The cache is already keyed by key; test that a new key logs in again |
| `FanartClient` still sends `client_key` | fanart.tv answers with the personal key counted twice, or rejects it | Client test asserting the URL carries `api_key` and no `client_key` |
| `infra` lands without `api` | Image has no key file, old `api` reads none, OpenSubtitles silently unavailable | Same branch, same release; `infra` task depends on the `api` slice gate |
| A key reaches a log line | Credential leaked to whoever reads `docker compose logs` | Existing redaction paths kept; AC-12 grep of the live log |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/comments api
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
grep -rn -- '--mount=type=secret' services/*/Dockerfile
grep -rn '/app/secrets' services/*/Dockerfile services/*/src
bin/build prod api
docker run --rm --entrypoint ls perceptor-api:local-prod /app/secrets
```

The two `grep`s print nothing (AC-1); the `docker run` fails with "No such file or directory"
(AC-2). `bin/build prod api` must succeed with no key in the environment.

Manual pass on the dev stack, after recreating `api` with the three variables removed from `.env`:

1. Boot: `bin/mysql -e "select \`key\`, value <> '' from settings where \`key\` in
   ('opensubtitles_api_key','theaudiodb_api_key','fanart_client_key','movie_db_api_key')"` shows
   `theaudiodb_api_key` set and the others as they were (AC-8, AC-9, AC-13).
2. Settings → Subtítulos: save OpenSubtitles with username and password only → refused (AC-5);
   save with an API key → configured, key shown as stored (AC-4); run a manual search on a film and
   read the `api` log (AC-4, AC-12).
3. Remove the provider → `opensubtitles_api_key` is `''` (REQ-4).
4. Settings → Música: enter a fanart.tv key, register an artist with a logo, read the debug log
   line for `api_key` and no `client_key` (AC-6); empty both keys and register another artist (AC-7,
   AC-14).
5. `updateSettings` with `opensubtitles_api_key` from the GraphQL playground → `not_editable`
   (AC-12).
6. `install.sh` in an empty scratch directory: no TMDB question, no key lines in `.env` (AC-10).
7. AC-3 and AC-11 are observed on the next RC: the release run without the two secrets, and the
   upgraded installation's OpenSubtitles row.
