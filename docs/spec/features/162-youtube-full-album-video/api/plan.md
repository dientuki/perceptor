---
title: YouTube full-album video split — api slice
service: api
last_updated: 2026-12-12
status: Approved
---

# PLAN: YouTube full-album video split — `api` (`api/plan.md`)

## Scope

`api` owns everything this feature decides:
- the migration and the three queue payloads;
- classifying a single-video link;
- the `DISC_VIDEO` read and its report;
- the segment extractor and the pairing;
- the warning state and its confirm/dismiss;
- the `DISC_VIDEO` branch of `161`'s disc replacement;
- the grouped acquisition (one video download per disc) and its service-only reports;
- copying segments onto the fed rows for `music-convert`;
- removing the video once nothing needs it;
- Stop/Play/Delete/Retry/Discard for fed rows.

It never talks to YouTube (NFR-1), never cuts (`worker`) and renders nothing (`web`).

**Prerequisite:** `161`'s `api` slice is merged. Every `161` file named here exists then.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + migration `youtube_full_album_video` | Modified / New | `../spec.md` Data Model (0.2.0), `../plan.md` § Migrations |
| `src/queue/types.ts` | Modified | `MUSIC_DISC_VIDEO_JOB = 'music-disc-video'`, `MusicDiscVideoJob = { discVideoDownloadId: number }`; `music:cancel` payload `{ trackDownloadId?: number; discVideoDownloadId?: number }`; `MusicConvertSegment` with `startFrame`/`endFrame` or `startMs`/`endMs` |
| `src/queue/music-queue.service.ts` | Modified | `enqueueDiscVideo(id)` (hold gate, `jobId` `music-disc-video-<id>`, FIFO like a track), `hasDiscVideoJob`, `withdrawDiscVideo`, `publishCancel` taking either id |
| `src/music-playlists/youtube-playlist-reference.ts` (`161`) | Modified | third outcome `VIDEO` (`watch?v=` with no `list` on the YouTube hosts, `youtu.be/<id>`, 11-char id); `importYoutubeLink` keeps refusing it |
| `src/music-playlists/disc-video-segments.ts` | New | pure REQ-4: `(chapters, description, durationMs, channelName) → { source, segments } \| null` |
| `src/music-playlists/disc-video-pairing.ts` | New | pure REQ-5/REQ-6: pairs segments with the disc's tracks, or builds catalog-duration segments, returning a keyed failure with params |
| `src/music-playlists/music-album-disc-playlist.service.ts` (`161`) | Modified | `DISC_VIDEO` kind in the mutation; `applyVideoRead(read, report)`; `confirmDurations`, `dismiss`; the post-replacement write takes segments; view fields `kind`, `segmentSource`, `videoDurationMs`, `tracksDurationMs` |
| `src/music-playlists/youtube-playlist-read.service.ts` (`161`) | Modified | `youtubeVideoRead` report (same idempotency and `download_gone` rules as `youtubePlaylistRead`); `DISC_VIDEO` dispatch; `AWAITING_CONFIRMATION` counts as cancellable in `cancel` |
| `src/music-playlists/youtube-playlist-service.resolver.ts` (`161`) | Modified | `youtubeVideoRead` |
| `src/music-playlists/music-playlists.resolver.ts` or the `161` disc resolver | Modified | `confirmMusicAlbumDiscVideoDurations`, `dismissMusicAlbumDiscYoutubePlaylist` |
| `src/music-playlists/entities/*` | Modified / New | `YoutubeDiscSegmentSource`, `YoutubeVideoReadInput`, `YoutubeVideoChapterInput`, widened `MusicAlbumDiscYoutubePlaylist` and enums |
| `src/music-acquisition/music-disc-video.service.ts` | New | the four `musicDiscVideoDownload*` reports, `musicDiscVideoDownloadDetails`, `releaseIfUnneeded(discVideoDownloadId)` (REQ-11) |
| `src/music-acquisition/music-service.resolver.ts` | Modified | the five service-only operations, same principal check |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `acquire` groups segment tracks per video; `retry`/`start` re-cut or re-download; `stop`/`delete`/`stopRow` resolve fed rows to their video download; `setYoutube` clears segments |
| `src/music-acquisition/music-reports.service.ts` | Modified | `matched` clears segments; `serviceStarted` requeues disc video downloads left `DOWNLOADING` and re-enqueues `QUEUED` ones with no job |
| `src/music-acquisition/music-hold-release.service.ts` | Modified | the release sweep re-enqueues `QUEUED` disc video downloads with no job |
| `src/music-acquisition/music-conversion.service.ts` | Modified | `details` sends the millisecond segment; `converted` treats it as `141`'s segment (no overwrite, no `deleteInput`, clears the segment fields), then `releaseIfUnneeded` |
| `src/music-acquisition/music-files.service.ts` | Modified | `segmentNumber` also answers for a millisecond segment (`cueTrackNumber` holds the position) |
| `src/music-acquisition/provenance.ts` | Modified | REQ-12 suffix ` [H:MM:SS-H:MM:SS]` on the watch URL for a segmented row |
| `src/music-acquisition/music-download.projection.ts` | Modified | a fed row shows the video download's status, progress and error while it downloads |
| `src/i18n/error-keys.ts` + English messages | Modified | `youtube_disc_video_not_vod`, `youtube_disc_segment_count_mismatch`, `youtube_disc_segment_duration_mismatch`, `youtube_disc_track_duration_unknown`, `youtube_disc_video_duration_mismatch`, `youtube_disc_nothing_to_confirm` |

