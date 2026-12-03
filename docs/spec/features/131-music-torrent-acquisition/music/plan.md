---
title: Music acquisition by torrent — music slice
service: music
last_updated: 2026-12-02
status: Approved
---

# PLAN: Music acquisition by torrent — `music` (`music/plan.md`)

## Scope

One branch. When `musicTrackDownloadDetails` returns `matchOnly: true`, the `music-track` job
searches and scores exactly as today, reports `musicTrackMatched`, and ends. It does not run
yt-dlp, does not report progress, and reports nothing more. This is `131` REQ-10's match-first
pass. `api` decides what happens next.

Torrents never reach this service: `api` refuses a torrent row's details with
`error.music.download_gone`, which the job already handles. The queue, the payload, pacing, cookies
and every other path are unchanged. Writes are confined to `services/music/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/api/music-reports.ts` | Modified | The details query selects `matchOnly` and its type gains `matchOnly: boolean` |
| `src/jobs/music-track.job.ts` (+ `.spec.ts`) | Modified | After an acknowledged `musicTrackMatched`, return when `matchOnly` |
| `CLAUDE.md` | Modified | One line under "The job", step 3 |

## Existing code to reuse

- `runMusicTrack`'s existing step 3, the search, scoring and `musicTrackMatched`. Nothing in
  `src/match/` changes.
- `handleMusicTrack`'s wait on the pacer after every job. A match-only job still made YouTube
  requests, so the 3 s gap still applies before the next job (`126` NFR-1).

## Steps

1. Add `matchOnly` to the details query string and its TypeScript type.
2. In `runMusicTrack`, when `details.matchOnly` is true:
   - Behaviour matches today's no-match path for both outcomes: a match or no match.
   - If `details.youtubeVideoId` is already set, which is not expected from `api` for a match-only
     row, report nothing and end; never download.
   - After `musicTrackMatched` is acknowledged, end the job successfully: no `runYtDlp`, no
     `musicTrackDownloadProgress`/`Downloaded`/`Failed`, and no scratch to clean (nothing was
     written).
   - A search failure keeps today's classification (`musicServiceBlocked` on a bot check or 429,
     else `musicTrackDownloadFailed`).
3. Test it, then update `CLAUDE.md`.

## Contract obligations

Consumed from `../spec.md`:
- `MusicTrackDownloadDetails.matchOnly: Boolean!`, always present.
- The spec's paragraph "`music` must treat `matchOnly: true` as 'report the match, download
  nothing'".

Every error answer keeps `126`'s table in `CLAUDE.md`: `download_gone` abandons silently, and so
on. The delta is read-only.

## Tests

`src/jobs/music-track.job.spec.ts` gains match-only cases. They defend against a silent download of
an album that was meant to go to a torrent, which leaves the album filed from YouTube and the
torrent covering nothing.

- A match-only job with a passing candidate reports `musicTrackMatched` once and never calls
  `runYtDlp`.
- With no passing candidate it reports `musicTrackMatched(…, null)` and never calls `runYtDlp`.
- With a bot check during the search it reports `musicServiceBlocked`.
- A normal job (`matchOnly: false`) still downloads (regression).

## Done when

```bash
bin/cli music npx --no tsc --noEmit   # no errors
bin/npm music test                    # green
bin/comments music                    # clean
```
