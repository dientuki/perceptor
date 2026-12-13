---
title: YouTube full-album video split — Implementation Plan
spec_version: 0.4.0
last_updated: 2026-12-13
status: Approved
---

# PLAN: YouTube full-album video split (`plan.md`)

## Approach

This feature is `161`'s disc input, plus `141`'s cut, plus `126`'s download, with one shared
download feeding several tracks. Nothing here can start before `161` is implemented: its
`YoutubePlaylistRead` row, its `music-youtube-playlist` read job, its disc mutation, its replacement
order and its `MusicAlbumClean.discReplaceReadId` deferral are all reused, not rewritten. `161` is
planned and tasked, but no code exists for it yet.

The flow has four parts, each reusing an existing seam.

**1. Read.** `setMusicAlbumDiscYoutubePlaylist` gets a single-video link. `161`'s classifier
(`youtube-playlist-reference.ts`) learns a third outcome, `VIDEO`, accepted only by the disc
mutation, and a `DISC_VIDEO` read is created and queued through `161`'s `enqueueRead`. In `music`,
`161`'s read job dispatches `DISC_VIDEO` to a video read, using the same shared `innertube()`
client and `youtubePacer`, and reports through `youtubeVideoRead`. Failures go through `161`'s
`youtubePlaylistReadFailed`.

**2. Pair.** `api` parses and pairs with two pure units: a segment extractor (chapters, then the
description, REQ-4) and a pairing check (REQ-5, REQ-6). A good pairing goes into `161`'s
replacement path unchanged:
- re-run the gates;
- discard the disc's live rows;
- write at once (no file on the disc), or create a clean run with `discReplaceReadId`, applied by
  `MusicCleanService.afterRun` only if nothing was refused or failed.

The only change there is what "write" means for a `DISC_VIDEO` read: every track takes the video id
**and its segment** as a hand choice (`youtubeChosenByUser: true`, `youtubeSegmentStartMs/EndMs`),
then the disc is acquired. The REQ-6 path stops instead in `AWAITING_CONFIRMATION`, with the
segments already computed and stored. `confirmMusicAlbumDiscVideoDurations` re-runs the gates and
then enters the same replacement path.

**3. Download once.** `MusicAcquisitionService.acquire` is the one place an album's tracks get
`MusicTrackDownload` rows and jobs. It learns to group tracks carrying a segment by video id. Each
group gets one `MusicDiscVideoDownload` and one `music-disc-video` job. The track rows are created
as today, under the album's `MediaSource`, and carry `discVideoDownloadId` instead of getting a
`music-track` job each. In `music`, the job reuses `runYtDlp`, `ytdlp-args.ts` (same flags, its own
output name), `format-facts.ts`, `classify-failure.ts`, the anonymous-then-cookies retry,
`deliverReport` and the cancellation registry. When `api` receives `musicDiscVideoDownloaded`, it
sets every fed row to `READY` with `relativePath` = the video and the segment copied onto the row,
then enqueues one `music-convert` per row. This mirrors what `musicTrackDownloaded` does for one row.

**4. Cut.** This is `141`'s seam: a `MusicTrackDownload` whose `relativePath` is a shared input
plus a segment on the row. `MusicConversionService.details` sends it as `segment`, and `converted`
already refuses to overwrite and to delete a segmented input (`141` NFR-2). The worker's segment
path today forces FLAC (`segmentDecision`) and trims by samples. A millisecond segment instead
keeps the `127` decision:
- `CONVERTED` cuts and encodes in one pass;
- `KEPT`/`REMUXED` becomes a stream-copy cut into the standard container.

Removing the video once nothing needs it (REQ-11) is a new, small `api` check run after every
terminal transition of a fed row. It is not `141`'s torrent cleanup, which has no YouTube twin.

Alternatives rejected:
- **One `music-track` job per track, each downloading the whole video.** N downloads of an hour of
  audio, N × the YouTube traffic NFR-1 counts.
- **yt-dlp `--download-sections` per track.** Post-processing in `music` (forbidden) and one request
  per track.
