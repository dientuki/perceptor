---
title: Music Cover Size and Genre Count Settings — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-05
status: Implemented
---

# PLAN: Music Cover Size and Genre Count Settings (`plan.md`)

## Approach

Both settings ride the generic settings machinery that already exists end to end:
`SETTINGS_CATALOG` (`services/api/src/settings/settings.catalog.ts`) declares them, the create-only
production seed (`services/api/prisma/seeds/settings.ts`) adds them to an installation that lacks
them, `SettingsService.updateMany` validates them, `SettingsService.getMap` reads them, and `web`'s
`updateSettingsAction` (`services/web/src/actions/settings.ts`) sends them. No new GraphQL operation,
no Prisma migration.

The one new validation concept is a range on an `int` setting. Rather than special-casing the two
keys inside `updateMany`, the catalog entry type gains optional `min`/`max`, and the existing `int`
branch checks them after its digits check. Today's only other `int` key, `media_server_port`,
declares no range and keeps its exact behaviour.

**Genres** are cut where they are cut today: `topGenres` in
`services/api/src/music-acquisition/music-filing.service.ts`, with the module constant
`MAX_GENRES = 3` replaced by the setting read in `details()`. The worker keeps writing whatever list
it receives; its MP3 branch already writes only the first genre (`music_tag.py`), which is exactly
REQ-9, so the worker's tag code does not change.

**Cover** work is split along the existing seam. `api`'s `MusicCoverService` decides *which* Cover
Art Archive image to stage (it is the only side that talks to CAA); the worker decides *how* to crop
and resize it (it is the only side with ffmpeg). The worker needs N, so `MusicFileDetails` gains
`coverSize` — the one contract change. The alternative, `api` cropping the image itself, was rejected:
`api` has no image tooling, and the worker already probes and resizes the staged cover in
`services/worker/src/music/cover.ts`.

Staging becomes tier-aware. CAA serves `front-250`, `front-500`, `front-1200` and `front` (original).
For a given N, `api` needs the smallest tier whose side is at least N (original above 1200). The
staged file name carries its tier (`<albumId>-<tier>.jpg`), so REQ-5's "reuse only if large enough"
is a file-existence check on the needed tier or any larger one — no image probing in `api`. Fetch
order for a miss: the needed tier and then each smaller tier on the edition (release), then the
same order on the release group. `drop()` deletes every tier of the album.

The worker's crop is one ffmpeg filter chain: centre crop to `min(iw,ih)` square (ffmpeg's `crop`
centres by default), then scale to `min(N, side)`. A staged cover that is already a square MJPEG with
side ≤ N is used as is, as today.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the catalog, the seed, the validation, the genre cut, the staging and the `coverSize` field the worker reads. Regenerates `schema.gql`. |
| 2a | `worker` | Reads `coverSize`; can start as soon as the contract below is frozen (it is, as of this plan). |
| 2b | `web` | Sends the two keys and renders the two new error keys; also only needs the frozen contract. |
| 3 | `orch` | `docs/spec/graphql-contract.md`, the root `CLAUDE.md` pipeline row and the service `CLAUDE.md` files. |

Steps 2a and 2b are independent of each other and may run in parallel with step 1: the contract is
frozen, and nothing in either needs `api` running to typecheck or unit-test. The live manual pass
needs all three.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will be tempted to change and must not:

- **`coverSize: Int!` is non-null and is always N, not the staged image's side.** The worker
  computes `min(N, side)` itself from the probed image. Do not make `api` report the staged size,
  and do not make the field nullable "for when there is no cover" — `coverPath` already carries that.
- **`MusicFileTags.genres` keeps its shape and is already cut.** The worker must not re-cut it, and
  `api` must not add a "max genres" field for the worker; the setting never crosses the boundary.
- **MP3 stays at one genre.** The worker's `music_tag.py` already does this; do not "fix" it to
  join the list (spec Out of Scope).
