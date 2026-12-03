---
title: Third-party keys entered by the administrator — api slice
service: api
last_updated: 2026-12-03
status: Implemented
---

# PLAN: Third-party keys entered by the administrator — `api` (`api/plan.md`)

## Scope

`api` stops reading any third-party key from a file or from its environment and reads all of them
from Settings: the OpenSubtitles API key as a new provider credential beside the username and
password, the fanart.tv key from the existing `fanart_client_key`, the TheAudioDB key from a new
seeded catalog Setting, and the TMDB key from `movie_db_api_key` without its environment backfill.
It exposes `SubtitleProvider.appKeySet` and accepts `SubtitleProviderInput.appKey`.

Not this slice: the Settings screens (`web`), the Dockerfile, compose files, `.env.example`,
`install.sh` and `release.yml` (`infra`), and every `CLAUDE.md` outside `services/api/` (`[docs]`).

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/clients/project-key.ts`, `project-key.spec.ts` | Deleted | No file or env key anywhere |
| `src/clients/opensubtitles/key.ts`, `key.spec.ts` | Deleted | Key comes from Settings |
| `src/clients/fanart/key.ts` | Deleted | Key comes from `fanart_client_key` |
| `src/subtitle-providers/registry.ts` | Modified | `appKey: 'opensubtitles_api_key'` in `PROVIDER_SETTING_KEYS.OPENSUBTITLES`; `isConfigured`/`configuredKinds`/`anyProviderConfigured` lose `appKeyPresent` and read the map |
| `src/subtitle-providers/subtitle-providers.service.ts` | Modified | `save` takes `appKey` (kept when null/empty, refused for `SUBDIVX`, `app_key_missing` when neither given nor stored); `remove` clears it; `read` fills `appKeySet` |
| `src/subtitle-providers/entities/…`, `dto/…` | Modified | `SubtitleProvider.appKeySet`, `SubtitleProviderInput.appKey`, with the descriptions in the spec delta |
| `src/clients/opensubtitles/client.ts` | Modified | `requireKey()` becomes async, reading `opensubtitles_api_key` from the same `getMap()` as `credentials()` |
| `src/subtitle-search/subtitle-search.driver.ts` | Modified | Boot warning reads the provider registry instead of the file; wording "no OpenSubtitles API key in Settings" |
| `src/clients/fanart/client.ts` | Modified | `projectKey()` removed; the key is `fanart_client_key`, sent as `api_key`, no `client_key` |
| `src/clients/theaudiodb/client.ts` | Modified | Injects `SettingsService`; key from `theaudiodb_api_key`; empty → `none` with no request; `THEAUDIODB_FREE_KEY` constant removed |
| `src/settings/settings.catalog.ts` | Modified | `theaudiodb_api_key: { kind: 'secret' }` |
| `prisma/seeds/settings.ts` | Modified | `opensubtitles_api_key: ''`; `theaudiodb_api_key: '123'` with `backfillEmpty: false`; `movie_db_api_key: ''` (no `process.env.TMDB_API_KEY`) |
| `src/i18n/messages.en.ts` | Modified | `app_key_missing`: "The OpenSubtitles API key is missing." |
| `src/database/seed/production-seed.spec.ts` | Modified | Drop the `TMDB_API_KEY` backfill cases; add the TheAudioDB and empty-key cases |
| `services/api/CLAUDE.md` | Modified | `clients/fanart`, `clients/theaudiodb`, `subtitle-search/` (the "application key is never a Setting" sentence), `subtitle-providers` |

## Existing code to reuse

- `src/subtitle-providers/registry.ts`'s `PROVIDER_SETTING_KEYS` and `SubtitleProvidersService.writeSettings` — the OpenSubtitles key is a third credential of the same provider, stored and cleared exactly like the password.
- `SubtitleProvidersService.save`'s "empty keeps the stored value" rule for `secret` — apply it unchanged to `appKey`.
- `ERROR_KEYS.SUBTITLE_PROVIDER_APP_KEY_MISSING` and `SUBTITLE_PROVIDER_FIELD_NOT_ALLOWED` — no new key.
- `FanartClient`'s existing `SettingsService` read of `fanart_client_key` and its redaction of every key in `failed(...)`'s `secrets` list — reuse it for the one key.
- `prisma/seeds/settings.ts`'s `backfillEmpty: false` (already used by `subtitle_provider_languages`).
- `OpenSubtitlesClient.credentials()`'s `getMap()` read; the session cache is already keyed by a hash that includes the key, so a changed key logs in again with no extra code.

## Steps

1. Registry: add `appKey` to the OpenSubtitles keys, make `isConfigured` require it from the map, drop `appKeyPresent` from all three functions and every caller.
2. `SubtitleProvidersService`: `save` (validation order: `field_not_allowed` for a Subdivx `appKey`, then `app_key_missing`, then the existing `incomplete`), `remove`, `read` with `appKeySet`; entity and DTO fields.
3. `OpenSubtitlesClient`: read the key from Settings; delete `opensubtitles/key.ts`.
4. Driver boot warning off the registry; delete `project-key.ts`.
5. `FanartClient`: one key, `api_key` only; delete `fanart/key.ts`.
6. `TheAudioDbClient`: key from `theaudiodb_api_key`; catalog entry.
7. Seed: the three rows above; remove the `TMDB_API_KEY` read.
8. English message; regenerate `src/schema.gql` by a dev boot and compare with the spec delta.
9. `services/api/CLAUDE.md`.

## Contract obligations

Expose exactly `SubtitleProvider.appKeySet: Boolean!` (false for `SUBDIVX`) and
`SubtitleProviderInput.appKey: String` (nullable), and raise the two errors in the spec's table
from `saveSubtitleProvider`. `opensubtitles_api_key` stays outside `SETTINGS_CATALOG`, so
`settings` never returns it and `updateSettings` refuses it with `error.setting.not_editable`.

## Tests

- `src/subtitle-providers/registry.spec.ts` (or the service spec): OpenSubtitles is configured only with all three keys; with the key absent and username/password present it is not — defends against a provider that reads configured and fails every search with `unauthorized`.
- `subtitle-providers.service.spec.ts`: save without a key given or stored → `app_key_missing`, nothing written; save with an empty `appKey` keeps the stored one; `SUBDIVX` with `appKey` → `field_not_allowed`; `remove` clears the key; `appKeySet` never carries the value.
- `src/clients/opensubtitles/client.spec.ts`: the `Api-Key` header is the Setting's value; an empty Setting raises `unauthorized` without a request.
- `src/clients/fanart/client.spec.ts`: the URL has `api_key=<fanart_client_key>` and no `client_key`; empty Setting → `none`, no request.
- `src/clients/theaudiodb/client.spec.ts`: the path uses the Setting's key; empty → `none`, no request.
- `production-seed.spec.ts`: `theaudiodb_api_key` created as `123`; an emptied row stays empty on a second run (the silent refill this plan's risk table names); `movie_db_api_key` is `''` even with `TMDB_API_KEY` set.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/comments api
grep -rn "app/secrets\|OPENSUBTITLES_API_KEY\|FANART_API_KEY\|TMDB_API_KEY" services/api/src services/api/prisma
```

All clean, the `grep` prints nothing, and the regenerated `src/schema.gql` differs from the
previous one by exactly the two fields of the spec delta.
