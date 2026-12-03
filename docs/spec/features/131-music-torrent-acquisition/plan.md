---
title: Music acquisition by torrent — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-02
status: Approved
---

# PLAN: Music acquisition by torrent (`plan.md`)

## Approach

A music torrent is one more kind of album source on the rows `126` already defined. It is a
`MediaSource` of kind `TORRENT_SEARCH`/`TORRENT_FILE` with `musicAlbumId` set, holding one
`MusicTrackDownload` per covered track. Everything after a file is matched is unchanged:
- the matched row gets `relativePath` and status `READY`, which is exactly the state
  `musicTrackDownloaded` leaves a YouTube row in;
- `api` enqueues `127`'s `music-convert`, then `128`'s `music-file`;
- the track reads `ENCODING` and then `COMPLETED` through the existing status derivation.

The torrent part reuses the film path's pieces, not its body. `AttachSourceService` is shaped
around a film, episode or season target, with its race, demotion and embed guard. Music has none of
those: one source per album, no race, no embed. So `api` gets a `MusicTorrentService` inside
`music-acquisition/` that calls the same lower pieces:
- `QbittorrentClient`;
- `resolveInfoHash`;
- `torrentClientFailure`;
- `parseMagnet`, through the magnet path `addMagnetToMovie` uses.

Deliberately not a second `attach()`: the shared one would need a fifth target with every guard
switched off, and Article X prefers fewer branches over one more parameter.

**What runs where.**
- **`api`** decides everything: the format parser and ranking, the file preselection, the
  file-to-track matching, the CUE rule, the fallback decision and every status write.
- **`worker`** runs one read-only `music-torrent-scan` job. It probes the selected audio files with
  the existing `getMetadata` and reads the `.cue` files, then reports facts.
- **`music`** gains one branch: a `matchOnly` job reports `musicTrackMatched` and stops before yt-dlp.
- **`web`** gets:
  - the album's search modal, built on `SearchTorrent`'s layout but with music columns;
  - the magnet input;
  - the file picker;
  - the `/downloads` row additions;
  - the setting;
  - the `MUSIC` catalog label.

**Not downloading before the selection.** qBittorrent can stop a torrent on its own the moment its
metadata arrives. The `add` parameter is `stopCondition=MetadataReceived`, available since
qBittorrent 4.5. Every music torrent is added that way:
1. `api` reads the file list.
2. It applies the priorities (`torrents/filePrio`, priority 0 for every unselected file).
3. Only then does it start the torrent.

A `.torrent` URL stops immediately. A magnet stops once peers deliver the metadata. The 10-minute
metadata timeout and the "is the list there yet" check run in one `@Cron` tick every minute (the
`ScheduleModule` that `show-status-sweep.service.ts` already uses). A tick costs one `torrents/info`
call filtered by the `music` category, and one `files` call per source still waiting. This is the
alternative to the AutoRun hook, which fires only on completion.

**Matching runs in `api`, not the worker.** The tracklist, the edition and the normalization all
live in `api`. `music-playlists/recording-match.ts` already exports what the matching rule needs:
`normalizeTitle`, `durationToleranceMs`, `MATCH_THRESHOLD`, and the same `max(3 s, 2 %)` that
`126` measured. The new pure `music-acquisition/torrent-match.ts` imports those functions
(plain file imports, no Nest module dependency), so there is one normalization in `api`, not two.

**The fallback's match-first pass** lives on the YouTube source:
1. With `music_torrent_fallback_enabled` on and the album's `torrentFallbackAt` null,
   `acquireAlbum`/`acquireArtist` create the source's rows with `matchOnly: true`.
2. `music` searches and reports each match as today. A matched match-only row stays `DOWNLOADING`
   with `videoId` set. A no-match row reads `ERROR`/`no_match` as today.
3. When the last match-only row of the album resolves, `api` decides (`MusicFallbackService`):
   - **All matched:** clear `matchOnly`, rows to `QUEUED`, enqueue. `details` hands `music` the
     `videoId`, so it skips the search (`126` already supports this).
   - **Some missing:** search the indexer and take the first `candidate` that is not a pack.
     - **Picked:** unwind the YouTube source (`unwind()`, nothing on disk yet), then add the
       torrent with `autoAdded: true`.
     - **Nothing picked:** convert in place to the ordinary path (as "all matched", keeping the
       `no_match` rows).