## Existing code to reuse

- **`161`'s whole disc path.** Reuse, do not parallel:
  - the mutation's gates (owner, music enabled, `album_disc_not_found`, `album_torrent_active`,
    retag/clean/switch/rename refusals, `assertAccepted` on the disc's tracks);
  - cancel-the-earlier-read;
  - the read row and `enqueueRead`;
  - on report: gates again, discard live rows, write-or-clean-run with `discReplaceReadId`, and
    `afterRun`'s deferred apply.

  `DISC_VIDEO` changes only (a) how the report becomes per-track targets and (b) what each target
  writes. Factor the shared "replace the disc with these targets" step once, taking
  `{ trackId, videoId, segment | null }[]`. Do not copy it.
- **`141`'s segmented row.** `MusicTrackDownload.relativePath` shared by several rows plus a
  segment on the row. Copy its handling:
  - `segmentNumber`;
  - `convertScratchPath` with `.track-NN`;
  - `converted`'s refusal to overwrite the input and to delete it, and its reset of the segment
    fields once the cut is recorded;
  - `reconcileOrphans`' scratch removal.
- **`musicTrackDownloaded` in `music-reports.service.ts`.** The model for `musicDiscVideoDownloaded`:
  - check the file is in the source folder (`resolveInSource`);
  - write the facts (`downloadedAt`, `sourcePath`, format facts) on every fed row;
  - recompute status;
  - enqueue conversion.

  Same for `progress`, `failed` (`126`'s keys, `139`'s `age_restricted_with_cookies` substitution)
  and `blocked` (`149`'s hold).
- **`music-acquisition.service.ts` `acquire`/`lockAlbum`/`stopRow`/`retry`/`discard`/`setYoutube`.**
  Extend each in place for fed rows. `setYoutube` already discards live rows per track; it also
  nulls the two segment fields.
- **`MusicQueueService` hold gate** and `music-youtube-hold.service.ts`. The new job goes through
  the same gate as `enqueue`.
- **`youtube-cookies.service.ts`.** Cookies for `musicDiscVideoDownloadDetails`, same rules as the
  track details (sent to the job only; `music` uses them only for the age-restricted retry).
- **`music-acquisition/youtube-link.ts`.** Host sets and video-id validation for the classifier.

## Steps

1. Schema, migration (`bin/npm api run prisma:migrate`), queue types, queue service methods.
2. Service-only operations with their exact shapes (details, the four reports, `youtubeVideoRead`)
   wired to stubs that answer `download_gone` for unknown ids. This is what unblocks `music` and
   `worker`.
3. Classifier `VIDEO` and its tests. The disc mutation accepts it and creates a `DISC_VIDEO` read;
   `importYoutubeLink` still answers `playlist_url_invalid`.
4. `disc-video-segments.ts`:
   - chapters → segments (end = next start, last = `durationMs`);
   - otherwise the longest run of consecutive timestamp lines;
   - field count decides `M:SS`/`MM:SS`/`H:MM:SS`;
   - ranges (`-`, `–`, `—`, `~`, `to`);
   - strip track numbers, the separator and an `Artist - ` prefix naming the channel;
   - starts strictly increasing and `< durationMs`, at least two lines;
   - the end of a range is clamped to `durationMs`.

   Then `disc-video-pairing.ts`:
   - count check;
   - the `max(8 s, 8 %)` window (skipped for a track with no duration);
   - the catalog-duration builder (every track has a duration, and the sum within
     `max(10 s, 2 %)` of the video).

   Windows are named constants, moved only by the AC-18 measurement.
5. `youtubeVideoRead` → `applyVideoRead`:
   - store `videoTitle`, `videoDurationMs`, `description`;
   - `isLive` → `FAILED youtube_disc_video_not_vod`;
   - extract; when segments exist, pair: a failure → `FAILED` with params, success → store
     `segments`/`segmentSource` and run the shared replacement;
   - when none exist, build the catalog-duration segments: a failure → `FAILED`, success → store
     them with `TRACK_DURATIONS` and set `AWAITING_CONFIRMATION` (no replacement).
6. `confirmDurations`:
   - owner;
   - latest read for album+disc must be `AWAITING_CONFIRMATION`, else
     `youtube_disc_nothing_to_confirm`;
   - gates again (including `album_replace_required` only if `force` was not given at paste: the
     read records whether the paste carried `force`; a disc that gained files since an unforced
     paste fails the read with `album_replace_required`, and `web` repastes);
   - then the shared replacement.

   `dismiss`: delete a `FAILED`/`AWAITING_CONFIRMATION` read; a `READING` one is not dismissible
   here (repasting cancels it, `161` REQ-18).
7. Shared replacement write for `DISC_VIDEO`, per track:
   - `youtubeVideoId` = the video, `youtubeChosenByUser: true`, `youtubeFromPlaylist: false`;
   - `youtubeSegmentStartMs`/`EndMs`;
   - then `acquireTracks` in the read's user's name. Read `DONE`, with `replacedCount`.
8. `acquire`, grouping:
   - tracks with a segment, by `youtubeVideoId`, get one `MusicDiscVideoDownload` (`QUEUED`) per
     group;
   - each track's `MusicTrackDownload` is `QUEUED` with `discVideoDownloadId`, `segmentStartMs`/
     `segmentEndMs` and `cueTrackNumber` = position;
   - `enqueueDiscVideo` per group;
   - tracks without a segment are unchanged.
9. `music-disc-video.service.ts`:
   - `details`: video id, `outputDir` = `musicSourceFolder(albumId)` resolved, cookies;
   - `started`: every fed row `DOWNLOADING`;
   - `progress`: one `updateMany` over the fed rows;
   - `downloaded`: file check, facts on every fed row, `READY`, `relativePath` = video, enqueue
     each conversion;
   - `failed`: key on every fed live row, recompute; a retryable failure keeps the video row
     for Retry;
   - `blocked`: `149`'s hold, rows back to `QUEUED`.

   All idempotent: `download_gone` when the row is gone or no fed row is live.
10. `releaseIfUnneeded`. Called from `converted`, `discard`, a non-retryable conversion failure,
    source delete and album removal. When no fed row is pending (not converted, not discarded,
    not a non-retryable `ERROR`), delete the video file inside the source folder only
    (`MusicFilesService.deleteFile`) and null its `relativePath`. The row is kept as the record
    until the source goes.
11. Controls:
    - `stop`/`start`/`delete` on the album source act on a running or queued video download once
      (cancel publish with `discVideoDownloadId`, status `PAUSED`, withdraw/re-enqueue);
    - `retry` of a fed track: video file still present → a new `READY` row on it with the segment
      and a conversion; otherwise `acquire` for that track (a new video download);
    - `discard` drops the track's row and calls `releaseIfUnneeded`.
12. `setYoutube` and `matched` null the segment fields; `serviceStarted` and the hold release
    re-enqueue disc video downloads.
13. Provenance suffix; projection; error keys and English messages; `bin/comments api`.
14. (Step 3 of `../plan.md`.) The measurement script under `scripts/` reads stored `description`s
    and runs the extractor and pairing over ≥ 10 real videos. Record the result in `../spec.md`
    § Amendments.

## Contract obligations

Exactly the SDL, queue payloads and error table of `../spec.md` (0.2.0):
- `extensions.i18n.params`:
  - `{ segments, tracks, source }` on `youtube_disc_segment_count_mismatch`;
  - `{ position, title, segment, track }` on `youtube_disc_segment_duration_mismatch`, durations
    in ms;
  - `{ video, tracks }` on `youtube_disc_video_duration_mismatch`, ms.
- `videoDurationMs`/`tracksDurationMs` filled whenever `AWAITING_CONFIRMATION`.
- `kind` on every `MusicAlbumDiscYoutubePlaylist`.
- `youtubePlaylistId`/`youtubeUrl` hold the video id and watch URL for a video.

The delta is read-only; if it is wrong, stop and report.

## Tests

- `youtube-playlist-reference.spec.ts` (extended) — a `watch?v=…&list=PL…` read as a video splits a
  playlist into nothing, and a bare video read as a playlist fails late.
- `disc-video-segments.spec.ts` — every REQ-4 rule:
  - an hour boundary;
  - a range read as two starts;
  - a stray timestamp line outside the run;
  - a non-increasing run ignored;
  - chapters winning over the description;
  - real description fixtures from AC-18.

  A wrong cut here is silent (NFR-5).
- `disc-video-pairing.spec.ts` — count, per-track window, no-duration pass, catalog-duration
  builder and its two failures. One segment off files every later track wrong (NFR-5).
- `music-album-disc-playlist.service.spec.ts` (extended) — a `DISC_VIDEO` failed pairing or an
  `AWAITING_CONFIRMATION` read cancels, discards and cleans nothing; a clean with a failed item
  writes no segment (NFR-5, REQ-7).
- `music-acquisition.service.spec.ts` (extended):
  - a disc of N segment tracks yields one video download and N fed rows, not N `music-track` jobs;
  - Stop publishes one cancel;
  - Retry re-cuts when the video is present.
- `music-disc-video.service.spec.ts` — `downloaded` fans out to every fed row; a report after
  delete answers `download_gone`; `releaseIfUnneeded` keeps the video while a retryable `ERROR`
  remains and removes it after the last conversion.
- `music-conversion.service.spec.ts` (extended) — a millisecond segment never deletes the shared
  input and never overwrites it.
- `provenance.spec.ts` (extended) — the suffix format.
- Not owed: resolver wiring and view fields (visible on the page).

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
```

All green, and `schema.gql` regenerated and matching `../spec.md`'s delta (Articles IV, VIII).
