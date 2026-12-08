---
title: Stop and resume a music conversion from the album — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Stop and resume a music conversion from the album (`plan.md`)

## Approach

Everything that interrupts a conversion already exists and is reused as is:

- `MusicAcquisitionService.stopConversion(row)` (`services/api/src/music-acquisition/music-acquisition.service.ts`)
  publishes `music-convert:cancel` when the conversion started, withdraws the BullMQ job otherwise,
  and deletes `<input>.convert.part` (segment-aware). Discard already calls it.
- `retryConversion(id, source)` in the same file is the model for resuming: flip the row to `READY`
  with `convertedAt`/`convertStartedAt` cleared and `convertOrphanCount: 0`, then
  `MusicConvertQueueService.enqueue(id)`, then `titleStatus.recomputeMusicTrack`.
- `MusicConversionService.details/started/converted/failed` already answer
  `error.music.download_gone` for any row that is not `READY` (`awaitingConversion`), so REQ-8 holds
  as soon as the paused row's status is `PAUSED`. The worker already abandons on cancel and on gone.

The new state is **no new column**: a track paused during its conversion is a `MusicTrackDownload`
with `status: PAUSED`, `relativePath` non-null and `convertedAt` null. Verified against every
writer of `relativePath`: a YouTube row gets it only from `musicTrackDownloaded` (`music-reports.service.ts`)
when it turns `READY`; a torrent row only at scan (`music-torrent.service.ts`) when it turns `READY`;
every path that pauses today (`stop`, `stopTorrent`, the YouTube hold) pauses rows that are
`PENDING`/`QUEUED`/`DOWNLOADING`, which never hold a `relativePath`. So the two kinds of `PAUSED`
are already told apart by facts the row holds. A `141` cue segment keeps `relativePath` pointing at
the shared image and `cueStartFrame` set; it follows the same path.

What changes:

- `stop(sourceId)` also pauses the source's live rows where `pendingConversion(row)` holds, inside
  the same album lock, then calls `stopConversion` on each with the **pre-update** row. For a torrent
  source, `stopTorrent` runs first as today and the conversion pause runs after it for the pressed
  album's source only (REQ-7).
- `start(sourceId)`, after the existing `musicEnabled` gate, resumes the source's paused-conversion
  rows (the `retryConversion` write and enqueue). The existing YouTube branch that turns `PAUSED`
  rows into `QUEUED` (download again) must now **exclude** rows with a `relativePath`; `startTorrent`
  gets the same exclusion defensively.
- `web` offers Stop while a track is `ENCODING`, and the shared-torrent confirmation only when the
  action actually reaches the torrent.

Alternative rejected: a new `SourceStatus` value or a `convertPausedAt` column. Both widen the
schema and every `status` switch for a fact the row already holds.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Stop/Play behaviour lives entirely in `music-acquisition/`; no contract change, so nothing blocks `web` |
| 2 | `web` | Its Stop button for `ENCODING` is useless until step 1 makes `downloadStop` act on it |
| 3 | `docs` | `docs/spec/graphql-contract.md` § 143 and the `music-convert:cancel` row |

Steps 1 and 2 can run **in parallel**: the SDL is unchanged and the behaviour `web` relies on
(`MusicTrackDownload.status` reading `PAUSED` after Stop, `ENCODING` after Play) is fixed by the spec.
The `web` album-page panel (REQ-1) is already in the working tree, uncommitted.

## Contract Freeze

The SDL is untouched. Frozen behaviour an implementer may be tempted to change:

- **No new error key for a late report.** It is `error.music.download_gone`, which the worker
  already treats as "abandon, remove what you wrote". A new key such as `error.music.convert_stopped`
  would reach a worker that does not know it and log it as a refused report.
- **Stop on nothing stoppable is not an error.** It returns the `Download` unchanged, as today.
- **No per-track Stop/Play mutation.** Album level only (spec § Out of Scope).

## Migrations

None.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Play's existing YouTube branch turns a paused-conversion row into `QUEUED` | silent: the track is downloaded again from YouTube, the kept input is orphaned on disk, the user sees it work | exclude `relativePath != null` from that branch; `music-acquisition.service.spec.ts` case that fails when the exclusion is dropped |
| `stopConversion` called with the post-update row | silent: `pendingConversion` reads `PAUSED`, returns early, the worker keeps converting, and its report is answered gone, so the CPU work is wasted and the track stays paused (benign) but Stop looks ineffective in the worker log | select rows before the update and pass those; spec asserts `publishCancel`/`withdraw` was called |
| The boot pass or orphan recovery requeues a paused conversion | silent: a stopped album starts converting by itself after a restart | both select `PENDING_CONVERSION` (`status: READY`) only; a spec case per entry point asserts a `PAUSED` row with `relativePath` is not enqueued |
| Torrent cleanup deletes the folder holding a paused input | silent data loss: Play then fails with `convert_unreadable` | `ACTIVE_ROW_WHERE` already counts `PAUSED` as active, so `finishIfDone` keeps the torrent and folder; spec case asserts it |
| Worker's `removeWritten` on a late `gone` deletes the input | the kept input disappears | the worker already passes `inputPath` as the never-delete guard (`127` rule); AC-7 checks the file on disk |
| Shared-torrent modal says "se frena para todos" when only conversions stop | misleading copy, no data effect | `web` shows the modal only when the action reaches the torrent (see `web/plan.md`) |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- music-acquisition
bin/npm web exec tsc -- --noEmit -p .
bin/npm web run lint
bin/comments api
bin/comments web
```

Manual pass, against the dev stack (note: dev files into the production library, so use an album
you want anyway):

1. AC-1: open `/music/albums/<id>` for an owned album with a download, then for one not in the library.
2. AC-2/AC-3: start a YouTube album with `music_conversion_enabled` on; while a track reads
   `ENCODING`, press Stop; check `docker compose logs worker` for `cancelled, reporting nothing`, the
   rows read `PAUSED`, and the inputs under the downloads root still exist. Press Play; the `music`
   log shows no new job and the tracks end `COMPLETED`.
3. AC-4: the same with a torrent album after completion; `docker compose logs api` shows no
   qBittorrent start/stop call.
4. AC-5: stop an album mid-conversion, `docker compose restart api worker`, confirm the rows stay `PAUSED`.
5. AC-6: delete one paused input by hand, press Play, the track reads `ERROR`.
6. AC-7: covered by the spec case for `converted()` on a `PAUSED` row; live only if the race is caught.
7. AC-8: Discard a paused track, its input is gone.