4. A picked release that needs the picker after its metadata arrives is removed from qBittorrent.
   The album then goes through the ordinary path, rebuilt from the stored
   `MusicTrack.youtubeVideoId`: a row with that `videoId` for each matched track, an `ERROR`
   `no_match` row for each one with none. Nothing is searched twice.

**What is reused.**

- **`api`**
  - `IndexerService.search` and its Redis cache. It gains a categories argument and a key per
    category set (`indexer:search:music:<q>`), so a film search and a music search of the same
    words never share an entry.
  - `ProwlarrClient.search` passes `categories` to Prowlarr.
  - `toCatalogEntry` gains `MUSIC` for 3000–3999.
  - `MusicAcquisitionService`: `lockAlbum`, `unwind`, `project`/`downloadsForMusic`, `retry`,
    `discard`, `stop`/`start`/`delete`, `adoptHeld` and `ownedAlbumWhere`. Its `kind: 'YOUTUBE_MUSIC'`
    filters are widened to "`musicAlbumId` not null" wherever they mean "a music source" (see
    Risks).
  - `MusicConversionService`/`MusicFilingService`, reached exactly as `MusicReportsService.downloaded`
    reaches them today.
  - `MusicFilesService` stays the only deleter of music files in the downloads root.
  - `TitleStatusService.recomputeMusicTrack`/`recomputeMusicAlbum` remain the single writer.
  - `ProcessJobsService.reconcileOrphanedEncodes`, which already calls the two music
    `reconcileOrphans`, calls a third.
- **`worker`**
  - `music-convert.job.ts` is the template: `reportOrGone`, `GoneError` and `deliverReport`.
  - `getMetadata` reads the probe (`-show_format` already carries format tags).
- **`music`**
  - `music-track.job.ts`'s step 3. The new branch ends the job right after an acknowledged
    `musicTrackMatched`.
- **`web`**
  - `SearchTorrent`'s modal frame and table markup, `importMagnetModal`'s magnet form,
    `DownloadRow`/`MusicTrackDownloadRow`, `DownloadErrorLine`, `MusicFormatPanel`'s settings form,
    and the `112` catalog's category chips.

**Folder cleanup after the last filing** follows `095`'s `cleanupDecision`. When the last row of a
torrent source is filed, discarded or failed:
1. `api` removes the torrent from qBittorrent without its files.
2. It deletes the source's folder only when `unmatchedFiles` is empty.

That is AC-3 (no unmatched files, so the folder goes) and REQ-8 (unmatched files stay until Delete).

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | `docs/spec/graphql-contract.md` gains a `131` section: the SDL, the `music-torrent-scan` payload, `matchOnly`, the new error keys, `IndexerMediaCategory.MUSIC`. It is the consumers' reference, and the spec is already frozen. |
| 1 | `api` | Owns the migration, the setting, the ranking, the torrent lifecycle, the matching, the fallback and every resolver. Nothing downstream has anything to call until this lands. |
| 2 | `worker` | Consumes `music-torrent-scan` and reports. |
| 2 | `music` | Honours `matchOnly`. A one-branch change. |
| 2 | `web` | Renders the modal, picker, rows, setting and catalog label. |

