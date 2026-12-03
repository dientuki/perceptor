# services/music

Rules that outrank this file: `docs/constitution.md`. Agent brief: `.claude/agents/music.md`.
Design: `docs/spec/features/126-youtube-music-acquisition/` (`spec.md`, `music/plan.md`).

BullMQ consumer, TypeScript on Node, `strict: true`. It takes one track download at a time,
searches YouTube Music, scores the candidates and downloads the chosen video's best audio stream
with a pinned yt-dlp. No HTTP ingress, no Prisma, no database, no library mount: it reaches `api`
over GraphQL and Redis and nothing else (Articles II and XII). Run everything through
`bin/npm music …` / `bin/cli music …` per the root Docker-first workflow.

## Never convert, remux or tag

The file is left exactly as YouTube served it (WebM/Opus, M4A/AAC…). Converting, remuxing, tagging
and filing are `worker`'s (M3, M4). The image ships no `ffmpeg`, and `src/download/ytdlp-args.ts`
never emits `-x`, `--audio-format`, `--recode-video`, `--remux-video`, `--embed-*` or
`--postprocessor-args`; it passes `--fixup never` and `--ignore-config`. `ytdlp-args.spec.ts` fails
if one sneaks in.

## Queue and payload

| Queue | Job | Payload | Handler |
| :-- | :-- | :-- | :-- |
| `music` | `music-track` | `{ trackDownloadId: number }` | `src/jobs/music-track.job.ts` |

Plus the Redis channel `music:cancel` (`{ trackDownloadId }`), published by `api` on Stop/Delete/
Discard. `src/queue/types.ts` is a hand copy of the `MUSIC_*` block of
`services/api/src/queue/types.ts` (the build context is `./services/music` alone). Change both or
neither, and only through a spec (Article VIII). `api` adds each job with `jobId
music-track-<id>`, one attempt, removed on complete/fail.

## The job

`music-track.job.ts` (`runMusicTrack` holds the logic; `handleMusicTrack` wraps it for BullMQ):

1. `musicTrackDownloadDetails(id)`: artist, album, title, duration, `youtubeVideoId`, `outputDir`,
   `youtubeCookies`. `outputDir` is a resolved container directory inside the downloads root,
   never built from env (Article V). `api` does not create it; the job `mkdir -p`s it.
2. `musicTrackDownloadStarted(id)`.
3. With no `youtubeVideoId`: `src/match/search.ts` (youtubei.js, a song search plus a video search),
   `src/match/score.ts`, then `musicTrackMatched(id, candidates, chosenVideoId)`. A `null` choice is
   the no-match outcome; `api` writes `error.music.no_match` itself.
   With `matchOnly` (`131` REQ-10, the match-first pass before a torrent fallback) the job ends
   once `musicTrackMatched` is acknowledged: no yt-dlp, no further report, nothing written; a
   match-only row that arrives with a `youtubeVideoId` reports nothing at all.
4. yt-dlp writes `<outputDir>/<trackDownloadId>.<ext>` (`.part` while running). The cookies go to a
   `0600` file under `/tmp/perceptor-music` (compose `tmpfs`), removed in `finally`. Progress is
   reported at most every 2 s, one report in flight at a time.
5. `musicTrackDownloaded(id, relativePath = file name, container, codec, bitrateKbps, durationMs)`
   from yt-dlp's `--print after_move:` line (`src/download/format-facts.ts`), only after checking
   the file is really in `outputDir`.
6. Failures (`src/download/classify-failure.ts`): bot check, 429, IP block → `musicServiceBlocked`
   (`api` holds the whole queue and picks the `_with_cookies` key); `Video unavailable` and kin →
   `musicTrackDownloadFailed(video_unavailable, false)`; anything else → `download_failed`, retryable.
   A search error is blocked on a bot check or 429, else `download_failed`.

How `api`'s answers are handled:

| Answer | Behaviour |
| :-- | :-- |
| `error.music.download_gone` (any report, including a progress report mid-download) | Abort yt-dlp, remove this track's own files, report nothing else, job ends successfully |
| `music:cancel` for the running id | Same, and nothing is reported at all |
| Network failure | `deliverReport` retries, 5 s doubling to 60 s, indefinitely |
| Any other error | Logged, job fails as `UnrecoverableError`, never retried |

Scratch cleanup (`src/download/scratch.ts`) removes only `<trackDownloadId>.*` inside `outputDir`,
on every path that did not end in an acknowledged `musicTrackDownloaded`. Cookies are never logged,
never put in a payload or an error, and never leave `/tmp`.

## Boot order is the contract (`054`'s pattern)

`src/index.ts`:

1. `process.umask(0o002)`, clear `/tmp/perceptor-music`;
2. take the Redis lease `perceptor:music:lease` (`src/lease/music-lease.ts`, a copy of `worker`'s:
   `SET NX PX` 30 s, renewed every 10 s, 60 s acquire window). A second instance exits 1 here,
   before announcing;