- **`music` cutting with ffmpeg.** `music` ships no ffmpeg, and cutting is `worker`'s.
- **Reusing `cueStartFrame` in CD frames for the video segment.** The worker could not tell a FLAC
  image from a lossy video by the segment alone, and the contract already separates `startMs`/
  `endMs`.
- **Parsing the description in `music`.** `api` does all pairing (`161`), and the parser must be
  measured and tested next to the pairing it feeds.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | — | `161` implemented and verified (its disc input, read job, replacement and clean deferral exist) |
| 1 | `api`: migration, queue payloads (`music-disc-video`, widened `music:cancel`, widened `music-convert` segment), the service-only operations returning their shapes | `music` and `worker` retype these by hand |
| 2a | `music`: video read in `161`'s read job, `music-disc-video` job, cancel by `discVideoDownloadId` | needs step 1's frozen payloads only |
| 2b | `worker`: millisecond segment in `music-convert` | needs step 1's widened `MusicConvertSegment` only |
| 2c | `api`: classifier `VIDEO`, segment extractor, pairing, `DISC_VIDEO` branch of the disc replacement, confirm/dismiss, grouped acquisition, download reports, video removal, Stop/Play/Delete/Retry | independent of `music`/`worker` code once shapes are frozen |
| 2d | `web`: disc input accepts a video, the confirmation state, the new keys and strings | consumes the frozen SDL |
| 3 | `api`: measurement of REQ-4/REQ-5/REQ-6 over ≥ 10 real descriptions (AC-18), recorded as an amendment | needs 2a (real reads) and 2c (the parser) |
| 4 | verify | needs everything |

2a, 2b, 2c and 2d run in parallel once step 1 is merged.

## Contract Freeze

The `## GraphQL Contract Delta` of `spec.md` (0.2.0) is frozen. Things an implementer will want to
change and must not:

- **`setMusicAlbumDiscYoutubePlaylist` keeps its name** and its return type, even for a video. A
  separate video mutation would split the disc input, and `api` classifies the link, not `web`.
- **`AWAITING_CONFIRMATION` lives in `YoutubeAlbumImportState`**, shared with album imports, which
  never reach it. `web`'s album-import row must treat it as unknown (it cannot arrive there).
- **`MusicConvertSegment` has two ranges, exactly one set.** `startFrame`/`endFrame` means `141`
  (FLAC, sample-exact, FLAC output). `startMs`/`endMs` means `162` (the `127` decision kept,
  stream copy or one encode). The worker must branch on which is set, never on the input codec.
- **`music:cancel` carries exactly one of `trackDownloadId` / `discVideoDownloadId`.** `music` must
  ignore a message with both or neither.
- **The description crosses the boundary verbatim, truncated to 20,000 characters by `music`.**
  `music` never interprets it, and `api` never shows it.
- **`chapters` means YouTube's own chapter markers only.** If the client `music` uses derives
  chapters from the description itself, those must not be reported as `chapters`. Otherwise
  `segmentSource` lies and `api`'s parser is bypassed.
- **Queue job** `music-disc-video`, payload `{ discVideoDownloadId: number }`, `jobId`
  `music-disc-video-<id>`, is copied verbatim into `music`'s `queue/types.ts`, and the widened
  segment into `worker`'s.

If any of this must change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`music`, `worker` and `web` (Article VIII).

## Migrations

One migration, `api`'s, `<timestamp>_youtube_full_album_video`, on top of `161`'s:

1. Enum values: `YoutubePlaylistReadKind.DISC_VIDEO`, `YoutubeAlbumImportState.AWAITING_CONFIRMATION`;
   new enum `YoutubeDiscSegmentSource { CHAPTERS DESCRIPTION TRACK_DURATIONS }`.
2. `youtube_playlist_reads`: + `segmentSource`, `segments JSON`, `videoDurationMs`, `videoTitle
   VARCHAR(500)`, `description TEXT`, all `NULL`.