The three step-2 slices run **in parallel**: they share no files and the contract is frozen. Each can
be built against the spec before `api` lands, and none can be verified end to end until it does.
`music` must ship in the same release as `api` (the spec's "a `music` build that ignored the flag"
paragraph). On the `music` branch that is automatic.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` (0.1.0, including its Queue payload table) is frozen as
of `status: Approved`. Things an implementer will want to change and must not:

- **`searchMusicTorrents` is its own query, not `searchTorrents` with a `musicAlbumId`.** The video
  `ReleaseRanking` has non-null resolution/codec/HDR fields that are meaningless for audio. Do not
  reuse `TorrentResult`. The shape is `MusicTorrentResult`.
- **The worker reports facts only.** It never decides a match, a CUE refusal or a status.
  `cueTrackCount` is a count read from the `.cue`, never a verdict.
- **The scan rides `music-convert`, named `music-torrent-scan`.** Not a new queue: a scan must
  stay serial with conversions and filings of the same album, and must never wait behind a video
  encode.
- **`matchOnly` ends the `music` job after the match report.** `music` does not call
  `musicTrackDownloadStarted` again, does not run yt-dlp, and sends nothing after
  `musicTrackMatched` is acknowledged. `api` keeps the row `DOWNLOADING`.
- **`force` keeps `087`'s one meaning.** Only `web`, after the user accepted the replacement
  warning, sends it. The fallback never sends it.
- **Status strings stay `String!`**, and the music torrent row's `kind` stays the existing
  `TORRENT_SEARCH`/`TORRENT_FILE`. `web` detects a music row by `musicAlbumId != null`, as today.
- **`setMusicTorrentFiles` takes paths as `musicTorrentFiles` lists them** (qBittorrent's `name`,
  relative to the torrent root). `api` maps paths to qBittorrent file indexes. `web` never sends an
  index.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`worker`, `music` and `web`. Never patch it from inside one slice (Constitution, Article VIII).

## Migrations

1. `music_torrent_acquisition` (`api`), additive only:
   - `media_sources`:
     - `awaitingFileSelection BOOLEAN NOT NULL DEFAULT false`
     - `unmatchedFiles JSON NULL`
     - `scanStartedAt DATETIME(3) NULL`
     - `scanOrphanCount INT NOT NULL DEFAULT 0`
     - `autoAdded BOOLEAN NOT NULL DEFAULT false`
   - `music_albums`: `torrentFallbackAt DATETIME(3) NULL`.
   - `music_track_downloads`: `matchOnly BOOLEAN NOT NULL DEFAULT false`.
2. Settings seed: `music_torrent_fallback_enabled = "false"` (create-only, as every seeded key).

No backfill. Every default is what is already true. `unmatchedFiles` is nullable, so MariaDB's
`''`-for-JSON trap (`128`'s second migration) does not apply. It never gets a Prisma-side default.

Reversibility: dropping the columns restores `130`'s schema. A music torrent source left behind
would then read as a video source with no target. The rollback must first delete every
`media_sources` row that has `musicAlbumId` set and a `TORRENT_*` kind. Acceptable for the closed
alpha on the `music` branch.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A reader that means "music source" still filters `kind: 'YOUTUBE_MUSIC'` | Silent. A music torrent is missing from `/downloads`, the badge, `isMusicSource` (so Stop/Delete answer `source.not_found`), `hasSource`/the one-source rule, or `unwindForAlbums` (an album removal leaves the torrent running and its folder on disk) | `api` plan step 2 lists every site (`grep -rn "MUSIC_SOURCE_KIND\|YOUTUBE_MUSIC" src`) and classifies each one as "music source" (widen to `musicAlbumId: { not: null }`) or "YouTube only" (keep). The YouTube-only sites are the `music` queue (`details`, `serviceStarted` requeue, `releaseHold`, `blocked`). `music-acquisition.service.spec.ts` gains a torrent source in the fake for Delete, removal and the projection |
| `downloads()` still excludes only `YOUTUBE_MUSIC` | Silent. A music torrent is projected twice, once as an empty, unowned video row | The video reader's filter becomes `musicAlbumId: null`, with a test in `downloads.service.spec.ts` |
| `music`'s boot requeue touches torrent rows | Silent. On every `music` restart, torrent rows reading `DOWNLOADING` go to `QUEUED`, are handed to `music`, and come back `download_gone` or, worse, get searched on YouTube | `serviceStarted` and `details` are scoped to `YOUTUBE_MUSIC` sources. `details` answers `download_gone` for any other kind. Unit test |
| Match-only rows requeued by `music`'s boot reconcile | Silent re-search of tracks already matched, and the decision may never fire | Reconcile skips `matchOnly` rows that already have a `videoId`. The decision is re-evaluated after any requeue. Unit test |
| `handleTorrentCompleted` runs the video race for a music source | Silent. `resolveRace` or a `movie`/`episode` branch writes `READY` with no scan, and the album sits in `DOWNLOADING` forever | A music branch at the top (`musicAlbumId != null` → `MusicTorrentService.completed`), before the race. Unit test in `downloads.service.spec.ts` |
| The format parser matches inside a word | Silent misranking. `Flacon` reads as FLAC and `V0` is found in `V01` | Word-boundary regexes. A table-driven `music-ranking.spec.ts` over real titles, including those traps (spec NFR-5) |
| A wrong file is matched to a track | Silent. The library holds a mislabeled song that looks complete | `torrent-match.ts` is pure, refuses ambiguity on both sides, and always requires the duration. A table-driven `torrent-match.spec.ts` covers multi-disc `1-03`/`CD2/03`, a bonus track, equal lengths and no duration (spec NFR-5) |
| A CUE image slips through as one long "track" | Silent. One 45-minute file is filed as track 1 | The CUE rule runs before matching (`cueTrackCount > 1` fails the source), and the duration tolerance would refuse it anyway. Covered in `torrent-match.spec.ts` |
| `stopCondition=MetadataReceived` is ignored by the pinned qBittorrent | A discography downloads whole before the picker opens. It is not silent on disk, but it is unnoticed until it fills it | The `api` plan's first live check, on the dev stack, adds a magnet and confirms the state reads `stoppedDL` with 0 bytes downloaded. If unsupported, add the torrent stopped (`stopped=true`), which still fetches the metadata of a magnet in qBittorrent 5. Decide from the observation and record it in the spec's Amendments |
| Priorities applied by index against a list that changed | Wrong files downloaded | Indexes are read in the same tick that applies them, from the same `files` response. `setMusicTorrentFiles` re-reads the list and refuses an unknown path |
| Folder deleted with unmatched files in it | The user's only copy of a bonus track is lost (downloads root only, but silent) | The cleanup follows `cleanupDecision`: delete only when `unmatchedFiles` is empty. Unit test |
| The fallback fires twice for one album | Two indexer searches, or a torrent added over a YouTube download in flight | `torrentFallbackAt` is written with a guarded `updateMany … where torrentFallbackAt is null` under the album lock. Only the writer that flips it proceeds |
| Indexer search inside the album lock | The lock is held during a network call, and every trigger on that album stalls | The decision stamps under the lock, releases it, searches, then re-locks to add. Between the two, a source created by a user wins and the fallback drops its pick |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments
bin/cli api npx prisma migrate status
```

