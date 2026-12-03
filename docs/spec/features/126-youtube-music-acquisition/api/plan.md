---
title: Music acquisition from YouTube Music — api slice
service: api
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music acquisition from YouTube Music — `api` (`api/plan.md`)

## Scope

`api` owns the migration, every GraphQL operation in the spec's delta, the `music` queue producer,
the `music:cancel` channel, the status derivation for tracks and albums, the YouTube cookies, and
the delegation that makes `/downloads` and its three controls work for a music source. It does not
search YouTube, run yt-dlp or touch an audio file. That is `music`'s job, and `api` only deletes
what `music` reports inside the downloads root. It does not render anything, which is `web`'s job.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_acquisition/` | Both | The migration listed in `../plan.md` § Migrations |
| `src/database/seed/production-seed.ts` | Modified | Seed `youtube_cookies`, `youtube_cookies_uploaded_at`, `yt_dlp_version` as empty strings |
| `src/queue/types.ts` | Modified | `MUSIC_QUEUE`, `MUSIC_TRACK_JOB`, `MusicTrackJob`, `MUSIC_CANCEL_CHANNEL`, `MusicCancelMessage` (exact shapes in `../plan.md`) |
| `src/queue/music-queue.service.ts` | New | `enqueue(trackDownloadId)`, `withdraw(trackDownloadId)`, `publishCancel(trackDownloadId)` |
| `src/queue/queue.module.ts` | Modified | Provide/export `MusicQueueService` |
| `src/music-acquisition/music-acquisition.module.ts` | New | Imports Prisma, Queue, TitleStatus, MediaRoots, Settings and the media capabilities provider |
| `src/music-acquisition/music-acquisition.service.ts` | New | Triggers, retry/discard, correction, row controls, unwind, `downloadsForMusic(userId)`, `edition lock` check |
| `src/music-acquisition/music-reports.service.ts` | New | The 8 service-only operations' logic (details, started, matched, download started/progress/downloaded/failed, blocked) |
| `src/music-acquisition/youtube-cookies.service.ts` | New | Validate/store/clear/status; `read()` for details only |
| `src/music-acquisition/youtube-link.ts` | New | Pure: video id or YouTube / YouTube Music link → 11-char id, or `null` |
| `src/music-acquisition/netscape-cookies.ts` | New | Pure: is this Netscape format with at least one `youtube.com` cookie |
| `src/music-acquisition/music-acquisition.resolver.ts` | New | User operations: the three `acquire*`, `setMusicTrackYoutube`, retry/discard, `musicTrackCandidates` |
| `src/music-acquisition/music-service.resolver.ts` | New | Service-only operations, each with the `principal.type !== 'service'` check |
| `src/music-acquisition/youtube-cookies.resolver.ts` | New | `youtubeCookiesStatus`/`setYoutubeCookies`/`clearYoutubeCookies`, per-method `AdminGuard` |
| `src/music-acquisition/entities/*.ts` | New | `MusicTrackCandidate`, `MusicTrackDownload`, `MusicTrackDownloadDetails`, `YoutubeCookiesStatus`, enum `MusicCandidateKind` |
| `src/music-acquisition/dto/music-candidate.input.ts` | New | `MusicCandidateInput` |
| `src/music/entities/music-track.entity.ts`, `music-album.entity.ts` | Modified | New fields (`status`, `youtubeVideoId`, `youtubeChosenByUser`, `audioContainer`, `audioCodec`, `audioBitrateKbps`, `lastError`; album `status`, `downloadedTrackCount`) |
| `src/music/music-album.resolver.ts` (or the track field resolver beside it) | Modified | Field resolvers for `downloadedTrackCount`, `audioContainer`/`audioCodec`/`audioBitrateKbps`/`lastError` (from the live `MusicTrackDownload` row) |
| `src/music/music-library.service.ts` | Modified | `setEdition` refuses with `edition_locked`; last-owner removal calls `MusicAcquisitionService.unwindForAlbums(ids)` first |
| `src/title-status/title-status.service.ts` | Modified | `recomputeMusicTrack(id)`, `recomputeMusicAlbum(id)` |
| `src/pipeline-status/music-status.ts` | New | Pure: `deriveMusicTrackStatus`, `deriveMusicAlbumStatus` |
| `src/downloads/downloads.service.ts` | Modified | Delegate music rows (readers, three controls); exclude music rows from torrent paths |
| `src/downloads/entities/download.entity.ts` | Modified | `musicAlbumId`, `musicAlbumTitle`, `musicArtistName`, `musicTracks` |
| `src/environment/entities/environment-info.entity.ts` + service | Modified | `ytDlpVersion` read from the `yt_dlp_version` row |
| `src/i18n/i18n-error.ts` | Modified | `gone(key, params?)` factory over Nest's `GoneException` |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | The eleven new keys: 5 thrown (`invalid_youtube_link`, `not_matched_yet`, `edition_locked`, `download_gone`, `invalid_cookies`) and 6 stored (`no_match`, `youtube_blocked`, `youtube_blocked_with_cookies`, `video_unavailable`, `download_failed`, `interrupted`) |
| `src/app.module.ts` | Modified | Import `MusicAcquisitionModule` |

