---
title: YouTube full-album video split — Tasks
last_updated: 2026-12-15
status: In Progress
---

# TASKS: YouTube full-album video split (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

**Prerequisite for every task: `161` is implemented** (its `tasks.md` fully ticked). This feature
extends `161`'s disc input, read job, read service and disc replacement. A task that finds one of
those missing stops and lands in § Blocked.

There is no `[infra]` task: no container, image, compose file or environment variable changes. The
new job rides the existing `music` queue, and the cut rides `music-convert`.

File ownership inside a service, which is what makes the `[P]` marks safe:

- `api`:
  - T001 owns `prisma/`, `src/queue/` and `src/i18n/error-keys.ts` plus the English messages, and
    adds every new key at once.
  - T003 owns `music-playlists/youtube-playlist-reference.ts`.
  - T004 owns the two new pure files.
  - T005 owns `music-playlists/music-album-disc-playlist.service.ts` and
    `youtube-playlist-read.service.ts`.
  - T006 owns `music-acquisition/music-acquisition.service.ts`.
  - T007 owns `music-disc-video.service.ts`, `music-reports.service.ts`,
    `music-hold-release.service.ts`, `music-conversion.service.ts`, `music-files.service.ts`,
    `provenance.ts` and `music-download.projection.ts`.
- `music`: T008 owns `src/read/` and `jobs/youtube-playlist.job.ts`. T009 owns `src/queue/`,
  `src/index.ts`, `jobs/cancellation.ts`, `jobs/music-disc-video.job.ts` and `src/api/music-reports.ts`.
  T008 adds its two `music-reports.ts` functions only after T009 is done.
- 0.4.0 (T017–T019): T017 owns `prisma/`, `src/i18n/` and `disc-video-pairing.ts`(+ spec); T018
  owns `music-album-disc-playlist.service.ts`, its resolver and entities, and `schema.gql`; T019
  owns every `web` file of `web/plan.md` § Amendment 0.4.0. They run in order, none `[P]`.
- `web`: T011 owns everything it touches.
- 0.5.0 (T020–T022): T020 owns `disc-video-pairing.ts` (+ spec) and `messages.en.ts`; T021 owns
  `music-album-disc-playlist.service.ts` (+ spec); T022 owns `disc-video-review.ts`,
  `DiscVideoReviewModal.tsx` and the two `web` catalogs. No file is shared, which is what makes
  T020 and T022 `[P]`.

## Tasks

### Group 1 — schema, queues and the service-only contract (`api`)

- [x] **T001** `[api]` Add the Data Model table of `spec.md` (0.2.0) to `prisma/schema.prisma` and
      generate the migration `youtube_full_album_video` (`bin/npm api run prisma:migrate`). In
      `src/queue/types.ts` add:
      - `MUSIC_DISC_VIDEO_JOB`/`MusicDiscVideoJob`;
      - the widened `music:cancel` payload;
      - the widened `MusicConvertSegment`.

      In `src/queue/music-queue.service.ts` add `enqueueDiscVideo`/`hasDiscVideoJob`/
      `withdrawDiscVideo` (hold gate as `enqueue`, `jobId` `music-disc-video-<id>`) and a
      `publishCancel` that takes either id. Add the six new error keys and their English messages.
      *Done when:*
      - `bin/cli api npx prisma migrate status` is up to date;
      - `bin/mysql -e 'show columns from music_track_downloads like "segment%"'` returns two rows;
      - `music-queue.service.spec.ts` shows `enqueueDiscVideo` adds no job during a hold;
      - `bin/cli api npx tsc --noEmit` reports 0 errors.
- [x] **T002** `[api]` Expose the service-only operations with their exact shapes:
      `musicDiscVideoDownloadDetails`, the four `musicDiscVideoDownload*` reports (in
      `music-service.resolver.ts`, same principal check), and `youtubeVideoRead` (in `161`'s
      service resolver). Back them with a `music-disc-video.service.ts` skeleton that answers
      `error.music.download_gone` for an unknown id. Add the new types and enums to `entities/` and
      the widened `MusicAlbumDiscYoutubePlaylist`/`MusicTrack` fields. → T001
      *Done when:* the regenerated `schema.gql` contains every type, field, enum value and operation
      of `spec.md` § GraphQL Contract Delta (diff reviewed against it), and a user principal calling
      `musicDiscVideoDownloadDetails` gets the existing service-principal refusal.

### Group 2 — consumers and the logic, in parallel once Group 1 is merged

