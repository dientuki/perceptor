---
title: YouTube full-album video split — music slice
service: music
last_updated: 2026-12-12
status: Approved
---

# PLAN: YouTube full-album video split — `music` (`music/plan.md`)

## Scope

`music` does two things in this feature, and nothing else:

1. **Read one video's metadata** when `161`'s read job carries `kind: DISC_VIDEO`: its title,
   channel, duration, live/premiere state, YouTube's own chapters and the description. The read is
   anonymous and goes through the pacer, with no download.
2. **Download one video's best audio stream**, exactly as served, for a `music-disc-video` job. It
   reports start, progress, the file and its facts, or a failure, and honours cancellation by
   `discVideoDownloadId`.

It never parses the description, never pairs, never cuts, converts or tags (no ffmpeg in the image,
`services/music/CLAUDE.md`), and never touches a database. `api` decides everything from the
reports.

**Prerequisite:** `161`'s `music` slice is merged (the read job, `read/` folder, the exported
`innertube()`).

Writes are confined to `services/music/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | hand copy of `MUSIC_DISC_VIDEO_JOB`, `MusicDiscVideoJob` and the widened `music:cancel` payload from `services/api/src/queue/types.ts` |
| `src/index.ts` | Modified | dispatch `music-disc-video` by `job.name`; the `music:cancel` subscriber routes either id |
| `src/read/video.ts` | New | reads one video through `innertube()` and `youtubePacer` |
| `src/read/video-to-report.ts` | New | pure: read result → `YoutubeVideoReadInput` (chapters in ms, YouTube's markers only; description truncated to 20,000 chars; `isLive` for a live stream or an unfinished premiere) |
| `src/read/classify-read-failure.ts` (`161`) | Modified | a video private, deleted, nonexistent or unavailable → `error.music.video_unavailable` (not retryable) |
| `src/jobs/youtube-playlist.job.ts` (`161`) | Modified | `DISC_VIDEO` → `read/video.ts` → `youtubeVideoRead`, or the failure report |
| `src/jobs/music-disc-video.job.ts` | New | details → started → yt-dlp → downloaded, or failed/blocked; the same answer handling as `music-track.job.ts` |
| `src/jobs/cancellation.ts` | Modified | the registry keyed by kind and id (`track:<id>`, `disc-video:<id>`) |
| `src/download/scratch.ts` | Modified | `removeTrackFiles` already takes a file stem; called with `disc-video-<id>` |
| `src/api/music-reports.ts` | Modified | `musicDiscVideoDownloadDetails`, the four `musicDiscVideoDownload*` reports, `youtubeVideoRead` |
| `src/i18n/error-keys.ts` | Modified | none new are sent by `music` except the existing ones; add only if a constant is missing |

## Existing code to reuse

- `src/jobs/music-track.job.ts`. The model for the download job. Copy its structure, not a fork of
  its search half:
  - `isDownloadGone`;
  - the anonymous run, then one cookies run only on an age-restricted failure with cookies stored
    (`149`);
  - the `0600` cookies file under `/tmp/perceptor-music` removed in `finally`;
  - the 2 s progress throttle with one report in flight;
  - the file-in-`outputDir` check before `downloaded`;
  - the `UnrecoverableError` for any other `api` error;
  - the pacer wait after the job.

  If a helper is private there, extract it to a shared module rather than duplicating it.
- `src/download/ytdlp-args.ts` `buildYtDlpArgs`. The same flags. Only the output stem changes
  (`disc-video-<id>` instead of `<trackDownloadId>`). `ytdlp-args.spec.ts`'s forbidden list stays
  unchanged and must still pass (no `--split-chapters`, `--download-sections`, `-x`,
  `--remove-chapters`, …).
- `src/download/run-ytdlp.ts`, `format-facts.ts`, `classify-failure.ts` (`isBlockedRequestError`,
  the unavailable and age-gate lists), `cookies-file.ts`, `scratch.ts`.
- `src/api/deliver-report.ts`. Every report goes through it.
- `src/match/search.ts` `innertube()` (exported by `161`). One client per process.
- `src/pacing.ts` `youtubePacer`. The read and the yt-dlp run each go through `pacer.run`.
- `MUSIC_YOUTUBE_STUB=bot-check`. It already applies to `runYtDlp`, so the held queue can be
  exercised for a disc video too.

## Steps

1. Queue types copy; dispatch in `index.ts`; the cancellation registry by kind.
2. **Measure first.** Use a throwaway script inside the container (`bin/cli music npx --no tsx
   …`, not committed) over three videos: one with YouTube chapters, one with a description
   tracklist and no chapters, and `Wg9rIYnKGxA`. Record what `youtubei.js` 18.3.0 returns for
   duration, live/upcoming, description and chapters in `../spec.md` § Amendments:
   - which call (`getInfo`/`getBasicInfo`);
   - where the chapter markers live (player overlays / macro markers);
   - whether the description is complete or shortened.

   If `youtubei.js` cannot tell YouTube's own chapters apart from nothing, or cannot give the
   full description, stop and report. Do not substitute yt-dlp's `chapters`, which yt-dlp also
   derives from the description (`../plan.md` Contract Freeze).
3. `read/video.ts` + `read/video-to-report.ts`.
4. `classify-read-failure.ts` video cases; `youtube-playlist.job.ts` `DISC_VIDEO` branch.
5. `music-disc-video.job.ts`. yt-dlp writes `<outputDir>/disc-video-<id>.<ext>`. The output dir is
   `mkdir -p`ed. Scratch removal by the stem on every path that did not end in an acknowledged
   `musicDiscVideoDownloaded`. Failures:
   - blocked → `musicServiceBlocked`, as the track job does (with `_with_cookies` only when the
     blocked run carried cookies);
   - unavailable → `musicDiscVideoDownloadFailed(video_unavailable, false)`;
   - age gate → `(age_restricted, true)`;
   - else `(download_failed, true)`.

   Logs carry the id and outcome, never arguments or cookies.
6. `bin/comments music`; update `services/music/CLAUDE.md`'s queue table and job section.

## Contract obligations

Consumes from `../spec.md` (0.2.0):
- `youtubePlaylistReadDetails(id)` with `kind: DISC_VIDEO`, where `youtubeReference` is the video
  id;
- `musicDiscVideoDownloadDetails(id): { id, youtubeVideoId, outputDir, youtubeCookies }`.

Sends:
- `youtubeVideoRead(id, video: YoutubeVideoReadInput!)` with exactly the delta's fields;
- `youtubePlaylistReadFailed(id, key, retryable)` with `video_unavailable` (false),
  `playlist_unavailable` (true) or `youtube_blocked` (reads never carry cookies);
- `musicDiscVideoDownloadStarted`, `…Progress`, `…Downloaded(id, relativePath = file name,
  container, codec, bitrateKbps, durationMs)` and `…Failed(id, key, retryable)`;
- `musicServiceBlocked` as today.

`music:cancel` with `discVideoDownloadId` for the running job is handled like a track cancel:
abort, remove the scratch, report nothing. A message with both ids or neither is ignored and
logged.

| Answer | Behaviour |
| :-- | :-- |
| `error.music.download_gone` (details or any report) | abort yt-dlp, remove `disc-video-<id>.*`, report nothing else, job ends successfully |
| network failure | `deliverReport` retries |
| any other error | logged, `UnrecoverableError` |

The delta is read-only. If `youtubei.js` cannot supply a field, stop and report.

## Tests

- `read/video-to-report.spec.ts`. Covers:
  - chapters converted to ms in order;
  - no chapters → `[]`, never description-derived ones;
  - a live stream or an upcoming premiere → `isLive: true`;
  - truncation at 20,000.

  A description-derived chapter list would make `api` skip its tested parser and claim
  `CHAPTERS`, silently.
- `read/classify-read-failure.spec.ts` (extended). A private video read as `playlist_unavailable`
  invites useless retries; a bot check not read as blocked keeps hitting YouTube.
- `jobs/music-disc-video.job.spec.ts`:
  - `download_gone` mid-download aborts and removes the scratch with no further report;
  - the cookies run happens only after an age-restricted anonymous failure;
  - a cancel by `discVideoDownloadId` aborts the right job.
- `download/ytdlp-args.spec.ts`. Unchanged, must pass.
- Not owed: `read/video.ts` (network-bound; failures are loud and the mapper carries the logic).

## Done when

```bash
bin/cli music npx tsc --noEmit
bin/npm music test
bin/comments music
```

And `docker compose restart music` boots with `lease … taken` → `musicServiceStarted acknowledged`
→ `Worker started`, then reads and downloads a pasted video in the dev stack.
