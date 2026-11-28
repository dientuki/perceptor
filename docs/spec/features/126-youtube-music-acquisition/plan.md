---
title: Music acquisition from YouTube Music — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music acquisition from YouTube Music (`plan.md`)

## Approach

Music acquisition is a new pipeline branch that **ends at the downloads root**. It shares the
user-facing surface with the video pipeline (`MediaSource`, `/downloads`, `downloadStart`/`Stop`/
`Delete`, `TitleStatusService`), but none of the torrent machinery. There is no qBittorrent, no
`resolveRace`, no `ProcessJob`, no scan and no encode.

**api.** A new module, `src/music-acquisition/`, owns everything music-specific:
- the triggers and the correction;
- the track-download rows and the candidates;
- the service-only operations the `music` container calls;
- the queue producer and the Redis cancel channel;
- the unwind of a music source;
- the YouTube cookies.

`DownloadsService` stays the one entry point for the three row controls and the two readers
(`downloads`, `activeDownloadCount`). When a source has `kind = YOUTUBE_MUSIC` it **delegates** to
`MusicAcquisitionService` and never runs its torrent path on it. The dependency points one way:
`downloads/` imports `music-acquisition/`, and `music-acquisition/` never imports `downloads/`.
`music/` imports `music-acquisition/` for the edition lock (REQ-9) and the last-owner unwind
(REQ-10).

**Status.** It has one writer. `TitleStatusService` (`src/title-status/`) gains
`recomputeMusicTrack(id)` and `recomputeMusicAlbum(id)`. Both derive from rows through pure
functions placed beside `pipeline-status/`. The module stays a Prisma-only leaf (`089`), so no call
site writes a music status literal.

The alternatives were rejected for these reasons:
- **Weaving music into `DownloadsService` itself.** That file is 1 400 lines of torrent, race and
  encode logic, and every branch would need a "not music" guard.
- **A second `/downloads` query for music.** That would make `web` merge two lists and the badge
  count two sources, which is the drift `064` closed.

**The `music` service** is a new `services/music/`, Node/TypeScript, shaped like `services/worker/`:
- flat capability folders and relative imports;
- `src/api/graphql-client.ts` and `src/api/deliver-report.ts` as deliberate copies, exactly as
  `worker` copies `api`'s `queue/types.ts`, since each build context sees only its own directory;
- a Redis lease copied from `worker/src/lease/worker-lease.ts`, under its own key;
- a boot announcement before the BullMQ `Worker` is constructed (`054`'s order).

It consumes one queue, `music`, at `concurrency: 1`. Each job covers one track download: it
matches the track unless a video is already set, then downloads. A pause runs after each job
(NFR-1). Searching uses `youtubei.js` (MIT, its Innertube `YTMUSIC` client). Downloading runs a
pinned `yt-dlp` with `-f bestaudio` and keeps the file exactly as downloaded, in the container
YouTube served (`.webm`/`.m4a`). The `music` image ships no `ffmpeg`, so yt-dlp physically cannot
post-process, and REQ-5's "never re-encoded" does not depend on getting a flag right. Container
and format conversion is `worker`'s, in M3. Codec, bitrate, container and duration come from
yt-dlp's own `--print after_move:` output for the downloaded format. Node is passed to yt-dlp with
`--js-runtimes node`.

**infra** adds a sixth service to compose, the build overlay, the dev overlay, the `bin/` wrappers,
the release matrix and the two gates.

**web** adds the album/artist acquisition UI, the correction dialog, the music children in
`/downloads`, the Música settings tab and the yt-dlp line in Environment.

Reused, never re-implemented:
- `MediaRootsService.resolveFromRoot`/`isInsideRoot` for every delete and for `outputDir`;
- `i18nError` and `ERROR_KEYS`;
- `@AllowService()` plus the `principal.type !== 'service'` check from `encodeWorkerStarted`;
- the `LibraryTagsQueueService` enqueue shape (remove before add, `jobId` per row);
- `EncodeQueueService.publishCancel`'s Redis pub/sub pattern for `music:cancel`;
- `MediaCapabilitiesService.assertMusicEnabled()`;
- `AdminGuard`;
- `121`'s credential pattern, where a secret has its own operations and never passes through
  `settings`;
- `web`'s `DownloadRow` chevron and child rows (`095`);
- `117`'s cookie helper for the notice.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[orch]` | Constitution amendment (spec NFR-8) through `/constitution`: Article II and Article VIII name `music` as a third GraphQL consumer, and the Article II Check `grep` covers `services/music/src`. The spec requires it ratified before approval. Also add `.claude/agents/music.md`, copied from `worker.md` with its scope rewritten, so `/implement` has an agent to dispatch. |
| 1 | `api` | Owns the migration, the Prisma enums, the contract and the queue payload (`src/queue/types.ts`). Everything else reads through it. |
| 2a | `music` | Consumes the payload and the service-only operations produced by step 1. |
| 2b | `web` | Consumes the user-facing operations produced by step 1. |
| 2c | `infra` | Writes `services/music/Dockerfile` (which is `infra`'s territory), so it needs `services/music/package.json` and a booting `src/index.ts` (step 2a's first task). Its compose and `bin/` edits depend on nothing in step 1. |
| 3 | `[verify]` | End to end with all three running. |

**2a and 2b run in parallel** once step 1's resolvers and `queue/types.ts` are merged. **2c** runs in
parallel with both once 2a's scaffolding task (`package.json`, `src/index.ts` that
boots) lands. Before step 1 is merged, "parallel" means two services guessing the contract.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. The **queue
payload** is a second, unchecked contract. It lives in `services/api/src/queue/types.ts`, and
`services/music/src/queue/types.ts` copies it by hand:

```ts
export const MUSIC_QUEUE = 'music';
export const MUSIC_TRACK_JOB = 'music-track';
export type MusicTrackJob = { trackDownloadId: number };
export const MUSIC_CANCEL_CHANNEL = 'music:cancel';
export type MusicCancelMessage = { trackDownloadId: number };
```

The payload carries the id only. Everything else is read from `musicTrackDownloadDetails` when the
job starts (REQ-12).

Things an implementer will want to change and must not:

- **`Download.jobs` stays empty for music, and music children go in `musicTracks`.** `web` will
  want to reuse `DownloadJob`. Its `processJobId: Int!` cannot be filled for music, and reusing it
  would send music ids to `encodeJobStart`/`Discard`.
- **The service-only operations reject a user.** It looks redundant next to `@AllowService()`, but
  `@AllowService()` widens the guard rather than narrowing it (see `054`'s section in
  `graphql-contract.md`). A user calling `musicServiceStarted` would requeue a live download.
- **`musicTrackMatched` with `chosenVideoId: null` is the no-match report.** `music` must not also
  call `musicTrackDownloadFailed`. `api` writes `error.music.no_match` itself.
- **`musicTrackDownloadDetails.youtubeCookies` is the only path the cookies take to `music`.** They
  are never put in the queue payload, which BullMQ persists in Redis in clear for as long as the job
  lives.
- **`error.music.download_gone` is a `GoneException` (410).** `i18nError` has no `gone` factory
  today. `api` adds one as a thin factory over Nest's `GoneException`, following the existing six.
  It is not a new hierarchy.
- **`musicTrackDownloaded.relativePath` is relative to `outputDir`**, normally just the file name.
  `api` joins it to the source folder and stores the result relative to the downloads root.
  `music` never computes a path relative to a root it was not given.
- **`setMusicTrackYoutube` takes one `youtube: String!` argument, a video id or a link.** Do not
  split it into `videoId`/`url`.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`music` and `web` (Constitution, Article VIII).

## Migrations

One migration, `music_acquisition`, owned by `api`:

1. `SourceKind` gains `YOUTUBE_MUSIC`.
2. `MediaSource.musicAlbumId Int?` gains an FK to `MusicAlbum` (`onDelete: Cascade`) and
   `@@index([musicAlbumId])`.
3. `MusicTrack` gains `status MediaStatus @default(MISSING)`, `youtubeVideoId String? @db.VarChar(16)`
   and `youtubeChosenByUser Boolean @default(false)`.
4. `MusicAlbum` gains `status MediaStatus @default(MISSING)`.
5. A new enum, `MusicCandidateKind`.
6. A new model, `MusicTrackDownload`, unique on (`mediaSourceId`, `trackId`), cascading from both
   `MediaSource` and `MusicTrack`.
7. A new model, `MusicTrackCandidate`, cascading from `MusicTrack`, indexed on `trackId`.

The production seed adds `youtube_cookies`, `youtube_cookies_uploaded_at` and `yt_dlp_version`,
empty. None of them enters `settings.catalog.ts`. They get the same non-editable treatment as
`media_server_index_state`.

- **Existing rows.** Every existing track and album becomes `MISSING` through the column default,
  which is correct (NFR-7). Every existing `MediaSource` keeps `musicAlbumId = null`. There is no
  backfill and `scripts/recompute-statuses.ts` needs no music pass.
- **Reversibility.** Dropping the migration loses only music acquisition state. The two enum
  additions are safe to leave in place. A rollback with music sources present must first delete
  them through `downloadDelete`, or the files stay orphaned in the downloads root.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| An unfiltered `mediaSource.findMany` meets a music row | `downloads()` reads every source and `projectTarget()` returns `label: ''` for a row with no movie, episode or season. A music album then shows as an empty, unowned row, with no error anywhere. `findOwnedSource` answers `error.source.not_found` for a music row, so Stop and Delete silently fail for the owner. | `api` routes by `kind === 'YOUTUBE_MUSIC'` before any movie, episode or season projection, and excludes `musicAlbumId: { not: null }` from the torrent paths' queries. `downloads.service.spec.ts` gets a music row in its `downloads()` fixture asserting label and `owned`. |