## Existing code to reuse

- `src/queue/library-tags-queue.service.ts`: the enqueue shape (remove any existing job with the same
  id before `add`, `jobId` = `music-track-<id>`, `removeOnComplete`/`removeOnFail: true`). Use no
  BullMQ `attempts`. A retry is a user's Retry or NFR-3's requeue, never BullMQ's.
- `src/queue/encode-queue.service.ts`'s `publishCancel`: the Redis publish for `music:cancel`.
- `src/process-jobs/process-jobs.resolver.ts`'s `encodeWorkerStarted`: `@AllowService()` plus
  `principal.type !== 'service'` → `i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED)`.
  Copy it on all 8 service-only operations.
- `src/downloads/downloads.service.ts`'s `deleteResidue`: the `resolveFromRoot('downloads', …)` +
  `isInsideRoot` guard. Music deletes go through the same two calls. Never compose a path from env
  (Article V).
- `src/music/music-library.service.ts`'s ownership clause (`UserMusicAlbum`) and `125`'s
  `error.music.not_available`. Reuse that query and do not write a new one.
- `MediaCapabilitiesService.assertMusicEnabled()`: the first line of every gated operation (spec
  error table, row 1).
- `src/subtitle-providers/` (`121`): how a credential gets its own operations and never appears in
  `settings`. `src/settings/settings.service.ts` with the `media_server_index_*` rows: how a seeded
  row stays outside the catalog so `updateSettings` refuses it.
- `src/media/library-page.ts` does not apply. Music downloads are not paginated server-side
  (`064`).
- `src/title-status/` guarded `updateMany` naming the expected previous status (NFR-2 of `089`).

## Steps

1. **Migration and seed.** The schema in `../plan.md` § Migrations. `MusicTrackDownload` columns:
   - `id`, `mediaSourceId`, `trackId`;
   - `status SourceStatus`, reusing `PENDING`/`QUEUED`/`DOWNLOADING`/`PAUSED`/`READY`/`ERROR`,
     where `READY` means the file is present;
   - `progress Float @default(0)`;
   - `relativePath`, `audioContainer`, `audioCodec`, `audioBitrateKbps`, `durationMs`, `videoId`;
   - `errorKey`, `retryable Boolean @default(false)`;
   - `orphanCount Int @default(0)`;
   - `discardedAt DateTime?`;
   - `createdAt`/`updatedAt`.

   Seed the three Setting rows. Run `bin/npm api run prisma:migrate`.
2. **Pure derivations** in `pipeline-status/music-status.ts`.
   - Track status from its live (non-discarded) download row: `PENDING`/`QUEUED` → `QUEUED`,
     `DOWNLOADING` → `DOWNLOADING`, `PAUSED` → `PAUSED`, `READY` → `DOWNLOADED`, `ERROR` →
     `ERROR`, none → `MISSING`.
   - Album status from its tracks, per spec REQ-1.
   - Wire `recomputeMusicTrack` (cascades to the album) and `recomputeMusicAlbum` into
     `TitleStatusService`.
