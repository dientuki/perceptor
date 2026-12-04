---
title: Music acquisition from YouTube Music — music slice
service: music
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music acquisition from YouTube Music — `music` (`music/plan.md`)

## Scope

`music` is a new service at `services/music/`. It is a BullMQ consumer of the `music` queue that,
for one track download at a time, searches YouTube Music, scores the candidates, downloads the
chosen video's best audio stream and leaves it exactly as downloaded: no re-encode, no remux, no
container change. That is `worker`'s job in M3. Every outcome is
reported to `api` over GraphQL with `SERVICE_TOKEN`. It has no ingress, no database and no
knowledge of users, albums or statuses beyond the job details `api` hands it. It never decides a
status, deletes a downloaded file other than its own scratch, or writes outside the `outputDir`
`api` gives it. `api` owns those decisions. The compose entry, release matrix and `bin/` wiring
belong to `infra`, and so do `services/music/Dockerfile` and `.dockerignore`
(`services/*/Dockerfile` is `infra`'s territory). This slice ships `package.json` and the source
that the Dockerfile builds.

Writes are confined to `services/music/` and this directory. Until `.claude/agents/music.md` exists
(step 0 in `../plan.md`), the agent is dispatched as `general-purpose` with this file and
`.claude/agents/worker.md` as its rules, with `worker` read as `music` throughout.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/music/package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts` | New | Same scripts as `worker` (`dev`, `build`, `start`, `test`), plus `measure-matching`. Dependencies: `bullmq`, `ioredis`, `youtubei.js` (exact version pinned) |
| `services/music/CLAUDE.md` | New | The service map, written as the last step |
| `src/index.ts` | New | umask, lease, `musicServiceStarted`, one `Worker` on `music` at `concurrency: 1`, cancel subscriber, signals |
| `src/queue/types.ts` | New | A copy of `api`'s `MUSIC_*` constants and types (exact shapes in `../plan.md`) |
| `src/api/graphql-client.ts`, `src/api/deliver-report.ts` | New | Copies of `worker`'s, unchanged except for imports |
| `src/api/music-reports.ts` | New | One typed function per service-only operation, each through `deliverReport` |
| `src/i18n/error-keys.ts`, `keyed-error.ts` | New | The keys this service sends (`no_match` is never sent, since `api` writes it) |
| `src/lease/music-lease.ts` | New | A copy of `worker`'s lease, key `perceptor:music:lease` |
| `src/match/search.ts` | New | `youtubei.js` YTMUSIC search for `"<artist> <title>"`, mapped to plain candidates |
| `src/match/score.ts` | New | Pure: normalize, title/artist match, duration tolerance, kind preference, threshold |
| `src/download/ytdlp-args.ts` | New | Pure argv builder |
| `src/download/run-ytdlp.ts` | New | Spawn yt-dlp, parse `--newline` progress, honour an `AbortSignal` |
| `src/download/format-facts.ts` | New | Pure: parse yt-dlp's `--print after_move:` line into `{fileName, container, codec, bitrateKbps, durationMs}` |
| `src/download/classify-failure.ts` | New | Pure: yt-dlp stderr/exit → `blocked` / `video_unavailable` / `download_failed` |
| `src/download/cookies-file.ts` | New | Write the details' cookies to a `0600` file in the service's temp dir and remove it in `finally`. Boot clears the dir |
| `src/jobs/music-track.job.ts` | New | The handler (see Steps) |
| `src/pacing.ts` | New | The pause between jobs (NFR-1) |
| `src/version.ts` | New | Read `yt-dlp --version` once at boot |
| `fixtures/matching/*.json` | New | Recorded YouTube Music search results plus the expected pick per track, for `score.spec.ts` and AC-18 |
| `scripts/measure-matching.ts` | New | Runs the scorer over the fixtures and prints precision/recall per threshold |

## Existing code to reuse

These are copied, not imported. The build context is `./services/music`, as in `worker`'s "queue
types are a deliberate copy". Each copy keeps the original's behaviour and names.

- `services/worker/src/api/graphql-client.ts`: throws on `json.errors`, raises
  `ApiUnreachableError` on a network failure, and raises `KeyedError` on an i18n key. **Do not
  soften it.**
- `services/worker/src/api/deliver-report.ts`: retries only `ApiUnreachableError`, with 5 s doubling
  up to 60 s.
- `services/worker/src/lease/worker-lease.ts` and its spec: `SET NX PX` 30 s, renewed every 10 s,
  a 60 s acquire window, exit 1 when the lease is not obtained.
- `services/worker/src/index.ts`'s boot order (`054`):
  1. take the lease;
  2. announce through `deliverReport`;
  3. construct the `Worker`.

  `UnrecoverableError` for cancellations and keyed failures.
- `services/worker/src/i18n/keyed-error.ts`.
- `services/worker/src/paths/is-inside-root.ts`: check every scratch path against `outputDir`
  before removing it.
- `encode:cancel` subscriber in `worker`: the same pattern for `music:cancel`. Match on
  `trackDownloadId`, abort the running job's controller, report nothing.

## Steps

1. **Scaffold**: `package.json` (with `package-lock.json`), the tsconfigs, `vitest.config.ts`, and
   an `index.ts` that boots and logs. `infra` writes the Dockerfile against this scaffold (see
   `../infra/plan.md`). The yt-dlp path the service runs is `/opt/yt-dlp/yt-dlp` unless
   `infra` reports the `pip` fallback, in which case it is `yt-dlp` on `PATH`. Read it from one
   constant in `src/download/run-ytdlp.ts`.
2. **Queue types, GraphQL client, deliver-report, keyed error, lease**, all copies.
3. **Reports module** `src/api/music-reports.ts`, one function per operation in the spec's delta,
   with argument names exactly as there.
4. **Scorer** (`src/match/score.ts`) and its fixtures. The scorer:
   - normalizes case, accents, punctuation, `feat.`/`ft.` clauses and bracketed suffixes such as
     `(Official Audio)` or `[Remastered 2011]`;
   - compares the normalized title and artist;
   - applies the duration tolerance `max(3000 ms, 2 %)` when the track has a duration;
   - ranks the kinds `SONG` > `VIDEO` > `UPLOAD` at an equal score.

   It returns up to 5 candidates with `score` in 0..1 and `passed`. Keep the threshold and
   tolerance as exported constants: AC-18 moves them and nothing else does.
5. **Search** (`src/match/search.ts`). `Innertube.create()` once per process, with a
   `search(query, { type: 'song' })`-equivalent call plus a general search for videos. It maps to
   `{videoId, title, channel, durationMs, kind, thumbnailUrl}` and is paced by `pacing.ts`, like a
   download (NFR-1).
6. **yt-dlp argv** (`ytdlp-args.ts`). It builds `-f bestaudio`, `--no-playlist`, `--newline`,
   `--progress-template`, `--js-runtimes node`, `-o <outputDir>/<trackDownloadId>.%(ext)s` (the details carry no disc or position; the id never collides, and filing by disc and position is `worker`'s in M4) (yt-dlp
   writes its own `.part` and renames on completion; the name is provisional until M4),
   `--print after_move:%(filename)s|%(ext)s|%(acodec)s|%(abr)s|%(duration)s`, and
   `--cookies <file>` only when the details carry cookies. **No** `-x`, `--audio-format`,
   `--recode-video`, `--embed-*` or `--postprocessor-args`. Nothing post-processes the audio
   (REQ-5).
7. **Format facts** (`format-facts.ts`). Parse the `after_move` line. A missing or unparseable line,
   or a file that is not where it says, is `download_failed`. Whatever container and codec YouTube
   served are reported as they are. The service never rejects a format, since converting it is
   `worker`'s job in M3.
8. **Handler** (`music-track.job.ts`):
   1. `details(id)`. `download_gone` → return.
   2. `started(id)`.
   3. If there is no `youtubeVideoId`: search and score, then `matched(id, candidates, chosen)`.
      When `chosen` is `null`, return.
   4. Write the cookies file if needed, run yt-dlp with the job's `AbortSignal`, and report
      `progress` at most every 2 s.
   5. `downloaded(id, relativePath, container, codec, bitrateKbps, durationMs)`, with
      `relativePath` relative to `outputDir` (the file name), as the spec's delta defines it.
   6. Classify any failure:
      - `blocked` → `musicServiceBlocked(id, key)`;
      - anything else → `failed(id, key, retryable)`.
   7. `finally`: remove the cookies file, and on any failure or cancellation remove yt-dlp's
      `.part` for this track inside `outputDir`, after `is-inside-root`. Cancellation reports
      nothing.
   8. `pacing.wait()` before the `Worker` takes the next job.
9. **Boot**: clear the temp dir, take the lease, read the yt-dlp version, call
   `musicServiceStarted(version)` through `deliverReport`, then construct the `Worker` and the
   cancel subscriber.
10. **Dev-only stub** for AC-9: `MUSIC_YOUTUBE_STUB=bot-check` makes `run-ytdlp.ts` emit yt-dlp's
    bot-check stderr and exit 1 without spawning. It is ignored when `NODE_ENV=production`.
11. **`services/music/CLAUDE.md`**: layout, queue, boot order, the yt-dlp form chosen, the stub.

## Contract obligations

This service consumes, from `../spec.md` § GraphQL Contract Delta:

- **`musicTrackDownloadDetails(id)`**: every field.
  - `youtubeVideoId` non-null means skip the search.
  - `youtubeCookies` null means no `--cookies`.
  - `outputDir` is a container directory inside the downloads root. Never build it from env
    (Article V).
- **`musicServiceStarted(ytDlpVersion)`**: called once before the `Worker` exists. Log the returned
  count and never branch on it.
- **`musicTrackMatched`, `musicTrackDownloadStarted`, `musicTrackDownloadProgress`,
  `musicTrackDownloaded`, `musicTrackDownloadFailed`, `musicServiceBlocked`**: with exactly the
  spec's argument names and types.

How it handles every error:

| Answer | Behaviour |
| :-- | :-- |
| `error.music.download_gone` (any operation) | Abandon silently, remove own scratch, report nothing else, job ends successfully |
| `ApiUnreachableError` | Retried by `deliverReport` indefinitely |
| `error.auth.unauthenticated` | Cannot happen with `SERVICE_TOKEN`. It is logged and the job fails as `UnrecoverableError` |
| Any other keyed or HTTP error | Logged, job fails as `UnrecoverableError`, never retried by BullMQ |

Keys this service sends in `musicTrackDownloadFailed`/`musicServiceBlocked`:

| Key | Sent through | `retryable` |
| :-- | :-- | :-- |
| `error.music.youtube_blocked` | `musicServiceBlocked` | — |
| `error.music.video_unavailable` | `musicTrackDownloadFailed` | `false` |
| `error.music.download_failed` | `musicTrackDownloadFailed` | `true` |

`api` maps `youtube_blocked` to `youtube_blocked_with_cookies` itself. `no_match` and `interrupted`
are written by `api`, never sent.

## Tests

Owed under Article IX:

- `src/match/score.spec.ts`: over `fixtures/matching/`, it fails when:
  - a cover, live take or karaoke version scores above the official track;
  - a track whose official upload sits on a `VIDEO` result is reported as no match;
  - a `(Remastered)` suffix sinks a correct match.

  Each of these downloads the wrong song, or none, with every status green.
- `src/download/ytdlp-args.spec.ts`: a post-processor or recode flag sneaking into the argv
  re-encodes silently. A missing `--cookies` when cookies are present makes a blocked install look
  like a cookie problem.
- `src/download/classify-failure.spec.ts`: a bot-check, 429 or IP-block stderr misread as
  `download_failed`, so the queue keeps hammering YouTube one track at a time. A
  `Video unavailable` misread as retryable.
- `src/download/format-facts.spec.ts`: an `abr` of `NA`, a duration with decimals, or a file name
  containing `|` misparsed, so `api` records a wrong codec or a path that does not exist.
- `src/lease/music-lease.spec.ts`: a copy of `worker`'s. Two instances draining one queue.
- `src/jobs/music-track.job.spec.ts`:
  - `download_gone` mid-job leaving a scratch file or sending a later report;
  - cancellation sending a report;
  - the cookies file surviving a failure.

Not owed:
- `search.ts`, a thin mapping over a third-party client that the fixtures replace;
- `pacing.ts`, a sleep;
- `version.ts`.

## Done when

```bash
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/comments music
bin/audit music
bin/build prod music
```

All pass, and `bin/build prod music` produces an image whose `yt-dlp --version` equals
`YTDLP_VERSION`. With the stack up, `docker compose logs music` shows the lease taken, the
announcement acknowledged and the `Worker` started, in that order.
