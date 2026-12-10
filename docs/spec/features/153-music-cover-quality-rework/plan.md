---
title: Music Cover Quality and Library Cover Rework — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-10
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music Cover Quality and Library Cover Rework (`plan.md`)

## Approach

Two pieces that share one seam: the worker's cover preparation.

**Quality.** `music_cover_quality` is one more `int` row in `api`'s settings catalog
(`services/api/src/settings/settings.catalog.ts`, beside `music_cover_size`), read through the
existing `musicTagSettings()` (`services/api/src/music-acquisition/music-file-tags.ts`) and handed
to the worker on both details types it already resolves (`MusicFileDetails`,
`MusicRetagItemDetails`). The worker's `prepareMusicCover()` (`services/worker/src/music/cover.ts`)
stops passing a fitting JPEG through (`usableAsIs` goes) and always writes a new JPEG.

The encoder changes from FFmpeg's `mjpeg` to **Pillow**, called from a new Python helper beside
`python/music_tag.py`. Reason: REQ-4 asks for quality N ± 2 as ImageMagick estimates it. That
estimate reads the IJG quantization tables, and Pillow's `quality=N` writes exactly those tables.
FFmpeg's `-q:v` is an integer qscale from 2 to 31 with no fixed mapping to IJG quality, so most
values of N could not be hit within ± 2. Pillow comes from Alpine's `py3-pillow` package (no
compile, the same pattern as `py3-numpy`), so this is an `[infra]` change to the worker image, as
`128`'s mutagen line was. The crop and the never-enlarge rule from `138` move into the helper
unchanged: centre crop to `min(w, h)`, Lanczos down to `min(side, min(w, h))`.

**Rework.** A library rework is **not** a new job type. It is one `144` `MusicAlbumRetag` per
album, flagged `coverOnly` and linked to a new `MusicCoverRework` row. Everything else is reused
from `144` without a second copy:

- the claim, started and finished reports and their idempotency;
- the orphan reconciliation on worker boot;
- `144` REQ-12's refusals (`assertNotRetagging` already sees an open cover-only retag);
- the per-album media-server notify (`MusicFilingService.notifyAlbum`, called by `afterRun` when
  `retagged > 0`);
- the worker's pre- and post-checks in `music-retag.job.ts`.

`MusicRetagService.start()`'s body is split so that one per-album transaction is shared by the
owner's retag and the admin's rework. The owner path still refuses a busy album; the rework counts
it as `albumsSkippedBusy` instead.

Spec decisions this plan carries out:

- **All items enqueued at start, plain FIFO** (spec NFR-3). There is no priority and no feeding
  loop, so there is nothing to resume after a restart.
- **The cover is fetched on demand** (spec, cross-service rules). A cover-only item's details
  carry `coverPath: null`. The worker extracts the embedded picture itself (mutagen, in the new
  helper), probes its size, and calls `stageMusicRetagCover` only when the picture is missing or
  smaller than `coverSize`. `api` answers through the existing `MusicCoverService.stage()`, which
  already reuses a staged tier on disk. The album's other items therefore cost no further fetch,
  and `afterRun`'s `dropCoverIfIdle` removes the staged file afterwards, as for `144`.
- **The cover-only write is a new mode of `music_tag.py`** (`coverOnly: true`). It replaces the
  front-cover picture(s) and leaves every other frame, comment or atom exactly as read. Re-using
  the full write with `keepProvenance` would rebuild the tags from `api`'s current data, which
  REQ-6 forbids.

The rework's counters are **derived, not stored**, except `albumsTotal` and `albumsSkippedBusy`,
which only the start knows:

- the file counters are sums over the linked `MusicAlbumRetag` rows;
- `albumsProcessed` is `albumsTotal − open linked retags`.

`COMPLETED` is written the first time either path finds no open linked retag:

- `afterRun` of the last album;
- a read of `musicCoverRework`.

