---
title: YouTube full-album video split — api slice
service: api
last_updated: 2026-12-15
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

## Amendment 0.4.0 — review table (2026-12-13)

Read `../spec.md` REQ-16 to REQ-20 and the 0.4.0 parts of the contract delta, error table and data
model, then `../plan.md` § Amendment 0.4.0. Writes stay inside `services/api/` and this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_youtube_disc_video_review/` | Modified / New | `YoutubeAlbumImportState.AWAITING_REVIEW`; `YoutubePlaylistRead.segmentsReviewed Boolean @default(false)` |
| `src/music-playlists/disc-video-pairing.ts` | Modified | `segmentWindowMs(trackMs)` extracted from `pairSegmentsWithTracks` (the one place REQ-5's window is computed); `validateReviewedSegments(segments, tracks, videoDurationMs, acceptOutOfWindow)` |
| `src/music-playlists/music-album-disc-playlist.service.ts` | Modified | `applyVideo` branches to review; `confirmSegments`; shared private confirm; `dismiss` widened; `view` fills `reviewSegments`/`segmentsReviewed` |
| `src/music-playlists/music-album-disc-playlist.resolver.ts` | Modified | `confirmMusicAlbumDiscVideoSegments` |
| `src/music-playlists/entities/music-album-disc-youtube-playlist.entity.ts` | Modified | `reviewSegments`, `segmentsReviewed` |
| `src/music-playlists/entities/youtube-disc-segment-review-row.entity.ts`, `dto/youtube-disc-segment.input.ts` | New | the row type and the input |
| `src/music-playlists/entities/youtube-link-import.entity.ts` | Modified | enum value registered (the enum is shared) |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID` and its English text |
| `src/schema.gql` | Regenerated | — |

### Existing code to reuse

- `pairSegmentsWithTracks` and `formatClock` (`disc-video-pairing.ts`): the window and the
  duration-mismatch params. `validateReviewedSegments` calls `pairSegmentsWithTracks` for the
  window check rather than restating it, so the refusal carries the same `{ position, title,
  segment, track }` params the stored error does.
- `confirmDurations`: its claim, gate re-run (`assertGates`, `assertAcceptedAtPaste`), `failWith`,
  `pairsOf` and `replaceDisc` call are the whole confirm path. Extract them into one private
  `confirmWith(latest, segments, { reviewed })` and make `confirmDurations` call it, so the two
  mutations cannot diverge on REQ-7's order.
- `parseSegments`/`toJson` for the JSON column.
- `reads.fail` for the count-mismatch branch, unchanged.

### Steps

1. Migration and schema: the enum value and the column. `bin/cli api npx prisma migrate dev --name
   youtube_disc_video_review`.
2. `disc-video-pairing.ts`:
   - `segmentWindowMs` extracted; `pairSegmentsWithTracks` uses it.
   - `pairSegmentsWithTracks` keeps returning the first mismatch, but its result tells a count
     mismatch from a duration mismatch by `key`, which `applyVideo` reads.
   - `validateReviewedSegments`: count equal to tracks, else `SEGMENTS_INVALID` with
     `{ position: min(count, tracks) + 1 }`; then per row, in order, `startMs >= 0`,
     `endMs <= videoDurationMs`, `startMs < endMs`, `startMs >= previous.endMs` (gaps allowed,
     overlap not), each failing `SEGMENTS_INVALID` with that row's `position`; then, unless
     `acceptOutOfWindow`, `pairSegmentsWithTracks`'s window check, returning its
     `SEGMENT_DURATION_MISMATCH`.
3. `applyVideo`: when `extracted` pairs with a duration mismatch, write `state: 'AWAITING_REVIEW'`,
   `segmentSource: extracted.source` and `segments: toJson(extracted.segments)` in one
   `updateMany` guarded on `state: 'READING'`, and stop. A count mismatch still fails.
4. `confirmSegments(albumId, discNumber, segments, acceptOutOfWindow, userId)`:
   1. `assertMusicEnabled`, `assertOwnedAlbum`;
   2. latest read must be `DISC_VIDEO` in `AWAITING_REVIEW` or `AWAITING_CONFIRMATION`, else
      `nothing_to_confirm`;
   3. load the disc's tracks; `validateReviewedSegments` against them and `videoDurationMs`; a
      refusal throws `badRequest` and **leaves the read untouched**, so the user fixes and retries;
   4. claim with one `updateMany` on `{ id, state: { in: [both] } }` writing `state: 'READING'`,
      `segments`, `segmentsReviewed: true`; a zero count is `nothing_to_confirm`;
   5. `confirmWith`, exactly as `confirmDurations` continues today.