3. New `music_disc_video_downloads`.
4. `music_track_downloads`: + `discVideoDownloadId INT NULL` (FK `SetNull`, indexed), +
   `segmentStartMs INT NULL`, + `segmentEndMs INT NULL` (amendment 0.2.0). The segment number used
   for the `.track-NN` scratch and output names is stored in the existing `cueTrackNumber`, holding
   the track's position for a video segment.
5. `music_tracks`: + `youtubeSegmentStartMs INT NULL`, + `youtubeSegmentEndMs INT NULL`.

No backfill (NFR-6). It is reversible by dropping the additions, as long as no read is
`DISC_VIDEO`/`AWAITING_CONFIRMATION`. A MariaDB enum shrink fails on rows holding the value, so
deleting those rows comes first.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A description run picks the wrong lines (a "lyrics at 1:23" note, a second tracklist for another disc, timestamps in a comment pasted in) | every cut lands wrong, files are named and tagged as the right tracks, no error | longest-run rule plus the count and per-track duration checks before anything is replaced; `disc-video-segments.spec.ts` with real descriptions; AC-18 measurement before the spec closes |
| `H:MM:SS` read as `MM:SS` (or the reverse) past one hour | tracks after the hour shift by 59 minutes; the duration check catches it only if the track lengths differ enough | parse by the number of fields, never by magnitude; a test with a > 1 h video |
| The worker's `141` path forces FLAC for every segment | a lossy Opus video becomes FLAC files with no error, quadrupling the size and claiming a lossless format | the worker branches on `startMs` vs `startFrame`; `convert-args.spec.ts` and `music-convert.job.spec.ts` cases; AC-10 checks the codec |
| A stream-copy seam repeats or drops a packet | a click or a lost syllable at every track boundary; durations look right | input-side `-ss`/`-to` on packet timestamps with the same boundary for N's end and N+1's start; an args test plus AC-10's summed-duration check |
| `converted` deletes the shared input after the first track | every other track's conversion fails with a missing input, or worse is reported `gone` silently | `converted` already skips `deleteInput` when a segment is set (`141` NFR-2); extend the guard to the millisecond segment; `music-conversion.service.spec.ts` case |
| The video is never removed | the downloads root grows by an hour of audio per disc, with no error | REQ-11 check after every terminal transition (converted, discarded, non-retryable failure, source/album delete); test |
| The video is removed while a retryable failure remains | Retry finds no input and re-downloads, or fails with `gone` | the removal check counts a retryable `ERROR` row as still needing the input; retry re-downloads when the file is gone (REQ-10), so a missed case costs traffic, not data |
| A disc video download created during a YouTube hold | no job exists; the tracks read `QUEUED` forever | `MusicQueueService`'s hold gate for the new job; `music-hold-release.service.ts` and `serviceStarted` re-enqueue `QUEUED`/`DOWNLOADING` disc video downloads with no job |
| Stop on the album row stops each fed track row | N cancel messages for a job that is keyed by the video; the video download keeps running | `stopRow` resolves a fed row to its `discVideoDownloadId` and stops that once; test |
| Clean before a good pairing | library files deleted for nothing | `161`'s order, unchanged: pairing (and for REQ-6 the confirmation) strictly before discard and clean; Article IX test on the `DISC_VIDEO` branch (NFR-5) |
| Hand choice afterwards keeps the old segment | `setMusicTrackYoutubeVideo` downloads a 4-minute video and cuts it at 1:02:10, giving an empty or failed cut | `setYoutube` and the search result (`matched`) clear both segment fields; test |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli music npx tsc --noEmit
bin/npm music test
bin/cli worker npx tsc --noEmit
bin/npm worker test
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments api
bin/comments music
bin/comments worker
bin/comments web
bin/cli api npx prisma migrate status
```

Manual pass (dev stack, music enabled, `bin/dev -d`; `docker compose restart music worker` after
their changes; dev music files go to `Music-dev`):

1. AC-1: a full-album video with YouTube chapters under a single-disc album → `music`'s log shows
   one read, one yt-dlp run, no search. `bin/mysql -e 'select position, youtubeVideoId,
   youtubeSegmentStartMs, youtubeSegmentEndMs, youtubeChosenByUser, status from music_tracks where
   albumId = <id>'`. `ls` of the album folder.