That is how NFR-5's "never stays `RUNNING`" holds across an `api` restart and across an album
removed mid-rework (its retag rows cascade away and no `afterRun` ever fires). This departs from
the spec's Data Model row ("album and file counters" on the row). It is a storage detail behind an
unchanged SDL, chosen because stored counters would drift silently when a retag row cascades.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[orch]` constitution | Spec NFR-1: Article XII exception 4 must be widened **before any implementation**. Run `/constitution` to amend it; nothing below starts until it is merged into `docs/constitution.md`. |
| 1a | `api` | Owns the migration, the setting, the SDL and every resolver the other two read. |
| 1b | `[infra]` worker image | Adds `py3-pillow` to `services/worker/Dockerfile`'s `base` stage. It is independent of `api`, so it runs in parallel with 1a. The worker's helper tests need it. |
| 2a | `worker` | Consumes `coverQuality`, `coverOnly` and `stageMusicRetagCover`. Needs 1b's image (`bin/build dev worker`) to run its tests. |
| 2b | `web` | Consumes `musicCoverRework`, `startMusicCoverRework`, `coverOnly` and `noCover`. |
| 3 | `[docs]` | `docs/spec/graphql-contract.md` gets the 153 delta. The root `CLAUDE.md` pipeline rows for Transcode (music filing) and Notify get one sentence each. |

2a and 2b run in parallel once 1a is merged: the contract is frozen by this approval, and neither
consumer depends on the other.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of this approval. Things an implementer
will be tempted to change and must not:

- **`coverPath` is always `null` on a cover-only item**, even when `api` already has a staged
  cover. Filling it "to save a round trip" breaks AC-4: every album would trigger a stage.
- **`stageMusicRetagCover` returns `null` on a fetch failure; it never throws.** Only a deleted
  item answers `error.music.download_gone`. An error on a failed fetch would make the worker's
  `sendOrStop` treat the item as abandoned and skip REQ-7's third source (the small embedded
  picture).
- **`NO_COVER` carries no `reasonKey`** and is not a failure. It does not increment `failed`.
- **`musicCoverRework` does not call `assertMusicEnabled`;** `startMusicCoverRework` does.
- **`MusicAlbumRetag.coverOnly` is exposed to every owner, not only to administrators.** The album
  page must label the retag to whoever sees it (REQ-8).
- **`coverQuality` is `Int!` on both details types,** never optional. The worker's 75 default
  (NFR-6) is for a malformed value, not for a missing field.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`worker` and `web` (Constitution, Article VIII).

## Migrations

One migration, owned by `api`: `153_music_cover_rework`.

1. `CREATE TABLE music_cover_reworks`. Columns:
   - `id`;
   - `status` (`QUEUED`/`RUNNING`/`COMPLETED`, default `QUEUED`);
   - `albumsTotal`, `albumsSkippedBusy` (int, default 0);
   - `requestedById`;
   - `startedAt`, `finishedAt` (nullable).
2. `ALTER TABLE music_album_retags` adds three columns:
   - `coverOnly BOOLEAN NOT NULL DEFAULT false`;
   - `noCover INT NOT NULL DEFAULT 0`;
   - `coverReworkId INT NULL`, a foreign key to `music_cover_reworks.id` `ON DELETE SET NULL`,
     with an index.
3. `MusicRetagOutcome` gains `NO_COVER` (a MariaDB `ENUM` column alter on `music_album_retag_items`).
4. Setting: the production seed upserts `music_cover_quality = '75'` (`prisma/seeds/settings.ts`),
   so an upgrade gets it on `api`'s next boot (`PERCEPTOR_AUTO_MIGRATE`).

Existing rows: every `music_album_retags` row becomes `coverOnly = false`, `noCover = 0`,
`coverReworkId = NULL`, which is correct (they are full retags). There is no backfill.

Reversibility: dropping the table and columns and narrowing the enum is safe only while no item
holds `NO_COVER`. A rollback after a rework ran needs those items rewritten to `FAILED` first.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The cover-only write rebuilds a tag instead of keeping it | No error anywhere: a file comes back with different genres, a dropped `TXXX`, or reordered Vorbis comments | Worker test per container (MP3, Ogg/Opus, FLAC, M4A) through the real script: every frame, comment or atom except the picture is equal before and after (spec NFR-7). AC-3's `ffprobe` tag diff in the manual pass. |
| The quality setting is not what lands in the file | No error: covers stay at the old size, or at a quality nobody asked for | Unit test reads the written JPEG's quantization tables back with Pillow and compares them to `quality=N` at 50, 75 and 95. AC-1 and AC-3 check with `identify -format %Q` on the host. |
| `usableAsIs` survives somewhere | No error: a fitting quality-90 JPEG is still embedded as downloaded | `cover.spec.ts` case: a square 400 px JPEG at quality 95 with side 500 comes out re-encoded (different bytes, quality 75). |
| A rework stays `RUNNING` forever | The Settings button stays disabled and nothing reports a failure | `COMPLETED` is derived from "no open linked retag" on every read and in `afterRun`. `api` test: an album removed mid-rework (its retag rows deleted) still completes the rework on the next read. |
| Stored counters drift after an album is removed | Totals that never add up, silently | Counters are derived from the linked retag rows (Approach). |
| The extracted embedded picture is not the front cover (a back cover or booklet scan) | A wrong picture is reused in silence | The helper extracts only a front-cover picture (APIC/FLAC picture type 3; MP4 `covr`, which carries no type) and treats any other type as "no embedded picture". |
| Enqueuing the library makes acquisitions on every reworked album refuse for hours | Not silent (`retag_running` is shown), but surprising | Decided in spec NFR-3. The web confirmation states it. |
| A rework item claims a file an owner retag also targets | Two writes to one file | Impossible by construction: the per-album transaction takes `lockAlbum` and `assertNotRetagging` for both paths, and a busy album is skipped. |
| A non-admin reaches `startMusicCoverRework` | Library-wide write by any user | `AdminGuard` on the resolver, plus a test on the resolver metadata (AC-9, AC-12). |

## Verification

```bash
bin/cli api npx prisma migrate status
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/build dev worker
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments
```

Manual pass, on the dev stack. Dev music goes to `Music-dev` (see the memory note), so the files
reworked here are dev files only. Use a throwaway album, never the shared production library.

1. AC-2: Settings → Música shows "Calidad de la portada" = 75. Try 101 and `abc`.
2. AC-1: file an Apple album whose cover is larger than 1024 px (or set `music_cover_size` =
   1200). Run `ffmpeg -i track -an -c:v copy -f image2 c.jpg && identify -format '%wx%h %Q' c.jpg`.
3. AC-3: on an album filed with large covers, set 500 px / 75 and run the rework. Before and after:
   - the `ffprobe -show_entries format_tags:stream_tags` diff is empty;
   - `ffmpeg -i f -map 0:a -c copy -f md5 -` is unchanged;
   - `du -sh` of the folder drops.
4. AC-4: cut `api`'s outbound network (`docker network disconnect` from the external bridge, or
   block `coverartarchive.org`/`is1-ssl.mzstatic.com`) and rework again. `api` logs show no staging
   request.
5. AC-5…AC-7: on one album, keep an adopted track. Strip the picture from another file
   (`metaflac --remove --block-type=PICTURE`) with the network cut. `chmod 444` a third file.
   Compare `sha256sum` before and after.
6. AC-8: start a download on one album, then start the rework; the busy album is counted. While a
   cover-only retag is queued, add a magnet to that album.
7. AC-9: press the button twice. Call `startMusicCoverRework` with a non-admin token.
8. AC-10: run `docker compose kill worker` mid-item and `docker compose restart api` mid-rework.
9. AC-11: one `notifying the media server` line per changed album.
10. AC-12: `grep -rn "startMusicCoverRework\|coverOnly" services/*/src --include=*.ts`.
11. AC-13: start a YouTube download of a new album while the rework runs; it reads `ENCODING` until
    the queue drains, then files normally.