5. `dismiss`: state list gains `AWAITING_REVIEW`.
6. `view`: `segmentsReviewed` always; `reviewSegments` only in the two waiting states, built from
   the stored `segments` and the disc's tracks read now (title, `durationMs`,
   `segmentWindowMs(durationMs)` or null). The list query already loads the album's discs; read
   the tracks once per disc in that query, not per row.
7. Resolver and entities; regenerate `schema.gql`.
8. The done copy suffix is `web`'s. `PERCEPTOR_SOURCE` needs nothing: it is built from the track's
   stored segment, which `pairsOf` writes from the confirmed segments.

### Contract obligations

| Key | Raised by | When |
| :-- | :-- | :-- |
| `error.music.youtube_disc_nothing_to_confirm` | `confirmMusicAlbumDiscVideoSegments` | not in a waiting state, or lost the claim |
| `error.music.youtube_disc_segments_invalid` (**new**), `{ position }` | same | REQ-19's structural checks |
| `error.music.youtube_disc_segment_duration_mismatch`, REQ-5's params | same | out of window without `acceptOutOfWindow` |
| `error.music.not_available` | same | album not owned (existing `assertOwnedAlbum`) |
| every REQ-2 gate key | same, after the claim | stored on the read through `failWith`, as `confirmDurations` does |

### Tests

- `disc-video-pairing.spec.ts` (extended), owed under NFR-5: `validateReviewedSegments` refuses
  each of count, negative start, end past the video, start not before end and overlap, naming the
  right position; accepts a gap; accepts an out-of-window row only with `acceptOutOfWindow`; a
  track with no duration never fails the window. Plus the Subacuático figures as a fixture: the
  proposal fails at 7; moving row 8's start to 29:03 and trimming 20 and 21 passes.
- `music-album-disc-playlist.service.spec.ts` (extended), owed under NFR-5:
  - a duration mismatch lands in `AWAITING_REVIEW` with the segments stored and nothing
    discarded, cleaned or queued; a count mismatch still fails;
  - a refused confirmation leaves the read in `AWAITING_REVIEW`;
  - a good confirmation writes `segmentsReviewed` and the edited segments onto the tracks;
  - a second confirmation after the first gets `nothing_to_confirm`;
  - `confirmDurations` still behaves as before (it now goes through `confirmWith`).
- Not owed: the resolver wiring and `view`'s fields (visible on the page).

### Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
```

All green, and `schema.gql` matching `../spec.md`'s 0.4.0 delta.


## Amendment 0.5.0 — a video in another order (2026-12-15)

Read `../spec.md` REQ-21 and REQ-22, the 0.5.0 error row and NFR-5. Then read `../plan.md` §
Amendment 0.5.0, especially *Decisions the spec left to the plan*. Writes stay inside
`services/api/` and this directory. No migration, no SDL change: `schema.gql` must come out
byte-identical.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music-playlists/disc-video-pairing.ts` | Modified | `DiscVideoTrack` gains `titleOverride: string \| null`; new `outOfWindowCount(segments, tracks)` and `pairSegmentsByTitle(segments, tracks)`; `validateReviewedSegments` checks overlap in start order |
| `src/music-playlists/music-album-disc-playlist.service.ts` | Modified | `applyVideo`'s track select gains `titleOverride`; the review branch tries the title pairing |
| `src/i18n/messages.en.ts` | Modified | `MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID`'s text: `…it must start before it ends, not overlap another cut and stay inside the video.` |

### Existing code to reuse

- `normalizeTitle(raw).full` from `recording-match.ts` for both sides. Do not write a second
  normalizer.
- `isJapanese` from `src/music/readable-names.ts` (`169` REQ-1) to leave Japanese titles out. Do
  not use `effectiveTrackTitle` here: REQ-21 compares the catalog title **and** the readable one,
  not only the effective one.
- `segmentWindowMs` for every window, both in `outOfWindowCount` and in the existing pairing.
- `DiscVideoSegment` (`disc-video-segments.ts`) already carries `title`, after the channel-prefix
  strip. That is the segment side of REQ-21. Nothing in the extractor changes.
- `toJson`, which already drops `title` when it writes the column.

### Steps