| A report about a superseded download writes over the current one | After a correction (REQ-6), a late `musicTrackDownloaded` for the old video lands on the track, and the old file is recorded while the new one is deleted. The track still reads `DOWNLOADED`, so nothing looks wrong. | A correction **creates a new `MusicTrackDownload` row** and marks the old one `discardedAt`. Every report is keyed by download id, and a report about a discarded row answers `download_gone` (NFR-4). Covered in `music-acquisition.service.spec.ts`. |
| The old file is deleted before the replacement exists | A failed correction leaves a `DOWNLOADED` track with no file. | The old row's file is deleted only in `musicTrackDownloaded` for the new row, after `api` has recorded the new path (REQ-6). |
| A bot check fails every queued track one by one | Twenty albums turn into twenty `ERROR` rows, and every Retry trips the block again. | `musicServiceBlocked` moves every `QUEUED` track download installation-wide to `PAUSED` with the hold key and withdraws their jobs (REQ-13). `music` sends it, not `musicTrackDownloadFailed`, for the three block signatures. The signatures are pinned in `services/music/src/download/classify-failure.spec.ts`. |
| Two `music` containers | Both drain the queue, NFR-1's one-at-a-time is broken, and YouTube blocks the IP sooner. A second boot announcement requeues the first container's live download. | A Redis lease (`perceptor:music:lease`) is taken before the announcement, copied from `worker`'s (NFR-2), with its spec copied too. |
| The cookies leak | The cookies are a Google account session. They could end up in a log line, a BullMQ payload, a `settings` row listing, or a temp file left on disk after a crash. | The cookies are a Setting outside the catalog. They are read only by `musicTrackDownloadDetails` and never logged. `music` writes them to a `0600` file under its own `/tmp` and deletes it in a `finally`. Boot also clears its own temp directory. AC-19 greps the logs. |
| yt-dlp silently re-encodes or remuxes | The only error-free signal is a bitrate or container that is not YouTube's, so it is easy to miss. | The `music` image has no `ffmpeg`, so yt-dlp cannot post-process at all. AC-3 checks `which ffmpeg` in the container. `music`'s argv builder is a pure function with a spec asserting the absence of every post-processor flag, so a future image that gains `ffmpeg` still cannot convert. |
| A match threshold that sounds right | Wrong tracks are downloaded with confidence. A `DOWNLOADED` status hides a cover version. | The threshold is provisional (REQ-3). The scorer is a pure function with a fixture corpus (`services/music/fixtures/`). AC-18 measures it, and the numbers go in the spec's Amendments before Implemented. |
| An edition switch races an acquisition | A track download points at a `MusicTrack` row the switch deleted, and the cascade drops the download row. The file is orphaned in the downloads root with no error. | `setMusicAlbumEdition` checks for an album source inside the same transaction that replaces the tracks. `acquireMusicAlbum` takes the album row's lock, so the check and the source creation serialize (REQ-9). |
| A music job keeps running after `music_enabled` is turned off | Downloads continue against the admin's intent. | REQ-11: `musicTrackDownloadDetails` answers `download_gone` for a `PAUSED` row. `musicServiceStarted` and the triggers re-check `music_enabled`. Turning the switch off does not by itself cancel a running download, which is the spec's "not started" wording. The running one finishes. |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/comments
bin/audit
bin/build prod music
docker compose -f docker-compose.yaml -f docker-compose.build.yaml config --services
```

Plus `bin/npm api run prisma:migrate` showing no drift, and `bin/cli api npx prisma migrate status`
up to date.

Manual pass (music on, `bin/dev -d`, a registered album of about 10 tracks):

1. AC-1: `bin/mysql -e "select distinct status from music_tracks"` prints `MISSING`.
2. AC-2, AC-3, AC-4, AC-22: press "Descargar álbum" and accept the notice. Watch `/downloads` and
   `docker compose logs -f music` for the ≥ 3 s gaps. Run `ffprobe` (from the `worker` container) on a file in the downloads
   root, run `find <destinations> -newer <marker>` and expect it empty. Press again, then add one
   track.
3. AC-5, AC-6: pick a track known to have no official audio, open the correction dialog, pick a
   candidate, paste a `music.youtube.com` link and then an `example.com` link.
4. AC-7, AC-8: `docker compose stop music` and trigger; `docker compose start music`;
   `docker kill music` mid-track; `docker compose restart api` mid-track.
5. AC-9: point `music` at the stub (`MUSIC_YOUTUBE_STUB=bot-check`, dev-only, `docker-compose.dev.yaml`).
6. AC-10, AC-11, AC-12, AC-15: Delete mid-download, Discard one track, try an edition switch, then
   remove the album as its last owner with `redis` stopped for the failure case.
7. AC-13, AC-14, AC-16: a second user, music off, `musicServiceStarted` with a user JWT,
   `docker compose run music` beside the running one.
8. AC-17: after a release, `docker manifest inspect`. Run `install.sh` in an empty directory.
9. AC-19, AC-20, AC-21: Settings → Música upload, `grep -r <cookie value>` over `docker compose
   logs api music`, an invalid `.txt`, a non-admin call, then Settings → Environment.
10. AC-18: run the scorer over the fixture corpus (`bin/npm music run measure-matching`) and record
    the results in the spec's Amendments.