2. AC-2/AC-3: description-only videos, with start times and with ranges. Compare `ffprobe
   -show_entries format=duration` per file against the stored segments.
3. AC-4: `watch?v=Wg9rIYnKGxA` under `Disco 3` of a three-disc *Ghostlights* edition, with discs 1–2
   unchanged.
4. AC-5/AC-6/AC-8/AC-16: a 12-segment video on a 10-track disc, a mismatched segment, a no-times
   video 3 minutes too long, a private video. Each leaves the disc untouched (`bin/mysql` before
   and after).
5. AC-7: a no-times video. Descartar, then paste again and Cortar igual.
6. AC-9: a disc with filed and adopted tracks. Cancel the confirmation, then accept with a good
   video, then accept with AC-5's video.
7. AC-10/AC-11/AC-12: conversion off (Opus/AAC files, `REMUXED`, summed durations), conversion on
   MP3 (`CONVERTED`, `PERCEPTOR_SOURCE_QUALITY`), `PERCEPTOR_SOURCE` with the range (`ffprobe` or
   `mutagen-inspect` in `worker`).
8. AC-13/AC-14/AC-15: a failed cut and Retry with no new yt-dlp run; the video gone from
   `downloads/music/<albumId>/` once every track is `COMPLETED`; Stop/Play/Delete during the
   download; `setMusicTrackYoutubeVideo` clearing the segment.
9. AC-17: a single video in `/music`'s bar.
10. AC-18: the measurement amendment is present in `spec.md`.

## Amendment 0.4.0 — review table (2026-12-13)

Services touched: `api` and `web` only. `music` and `worker` are unchanged: a reviewed segment is
an ordinary `{ startMs, endMs }` and reaches the download and the cut through the existing seams.
`music/plan.md` and `worker/plan.md` get no 0.4.0 section.

### Approach

