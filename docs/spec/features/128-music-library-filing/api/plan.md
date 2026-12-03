---
title: Music tags, cover and library filing — api slice
service: api
last_updated: 2026-11-29
status: Implemented
---

# PLAN: Music tags, cover and library filing — `api` (`api/plan.md`)

## Scope

`api` owns everything but the bytes. It does the following:

- adds the three settings, the migration and the seed;
- decides each track's library path (spec REQ-3 to REQ-6) and the adoption prefixes (REQ-10);
- adopts held tracks before a download;
- produces the `music-file` job after a conversion and stages the album's cover;
- answers `musicFileDetails`, records the three reports and deletes the converted input;
- derives `COMPLETED` and notifies the media server once per album (REQ-11);
- stores artist credits and genre votes (REQ-12) and runs the two boot passes (NFR-6, NFR-9);
- exposes `libraryPath` and `artistCredit` on `MusicTrack`.

`api` never writes under the destinations root: it is mounted read-only there, and only reads
(`readdir`/`lstat`) for adoption and folder reuse. It does not tag, resize or move files (`worker`)
and renders nothing (`web`).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_library_filing/` | Modified / New | the columns in `../spec.md` § Data Model Changes, via `bin/npm api run prisma:migrate` |
| `prisma/seeds/settings.ts` | Modified | `path_music = Music`, `music_library_layout = perceptor`, `music_compilations_folder = Recopilaciones` |
| `src/settings/settings.catalog.ts`, `src/settings/settings.service.ts` | Modified | three keys; `MUSIC_LIBRARY_LAYOUTS`; a new `folder_name` kind and its validation |
| `src/i18n/error-keys.ts` | Modified | `SETTING_EXPECTED_FOLDER_NAME`, `MUSIC_FILE_FAILED`, `MUSIC_FILE_INPUT_MISSING`, `MUSIC_FILE_INTERRUPTED` |
| `src/clients/musicbrainz/{types,mappers,client}.ts` | Modified | the release lookup adds `artist-credits` to `inc`; tracks map `artistCredit`/`artistMbids`; genres map `{ name, votes }` |
| `src/music/music-registration.service.ts`, `src/music/music-library.service.ts` (`setEdition`), the shared `trackData` helper | Modified | write credits, MBIDs and votes; stamp `metadataBackfilledAt` on new albums |
| `src/music/music-metadata-backfill.service.ts` (+ `.spec.ts`) | New | NFR-6's boot pass |
| `src/music-acquisition/library-path.ts` (+ `.spec.ts`) | New | pure: `safeSegment`, `albumFolder`, `trackStem`, `heldPrefixes` |
| `src/music-acquisition/music-library-paths.service.ts` (+ `.spec.ts`) | New | resolves the album folder (stored, or computed and matched case-insensitively against existing folders), the held-file check, and the host path |
| `src/music-acquisition/music-cover.service.ts` | New | fetches and stages the album cover under `.perceptor/music-cover/`, deletes it |
| `src/music-acquisition/music-filing.service.ts` (+ `.spec.ts`) | New | `details`/`started`/`filed`/`failed`, `reconcileOrphans`, NFR-9's `backfill`, the media-server notification |
| `src/music-acquisition/entities/music-file-details.entity.ts`, `music-file-tags.entity.ts` | New | the two service-only types |
| `src/music-acquisition/music-service.resolver.ts` | Modified | `musicFileDetails`, `musicFileStarted`, `musicTrackFiled`, `musicFileFailed`, under the same service guard as `127`'s |
| `src/music-acquisition/music-conversion.service.ts` | Modified | `converted()` enqueues the filing after recording the final file |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | adoption before `acquire`; `retry` → `retryFiling`; every stop path also stops a pending filing |
| `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` | Modified | `MUSIC_FILE_JOB = 'music-file'`; `enqueueFiling`/`withdrawFiling`, job id `music-file-<id>` |
| `src/pipeline-status/music-status.ts` (+ spec), `src/title-status/title-status.service.ts` | Modified | `COMPLETED` from `MusicTrack.filePath` |
| `src/process-jobs/process-jobs.service.ts` | Modified | `reconcileOrphanedEncodes` also calls `musicFiling.reconcileOrphans()` |
| `src/music/entities/music-track.entity.ts`, `src/music/music-track.resolver.ts` | Modified | `artistCredit`; admin-only `libraryPath` |
| `services/api/CLAUDE.md` | Modified | a "Music filing" paragraph in the music section's style |

## Existing code to reuse

- **`music-conversion.service.ts`** is the shape of `music-filing.service.ts`: `liveRow`, `gone()`
  (`ERROR_KEYS.MUSIC_DOWNLOAD_GONE`), `PENDING_*` guard objects, idempotent `started`/`failed`,
  `reconcileOrphans` with `ORPHAN_ALLOWANCE = 1`, `onApplicationBootstrap` → `backfill()` with a
  `.catch` log. Copy the posture, not the code paths: filing has its own guard,
  `{ status: 'READY', convertedAt: { not: null }, filedAt: null, discardedAt: null }`.
- **`MusicConvertQueueService`**: add the second job name to it; do not make a second queue service.
  Cancelling a running filing publishes the existing `music-convert:cancel` message: the worker's
  registry is keyed by `trackDownloadId` and the two jobs of one row never run at once.
- **`MusicFilesService`**: `containerPath` for `inputPath`, `deleteFile` for the converted input
  and for the staged cover. It is the only deleter in the downloads root (Article XII Check).
- **`MediaRootsService`**: `resolveFromRoot('library', segment)` for the library root and every
  read; `containerToHostPath('library', …)` for `libraryPath`; `resolveFromRoot` refuses an escape,
  so a crafted title cannot read outside the root.
- **`SettingsService.getMap()`** for the three keys. The `path` kind's existing validation already
  covers `path_music`; add only `folder_name`.
- **`TitleStatusService.recomputeMusicTrack`**, the only writer of `MusicTrack.status` and
  `MusicAlbum.status`. `deriveMusicAlbumStatus` gains `COMPLETED` (every track `COMPLETED`), with
  `DOWNLOADED` kept for "all have a final file, some not yet filed".
- **`MediaServerService.notifyCreated(containerPath)`** takes a folder as well as a file: Plex's
  `scanContaining` and Jellyfin's `createdMedia` both scope by path. It already swallows and logs
  failures (REQ-11).
- **`MusicBrainzClient`** and its gate: the backfill calls `release` and `releaseGroup`, and
  `artist` only when needed. It adds no request type and no second gate.
- **`retryConversion`** in `music-acquisition.service.ts`: `retryFiling` sits beside it and is
  checked first by key.

## Steps

1. **Schema, migration, seed.** Add the columns in `../plan.md` § Migrations, then generate the
   migration with `bin/npm api run prisma:migrate`. Seed the three settings.
2. **Settings.**
   - Catalog: `path_music: { kind: 'path', rootId: 'library' }`,
     `music_library_layout: { kind: 'enum', options: [...MUSIC_LIBRARY_LAYOUTS] }` and
     `music_compilations_folder: { kind: 'folder_name' }`.
   - Validation: a `folder_name` value is non-empty and at most 255 UTF-8 bytes, with no `/`, `\` or
     NUL, not `.`/`..`, and no leading or trailing whitespace. Otherwise it fails with
     `error.setting.expected_folder_name` (`{ key }` param) and nothing is written. That last part
     comes from the existing all-or-nothing validation pass.
3. **MusicBrainz mapping (REQ-12).** The release lookup's `inc` becomes
   `recordings isrcs release-groups artist-credits`: same single request, track-level `artist-credit`
   included.
   - `MbTrack` gains `artistCredit` (names joined with join phrases, the same expression
     `mapReleaseGroup` uses) and `artistMbids`.
   - `genreNames` becomes `genres(): { name, votes }[]`, keeping MusicBrainz's `count`. Every caller
     that wants names maps them.
   - Registration, the discography fetch and `setEdition` write `votes`, `artistCredit` and
     `artistMbids`. A new album is stamped `metadataBackfilledAt = now()`.
4. **`library-path.ts`, pure, the one naming rule (REQ-3 to REQ-5).**
   - `safeSegment(name)`: remove `:`, `-`, `'`, `#`, `<`, `>`, `"`, `/`, `\`, `|`, `?`, `*` and
     `\x00-\x1F`, collapse whitespace, trim spaces and dots, empty → `_`, then cut to 255 UTF-8 bytes
     at a code-point boundary. A file name keeps its extension: the stem is cut, never the
     extension. The worker adds the extension, so reserve 8 bytes for it.
   - `albumFolder({ layout, artistName, artistMbid, albumTitle, year, compilationsFolder })`:
     - the first segment is `compilationsFolder` when `artistMbid` is
       `89ad4ac3-39f7-470e-963a-56509c546377`, otherwise `safeSegment(artistName)`;
     - then `safeSegment(albumTitle)`, plus ` (Year)` for `album_year`/`disc_folders` when known.
   - `trackStem({ layout, multiDisc, disc, position, padWidth, title })` gives the path below the
     album folder, `Disc D/` included for `disc_folders`. `padWidth` is 3 when that disc has ≥100
     tracks, otherwise 2.
   - `heldPrefixes(...)`: the number prefix of that same name (`2-09 `, `09 - `…), relative to the
     track's destination folder.
   - `multiDisc` is "the album's tracks span more than one `discNumber`". Totals come from the
     album's `MusicTrack` rows: no new column.