- **Error keys are `error.setting.expected_int` (existing) and `error.setting.out_of_range` with
  params `{ key, min, max }`.** Not a per-key error, not a generic `validation.*` key.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`web` and `worker`. Never patch it from inside one slice (Constitution, Article VIII).

## Migrations

None to the Prisma schema. Two rows in `Setting`, added by the production seed's existing
create-only path (it never overwrites a stored value):

1. `music_cover_size` = `500`.
2. `music_genres_max` = `3`.

Already-staged covers named `<albumId>.jpg` by `128` are left over for albums mid-filing at upgrade.
They are not reused (the new name carries the tier) and are not deleted by the new `drop()`; `drop()`
also removes the legacy `<albumId>.jpg` name so an in-flight album leaves nothing behind once filed.

Reversibility: rolling back the code leaves two unused `Setting` rows and possibly
`<albumId>-<tier>.jpg` files under `.perceptor/music-cover/` that the old code ignores. Harmless.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Crop filter wrong (crop after scale, or `force_original_aspect_ratio` left in) | Embedded cover is non-square or off-centre; no error anywhere | Unit test on the generated ffmpeg args in `worker`, plus AC-4 live with a non-square cover |
| Upscale slips in (`scale=N:N` instead of `min(N,iw)`) | 600 px cover embedded as a blurry 1000 px; no error | Test asserts the `min()` form; AC-3 live |
| `usableAsIs` still accepts a non-square image ≤ N | Non-square cover embedded unchanged | Test: a 400×300 MJPEG with N=500 is not usable as is |
| Wrong CAA tier chosen for N (e.g. 500 for N=600) | Every cover silently capped below N | Unit test of the tier choice at the boundaries (250, 251, 500, 501, 1200, 1201) |
| Staged cover reused after N raised | Tracks filed at the old, smaller size; no error | Tier in the staged file name; test that a staged `-500` is not reused for N=1000 and is for N=400 |
| Genre cut ignores the setting (constant left in place) | Every file keeps 3 genres whatever the admin chose | Filing service test with `music_genres_max` 1 and 10 |
| Range check on `media_server_port` added by accident | Valid ports refused | Range is opt-in per catalog entry; existing settings tests still pass |
| `web` sends an empty max while "Un género" selected | `expected_int`/`value_required` on every save | The radio writes one hidden `music_genres_max` input, always a number |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api test -- settings music-filing music-cover
bin/cli worker npx tsc --noEmit
bin/npm worker test -- cover
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments
```

Then the manual pass, on a dev stack with music enabled:

1. Open Settings → Música: "Tamaño de portada" reads 500, "Varios géneros" is selected with 3
   (AC-1). Select "Un género": the maximum input disappears; select "Varios géneros" again: it shows
   3 (AC-7).
2. Type 50 as cover size and save: the form shows "El valor de music_cover_size tiene que estar
   entre 100 y 3000"; reload, the stored values are unchanged (AC-8). Repeat with `updateSettings`
   for `music_genres_max: "11"` from the GraphQL playground.
3. Set cover size 1000, "Varios géneros" 5. Acquire an album with a ≥1200 px CAA cover and seven
   genres. `ffprobe` the embedded picture of a FLAC track: 1000×1000 (AC-2); `metaflac --list`:
   five `GENRE` entries in vote order; an MP3 of the same album: one `TCON` (AC-6).
4. Acquire an album whose CAA cover is 600×600 with N=1000: embedded 600×600 (AC-3). One whose cover
   is non-square with N=500: 500×500, centre kept, no bands (AC-4).
5. "Un género": a FLAC track carries one `GENRE`, the most voted (AC-5).
6. Block `coverartarchive.org` for the `api` container mid-album (or point at an album with no
   cover): tracks file without a cover and `api`'s log names every miss (AC-9). For the "original
   unreachable, 1200 used" half, set N=1500 on an album whose original exceeds the 5 MiB staging
   cap and check 1200×1200.
7. With an album's 500 px cover staged (filing in progress), raise N to 1000; the next filed track
   carries 1000 px (AC-10). Compare `sha256sum` of a track filed earlier before and after the change
   (AC-11).
