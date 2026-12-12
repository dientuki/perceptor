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
| `music` | `music-youtube-playlist` | `{ youtubePlaylistReadId: number }` | `src/jobs/youtube-playlist.job.ts` |
| `music` | `music-disc-video` | `{ discVideoDownloadId: number }` | `src/jobs/music-disc-video.job.ts` |

`music-youtube-playlist` (`161`) reads one YouTube playlist, album or disc list anonymously through
`src/read/playlist.ts` (every request, continuation pages included, goes through the 5 s pacer),
maps it with `read/to-report.ts` (an unavailable item stays an entry with `videoId ""`) and reports it
with `youtubePlaylistRead`; `read/classify-read-failure.ts` turns a failure into
`youtube_blocked`, `playlist_not_found` or `playlist_unavailable`. `download_gone` ends the job quietly.
`api` adds it `lifo`, so a read runs ahead of queued downloads.

Plus the Redis channel `music:cancel` (exactly one of `{ trackDownloadId }` / `{ discVideoDownloadId }`; a message with both or neither is ignored and logged), published by `api` on Stop/Delete/
Discard. `src/queue/types.ts` is a hand copy of the `MUSIC_*` block of
`services/api/src/queue/types.ts` (the build context is `./services/music` alone). Change both or
neither, and only through a spec (Article VIII). `api` adds each job with `jobId
music-track-<id>`, one attempt, removed on complete/fail.

## The job

`music-track.job.ts` (`runMusicTrack` holds the logic; `handleMusicTrack` wraps it for BullMQ):

1. `musicTrackDownloadDetails(id)`: artist, album, title, duration, `youtubeVideoId`, `outputDir`,
   `youtubeCookies`, `recordingDisambiguation` (`139`) and `compilation` (`154`), both copied into the `TrackQuery`. `outputDir` is a resolved container directory inside the downloads root,
   never built from env (Article V). `api` does not create it; the job `mkdir -p`s it.
2. `musicTrackDownloadStarted(id)`.
3. With no `youtubeVideoId`: `src/match/search.ts` (youtubei.js, a song search plus a video search,
   then the fallbacks of "Matching and its measurement"), `src/match/score.ts`, then `musicTrackMatched(id, candidates, chosenVideoId)`. A `null` choice is
   the no-match outcome; `api` writes `error.music.no_match` itself.
   With `matchOnly` (`131` REQ-10, the match-first pass before a torrent fallback) the job ends
   once `musicTrackMatched` is acknowledged: no yt-dlp, no further report, nothing written; a
   match-only row that arrives with a `youtubeVideoId` reports nothing at all.
4. yt-dlp writes `<outputDir>/<trackDownloadId>.<ext>` (`.part` while running). The first run is
   always anonymous (`149`). Only when it fails as age-restricted and cookies are stored does one
   more run happen, with the cookies in a `0600` file under `/tmp/perceptor-music` (compose
   `tmpfs`), removed in `finally`. Each run logs `yt-dlp attempt anonymous` or `with --cookies`,
   never the arguments or the cookies. Progress is reported at most every 2 s, one report in flight
   at a time.
5. `musicTrackDownloaded(id, relativePath = file name, container, codec, bitrateKbps, durationMs)`
   from yt-dlp's `--print after_move:` line (`src/download/format-facts.ts`), only after checking
   the file is really in `outputDir`.
6. Failures (`src/download/classify-failure.ts`): bot check, 429, IP block → `musicServiceBlocked`
   (`api` holds the whole queue and releases it by itself; since `149` `music` sends
   `youtube_blocked_with_cookies` itself, only when the blocked run carried cookies);
   `Video unavailable` and kin →
   `musicTrackDownloadFailed(video_unavailable, false)`; an age gate (`Sign in to confirm your age`,
   `age-restricted`, checked before the unavailable list and absent from it, `139` REQ-7) →
   `musicTrackDownloadFailed(error.music.age_restricted, true)`, and `api` stores
   `error.music.age_restricted_with_cookies` instead when cookies are configured (`music` never
   sends that variant); anything else → `download_failed`, retryable.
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