5. **`MusicLibraryPathsService` (REQ-6, REQ-10, REQ-13).**
   - `folderFor(albumId)`:
     - returns `MusicAlbum.libraryFolder` when it is set;
     - otherwise computes `path_music/albumFolder(…)`. Each segment below `path_music` reuses an
       existing directory whose name matches case-insensitively (NFC, `toLocaleLowerCase('und')`),
       found with `readdir` through `MediaRootsService`.
   - `fixFolder(albumId, folder)` writes it with
     `updateMany({ where: { id, libraryFolder: null } })` and re-reads, so two callers agree.
   - `heldFile(track, folder)` lists the destination directory and returns the first regular audio
     file (`.mp3 .opus .ogg .m4a .flac`) whose lower-cased name starts with a held prefix, or null.
     A missing directory means not held.
   - `hostPath(filePath)` returns the host-side path for the admin field.
6. **Adoption before a download (REQ-10, first check).**
   - In `acquireAlbum`/`acquireTrack`/`acquireArtist`, before `acquire()`'s transaction, list the
     candidate tracks (status `MISSING`/`ERROR`). For each held one, set `MusicTrack.filePath` and
     fix the album folder.
   - Then `recomputeMusicTrack`: its status becomes `COMPLETED`, so `ACQUIRABLE` filters it out and
     no download row is created.
   - The listing happens once per album folder, not once per track. A filesystem error is logged
     and the track is treated as not held, so the download goes ahead: the second check still
     protects the file.