- [x] **T003** `[api] [P]` Classifier `VIDEO` outcome in `youtube-playlist-reference.ts`
      (`watch?v=<id>` with no `list` on the YouTube hosts, `youtu.be/<id>`). Accept it only in the
      disc mutation, creating a `DISC_VIDEO` read with `forceAccepted` from the paste.
      `importYoutubeLink` keeps refusing it. → T002
      *Done when:* the extended `youtube-playlist-reference.spec.ts` covers:
      - `watch?v=` without list → `VIDEO`;
      - with `list=PL…` → `PLAYLIST`;
      - `youtu.be/<id>` → `VIDEO`;
      - a malformed id → `playlist_url_invalid`.

      The disc mutation spec creates a `DISC_VIDEO` read for a video, and the bar mutation spec
      still answers `playlist_url_invalid`.
- [x] **T004** `[api] [P]` Write `src/music-playlists/disc-video-segments.ts` (REQ-4) and
      `disc-video-pairing.ts` (REQ-5, REQ-6). Both are pure, the windows are named constants, and
      each spec opens with its Article IX header. → T001
      *Done when:* `disc-video-segments.spec.ts` covers:
      - chapters winning;
      - start-only lines;
      - ranges with each separator and a gap;
      - `H:MM:SS` past one hour;
      - leading numbers and an `Artist - ` prefix stripped;
      - a stray timestamp outside the longest run ignored;
      - a non-increasing run ignored;
      - fewer than two lines → none.

      `disc-video-pairing.spec.ts` covers count mismatch with params, a segment outside
      `max(8 s, 8 %)` naming its position, a track with no duration passing, and the
      catalog-duration builder with both failures. Both pass.
- [x] **T005** `[api]` `DISC_VIDEO` branch of the disc replacement:
      - `applyVideoRead` (store the video facts; `isLive` → `youtube_disc_video_not_vod`; extract,
        pair, or go to `AWAITING_CONFIRMATION`);
      - factor `161`'s "replace the disc with these targets" step to take
        `{ trackId, videoId, segment | null }[]`, so the playlist path and the video path share it;
      - the write of segments as hand choices plus `acquireTracks`;
      - `confirmMusicAlbumDiscVideoDurations` and `dismissMusicAlbumDiscYoutubePlaylist` with their
        resolvers;
      - the view fields `kind`, `segmentSource`, `videoDurationMs`, `tracksDurationMs`.

      → T003, T004
      *Done when:* `music-album-disc-playlist.service.spec.ts` (extended) shows:
      - a failed pairing and an `AWAITING_CONFIRMATION` read cancel, discard and clean nothing;
      - a clean with a failed item writes no segment;
      - confirm on a non-waiting read answers `youtube_disc_nothing_to_confirm`;
      - an unforced paste confirmed after the disc gained files fails with `album_replace_required`;
      - a good pairing writes video and segment on every track of that disc only.

      `161`'s existing cases still pass.
- [x] **T006** `[api]` In `music-acquisition.service.ts`:
      - `acquire` groups segment tracks by video into one `MusicDiscVideoDownload` and fed rows
        (`discVideoDownloadId`, `segmentStartMs/EndMs`, `cueTrackNumber` = position);
      - `stop`/`start`/`delete`/`stopRow` act once on the video download;
      - `retry` re-cuts when the video file is present and re-acquires otherwise;
      - `discard` calls `releaseIfUnneeded`;
      - `setYoutube` nulls the track's segment.

      → T002
      *Done when:* `music-acquisition.service.spec.ts` (extended) shows:
      - a 10-track segment disc yields one video download, 10 fed rows and no `music-track` job;
      - Stop publishes exactly one cancel with `discVideoDownloadId`;
      - Retry with the file present enqueues a conversion and no download;
      - `setYoutube` clears both segment fields.