3. **Queue producer** `music-queue.service.ts` and the `queue/types.ts` constants.
4. **Triggers** (`MusicAcquisitionService.acquireAlbum/Track/Artist`). Each runs in one
   transaction that locks the album row (`SELECT … FOR UPDATE` through `$queryRaw`, or a guarded
   `updateMany` touch). The transaction:
   - finds or creates the album's one live `YOUTUBE_MUSIC` source, with `downloadPath` set to the
     album folder `music/<albumId>` relative to the downloads root;
   - creates a `MusicTrackDownload` `QUEUED` for each requested track that has no live row;
   - enqueues after commit, then recomputes.

   An enqueue failure leaves the row `QUEUED`, and the next `musicServiceStarted` requeues every
   `QUEUED` row (step 7). Artist: every album in the caller's library of that artist, one call
   each, collecting the non-empty results.
5. **Correction.**
   - `musicTrackCandidates` reads `MusicTrackCandidate` rows, with `selected` set where the id
     equals `MusicTrack.youtubeVideoId`.
   - `setMusicTrackYoutube` parses the input with `youtube-link.ts`. It refuses with
     `not_matched_yet` when the track has never been matched (`youtubeVideoId` null and no
     candidates). It sets `youtubeVideoId` and `youtubeChosenByUser = true`, marks the current live
     download row `discardedAt` (publishing a cancel if it was `DOWNLOADING`), and creates a new
     `QUEUED` row in the album's source.
   - The old file is **not** deleted here (REQ-6).
6. **Row controls**, called from `DownloadsService` when `kind === 'YOUTUBE_MUSIC'`:
   - **Stop:** cancel the `DOWNLOADING` row through `publishCancel` and return it to `PAUSED`. Move
     `QUEUED` rows to `PAUSED` and withdraw their jobs.
   - **Start:** `PAUSED` → `QUEUED` and re-enqueue, which also clears REQ-13's hold.
   - **Delete:** publish cancels, withdraw every job, `rm -r` the album folder after the root
     guard, delete the source row (the cascade takes the download rows), then recompute every
     affected track.
   - **Retry:** re-enqueue an `ERROR` row whose `retryable` is true, or any row after a correction.
     Clear `youtubeVideoId` first unless `youtubeChosenByUser`.
   - **Discard:** cancel and withdraw, delete that row's file after the guard, mark it
     `discardedAt`, then recompute.
7. **Service reports** (`music-reports.service.ts`). Every one answers `gone(DOWNLOAD_GONE)` for a
   missing, discarded, or no-longer-`QUEUED`/`DOWNLOADING` row as appropriate, and is idempotent:
   - `details`:
     - `music_enabled` off: write the row `PAUSED` and answer gone (REQ-11).
     - Otherwise return the catalog facts, `youtubeVideoId` (set only when chosen by hand or still
       set from a previous successful match), `outputDir` (the resolved container dir), and the
       cookies.
   - `started`: `QUEUED` → `DOWNLOADING`.
   - `matched`:
     - Replace the track's candidates.
     - With a chosen id, set `youtubeVideoId`.
     - With `null`, the row goes `ERROR` with `no_match` and `retryable: false`.
   - `progress`: a guarded write on `DOWNLOADING`, throttled by the caller.
   - `downloaded`:
     - Verify `relativePath` resolves inside the downloads root and under this source's folder.
     - Write `READY` plus the facts.
     - Then delete the file of any *other* discarded row of the same track (REQ-6) and recompute.
   - `failed`: `ERROR` with the key and `retryable` as sent.
   - `blocked`:
     - Move this row and every `QUEUED` row installation-wide to `PAUSED`, with `errorKey` set to
       `youtube_blocked` or, when cookies are configured, `youtube_blocked_with_cookies`.
     - Withdraw their jobs.
   - `musicServiceStarted`:
     - Store `yt_dlp_version`.
     - For every `DOWNLOADING` row, bump `orphanCount`. At 2, write `ERROR`/`interrupted`.
       Otherwise write `QUEUED` and delete the row's `.part` scratch in the source folder after the
       guard.
     - Re-enqueue every `QUEUED` row.
     - Return the count.
8. **Cookies** (`youtube-cookies.service.ts` plus its resolver).
   - Validate with `netscape-cookies.ts`.
   - Store the raw content in `youtube_cookies` and the ISO time in `youtube_cookies_uploaded_at`.
   - `clear` empties both.
   - `status` is `{configured: content !== '', uploadedAt}`.
   - Never log the content.
