---
title: Music acquisition by torrent — api slice
service: api
last_updated: 2026-12-02
status: Approved
---

# PLAN: Music acquisition by torrent — `api` (`api/plan.md`)

## Scope

`api` owns the whole decision side of `131`:
- the migration and the `music_torrent_fallback_enabled` setting;
- the music categories in the indexer catalog and the music search;
- the format ranking;
- the torrent lifecycle of a music source: add, metadata wait, file selection, completion, scan
  enqueue, matching, cleanup;
- the CUE rule;
- the fallback with its match-first pass;
- every resolver in the spec's contract delta, and every status write.

It is **not** doing:
- probing files (the `worker` reports facts through `musicTorrentScanned`);
- searching YouTube (`music`, unchanged except `matchOnly`);
- any UI.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_torrent_acquisition/` | New migration | Columns from `../plan.md` § Migrations |
| `src/database/seed/` (settings seed) | Modified | `music_torrent_fallback_enabled = "false"`, create-only |
| `src/settings/settings.catalog.ts` | Modified | `music_torrent_fallback_enabled: { kind: 'boolean' }` |
| `src/indexer/indexer-catalog.ts` (+ spec) | Modified | `MUSIC` for any id in 3000–3999. A definition with music only is now accepted |
| `src/indexer/entities/indexer-definition.entity.ts` (the `IndexerMediaCategory` enum) | Modified | `MUSIC` |
| `src/clients/indexer/client.ts` | Modified | `search(query, categories?)` passes `categories` to `/api/v1/search` |
| `src/indexer/indexer.service.ts` | Modified | `search(query, categories?)`. The cache key carries the category set (`indexer:search:music:<q>`); the film key is unchanged |
| `src/indexer/music-ranking.ts` (+ `.spec.ts`) | New | Pure: `musicFormat(title)`, `isPack(title)`, `rankMusicResults(results, { artist, album })` → `MusicTorrentResult[]` |
| `src/indexer/entities/music-torrent-result.entity.ts`, `music-release-format.enum.ts` | New | SDL types |
| `src/clients/torrent/client.ts` | Modified | `TorrentCategory` gains `'music'`. `add()` takes optional `{ savePath, stopCondition }`. New `setFilePriority(hash, indexes, priority)` (`torrents/filePrio`) |
| `src/music-acquisition/torrent-files.ts` (+ `.spec.ts`) | New | Pure: `AUDIO_EXTENSIONS`, `preselect(files)` → `{ selected, needsPicker }` (REQ-6) |
| `src/music-acquisition/torrent-match.ts` (+ `.spec.ts`) | New | Pure: `numbersFromName(path)`, `cueImages(files)`, `matchFiles(files, tracks)` → `{ matches, unmatchedFiles, missingTrackIds }` (REQ-8, REQ-9) |
| `src/music-acquisition/music-torrent.service.ts` (+ `.spec.ts`) | New | `search`, `addTorrent`, `addMagnet`, `files`, `setFiles`, `tick` (`@Cron` every minute), `completed`, `scanDetails`/`scanStarted`/`scanned`/`scanFailed`, `reconcileOrphans`, `finishIfDone` |
| `src/music-acquisition/music-fallback.service.ts` (+ `.spec.ts`) | New | `onMatchResolved(albumId)`, the REQ-10 decision, `fallBackToYoutube(albumId)` |
| `src/music-acquisition/music-torrent.resolver.ts`, `music-torrent-service.resolver.ts` | New | User operations, and the four service-only operations (`@AllowService()` plus the principal check, as `music-service.resolver.ts`) |
| `src/music-acquisition/entities/` | New/Modified | `MusicTorrentFile`, `MusicTorrentScanDetails`, `MusicScannedFileInput` (in `dto/`), `matchOnly` on `MusicTrackDownloadDetails` |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | Source-kind filters (step 2), one-source rule (REQ-5), `matchOnly` creation, torrent-aware `stop`/`start`/`delete`/`retry`/`discard`, the `acquire()` variant that reuses stored matches |
| `src/music-acquisition/music-reports.service.ts` | Modified | `details` returns `matchOnly` and refuses non-YouTube sources. `matched` calls `MusicFallbackService.onMatchResolved`. `serviceStarted`/`releaseHold`/`blocked` are scoped to `YOUTUBE_MUSIC` |
| `src/music-acquisition/music-download.projection.ts` | Modified | `kind` from the source; `infoHash`, `releaseTitle`, `torrentState`, `downloadProgress`, `downloadSpeed`, `awaitingFileSelection`, `unmatchedFiles`; children show the torrent's progress before the scan |
| `src/downloads/entities/download.entity.ts` | Modified | `awaitingFileSelection: Boolean!` and `unmatchedFiles: [String!]!` (false and `[]` on every video row) |
| `src/downloads/downloads.service.ts` | Modified | `handleTorrentCompleted` music branch; `downloads()` video filter `musicAlbumId: null` |
| `src/music/music.service.ts` or wherever `setEdition` lives | Modified | An edition switch clears `torrentFallbackAt` (REQ-10) |
| `src/process-jobs/process-jobs.service.ts` | Modified | `reconcileOrphanedEncodes` also calls `MusicTorrentService.reconcileOrphans` |
| `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` | Modified | `MUSIC_TORRENT_SCAN_JOB`, `MusicTorrentScanJob`, `enqueueScan(id)`/`withdrawScan(id)` |
| `src/i18n/error-keys.ts` (+ English messages) | Modified | The 10 new keys |
| `src/music-acquisition/music-acquisition.module.ts` | Modified | Providers. Imports `IndexerModule` and whatever provides `QbittorrentClient` |

## Existing code to reuse

- `src/clients/torrent/client.ts`: `add`, `files`, `info(tag)`, `start`, `stop`, `remove`. Each
  method keeps its WebUI link comment (Article XI exception 1).
- `src/clients/indexer/resolve-info-hash.ts`: lazy `infoHash` for an indexer row.
  `src/clients/torrent/magnet.ts`'s `parseMagnet` handles the magnet path, and its errors are the
  existing magnet keys.
- `src/downloads/torrent-client-failure.ts`: maps every qBittorrent failure to
  `torrent_client_rejected`/`unauthorized`.
- `src/clients/torrent/client.ts`'s `mapTorrentState`: the torrent's live state on the music row.
- `src/music-playlists/recording-match.ts`: `normalizeTitle`, `normalizeArtist`,
  `durationToleranceMs` and `MATCH_THRESHOLD`. Import the functions. Do not copy them, and do not
  move them in this change.
- `src/music-acquisition/music-acquisition.service.ts`: `lockAlbum` (`SELECT … FOR UPDATE`),
  `unwind` (cancel and withdraw strictly before disk), `ownedSource`/`ownedRow`, `project`,
  `adoptHeld`, `retryFiling`/conversion retry, `stopRow`.
- `src/music-acquisition/music-files.service.ts`: `sourceDir`, `deleteFolder`, `deleteFile`, the
  only deleters.
- `src/music-acquisition/music-conversion.service.ts`: the template for `MusicTorrentService`'s
  scan lifecycle (`liveRow`/`gone()`, guarded `updateMany`, idempotent reports,
  `reconcileOrphans` with an orphan count, one requeue and then an error).
- `MusicConvertQueueService` is extended for the scan job: deterministic job id, `withdraw`.
- `src/title-status/`: `recomputeMusicTrack`/`recomputeMusicAlbum`, the only status writers.
  `pipeline-status/music-status.ts` needs no new status: `QUEUED`/`DOWNLOADING`/`PAUSED`/`ERROR`
  and `READY` → `ENCODING` cover the torrent row.
- `MediaCapabilitiesService.assertMusicEnabled()` at the top of every user operation except
  Stop/Delete/Discard.
- `music/ownership.ts`'s `ownedAlbumWhere`.
- `@nestjs/schedule`'s `@Cron`, as `title-status/show-status-sweep.service.ts`.

## Steps

1. **Migration and setting.** Write the schema columns, generate the migration with
   `bin/npm api run prisma:migrate`, then add the seed row and the catalog key.
2. **Source-kind audit.** For each hit of `grep -rn "MUSIC_SOURCE_KIND\|YOUTUBE_MUSIC" src`, decide
   which meaning it has:
   - **"music source", so widen to `musicAlbumId: { not: null }`:**
     - `downloadsForMusic`, `isMusicSource`, `unwindForAlbums`, `hasSource`, `project`;
     - the `existing` lookup in `acquire()`, which becomes the REQ-5 check;
     - `downloads.service.ts:528`, which becomes `musicAlbumId: null`.
   - **"YouTube only", so keep:**
     - `createSource`;
     - `MusicReportsService.details` (refuse others with `gone`);
     - `serviceStarted`'s requeue;
     - `releaseHold` and `blocked`.

   Then add a torrent source to `testing/music-prisma.fake.ts` and make the existing Delete,
   removal and projection tests cover it.
3. **Indexer.**
   - Add `MUSIC` to `toCatalogEntry` and the enum. The catalog Redis key (`indexer:catalog`, 6 h)
     needs no bump, since the projection is rebuilt from the schema on expiry. Note in the commit
     that a stale cache hides `MUSIC` for at most 6 h.
   - Add `categories` to the Prowlarr search and a per-category cache key.
4. **Ranking.** Write `music-ranking.ts` and its table test first (NFR-5). The candidate rule:
   - at least one seeder;
   - `normalizeArtist(artist)` and the `words`-normalized album title both appear as whole-word
     runs in the normalized release title.

   Order by format tier, then seeders, then leechers, in a lexicographic comparator (the same
   posture as `indexer/ranking.ts`; never a weighted score).
5. **Torrent client.** Add `'music'` to the category, and give `add()` options: tags
   `music-album-<id>`, `stopCondition: 'MetadataReceived'`, and an explicit save path under
   `path_downloads` (`music-torrent/<albumId>-<16 hex>`). Add `setFilePriority`. First live check on
   the dev stack, before building anything on it: a magnet added with the stop condition reads
   `stoppedDL` with 0 bytes downloaded once the metadata arrives. Record the result in the spec's
   Amendments.
6. **Pure selection and matching.** Write `torrent-files.ts` and `torrent-match.ts` with their
   table tests (NFR-5):
   - **Numbers:** tags first, then the file name. The name forms are `03`, `03 -`, `03.`,
     `1-03`/`1.03`, `CD2/03`, `Disc 2/03` and `103`. A three-digit `103` reads as disc 1, track 03 only
     when the album has more than one disc; on a single-disc album it is track 103 and simply
     matches nothing.
   - **Match:** the duration must agree, plus the numbers or a title score of at least 0.85 (both
     when the track has no duration).
   - **Ambiguity:** an assignment that is not one-to-one is dropped from both sides.
   - **CUE:** a `.cue` whose `FILE` entry names a selected audio file with `cueTrackCount > 1`
     fails the source.
7. **`MusicTorrentService`, user side.**
   - `search(albumId, query?, userId)`: owned check, `assertMusicEnabled`, default query
     `<artist> <album>`, clear `torrentFallbackAt`, then `indexer.search(q, [3000])` and
     `rankMusicResults`.
   - `addTorrent`/`addMagnet`:
     1. Owned check and `assertMusicEnabled`. Resolve the `infoHash`.
     2. Under `lockAlbum`, apply REQ-5: an active source without `force` refuses with
        `album_source_busy`, and with `force` it is unwound first, outside the lock, as
        `unwind()` requires.
     3. Create the `MediaSource` (`PENDING`, `musicAlbumId`, `infoHash`, `downloadUrl`,
        `releaseTitle`, `autoAdded`) and one `QUEUED` row per track not `COMPLETED`, after
        `adoptHeld`.
     4. Call `qbittorrent.add`. If the client fails, delete the rows and rethrow through
        `torrentClientFailure`.
     5. Recompute the album.
   - `files(sourceId)` and `setFiles(sourceId, paths)`:
     - owned check;
     - `torrent_selection_closed` on a source that is not a music torrent (both operations), or,
       for `setFiles` only, one not `awaitingFileSelection`;
     - re-read `files(hash)`, map paths to indexes, refuse unknown paths or no audio with
       `torrent_no_audio_selected`;
     - apply the priorities, `start`, then clear `awaitingFileSelection` and set the source
       `QUEUED`.
8. **`tick()` (`@Cron` every minute).** For every music torrent source still `PENDING`:
   - **Files listed:** run `preselect`.
     - No picker needed: apply the priorities, start, set the source `QUEUED`.
     - Picker needed, manual add: set `awaitingFileSelection`.
     - Picker needed, `autoAdded`: `remove(hash, true)`, delete the source, then
       `MusicFallbackService.fallBackToYoutube(albumId)`.
   - **No files after 10 minutes:** `remove(hash, true)`, then the source and its rows read `ERROR`
     with `torrent_no_metadata`, retryable.

   Each source is handled in its own `try`, so one failing torrent never stops the tick. Live
   torrent state for the projection comes from one `info` read by the `music` category per
   `/downloads` request, as video does per title.
9. **Completion.** `downloads.service.ts`'s `handleTorrentCompleted` gets a branch at the top:
   when the source has `musicAlbumId`, delegate to `MusicTorrentService.completed`.
   - `completed` stops the torrent and marks the source `READY`. It is idempotent: an already
     `READY`/`SCANNED`/`ERROR` source answers as the video path does.
   - It enqueues `music-torrent-scan`.
10. **Scan reports.**
    - `scanDetails`: the live source in `READY`, else `gone`. Returns `inputDir` from
      `MusicFilesService.sourceDir`, and the selected audio and `.cue` paths re-read from
      qBittorrent's `files`. No `music_enabled` check (REQ-14).
    - `scanStarted` stamps `scanStartedAt`.
    - `scanned`, idempotent once the source is `SCANNED`, in one transaction under `lockAlbum`:
      1. Apply the CUE rule. If it fires, the source reads `ERROR`/`cue_image_unsupported`, its
         rows `ERROR` with the same key, not retryable.
      2. Otherwise run `matchFiles` against the album's current tracks for the live rows only.
         - Matched rows: `relativePath` (downloads-root-relative), `status: 'READY'`, container
           and codec from the report.
         - Unmatched rows: `ERROR`/`not_in_torrent`, not retryable.
         - Unmatched files go to `unmatchedFiles`. The source becomes `SCANNED`.
         - No match at all: the source reads `ERROR`/`torrent_no_match`.
      3. After the transaction, enqueue one conversion per matched row, exactly as
         `MusicReportsService.downloaded` does, then recompute.
    - `scanFailed` writes `ERROR`/`scan_failed`, retryable.
    - `reconcileOrphans` (from `reconcileOrphanedEncodes`): a `READY` source with `scanStartedAt`
      set requeues once (`scanOrphanCount` 1); the second time it reads `scan_interrupted`.
11. **`finishIfDone(sourceId)`.**
    - Call it from `MusicFilingService.filed`, from `discard`, and from every failure write on a
      torrent row.
    - When no row of a torrent source is active, remove the torrent from qBittorrent without its
      files.
    - Delete the folder only when `unmatchedFiles` is empty.
    - The source row stays: it is history in `/downloads` until Delete, as a YouTube source is.
12. **Controls.** The music branch of `downloadStart`/`Stop`/`Delete` already delegates to
    `MusicAcquisitionService`, which branches on the source kind:
    - **Stop:** the torrent `stop`, rows `PAUSED`. After the scan, `126`'s meaning.
    - **Play:** the torrent `start`.
    - **Delete:** `unwind()` plus `qbittorrent.remove(hash, true)`, called **before** touching
      rows, so an unreachable client aborts with nothing removed (`067`). The scan job is withdrawn.
    - **Retry on a source error:** `torrent_no_metadata` re-adds the stored `downloadUrl`;
      `scan_failed`/`scan_interrupted` re-enqueue the scan with `scanOrphanCount` 0.
    - **Retry on a row** keeps `127`/`128`'s in-place retry. `not_in_torrent` and
      `cue_image_unsupported` are not retryable.
    - **Discard before the scan:** the row gets `discardedAt`, and the scan ignores discarded rows.
13. **REQ-5 on the YouTube triggers.** `acquireAlbum`/`acquireTrack`/`setYoutube` refuse with
    `album_torrent_active` when the album's active source is a torrent. `acquireArtist` skips such
    an album.
14. **Fallback.**
    - **The trigger.** In `acquireAlbum`/`acquireArtist`, when the setting is on and
      `torrentFallbackAt` is null, `acquire()` creates rows with `matchOnly: true`. `details`
      returns the flag.
    - **The match report.** `matched()`, for a match-only row with a `videoId`, keeps it
      `DOWNLOADING` (no second `started` is expected) and then calls `onMatchResolved(albumId)`.
      The decision fires only when no match-only row of the album is still waiting or searching.
    - **The decision.** Stamp `torrentFallbackAt` with a guarded `updateMany`. Only the winner
      continues.
      - **All matched:** rows `matchOnly: false`, `QUEUED`, then enqueue.
      - **Otherwise:** release the lock, then `indexer.search` and `rankMusicResults`, and take the
        first candidate that is not a pack.
        - **Picked:** re-lock. If the album's source is still the match-only YouTube one, unwind it
          and call `addTorrent` internally with `autoAdded: true` and no `force`.
        - **Nothing picked, or the client fails:** convert to the ordinary path as in the
          all-matched case, with the `no_match` rows left in `ERROR`.
    - **`fallBackToYoutube(albumId)`:** the `acquire()` variant that creates rows with
      `videoId = track.youtubeVideoId` for matched tracks and an `ERROR`/`no_match` row for the
      rest, without clearing `youtubeVideoId`.
    - **Clearing the stamp:** `setEdition` and `search()` clear `torrentFallbackAt`.
    - **`music`'s boot requeue** skips match-only rows that already have a `videoId`.
15. **Resolvers and errors.** Wire every operation of the delta. Service-only operations reject a
    user with `error.auth.unauthenticated`. Add the 9 keys, with English messages, to
    `error-keys.ts`.

## Contract obligations

`api` exposes exactly `../spec.md` § GraphQL Contract Delta and its Queue payload table:
- the `IndexerMediaCategory.MUSIC` value;
- `MusicReleaseFormat`, `MusicTorrentResult`, `MusicTorrentFile`, `MusicTorrentScanDetails`,
  `MusicScannedFileInput`;
- `Download.awaitingFileSelection`/`unmatchedFiles` (false and `[]` on video rows);
- `MusicTrackDownloadDetails.matchOnly`;
- three queries and six mutations, with the arguments and defaults as written;
- the `music-torrent-scan` job on `music-convert` with `{ mediaSourceId }` and job id
  `music-torrent-scan-<id>`.

Every error row of the delta is raised with exactly its key and exception class. The six stored keys
are written with the `retryable` value the table gives. `torrentCompleted`, `downloadStart`/`Stop`/
`Delete`, `musicTrackDownloadRetry`/`Discard` keep their signatures. If any of this looks wrong while
implementing, stop and report (Article VIII).

## Tests

Owed under Article IX:

- `src/indexer/music-ranking.spec.ts` defends against silent misranking and a wrong automatic pick:
  - real titles for each tier;
  - `Flacon`, `V01`, a `320` inside a catalog number;
  - pack words and year ranges;
  - the candidate rule (an artist-only title is not a candidate).
- `src/music-acquisition/torrent-match.spec.ts` defends against a mislabeled song filed as complete:
  - every name form;
  - multi-disc `1-03`/`CD2/03`/`103`;
  - a bonus track and a missing track;
  - two files of equal length;
  - a track with no duration;
  - tags against a contradictory name (tags win);
  - CUE images (`cueTrackCount` 1 vs >1).
- `src/music-acquisition/torrent-files.spec.ts` defends against downloading a whole discography
  unasked, or never asking: the preselection and the `needsPicker` decision.
- `src/music-acquisition/music-torrent.service.spec.ts` defends against stuck state:
  - completion idempotency;
  - `scanned` twice;
  - orphan once, then `scan_interrupted`;
  - `finishIfDone` keeping a folder with unmatched files;
  - the metadata timeout;
  - an auto-added release that needs the picker falling back to YouTube.
- `src/music-acquisition/music-fallback.service.spec.ts` defends against a double fallback and an
  album split between YouTube and a torrent:
  - the decision fires once;
  - all matched → YouTube;
  - gaps plus a candidate → torrent;
  - gaps with none → YouTube with `no_match`;
  - a user's source created during the search wins.
- The existing `music-acquisition.service.spec.ts`, `music-reports.service.spec.ts` and
  `downloads.service.spec.ts` gain a torrent music source. These defend against step 2's silent
  misses: the projection, Delete, last-owner removal, `music`'s boot requeue scoped to YouTube,
  `downloads()` not projecting it as video, and `handleTorrentCompleted` taking the music branch.
- `src/indexer/indexer-catalog.spec.ts` gains a music-only definition.

Not owed:
- the resolvers, which only wire;
- `client.ts`'s new methods, verified live in step 5 (the existing client has no unit suite for
  HTTP);
- the `@Cron` decorator itself.

## Done when

```bash
bin/cli api npx --no tsc --noEmit        # no errors
bin/npm api test                         # all suites green, the five new ones included
bin/npm api run lint                     # clean
bin/comments api                         # clean
bin/cli api npx prisma migrate status    # "Database schema is up to date"
```

And `src/schema.gql`, regenerated by a dev boot, matches the delta in `../spec.md` (Article VIII's
Check).
