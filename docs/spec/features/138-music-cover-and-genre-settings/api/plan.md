---
title: Music Cover Size and Genre Count Settings — api slice
service: api
last_updated: 2026-12-05
status: Implemented
---

# PLAN: Music Cover Size and Genre Count Settings — `api` (`api/plan.md`)

## Scope

`api` declares, seeds and validates the two settings, cuts the genre list at `music_genres_max`,
stages a Cover Art Archive image large enough for `music_cover_size`, and exposes
`MusicFileDetails.coverSize`. It does **not** crop or resize anything (the worker does), does not
touch the tag writer (the worker's MP3 one-genre rule already holds), and does not change `web`'s
form or copy.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/settings/settings.catalog.ts` | Modified | `SettingCatalogEntry` gains optional `min`/`max`; two entries `music_cover_size` (`int`, 100–3000) and `music_genres_max` (`int`, 1–10); exported defaults `DEFAULT_MUSIC_COVER_SIZE = 500`, `DEFAULT_MUSIC_GENRES_MAX = 3` |
| `services/api/src/settings/settings.service.ts` | Modified | The `int` branch of `updateMany` enforces `min`/`max` when declared, throwing `SETTING_OUT_OF_RANGE` with `{ key, min, max }` |
| `services/api/src/i18n/error-keys.ts` | Modified | `SETTING_OUT_OF_RANGE: 'error.setting.out_of_range'` |
| `services/api/prisma/seeds/settings.ts` | Modified | Two create-only rows: `music_cover_size` = `'500'`, `music_genres_max` = `'3'` |
| `services/api/src/music-acquisition/music-filing.service.ts` | Modified | `details()` reads both settings once; `MAX_GENRES` removed; `topGenres` takes the max; `coverSize` returned; N passed to `cover.stage` |
| `services/api/src/music-acquisition/music-cover.service.ts` | Modified | Tier choice for N, tier-named staged files, reuse of a staged tier ≥ needed, ordered fallback, `drop()` removes every tier plus the legacy name |
| `services/api/src/music-acquisition/entities/music-file-details.entity.ts` | Modified | `coverSize: Int!` with the description from the spec |
| `services/api/src/schema.gql` | Regenerated | Only the `coverSize` field appears in the diff |
| `services/api/src/settings/settings.service.spec.ts` | Modified | Range suite |
| `services/api/src/music-acquisition/music-filing.service.spec.ts` | Modified | Genre cut and `coverSize` |
| `services/api/src/music-acquisition/music-cover.service.spec.ts` | New | Tier choice, reuse and fallback order |

## Existing code to reuse

- `SettingsService.getMap()` — how `MusicLibraryPathsService` and `MusicConversionService` read
  music settings. `MusicFilingService` injects `SettingsService` the same way (the module already
  provides it to `MusicLibraryPathsService`). Read the map **once** per `details()` call.
- The `int` branch in `SettingsService.updateMany` — extend it, do not add a second branch keyed
  on the setting name.
- The create-only loop in `prisma/seeds/settings.ts` — append rows; note the seed cannot import
  from `@/settings/...` (plain ts-node, no alias), so the literal `'500'`/`'3'` must match the
  catalog defaults, as `compression_resolution` already does.
- `MusicCoverService.fetchImage` — unchanged: content-type, size cap (5 MiB) and timeout stay. A
  CAA original over the cap is simply a miss that falls back to `1200` (spec AC-9).
- `MusicFilesService.deleteFile` — what `drop()` already uses; call it per tier name.
- How `music_library_layout`/`music_format` fall back to their default when the stored value is
  missing or unusable — do the same: a stored value that is not an in-range integer reads as the
  default (the setting may predate validation only on a hand-edited database, but never crash a
  filing on it).

## Steps

1. Catalog: add `min?`/`max?` to `SettingCatalogEntry`, the two entries and the two default
   constants.
2. Error key `SETTING_OUT_OF_RANGE`; in `updateMany`'s `int` branch, after the digits check, compare
   `Number(value)` with `min`/`max` when present. Nothing is written if any entry of the call fails
   (already true: validation happens before the upsert loop — keep it that way).
3. Seed rows.
4. Cover tiers in `music-cover.service.ts`:
   - tiers in order `250`, `500`, `1200`, `original`; CAA paths `front-250`, `front-500`,
     `front-1200`, `front` (original) under `/release/<editionMbid>/` and
     `/release-group/<mbid>/`;
   - `neededTier(n)`: the smallest numeric tier ≥ n, else `original`;
   - `stage(album, n)`: if a staged file exists for the needed tier or any larger one, return it;
     otherwise try release tiers from the needed one downward, then release-group tiers in the same
     order; the first success is written as `<albumId>-<tier>.jpg` (same `.part` + rename as today)
     and returned; all misses → log every miss, return `null`;
   - `stagedCoverPath(albumId, tier)` replaces the one-argument form; `drop(albumId)` deletes every
     tier plus the legacy `<albumId>.jpg`.
5. `music-filing.service.ts`: inject `SettingsService`; in `details()` read the map once, resolve
   `coverSize` and `genresMax` (default on a bad value), pass `coverSize` to `cover.stage`, pass
   `genresMax` down to `tags()` → `genres()` → `topGenres(rows, max)`; return `coverSize` on the
   details. Delete `MAX_GENRES`.
6. `coverSize` field on `MusicFileDetails`; regenerate `schema.gql` by booting `api` (Article IV,
   never hand-edited) and confirm the diff is only that field.

## Contract obligations

Expose exactly the delta in `../spec.md`:

- `MusicFileDetails.coverSize: Int!` — the stored `music_cover_size` (or 500 on a bad stored
  value), never the staged image's side, never null.
- `MusicFileTags.genres` — already cut to `music_genres_max`, vote order unchanged.
- `updateSettings` errors: `error.setting.expected_int` `{ key }` for a non-integer;
  `error.setting.out_of_range` `{ key, min, max }` for an out-of-range value; in both cases no
  entry of the call is written.

The delta is read-only. If it is wrong, stop and report.

## Tests

- `src/settings/settings.service.spec.ts` — a new `describe('SettingsService — int range')`:
  defends against an out-of-range cover size or genre count being stored and then silently
  producing absurd files. Cases: 99/3001 and 0/11 refused with `out_of_range` and the params; 100,
  3000, 1, 10 accepted; `media_server_port` = `70000` still accepted (no range declared); a refused
  entry in a multi-entry call writes nothing.
- `src/music-acquisition/music-filing.service.spec.ts` — extend `details`: defends against the
  setting being ignored (no error, every file keeps three genres). `music_genres_max` 1 → one genre,
  the most voted; 10 with seven genres → all seven in vote order; missing setting → 3; `coverSize`
  echoes the setting and is 500 when the stored value is garbage; `cover.stage` receives N.
- `src/music-acquisition/music-cover.service.spec.ts` (new, Article IX header) — defends against
  the staged image being too small for N with no error anywhere. `neededTier` at 100, 250, 251,
  500, 501, 1200, 1201, 3000; a staged `-500` reused for N=400 and not for N=1000; a staged `-1200`
  reused for N=600; fallback order with a mocked `fetch` (release needed tier → smaller release
  tiers → release-group tiers); every miss → `null`; `drop` deletes every tier and the legacy name.
  Use a real `mkdtemp` downloads root, as `media-roots.service.spec.ts` does, rather than mocking
  the filesystem.

The catalog constants and the entity field need no test of their own.

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api test -- settings music-filing music-cover
bin/npm api test
bin/comments api
```

All pass, and `git diff services/api/src/schema.gql` shows only `coverSize` added to
`MusicFileDetails`.