7. **Queue.**
   - `MUSIC_FILE_JOB` goes in `src/queue/types.ts` (byte for byte in the worker's copy).
   - `enqueueFiling(id)` uses job id `music-file-<id>` and returns false when Redis refuses,
     mirroring `enqueue`. `withdrawFiling(id)`.
8. **`MusicFilingService`.**
   - **`details(id)`**:
     1. The row must be live, `READY`, with `convertedAt` set and `filedAt` null, else `gone()`.
        `music_enabled` is not checked.
     2. Resolve and fix the album folder, then build `relativeStem` and `heldPrefixes`.
     3. Stage the cover through `MusicCoverService`.
     4. Return `inputPath` (`MusicFilesService.containerPath`), `outputRoot` (the library root's
        container path) and `tags` built from the catalog (REQ-7, REQ-8). The genres are the
        album's top 3 by `votes` desc then name, falling back to the artist's. `artist` falls back
        to the album artist when `artistCredit` is null. `year` comes from `firstReleaseDate`.
        `compilation` is true for the Various Artists MBID.
   - **`started(id)`** stamps `fileStartedAt`, idempotent.
   - **`filed(id, relativePath, adopted)`**:
     - validate `relativePath` (relative, no `..`, inside the library root, under the album's
       `libraryFolder`), else fail the row with `file_failed`;
     - in one guarded write, set `MusicTrackDownload.filedAt` and `MusicTrack.filePath`;
     - then delete the converted input (log, never throw, as `127`'s `deleteInput`);
     - then delete the staged cover if no other row of the album awaits filing;
     - then `recomputeMusicTrack`, and notify the media server with the album folder when
       `adopted` is false and no track of the album reads `QUEUED`/`DOWNLOADING`/`ENCODING`/
       `DOWNLOADED`.
     - A repeat of the same report returns true.
   - **`failed(id, key, retryable)`**, as `127`'s: `ERROR` with the key, input kept, idempotent.
   - **`reconcileOrphans()`**: rows with `fileStartedAt` set and `filedAt` null are requeued once,
     then `ERROR`/`file_interrupted` (NFR-4). The worker clears its own `.part`; `api` cannot write
     the library.
   - **`backfill()` (NFR-9)**, on bootstrap: enqueue every live converted, unfiled, not-started row.
9. **Hook the stages.**
   - `MusicConversionService.converted()` calls `enqueueFiling(id)` after `recomputeMusicTrack`. A
     false result is logged; the next boot's backfill picks the row up.
   - `ProcessJobsService.reconcileOrphanedEncodes` calls `musicFiling.reconcileOrphans()` in its own
     try/catch, like the conversion line.
   - `retry(id)`: when the row's key is `file_failed`/`file_interrupted`, reset it to
     `READY`/`errorKey null`/`fileStartedAt null` and enqueue the filing. `file_input_missing` falls
     through to the download path.
   - The stop paths (`discard`, `delete`/`unwind`/`unwindForAlbums`, `setYoutube`'s supersede) also
     withdraw a queued filing or publish the cancel when `fileStartedAt` is set, alongside the
     existing conversion stop. None of them touches `MusicTrack.filePath` or the library.
10. **Status.**
    - `deriveMusicTrackStatus` takes `{ filePath, downloads }`: a non-null `filePath` reads
      `COMPLETED` first.
    - `musicDownloadRowStatus` reads a row with `filedAt` set as `COMPLETED`, so the `/downloads`
      child shows the right label.
    - `deriveMusicAlbumStatus` returns `COMPLETED` when every track is `COMPLETED`.
    - Update `writeMusicTrackStatus`'s `select`.
11. **`MusicCoverService`.**
    - `stage(album)` fetches `https://coverartarchive.org/release/<editionMbid>/front-500`, then the
      release group's, with a 10 s timeout and redirects followed.
    - It accepts only an `image/*` body under 5 MB and writes it to
      `.perceptor/music-cover/<albumId>.jpg` in the downloads root. An existing file is reused.
    - On any failure it returns null and logs: it is not an error (REQ-9).
    - `drop(albumId)` deletes the file through `MusicFilesService`.
12. **`MusicMetadataBackfillService` (NFR-6).**
    - On bootstrap, without blocking it, take albums with `metadataBackfilledAt` null and
      `tracksSyncedAt` set, oldest first.
    - For each one: `release(editionMbid)`, then update each track by (`discNumber`, `position`)
      with credit and MBIDs; `releaseGroup(mbid)`, then set the album genre `votes`; `artist(mbid)`
      only when that artist's genre rows all read 0.
    - Stamp the album. A failed lookup leaves it for the next boot; log one line per album.
13. **Track fields.**
    - `MusicTrack.artistCredit` is a plain field.
    - `libraryPath` is a `@ResolveField`: null unless the caller is an admin (reuse
      `callerIsAdmin`), else `hostPath(filePath)`.
14. **`CLAUDE.md`.** Add a paragraph naming the guard, the job name, who deletes what, adoption, and
    the two boot passes.

## Contract obligations

Exposed exactly as `../spec.md` § GraphQL Contract Delta (0.1.2):

- **Settings:** the three keys and their validation errors; `expected_folder_name` carries
  `{ key }`.
- **`MusicTrack.libraryPath`** (admin-only host path, null otherwise) and **`artistCredit`**.
- **`musicFileDetails(id)`** → `MusicFileDetails` with `MusicFileTags`. `outputRoot` is the
  destinations-root container path, `relativeStem` starts with the album's library folder and has
  no extension, and `genres` holds at most 3.
- **`musicFileStarted`**, **`musicTrackFiled(id, relativePath, adopted)`**,
  **`musicFileFailed(id, errorKey, retryable)`**: service token only. A signed-in user gets
  `error.auth.unauthenticated`.
- **Errors:**
  - `download_gone` (`NotFoundException`) for a row that is discarded, deleted, superseded or not
    awaiting filing.
  - `file_failed` written by `api` itself when a reported `relativePath` fails validation.
  - `file_interrupted` written only by `reconcileOrphans`.
  - `file_input_missing` accepted from the worker; Retry downloads again.
- **Queue:** `music-convert` / `music-file` / `{ trackDownloadId }`. Cancel goes through
  `music-convert:cancel`.

## Tests

- `src/music-acquisition/library-path.spec.ts`, **owed** (NFR-8). A wrong rule silently files a
  library under wrong names, splits albums, or makes adoption miss so held tracks are downloaded
  twice. The test is table-driven and covers:
  - the three layouts × single/multi-disc;
  - Various Artists;
  - ≥100-track padding;
  - each removed character, with `AC/DC` → `ACDC` and `Rock 'N' Roll` → `Rock N Roll`;
  - trailing dots, an empty result, a 300-byte multibyte title;
  - `heldPrefixes` matching `trackStem` for every case.
- `src/music-acquisition/music-library-paths.service.spec.ts`, **owed**. Case-insensitive folder
  reuse and the held-file check, against a real `mkdtemp` (the `media-roots.service.spec.ts`
  posture): a symlink pointing outside the root is not followed, and a held MP3 is found when the
  target is Opus.
- `src/music-acquisition/music-filing.service.spec.ts`, **owed**. It covers these silent failures:
  - a repeated `musicTrackFiled` deleting twice or notifying twice;
  - a report for a discarded row writing `filePath`;
  - the input not deleted after filing;
  - a notification sent per track instead of per album;
  - the folder not fixed at the first details;
  - `reconcileOrphans`' requeue-then-fail.
- `src/pipeline-status/music-status.spec.ts` (extend). Two cases: `filePath` wins over every
  download row, and an album reads `COMPLETED` only when all its tracks are.
- `src/music-acquisition/music-acquisition.service.spec.ts` (extend). Three cases: a held track gets
  no download row, Retry with `file_failed` enqueues a filing and not a download, and Discard during
  a filing publishes the cancel.
- `src/music/music-metadata-backfill.service.spec.ts`, **owed**. A pass that re-runs every boot
  silently spends one MusicBrainz request per album per restart, and one that stamps an album
  whose lookup failed never fills it.
- `src/settings/settings.service.spec.ts` (extend): `folder_name` refusals and acceptance.
- Not owed:
  - the resolver wiring and `MusicCoverService`'s fetch (its failure is visible and REQ-9 makes it
    non-fatal);
  - the MusicBrainz mapper change, which is covered by the existing `client.spec.ts` once its
    fixtures gain `artist-credit` and `count`. Extend those fixtures rather than adding a file.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
```

All pass, the migration status is "up to date", and `schema.gql` differs from the previous one by
exactly the SDL in `../spec.md`.