- [x] **T007** `[api]` In `music-disc-video.service.ts`, the real reports:
      - `started`;
      - `progress` (one `updateMany` over fed rows);
      - `downloaded` (file check, facts, `READY`, `relativePath` = video, segment kept on the row,
        one conversion per row);
      - `failed` (`126`/`139` keys on every fed row);
      - `blocked` (`149`'s hold): the delta has no disc-video `musicServiceBlocked`, and `music` reports a
        bot check/429/IP block as `musicDiscVideoDownloadFailed` with `error.music.youtube_blocked`
        (or `_with_cookies`). `failed` therefore arms the hold for those two keys and returns every fed
        row to `QUEUED` instead of `ERROR`; no contract change;
      - `releaseIfUnneeded` (REQ-11).

      Also:
      - `music-conversion.service.ts`: `details` sends the ms segment; `converted` treats it as
        `141`'s (no overwrite, no `deleteInput`, clears the segment fields) and calls
        `releaseIfUnneeded`;
      - `segmentNumber` answers for a ms segment;
      - `matched` clears segments;
      - `serviceStarted` and the hold release re-enqueue disc video downloads;
      - the provenance suffix;
      - the projection.

      → T006
      *Done when:* these specs pass:
      - `music-disc-video.service.spec.ts`: `downloaded` fans out N conversions; a report after
        delete answers `download_gone`; the video is kept while a retryable `ERROR` remains and
        deleted after the last conversion;
      - `music-conversion.service.spec.ts` (extended): a ms segment never deletes or overwrites
        the shared input;
      - `provenance.spec.ts` (extended): `https://www.youtube.com/watch?v=<id> [0:04:12-0:08:40]`.

      `bin/npm api run test` is green.
- [x] **T008** `[music] [P]` Video read. First measure `youtubei.js` on three videos (with chapters,
      description-only, `Wg9rIYnKGxA`) with a throwaway script and report the call and fields used.
      Then write `src/read/video.ts`, `src/read/video-to-report.ts`, the video cases of
      `classify-read-failure.ts`, the `DISC_VIDEO` branch of `jobs/youtube-playlist.job.ts`, and
      `youtubeVideoRead` in `src/api/music-reports.ts`. → T002, T009
      *Done when:*
      - `video-to-report.spec.ts` covers chapters in ms, no chapters → `[]` (never
        description-derived), live/upcoming → `isLive`, and truncation at 20,000;
      - the extended `classify-read-failure.spec.ts` maps a private video to `video_unavailable`;
      - `bin/npm music test` is green;
      - the measurement (call, field paths, description completeness) is in the task report for
        T013 to record.

      If `youtubei.js` cannot separate YouTube's chapters or give the full description: stop and
      land it in § Blocked.
- [x] **T009** `[music] [P]` Download job:
      - copy the queue types from `services/api/src/queue/types.ts`;
      - dispatch `music-disc-video` in `src/index.ts`;
      - key the cancellation registry by kind;
      - add `jobs/music-disc-video.job.ts`, reusing `music-track.job.ts`'s yt-dlp half and
        extracting shared helpers rather than copying them;
      - add the five operations in `src/api/music-reports.ts`;
      - update `services/music/CLAUDE.md`'s queue table and job section.

      → T002
      *Done when:*
      - `music-disc-video.job.spec.ts` shows: `download_gone` mid-download aborts and removes
        `disc-video-<id>.*` with no further report; the cookies run only after an
        age-restricted anonymous failure; a cancel by `discVideoDownloadId` aborts that job and
        a message with both ids is ignored;
      - `ytdlp-args.spec.ts` is unchanged and passes;
      - `bin/cli music npx tsc --noEmit` reports 0 errors;
      - `docker compose restart music` logs `lease … taken` → `musicServiceStarted acknowledged`
        → `Worker started`.
- [x] **T010** `[worker] [P]` Millisecond segment in `music-convert`:
      - widen the segment type in `src/queue/types.ts` and `src/api/music-convert-reports.ts`;
      - in `music-convert.job.ts`, branch on `startMs` vs `startFrame`; both or neither fails with
        `convert_failed`; `segmentDecision` applies only to frames; `KEPT` becomes `REMUXED` for a
        ms segment;
      - in `convert-args.ts`, input-side `-ss`/`-to`, `-c:a copy` into the standard container for
        `REMUXED`, the existing encoder arm for `CONVERTED`;
      - verify the seam with `ffprobe -show_packets` on a real WebM/Opus and an M4A, and switch to
        output-side seeking if a packet repeats or drops (report which);
      - add a paragraph to `services/worker/CLAUDE.md`.

      → T001
      *Done when:*
      - `convert-args.spec.ts` covers a ms segment (input-side seek, no `atrim`, copy), an open
        end with no `-to`, and an unchanged frame segment;
      - `music-convert.job.spec.ts` shows an Opus input with conversion off and a ms segment
        reports `REMUXED` with an `.opus` output (not FLAC), and with target MP3 reports
        `CONVERTED`;
      - `bin/npm worker test` is green;
      - the seam check result is in the task report.
- [x] **T011** `[web] [P]` Types, keys and fields in `src/types/music.ts` and `getMusicAlbum`. Add
      `confirmMusicAlbumDiscVideoDurationsAction` and `dismissMusicAlbumDiscYoutubePlaylistAction`.
      In `DiscYoutubePlaylistInput.tsx`, add the placeholder and the reading, warning (`Cortar
      igual`/`Descartar`), done (with the `segmentSource` suffix) and failed states, with each error
      copy and params formatted `M:SS` by the existing formatter. Make `YoutubeAlbumImportList.tsx`
      tolerate `AWAITING_CONFIRMATION`. Add every `es`/`en` string. → T002
      *Done when:* `bin/cli web npx tsc --noEmit` reports 0 errors,
      `bin/cli web node scripts/check-messages.mjs` passes, `bin/comments web` passes, and the disc
      input renders each of the four states against a stubbed album in the dev stack.

### Group 3 — measurement, verification and docs

- [ ] **T012** `[api]` AC-18 measurement. Add a script under `services/api/scripts/` that runs
      `disc-video-segments.ts` and `disc-video-pairing.ts` over stored `youtube_playlist_reads`
      descriptions. Read at least 10 real full-album videos through the dev stack (single and
      multi-disc, chapters and description-only, with ranges, one karaoke disc). Adjust the rules
      and windows only where the data says so, and add the fixtures to `disc-video-segments.spec.ts`.
      → T005, T007, T008
      Not done 2026-12-13: stopped by the user, who will test on ptor instead.
      *Done when:* the script prints, per video, the segment source, the count against tracks and the
      worst per-track deviation; every adjustment is reflected in the constants and fixtures; and the
      table is in the task report.
- [ ] **T013** `[docs]` Record in `spec.md` § Amendments the measurements of T008 (`youtubei.js`
      call and fields), T010 (seek side for stream copy) and T012 (parser rules, windows, the
      table). Bump `spec_version` if a rule or window changed. → T008, T010, T012
      *Done when:* the three "pending" items of Amendments 0.2.0 are replaced by their results.
### Amendment 0.4.0 — review table

- [x] **T017** `[api]` Schema and validation (`api/plan.md` § Amendment 0.4.0, steps 1–2):
      - migration `youtube_disc_video_review`: `YoutubeAlbumImportState.AWAITING_REVIEW`,
        `YoutubePlaylistRead.segmentsReviewed Boolean @default(false)`;
      - `ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID` and its English text in
        `src/i18n/messages.en.ts`;
      - in `disc-video-pairing.ts`, `segmentWindowMs` extracted (used by `pairSegmentsWithTracks`)
        and `validateReviewedSegments`, with `disc-video-pairing.spec.ts` cases for every
        structural rule, the gap, `acceptOutOfWindow`, a track with no duration and the
        Subacuático fixture (fails at 7 as proposed, passes after row 8 → 29:03 and rows 20/21
        trimmed).
      *Done when:* `bin/cli api npx prisma migrate status` shows the migration applied, and
      `bin/npm api run test -- disc-video-pairing` is green with the new cases.
- [x] **T018** `[api]` Review state and confirmation (`api/plan.md` § Amendment 0.4.0, steps 3–7)
      → T017:
      - `applyVideo` sends a duration mismatch to `AWAITING_REVIEW` with the proposal stored; a
        count mismatch still fails;
      - private `confirmWith` extracted from `confirmDurations`; `confirmSegments` validates
        before the claim, claims and writes segments plus `segmentsReviewed` in one `updateMany`;
      - `dismiss` accepts `AWAITING_REVIEW`; `view` fills `reviewSegments` (waiting states only)
        and `segmentsReviewed`;
      - `confirmMusicAlbumDiscVideoSegments` resolver, `YoutubeDiscSegmentReviewRow` and
        `YoutubeDiscSegmentInput`; regenerate `schema.gql`;
      - `music-album-disc-playlist.service.spec.ts` cases listed in the plan's Tests.
      *Done when:* `bin/cli api npx tsc --noEmit`, `bin/npm api run test` and `bin/comments api`
      are green, and `schema.gql` holds exactly the 0.4.0 additions of `spec.md`'s delta (`git
      diff services/api/src/schema.gql`).
- [x] **T019** `[web]` Review modal (`web/plan.md` § Amendment 0.4.0) → T018:
      - types, `getMusicAlbum` fields and `confirmMusicAlbumDiscVideoSegmentsAction`;
      - `src/lib/disc-video-review.ts` (pure: parse, propagation, marks, suggestions);
      - `DiscVideoReviewModal.tsx`, opened from `AWAITING_REVIEW` and from `AWAITING_CONFIRMATION`
        (`Revisar cortes`);
      - the done suffix `, revisados a mano`; every 0.4.0 string in `es` and `en`.
      *Done when:* `bin/cli web npx tsc --noEmit`, `bin/cli web node scripts/check-messages.mjs`
      and `bin/comments web` are green, and with a read forced to `AWAITING_REVIEW` (`bin/mysql`)
      the album page opens the modal with the rows from `reviewSegments`.
      (Code gates green. 2026-12-13: modal render checked in dev on a read forced to `AWAITING_REVIEW` and restored to `DONE`; see T014.)

### Amendment 0.5.0 — a video in another order

No migration and no SDL change (`plan.md` § Amendment 0.5.0, Contract Freeze), so `web` does not
wait on `api`: T022 may run beside T020/T021.

- [x] **T020** `[api] [P]` Pure pairing and validation (`api/plan.md` § Amendment 0.5.0, step 1 and
      step 4):
      - `DiscVideoTrack.titleOverride`; `outOfWindowCount`; `pairSegmentsByTitle`, using
        `normalizeTitle(...).full` and leaving out every title `isJapanese` judges Japanese (catalog
        and segment side);
      - `validateReviewedSegments` checks overlap in start order, naming the later-starting row,
        and no longer requires increasing starts;
      - the English text of `MUSIC_YOUTUBE_DISC_SEGMENTS_INVALID` in `src/i18n/messages.en.ts`;
      - `disc-video-pairing.spec.ts`: every case in the plan's Tests, including the 4392 fixture
        (43 tracks, `colorless wind ~Short size~` first) with and without readable titles.
      *Done when:* `bin/npm api run test -- disc-video-pairing` is green with the new cases, and
      the 4392 case asserts track 42 on 0:00–1:39 and `outOfWindowCount` 0.
- [x] **T021** `[api]` Wire it into `applyVideo` (`api/plan.md` § Amendment 0.5.0, steps 2–3) → T020:
      - the `applyVideo` track select gains `titleOverride`;
      - the duration-mismatch branch stores the title pairing, in track order, when it differs
        from the order pairing and lowers `outOfWindowCount`; otherwise it stores the order seed,
        as before; the state is `AWAITING_REVIEW` either way;
      - `music-album-disc-playlist.service.spec.ts`: a reordered video lands in `AWAITING_REVIEW`
        with the pinned track's segment at its index and nothing cleaned or queued even when all
        fit; a pairing that does not lower the count stores the order seed; a readable title pins.
      *Done when:* `bin/cli api npx tsc --noEmit`, `bin/npm api run test` and `bin/comments api`
      are green, and `git diff --exit-code services/api/src/schema.gql` reports no change.
- [x] **T022** `[web] [P]` Out-of-order table (`web/plan.md` § Amendment 0.5.0):
      - `disc-video-review.ts`: `isReorderedSeed`, `videoOrderOf`, `editBoundary` and the move
        suggestion by video adjacency (`nextRow`), the `swap` suggestion and its apply;
      - `DiscVideoReviewModal.tsx`: the notice from the seed, `{n}.º en el video`, the swap button;
      - `es`/`en`: the notice, the place label, `Intercambiar con «{other}»`, and the 0.5.0
        `youtube_disc_segments_invalid` copy.
      *Done when:* `bin/cli web npx tsc --noEmit`, `bin/cli web node scripts/check-messages.mjs`
      and `bin/comments web` are green, and with a read forced to `AWAITING_REVIEW` whose
      `segments` put entry 2 before entry 1 in the video (`bin/mysql`), the modal shows the notice
      and `1.º en el video` on row 2; the read is restored afterwards.
- [x] **T023** `[docs]` Manual pass 0.5.0: walk `plan.md` § Amendment 0.5.0 → Verification steps
      1–6 on dev with album 4392 registered, recording the `bin/mysql`/`ffprobe` evidence for
      AC-25 to AC-29 (AC-28 and AC-29 may rest on T020/T021's tests if no real album shows them;
      say so in the evidence). → T021, T022
      *Done when:* each of AC-25 to AC-29 has its evidence noted in T016's line, or a § Blocked row.

### Closing

- [ ] **T014** `[docs]` Manual pass. Walk `plan.md` § Verification steps 1–10 and § Amendment
      0.4.0 → Verification steps 1–6 in the dev stack: every `bin/` check command green, then
      AC-1 to AC-17 and AC-19 to AC-24 by hand (AC-6 in its 0.4.0 form), recording the
      `bin/mysql`/`ffprobe`/log/network evidence for each. → T005, T007, T008, T009, T010, T011,
      T013, T018, T019
      *Done when:* every AC-1–AC-24 has its evidence noted, and any failure is a new task or a
      § Blocked row.
      Progress 2026-12-13 (dev, album 990081 registered from Discogs, read 5 on `FQBbUNPPfJI`):
      AC-19 held (`AWAITING_REVIEW`, source `DESCRIPTION`, rows 7 and 20 marked, row 7 offers
      `+26 s`, applying it makes row 8 start at 29:03 and clears 7 and 8; row 21 is marked too);
      AC-24 held on the web side (no YouTube request from the browser; `music` logged only the
      one read); AC-21 held for the marked-rows case (`Cortar` disabled without the box). Not
      done: AC-23 (needs a video with no times) and a plain AC-6 re-run.
      AC-20 held (same day): after row 7/8 `+26 s` and rows 20/21 trimmed, `Cortar` set the read to
      `DONE`, `segmentsReviewed=1`, `replacedCount=21`; the 21 tracks reached `COMPLETED` under
      `Music-dev`; `ffprobe` durations 238.02 s (7), 284.02 s (8), 241.02 s (20), 125.86 s (21)
      against catalog 238/289/241/126 s; track 20 carries `PERCEPTOR_SOURCE=…FQBbUNPPfJI
      [1:15:34-1:19:35]`; the disc line reads `21 tracks cut from the video (by the description),
      reviewed by hand`.
      AC-22 held on the server (same day, read 6 pasted again after accepting the replacement):
      an end of 1:30:00 on row 21 (video 1:23:24) with the box ticked was refused with `Check cut
      21: …` (`youtube_disc_segments_invalid`, position 21), the modal kept its edits, the read
      stayed `AWAITING_REVIEW` with `segmentsReviewed=0` and the 21 tracks stayed `COMPLETED`.
      AC-6 (0.4.0 form) held twice: a 26 s mismatch went to review, not to `FAILED`.
      Progress 2026-12-15: AC-21 and AC-23 held (see spec.md § Amendments, `Manual pass 0.4.0 remainder`).
      Still open: AC-22's GraphQL-direct half, AC-1 to AC-17 beyond AC-6 (a fresh run), AC-18.
- [x] **T015** `[docs]` Update the root `CLAUDE.md`:
      - **Find release**: a disc's tracks can take segments of one pasted full-album video;
      - **Download**: one `music-disc-video` download feeds the disc's tracks, and the video is
        removed once none needs it;
      - **Scan/Transcode**: `music-convert` cuts a lossy input by milliseconds, stream copy or one
        encode;
      - add `162` to each row's spec list;
      - (0.4.0) a full-album video whose lengths disagree waits for the owner to review the cuts
        in a table before anything is replaced.

      Check that `services/api/CLAUDE.md` names `music-disc-video.service.ts` and the
      `disc-video-*` units (0.4.0: `validateReviewedSegments`, `confirmMusicAlbumDiscVideoSegments`),
      and that `services/web/CLAUDE.md` names `DiscVideoReviewModal`. → T014
      *Done when:* the three rows and the service file describe the shipped behaviour, and
      `bin/comments` is unaffected.
- [x] **T024** `[docs]` Root `CLAUDE.md`, 0.5.0: in the **Find release** row's `162` sentence, add
      that a full-album video in another order is paired by title (catalog or `169` readable title)
      for the review table only, and that a reviewed segment may sit anywhere in the video. Check
      `services/api/CLAUDE.md` and `services/web/CLAUDE.md` still name the `disc-video-*` units
      correctly (`pairSegmentsByTitle`). → T023
      *Done when:* the row describes the shipped 0.5.0 behaviour and `bin/comments` is unaffected.
- [ ] **T016** `[docs]` Walk the acceptance criteria in `spec.md`, tick each box with T014's
      evidence, set `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, set
      this file to `Done`, and run `/pending-acs`. → T014, T015, T023, T024
      Partial 2026-12-13: AC-19, AC-20 and AC-24 ticked with T014's evidence; the rest wait on
      T012/T013 (AC-18), T014's remaining steps and AC-23. Status flips and `/pending-acs` not done.
      *Done when:* `bin/pending-acs --check` passes, and every unticked AC (if any) has a named
      blocker in `docs/spec/pending-acs.md`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