## The disc video job (`162`)

`music-disc-video.job.ts` (`runMusicDiscVideo`) downloads one YouTube video's best audio stream once,
for an album disc `api` will cut into tracks (cutting is `worker`'s; `music` never parses, pairs or
cuts). Steps: `musicDiscVideoDownloadDetails(id)` (`youtubeVideoId`, `outputDir`, `youtubeCookies`),
`musicDiscVideoDownloadStarted`, yt-dlp writing `<outputDir>/disc-video-<id>.<ext>` with the same
`buildYtDlpArgs` flags, `musicDiscVideoDownloadProgress` (2 s throttle), then
`musicDiscVideoDownloaded(id, relativePath, container, codec, bitrateKbps, durationMs)` or
`musicDiscVideoDownloadFailed(id, key, retryable)`. The anonymous-then-cookies run, the progress
throttle and the failure helpers are shared with `music-track.job.ts` through
`src/jobs/download-shared.ts`. `download_gone` or a `music:cancel` with `discVideoDownloadId` aborts,
removes `disc-video-<id>.*` and reports nothing. `src/jobs/cancellation.ts` keys its registry by kind
(`track:<id>`, `disc-video:<id>`). The contract has no disc-video twin of `musicServiceBlocked`
(whose id is a track download), so a blocked run is reported as `musicDiscVideoDownloadFailed(
youtube_blocked, true)` and holds nothing.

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

`src/pacing.ts`'s `youtubePacer` keeps `YOUTUBE_REQUEST_GAP_MS` (5 s, provisional, `149`) between the end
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
bracketed suffixes, compares title and artist (each at least 0.85), applies a duration window per
result kind, penalises version markers (live, cover, karaoke…) absent from the track, and ranks
`SONG` > `VIDEO` > `UPLOAD` at an equal score. Since `139`:

- **Title tails (REQ-1).** A track title with `:` also compares each tail after a colon, so
  `Act I: Scene One: Regression` matches `Scene One: Regression`.
- **Numbering (REQ-2).** `Part`/`Pt`/`Pt.` followed by a Roman numeral I–X or an Arabic number reads
  as one canonical form on both sides (`Part I` = `Pt. 1`, never `Pt. 2`); a Roman list marker
  `I.`–`X.` at the start or after `:`, `/`, `(` is dropped; a bare pronoun `I` is kept.
- **Articles (REQ-3).** A leading `the`/`a`/`an` is optional on both sides.
- **Typos (REQ-4, REQ-13).** Inside `dice`, two words of 5+ characters at edit distance 1 count as
  shared (exact matches first, each word consumed once); shorter words must match exactly. Two
  adjacent letters swapped are one edit (`bradinksy` = `bradinsky`).
- **Featured artist (REQ-10).** A guest clause in a candidate's title counts toward the artist score
  like the channel: `feat.`/`ft.`/`featuring`/`with`/`con` inside brackets, or a trailing
  `feat.`/`ft.`/`featuring`. A bare trailing `with` does not count, being part of ordinary titles.
  The artist is compared with the whole clause and with each name split on `,`, `&` and ` and `.
  Title, duration and version markers are judged as before.
- **Named mixes (REQ-10a).** `radio mix`, `club mix`, `house mix`, `extended mix`, `dance mix` and
  `dub mix` are version markers. A year, stereo or mono mix, a bare `mix` and `Radio Edit` are not.
- **Duration window per kind (REQ-6).** A `SONG` passes within `max(8 s, 4 %)`
  (`songToleranceMinMs`/`songToleranceRatio`); `VIDEO` and `UPLOAD` keep `max(3 s, 2 %)`. The
  slope beyond the window is relative to that kind's window.