The read already stops and waits once, in `AWAITING_CONFIRMATION`, and `confirmDurations` already
claims the row, re-runs the gates and hands segments to `replaceDisc`. 0.4.0 adds a second way to
stop (`AWAITING_REVIEW`, when REQ-5's count holds and a length does not) and a second way to
resume (`confirmMusicAlbumDiscVideoSegments`, with the segments the user edited). Both
confirmations share one private path in `api`, so the order of REQ-7 (gates, then pairing, then
clean, then write) stays in exactly one place. Nothing new crosses to `music` or `worker`.

Alternative considered: keep failing the read and add a "re-pair with these segments" mutation on a
`FAILED` row. Rejected: a failed row has no segments stored, and a failure that is really a
question is the shape `AWAITING_CONFIRMATION` already solved.

The table opens in a modal over the album page, not inline under the disc. A 21-row table with two
inputs per row does not fit the disc header, and the repo already opens per-album work in modals
(`TrackCorrectionModal`, `PlaylistEntryCorrectionModal`).

### Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | — | 162 0.3.0 implemented (it is) |
| 1 | `api`: migration, enum, entity fields, mutation and validation, `schema.gql` | `web` retypes the SDL by hand |
| 2 | `web`: types, action, review modal, states, messages | consumes step 1's SDL |
| 3 | verify, then the manual pass on `FQBbUNPPfJI` (AC-19, AC-20) | needs both |

Step 2 can start against the frozen delta in `spec.md` while step 1 is in flight. It cannot be
verified until step 1 lands.

### Contract Freeze

The 0.4.0 additions to `## GraphQL Contract Delta` are frozen. Things an implementer will want to
change and must not:

- **`toleranceMs` comes from `api`.** `web` must not recompute `max(8 s, 8 %)`: REQ-5's window is
  provisional (AC-18), and a second copy would drift the day it is measured.
- **The confirmation sends every row, in order.** It does not send a diff, and does not send only
  the rows that changed. `api` validates the whole set.
- **Segments are milliseconds over the wire, whole seconds in the UI.** `web` multiplies by 1000;
  `api` does not round.
- **`AWAITING_REVIEW` lives in `YoutubeAlbumImportState`**, beside `AWAITING_CONFIRMATION`, and an
  album import never reaches it.
- **Suggestions are not in the contract.** `web` computes them; `api` never sees them.
- **`confirmMusicAlbumDiscVideoDurations` keeps working unchanged** for `Cortar igual`. The review
  modal opened from `AWAITING_CONFIRMATION` uses the new mutation.

### Migrations

One migration, `api`'s, `<timestamp>_youtube_disc_video_review`:

1. `YoutubeAlbumImportState` + `AWAITING_REVIEW` (MariaDB enum widen on `youtube_playlist_reads.state`,
   the enum's only column).
2. `youtube_playlist_reads` + `segmentsReviewed BOOLEAN NOT NULL DEFAULT false`.

No backfill. Existing `FAILED` reads stay failed. ptor's read 15 (the Subacuático) must be pasted
again to reach the table, which is fine: AC-19 starts with a paste. Reversible by dropping the
column and shrinking the enum after deleting `AWAITING_REVIEW` rows.

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A confirmation with overlapping or out-of-order segments is accepted | two tracks share audio, or one is cut backwards and fails late in `worker`; the first case gives no error anywhere | `validateReviewedSegments` in `api`, pure, Article IX test per rule (NFR-5); validation runs before the claim, so a refusal leaves the read in review |
| Two owners confirm at once | the disc is replaced twice, or with the loser's segments | the claim is one `updateMany` on `state IN (AWAITING_REVIEW, AWAITING_CONFIRMATION)`, and the winner's segments are written in that same update; the loser gets `nothing_to_confirm` |
| The disc's tracks change between the read and the confirmation (an edition switch, a re-read) | segments paired by position with different tracks | the count is checked against the tracks at confirm time (REQ-19), the gates refuse during a switch; a changed count gets `segments_invalid`, and the user discards and pastes again |
| A pairing that should go to review still fails | the old behaviour, and the user is stuck | `applyVideo` branches on the pairing's key: count mismatch fails, duration mismatch goes to review; a service test on each branch |
| `reviewSegments` built from stale `segments` after a confirm | the table shows the proposal, not what was cut | `reviewSegments` is filled only in the two waiting states |
| `dismiss` or a newer paste leaves an `AWAITING_REVIEW` read behind | the disc shows a review forever | `reads.cancel` already deletes by id whatever the state; `dismiss` widens its state list |
| `web` polls during review | none today: it polls only while `READING` | keep it that way; the modal is local state until `Cortar` |

### Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Manual pass, dev stack. **Dev's library is ptor's**, so before step 2 point dev's `path_music` at
`Music-dev` (it already is since 2026-12-07; check Settings → Música) and register the Subacuático
album on dev:

1. AC-19: paste `https://www.youtube.com/watch?v=FQBbUNPPfJI` under disc 1. The table shows rows 7,
   20 and 21 marked; row 7 offers `Mover el inicio de «Rezo Por Vos» +26 s`; applying it sets row
   8 to `29:03` and clears both marks. `bin/mysql -e 'select state, segments from
   youtube_playlist_reads order by id desc limit 1'` reads `AWAITING_REVIEW` and the proposal.
2. AC-24: browser network panel open while editing, no YouTube host until a ▶ is clicked;
   `docker compose logs music --since 2m` shows no new read.
3. AC-21/AC-22: `Cortar` with a row marked and no checkbox; a row with start after end. Each
   refused, the read still `AWAITING_REVIEW`.
4. AC-20: trim rows 20 and 21 after listening, `Cortar`. Done copy ends `, revisados a mano`;
   `ffprobe` on tracks 20 and 21 against their catalog durations; `PERCEPTOR_SOURCE` with the
   chosen range.
5. AC-23: a no-times video, `Revisar cortes`, edit one start, `Cortar`.
6. AC-6: re-run with any video whose segment is a minute off: the table, not the error.