1. `disc-video-pairing.ts`:
   - `outOfWindowCount(segments: TimedSegment[], tracks: DiscVideoTrack[]): number`, index by
     index. A track with no duration never counts.
   - `pairSegmentsByTitle(segments: DiscVideoSegment[], tracks: DiscVideoTrack[]): TimedSegment[]
     | null`, only defined for equal counts:
     1. per track, a set of keys: `normalizeTitle(title).full` unless `isJapanese(title)`, plus
        `normalizeTitle(titleOverride).full` when there is an override. Empty keys are dropped.
     2. per segment, its key the same way (`isJapanese` → no key).
     3. segment *s* pins track *t* when exactly one track has *s*'s key, that track is *t*, and
        no other segment's key is in *t*'s set.
     4. the unpinned segments, in video order, go to the unpinned tracks, in track order.
     5. return the segments in track order, or `null` when nothing was pinned or the result equals
        the order pairing.
   - `validateReviewedSegments`: keep the count, `startMs >= 0`, `endMs <= videoDurationMs` and
     `startMs < endMs` checks per row in track order. Replace `startMs < previousEnd` with this:
     sort the indices by `startMs`, and for each sorted neighbour pair where
     `next.startMs < current.endMs`, refuse with the position (index + 1) of `next`. Gaps stay
     allowed. The window check after it is unchanged.
2. `applyVideo`: add `titleOverride: true` to the track select (only this select: the others feed
   `view` and the confirmations, which never pair by title). In the duration-mismatch branch,
   before the `updateMany`:
   - `const byTitle = pairSegmentsByTitle(extracted.segments, tracks)`;
   - keep it when `byTitle !== null && outOfWindowCount(byTitle, tracks) <
     outOfWindowCount(extracted.segments, tracks)`;
   - write `segments: toJson(kept ?? extracted.segments)`. State, guard and `segmentSource` are
     unchanged. A kept pairing whose segments all fit still goes to `AWAITING_REVIEW` (REQ-21),
     never to `replaceDisc`.
3. The clean-pairing branch (`pairing.ok`) is untouched. A video in order never reaches the
   title pairing.
4. The English text of the error. Leave the key and params alone.

### Contract obligations

| Key | Raised by | Change |
| :-- | :-- | :-- |
| `error.music.youtube_disc_segments_invalid`, `{ position }` | `confirmMusicAlbumDiscVideoSegments` | now also for an overlap between segments that are not adjacent rows; no longer for a start earlier than the previous row's |
| everything else in 0.4.0's table | — | unchanged |

### Tests

Owed under NFR-5. Extend `disc-video-pairing.spec.ts`:

- `pairSegmentsByTitle`:
  - pins a segment to the one track whose catalog title matches, and pairs the rest by order;
  - pins through `titleOverride` when the catalog title is Japanese (AC-28);
  - never pins through a Japanese catalog title, including a mixed one: `敏感な風景 ~Short size~`
    against a line `Short size`;
  - a key shared by two tracks pins neither (AC-29);
  - a key shared by two segments pins neither;
  - returns `null` when nothing pins, and when the result equals the order pairing;
  - every track gets exactly one segment.
- 4392 fixture. 43 tracks with their catalog titles and durations, and the 43 description lines
  with the video's order (`colorless wind ~Short size~` first, then tracks 1–41 and 43). Take the
  titles from `romaji.spec.ts`'s `ALBUM_4392` (the catalog and video columns) and the durations
  from MusicBrainz release `e5892742-…`, recorded once by hand in the fixture with a header naming
  the source. The test asserts:
  - order pairing leaves rows outside their windows;
  - the title pairing gives track 42 0:00–1:39, and every other track its own line;
  - `outOfWindowCount` of that pairing is 0;
  - the same holds with the overrides present.
- `validateReviewedSegments`:
  - accepts out-of-order rows that do not overlap;
  - refuses an out-of-order overlap (AC-27's 0:00–1:45 against 1:39), naming the later-starting
    row;
  - still refuses an adjacent overlap, start ≥ end, a value outside the video and a wrong count.
- `music-album-disc-playlist.service.spec.ts`:
  - a reordered video lands in `AWAITING_REVIEW` with `segments` in track order (entry for the
    pinned track first in the video), and nothing is cleaned or queued, even when every segment
    fits;
  - a pairing that does not lower the count stores the order seed.
- Not owed: the English message text.

### Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/comments api
git diff --exit-code services/api/src/schema.gql
```