- **Compilation album lookup (`154`).** With `compilation` true, the album lookup searches the album
  title alone and accepts only a record YouTube files under `Various Artists`; `artistName` is then
  the track's own artist, and a listed row with no artist of its own is ignored. A row YouTube Music
  lists as unavailable has no id and cannot be matched.
- **Same-album window (REQ-6a, Amendments 0.3.0).** `search.ts` keeps a `SONG` result's album
  (`SearchCandidate.album`, never sent to `api`). A `SONG` whose album matches the track's album
  (`sameAlbum`: normalized like titles, so `Pt. 2` = `Pt. II`, dice at the threshold) passes within
  `max(8 s, 8 %)` (`sameAlbumToleranceRatio`). A `VIDEO`/`UPLOAD`, or a `SONG` with no album or
  another album, keeps the window above. It is bounded on purpose: two parts of one song on the
  same album differ only by duration.
- **Disambiguation (REQ-5).** `TrackQuery.recordingDisambiguation` is MusicBrainz's recording
  disambiguation (`live, 2006-04-01: …`), from `musicTrackDownloadDetails`. Its folded words join
  the track and album titles as allowed text in `versionMismatch`, so a marker it names (`live`) is
  never a mismatch; a marker it does not name still is. `null`, `""` and absent mean none.
- **Either artist (REQ-15).** `trackArtists()` accepts the track's own artist (`trackArtistName`) or
  the album artist as the artist to compare; the better score counts. Never for a compilation.
  `MusicTrackDownloadDetails.trackArtistName` is nullable: `null` for a compilation or when it
  equals the album artist, and then only the album artist is compared and searched.
- **Re-recording marker (REQ-17).** `re-recorded`, `rerecorded` and `re-record` are one version
  marker (`rerecorded`): a result naming it matches only a track that names it too.

`searchYoutubeMusic` runs up to four steps and stops at the first with a passing candidate. Each
fallback adds only passing results, so a `no_match` reports what the first searches found.

1. A song search and a video search for the track's artist and title (`trackArtistName`, else the
   album artist).
2. **Album-artist search (REQ-16).** Only when the track artist and the album artist differ and
   step 1 found nothing passing: one more song and video search with the album artist.
3. **Album fallback.** An album search for artist and `shortAlbumName(album)`, then at most three
   plausible albums by the same artist are read. Only their `song` rows are candidates: a `video`
   row carries the album's audio duration, not the file's. "Other versions" is not followed. Album
   searches and reads are cached in memory for 30 minutes.
4. **Album-qualified search (REQ-11).** One more song and video search for the track's artist, title and
   `shortAlbumName(album)`, skipped with no album or when the album normalizes to the track title.

`shortAlbumName` drops a soundtrack suffix and a trailing year range (`: 1980-2000`, REQ-12); a
single year, and a title that is only a range, are kept. In steps 2 to 4 an abort, a bot check or a
429 reaches the caller, and any other error keeps the candidates already found. Every request goes
through the pacer.

`MATCH_THRESHOLD` and the tolerance constants move only with the corpus:

```bash
bin/npm music run measure-matching          # precision/recall per threshold and per window (VIDEO/UPLOAD, SONG, SONG on the same album) over fixtures/matching/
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
src/jobs/                music-track.job.ts · music-disc-video.job.ts · download-shared.ts · cancellation.ts (kind + id → AbortController)
fixtures/matching/       recorded search results plus the expected pick per track
scripts/                 measure-matching.ts · record-matching.ts · search-track.ts
```

## Tests

`bin/npm music test`. Article IX specs: `score.spec.ts` (over the fixtures), `search.spec.ts` (over
a stubbed youtubei.js), `ytdlp-args.spec.ts`,
`classify-failure.spec.ts`, `format-facts.spec.ts`, `run-ytdlp.spec.ts`, `cookies-file.spec.ts`,
`music-lease.spec.ts`, the two copied `api/` specs, `music-track.job.spec.ts` and `music-disc-video.job.spec.ts`. Not tested on
purpose: `pacing.ts`, `version.ts`.