9. **`DownloadsService` delegation.**
   - `downloads()`: exclude `kind: 'YOUTUBE_MUSIC'` from its `findMany` and append
     `musicAcquisition.downloadsForMusic(userId)`, which projects one `Download` per music source
     (`label` = `"<artist> — <album>"`, `owned` from `UserMusicAlbum`, `status` = the album's,
     `musicTracks` from the live rows, `jobs: []`, `compressionEnabled` read as today,
     `lostRace: false`, `retryable` = any child retryable).
   - `activeDownloadCount`: key music rows as `music:<albumId>`.
   - `downloadStart`/`downloadStop`/`downloadDelete`: look the source up first. If music, delegate
     before `findOwnedSource` runs.
   - Every other `mediaSource.findMany` in this file already filters by
     `movieId`/`episodeId`/`seasonId`/`infoHash`. Confirm each in review, and add the music
     exclusion only where a query is unfiltered.
10. **`music/` changes**: the edition lock and the last-owner unwind (REQ-9, REQ-10). The unwind
    runs before the deletion transaction. If the unwind throws, nothing is deleted and the `067`
    error is returned.
11. **Environment**: `ytDlpVersion`. **i18n**: the `gone` factory and the keys.

## Contract obligations

Exactly the SDL in `../spec.md`, plus the queue payload in `../plan.md`. Points that are easy to get
wrong:

- `Download.musicTracks` is non-null and **empty** for film and series rows. `Download.jobs` is
  **empty** for music rows.
- `MusicTrackDownload.id` is the `MusicTrackDownload` row id, which is what Retry and Discard take.
  `MusicTrack.id` is what `acquireMusicTrack`, `setMusicTrackYoutube` and `musicTrackCandidates`
  take.
- `MusicTrack.lastError` and `MusicTrackDownload.lastError` use `DownloadError` with
  `stage: 'DOWNLOAD'`.
- `retryable` is false for `no_match` and `video_unavailable`. It is true for `youtube_blocked*`,
  `download_failed` and `interrupted`.
- `watchUrl` is `https://music.youtube.com/watch?v=<id>`, built by `api`, never sent by `music`.
- Errors in the spec's table are thrown with exactly those keys. `musicTrackDownloadRetry`/`Discard`
  on an unknown id use the existing `error.source.not_found`.

## Tests

Owed under Article IX (each file opens with its failure paragraph):

- `src/pipeline-status/music-status.spec.ts`: an album that reads `DOWNLOADED` with a track still
  `MISSING`, or `MISSING` while a track downloads. Nothing errors, and the badge and the page lie.
- `src/music-acquisition/music-reports.service.spec.ts`:
  - a late report about a discarded or corrected row overwriting the current file;
  - a `musicServiceStarted` that requeues forever instead of failing at the second orphaning;
  - `blocked` leaving `QUEUED` rows to fail one by one.
- `src/music-acquisition/music-acquisition.service.spec.ts`:
  - a second trigger opening a second source;
  - a correction deleting the old file before the new one exists;
  - Delete leaving a folder in the downloads root, or deleting outside it. This case uses a real
    `mkdtemp` root like `media-roots.service.spec.ts`.
- `src/music-acquisition/youtube-link.spec.ts`: a link variant (`youtu.be`, `music.youtube.com`,
  `&list=`, `si=`) resolving to the wrong id or to none.
- `src/music-acquisition/netscape-cookies.spec.ts`: a non-YouTube cookie file accepted, so the bot
  check keeps tripping with "cookies configured".
- `src/downloads/downloads.service.spec.ts` (extend): a music row projected with an empty label or
  `owned: false`, and a music `downloadDelete` answering `source.not_found`.

Not owed:
- the resolvers, which are thin delegation;
- the cookies resolver's `AdminGuard`, an existing guard already covered by its own use;
- `youtube-cookies.service.ts`'s status read, a plain row read.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/comments api
```

The first two pass with no new failures, migrate status is up to date, and `bin/comments api` is
clean. The generated `src/schema.gql` diff matches the spec's delta exactly, with no extra field
and no missing argument.