Then the manual pass, against a dev stack with `music_enabled` on and at least one public music
tracker added:

1. **AC-1**: Settings → Torrent manager → Add indexer. Find a music-only tracker under `MUSIC` and
   add it.
2. **AC-2, AC-3**: on a registered album, open "Buscar torrent" and add a single-album FLAC release.
   - Watch the row: `DOWNLOADING` → `ENCODING` → `COMPLETED`.
   - `bin/bash worker`, then `ls` the library folder and `ffprobe` a file.
   - Confirm in qBittorrent the torrent is gone and the downloads folder is removed.
3. **AC-4**: add a discography and use the picker.
   - In qBittorrent's Content tab, check the priorities.
   - Confirm with nothing ticked to see the refusal.
4. **AC-5, AC-6**: a release with a bonus track; a `.flac` + `.cue` image release.
5. **AC-7**: start "Descargar álbum" on another album, then add a torrent to it.
   - Cancel the warning, then accept it.
   - Press "Descargar álbum" during the torrent.
6. **AC-8, AC-15**: turn on `music_torrent_fallback_enabled`.
   - **AC-8**: an album YouTube carries whole. Then an obscure one with gaps: the `music` log shows
     only searches and the `api` log one indexer search. Press again: no second search.
   - **AC-15**: an album whose indexer search finds nothing.
   - Turn the setting off and repeat on another album: no match-only pass.
7. **AC-9**: Delete mid-download, then `bin/mysql -e "select id from media_sources where
   musicAlbumId=<id>"` returns nothing.
8. **AC-10**: queue a big album's scan, `docker kill` the worker, start it, kill it again during the
   second scan, then Retry.
9. **AC-11**: paste a magnet for a random infohash with no peers. Wait for the timeout, then Retry.
10. **AC-12, AC-13, AC-14**: music off; a second user; `bin/npm api test`.
