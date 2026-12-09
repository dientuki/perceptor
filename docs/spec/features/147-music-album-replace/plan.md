---
title: Music Album Replace — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Album Replace (`plan.md`)

## Approach

A replace is three existing things wired together for one album: `146`'s clean, `131`'s music
torrent source and scan, and `068`'s upload session. Very little is new. The new part is the order
the three run in, and two guards that keep them from stepping on each other.

- **One replace routine, two callers.** `api` gets one album-scoped routine. It unwinds every other
  source of the album, creates one live download row per track on the new source, whatever the
  track's status, and creates the replace's clean run. The torrent/magnet path
  (`MusicTorrentService.attachAll`, single-album call only) and the upload close
  (`finishMusicAlbumUpload`) both call it, and both call it only **after** the new source is
  accepted: after `qbittorrent.add` succeeds, or at close time for an upload. That is REQ-11 and
  REQ-12. Today `attachAll` unwinds the busy source *before* `add`, so a rejected add has already
  cancelled the old download. The order is reversed for the album path. The artist path
  (`addTorrentToMusicAlbums`) keeps today's code untouched.
- **The clean is `146`'s, with a replace flag.** The run and item writer moves out of
  `MusicCleanService.start` into a helper in `music-acquisition/` that both `start` and the replace
  routine call. A helper is needed because `music-clean/` imports `music-acquisition/`, so the
  reverse import would be a module cycle. The replace variant skips `146`'s busy check (the new
  source is in flight by design) and the `clean_nothing` refusal (no file means no run). It covers
  adopted tracks with `allowAdopted: true` and records `MusicAlbumClean.replaceSourceId`. Claim,
  start, settle, orphans and `afterRun` stay `146`'s code, with three changes:
  1. `claim` refuses an adopted item only when `allowAdopted` is false.
  2. `settle` discards only rows that are **not** on `replaceSourceId`.
  3. A `REFUSED`/`FAILED` item of a replace withdraws that track from the replace source (REQ-9).
- **Filing waits for the clean (REQ-8).** The `music-convert` queue is FIFO with concurrency 1, and
  the clean items are enqueued before any conversion of the new source can exist. That gives the
  order in the normal case, but a crash requeue can reorder it. So `api` also refuses to file while
  the album has an open clean:
  - `MusicConversionService.converted` skips `enqueueFiling`;
  - `MusicFilingService.details` answers `download_gone`, which the worker already treats as
    "report nothing, touch nothing" (`music-file.job.ts`);
  - the filing backfill and orphan passes skip a cleaning album;
  - the clean's `afterRun` enqueues the album's converted-not-filed rows once the run completes.
- **Upload = a torrent-less music source.** A music upload session is a `LOCAL_FOLDER` `MediaSource`
  with `musicAlbumId`, `PENDING`, its own folder under `imports/`, and no rows until close. The tus
  session branch (`uploads.service.ts`, `mediaSourceId` metadata) is generalized from "open season
  session" to "open season **or** music album session the caller owns". The music branch refuses a
  non-audio, non-`.cue` filename at create time. Close readies the source and enqueues `131`'s
  `music-torrent-scan`. `scanDetails` already walks the folder when there is no info hash. The
  scan, match, cue split, conversion and filing are unchanged once the source kind check admits
  `LOCAL_FOLDER`. The post-scan cleanup (`MusicTorrentCleanupService.finishIfDone`) gains a
  torrent-less branch so an upload's folder is removed by the same rule.
- **`web` reuses the episode's components.**
  - `SeasonAcquisitionButtons` provides the three buttons.
  - `ImportMagnetModal` gets a `musicAlbum` target.
  - `ImportSeasonFilesModal` is generalized to a session target (season or music album).
  - `SearchMusicTorrentModal` loses its magnet form for the album target only.
  - The warning reads `libraryFileCount`/`acquisitionInFlight` up front and handles
    `album_replace_required`, so it never depends on a refused first call.

Rejected alternative: running the replace's deletions inside the torrent/upload path rather than
through `146`'s clean. It would put a second library `unlink` in the codebase and break Article
XII's single-site Check.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the new fields and mutations, and every ordering guarantee. |
| 2 | `web` | Reads `libraryFileCount`, `acquisitionInFlight`, `album_replace_required`, the new upload mutations and `source: UPLOAD`. |

The two can run **in parallel** once this plan is Approved, since the contract delta in `spec.md`
is frozen. `web` can build against the SDL without a live `api`. The manual pass needs both.

## Contract Freeze

`spec.md` § GraphQL Contract Delta (0.2.0) is frozen. Things an implementer will want to change and
must not:

- **`addTorrentToMusicAlbum`/`addMagnetToMusicAlbum` keep their signatures and their `force`
  argument.** `force` now means "accepted the replace warning", the same meaning `087` gives it
  everywhere else. Do not add a `replace` argument.
- **`album_source_busy` disappears from the two album mutations only.** The artist mutations keep
  `albums_source_busy`, and `web`'s artist branch of `SearchMusicTorrentModal` must keep handling
  it.