3. read `yt-dlp --version` (`src/version.ts`);
4. `musicServiceStarted(ytDlpVersion)` through `deliverReport`. `api` requeues every track left
   `DOWNLOADING` and clears its partial files; the count is logged, never branched on;
5. only then the BullMQ `Worker` on `music`, `concurrency: 1`;
6. the `music:cancel` subscriber.

SIGTERM aborts the running download (no report; the next boot requeues it), closes the `Worker`
and releases the lease. Under `bin/dev`, `tsx watch` restarts the process on every save; restart
the container with `docker compose restart music`. A healthy boot logs `lease … taken` →
`musicServiceStarted acknowledged` → `Worker started`, in that order.

## Pacing (NFR-1)

`src/pacing.ts`'s `youtubePacer` keeps `YOUTUBE_REQUEST_GAP_MS` (3 s, provisional) between the end
of one YouTube request and the start of the next: each search call and each yt-dlp run goes through
`pacer.run`, and `handleMusicTrack` waits on the pacer after every job before BullMQ hands it the
next one. Never parallelise anything that talks to YouTube.

## yt-dlp

The official **musllinux onedir zip**, sha256-pinned per arch in `Dockerfile` (`YTDLP_VERSION`,
`YTDLP_SHA256_AMD64`/`_ARM64`, today `2026.11.23`), unpacked to `/opt/yt-dlp/` with the executable
at `/opt/yt-dlp/yt-dlp` and `_internal/` beside it. The onefile build unpacks into `/tmp` on every
run and fails on the `noexec` tmpfs. `node` is on `PATH` for `--js-runtimes node`. The path is the
single constant `YTDLP_PATH` in `src/download/run-ytdlp.ts`. A bump is `infra`'s (Dockerfile), and
`musicServiceStarted` reports the running version to Settings → Environment.

## The dev stub

`MUSIC_YOUTUBE_STUB=bot-check` (passed by `docker-compose.dev.yaml`, empty by default) makes
`runYtDlp` answer yt-dlp's bot-check stderr with exit 1 without spawning, so AC-9's held queue can
be exercised without getting an IP blocked. Searches still go to YouTube Music. It is ignored when
`NODE_ENV=production`, and boot logs a warning while it is on.

## Matching and its measurement

`src/match/score.ts` is pure: it normalises case, accents, punctuation, `feat.` clauses and
bracketed suffixes, compares title and artist, applies the duration tolerance `max(3000 ms, 2 %)`,
penalises version markers (live, cover, karaoke…) absent from the track, and ranks `SONG` >
`VIDEO` > `UPLOAD` at an equal score. `MATCH_THRESHOLD` and the tolerance constants move only with
the corpus:

```bash
bin/npm music run measure-matching          # precision/recall per threshold over fixtures/matching/
bin/cli music npx --no tsx scripts/record-matching.ts <albums.json>   # record new fixtures (hits YouTube)
bin/cli music npx --no tsx scripts/search-track.ts "<artist>" "<title>" [album] [durationMs]
```

The result goes in the spec's Amendments (AC-18), never a constant tuned by feel.

## Layout

Flat capability folders, relative imports, no path aliases.

```
src/index.ts             boot order, the Worker, the cancel subscriber, signals
src/version.ts           yt-dlp --version
src/pacing.ts            the YouTube pacer (NFR-1)
src/queue/types.ts       hand copy of api's MUSIC_* block
src/api/                 graphql-client.ts · deliver-report.ts (copies of worker's, keep identical) · music-reports.ts (one function per service-only operation, each through deliverReport)
src/i18n/                error-keys.ts (the keys this service sends) · keyed-error.ts (copy)
src/lease/               music-lease.ts (copy of worker's lease)
src/match/               candidate.ts · search.ts (youtubei.js) · score.ts (pure)
src/download/            ytdlp-args.ts · run-ytdlp.ts (spawn, progress, AbortSignal, stub) · format-facts.ts · classify-failure.ts · cookies-file.ts · scratch.ts
src/jobs/                music-track.job.ts · cancellation.ts (trackDownloadId → AbortController)
fixtures/matching/       recorded search results plus the expected pick per track
scripts/                 measure-matching.ts · record-matching.ts · search-track.ts
```

## Tests

`bin/npm music test`. Article IX specs: `score.spec.ts` (over the fixtures), `ytdlp-args.spec.ts`,
`classify-failure.spec.ts`, `format-facts.spec.ts`, `run-ytdlp.spec.ts`, `cookies-file.spec.ts`,
`music-lease.spec.ts`, the two copied `api/` specs and `music-track.job.spec.ts`. Not tested on
purpose: `search.ts`, `pacing.ts`, `version.ts`.