- **No new tus metadata key.** The upload uses `mediaSourceId` like a season session. A music
  session is told apart by the row, not by the metadata.
- **`MusicCleanItemDetails` does not change.** The `worker` is not in this feature. If an
  implementer finds the worker needs to know about adoption, stop and report: the spec's premise is
  wrong.
- **`acquisitionInFlight` ignores the album's own open upload session.** An open session alone must
  not show the warning, or the files modal would warn about itself on reopen.

If any of this has to change: stop, amend `spec.md`, re-approve, re-brief both slices.

## Migrations

1. `music_album_replace` (`api`):
   - adds `music_album_clean_items.allow_adopted BOOLEAN NOT NULL DEFAULT false`;
   - adds `music_album_cleans.replace_source_id INT NULL`, a FK to `media_sources(id)` with
     `ON DELETE SET NULL`, indexed.
2. Backfill: none. Existing `146` runs read `allowAdopted: false` and `replaceSourceId: null`, which
   is exactly what a `146` clean is.

No `MediaSource` column: a music upload session is `kind: LOCAL_FOLDER` plus `musicAlbumId`, both
existing.

Reversibility: dropping both columns is safe while no replace is open. With one open, rolling back
the code makes its adopted items fall back to `146`'s refusal (`REFUSED`), which deletes nothing.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| `146`'s `settle` discards **every** live row of the track | A clean item settling `DELETED` discards the new source's row for that track. That track is never downloaded or filed, and it reads `MISSING` with no error anywhere. | `settle` excludes rows on `replaceSourceId`. An `api` test settles a replace item and asserts the new row is still live. |
| Filing before the clean settled | After a crash requeue, `music-file` runs before `music-clean`. The held check finds the old file and adopts it, so the track reads `COMPLETED` with the old copy, silently. | The filing gate in `converted`, `details`, backfill and orphans, plus `afterRun` re-enqueueing. Test: `details` answers gone while a clean is open; `afterRun` enqueues the pending filing. |
| Old source unwound before the add is accepted | qBittorrent rejects the magnet, but the old torrent is already gone (REQ-11 broken, no error about it). | Reverse the order in `attachAll`'s album path. Test with a failing `qbittorrent.add` fake asserts the old source still exists and no clean run was created. |
| `adoptHeld` still runs on a replace | Files left in the folder are adopted before the download and the release covers nothing. | The replace path never calls `adoptHeld`, and `coveredTracks` covers every track. Test: a track with a stray file is still covered. |
| Upload folder never removed | `finishIfDone` returns early for a source without `musicTorrent`, so every upload leaves its folder in the downloads root forever. | Torrent-less branch in the cleanup service. Test: a fully filed upload source removes its folder. |
| A failed clean item leaves its new file assigned | Clean `REFUSED` but the new file is still filed next to the old one, or adopted as the old one. | The REQ-9 withdrawal: discard that track's replace row and add its source path to `unmatchedFiles`. Test it both before and after the scan. |
| `TORRENT_KINDS` checks elsewhere | Some music path keyed on torrent kinds (`scanSource`, `torrentOf`, projection) treats an upload as foreign and answers gone. Scan details are refused and the upload sits `READY` forever. | `api` plan lists every `TORRENT_KINDS`/`MUSIC_TORRENT_KINDS` use; scan paths admit `LOCAL_FOLDER`, torrent controls keep excluding it. |
| Warning shown from stale counts | The album page counts change between render and click. The user accepts "8 archivos" and 10 are deleted. | Accepted. `force` authorises the replace of whatever the album holds at that moment, as `087`'s `force` does for films. The counts are informative. |

## Verification

```bash
bin/cli api npx prisma migrate status
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/npm web run lint
bin/cli web npx --no tsc --noEmit
bin/comments api
bin/comments web
```

Do not run `bin/npm web run build` with the dev stack up (it clobbers the dev `.next`).

Manual pass (dev stack, music enabled, an album already filed). The AC numbers are `spec.md`'s.
Dev files into the production library, so use a throwaway album.

1. Open the album: three buttons and no "Buscar torrent" (AC-1).
2. Magnet on an album with 8 filed + 2 adopted tracks: the warning says 10. Accept it and watch the
   folder empty, then refill from the new release (AC-2, AC-12 with a separate `146` clean
   beforehand).
3. Search modal on an album with a torrent downloading: accept, and the old torrent is gone from
   qBittorrent (AC-3).
4. Files modal with 12 FLACs, then with an image + `.cue`, then with a `.jpg` (AC-4, AC-5, AC-6).
5. Start a retag, then try a magnet and closing an upload (AC-7, AC-16).
6. Stop the `torrent` container, then accept a magnet warning (AC-8).
7. Replace one library file with a symlink, then replace the album (AC-9).
8. Empty album: magnet with no warning (AC-10).
9. Pause `music-convert` (stop the `worker`), let a replace torrent complete, start the `worker`,
   and read the `api` log order (AC-11).
10. Artist-page search on two albums (AC-13).
11. Open an upload with a torrent running, upload, close (AC-14). Open another, upload two files,
    delete it from `/downloads` (AC-15).
