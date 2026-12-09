---
title: Music Album Replace — api slice
service: api
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Album Replace — `api` (`api/plan.md`)

## Scope

`api` owns everything that decides or orders the replace:

- the migration;
- the two `MusicAlbum` fields;
- the replace routine shared by the torrent/magnet path and the upload close;
- the widening of `146`'s clean to adopted files for a replace only;
- the filing gate (REQ-8);
- the REQ-9 withdrawal;
- the music upload session (start, ticket, tus create/finish, close);
- admitting a torrent-less source to `131`'s scan and cleanup;
- the `UPLOAD` source and provenance.

It does **not** touch the `worker`: the clean job, the scan job and the filing job are unchanged,
and `api` must arrange that each receives only what it may act on. It does not touch `web`. The
artist-page mutations (`addTorrentToMusicAlbums`/`addMagnetToMusicAlbums`) and the YouTube
acquisition entry points keep their behaviour exactly.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_album_replace/` | Modified / New | `MusicAlbumCleanItem.allowAdopted`, `MusicAlbumClean.replaceSourceId` (FK `SetNull`, index) |
| `src/music-acquisition/clean-run.ts` | New | The run + items writer moved out of `MusicCleanService.start`, with a `replace` variant |
| `src/music-acquisition/music-replace.service.ts` | New | The replace routine: unwind the others, rows for every track, the replace clean, enqueue |
| `src/music-acquisition/music-torrent.service.ts` | Modified | Album path of `attachAll`: replace-required check, no `adoptHeld`, all tracks covered, unwind after `add`; scan paths admit `LOCAL_FOLDER` |
| `src/music-acquisition/music-torrent-cleanup.service.ts` | Modified | Torrent-less branch of `finishIfDone` (folder only) |
| `src/music-acquisition/music-conversion.service.ts` | Modified | No `enqueueFiling` while the album has an open clean |
| `src/music-acquisition/music-filing.service.ts` | Modified | `details` gone while cleaning; backfill/orphans skip cleaning albums; `enqueuePendingForAlbum` |
| `src/music-acquisition/provenance.ts`, `music-download.projection.ts` | Modified | `upload` provider and `SOURCE`; `MusicTrack.source` reads `UPLOAD` |
| `src/music-acquisition/music-upload.service.ts` + resolver | New | `startMusicAlbumUpload`, `finishMusicAlbumUpload`, `createMusicAlbumUploadTicket` |
| `src/music-clean/music-clean.service.ts` | Modified | `start` uses `clean-run.ts`; `claim` honours `allowAdopted`; `settle` spares the replace source and withdraws on failure; `afterRun` re-enqueues filings |
| `src/music/music-album.resolver.ts` (or `music-clean.resolver.ts`) | Modified | `libraryFileCount`, `acquisitionInFlight` |
| `src/uploads/session.service.ts`, `uploads.service.ts` | Modified | Open session lookup covers music album sessions; extension refusal at create for a music session |
| `src/i18n/error-keys.ts`, `messages.en.ts` | Modified | `MUSIC_ALBUM_REPLACE_REQUIRED` `{ files, inFlight }`, `MUSIC_UPLOAD_NOT_AUDIO` |
| `src/schema.gql` | Regenerated | Must equal `../spec.md` § Contract Delta |
| `services/api/CLAUDE.md` | Modified | A `147` section: the replace order, the filing gate, the settle exclusion |

## Existing code to reuse

- `music-clean/music-clean.service.ts`: the run/item lifecycle (`claim`, `started`, `finished`,
  `settle`, `complete`, `afterRun`, `reconcileOrphans`). Only the creation moves; nothing else is
  duplicated.
- `MusicAcquisitionService`:
  - `lockAlbum`, `assertNotRetagging`, `assertNotCleaning`, `activeSource`;
  - `unwind(sources)`: the one way to cancel a source of any kind, torrent shares included;
  - `unwindForAlbums`: its retag withdrawal is **not** wanted here, since REQ-10 refuses a replace
    during a retag.
- `MusicTorrentService`:
  - `attachAll`, `writeSources`, `rollBack`, `coveredTracks`;
  - `completedTorrent`'s READY transition and row update (`DOWNLOADING`, progress 1): copy its
    shape for the upload close;
  - `scanDetails`/`selectedFiles`: the folder walk already used when there is no info hash.
- `music-acquisition/torrent-files.ts`: `isAudioPath`, `isCuePath`, `AUDIO_EXTENSIONS`. These are
  the upload's accepted extensions. Do not write a second list.
- `music-acquisition/music-source-activity.ts`: `ACTIVE_ROW_WHERE`, for `acquisitionInFlight`
  together with `146`'s `BUSY_TRACK` statuses.
- `MusicFilingService.backfill`: its `PENDING_FILING` query, scoped by album, is
  `enqueuePendingForAlbum`.
- `uploads/`:
  - the session branch of `onUploadCreate`/`handleUploadFinish`;
  - `moveIntoSession`;
  - `UploadTicketsService.mint(userId, { mediaSourceId })`;
  - `seasons.service.ts`'s `startSeasonUpload`/`finishSeasonUpload`: the session shape (folder
    under `imports/<uuid>`, atomic `PENDING → READY` close, empty-folder refusal).
- `MusicFilesService.deleteFolder`: the folder removal for the torrent-less cleanup branch.

## Steps

1. **Migration.** Add the two columns. Run `bin/cli api npx prisma migrate dev --name
   music_album_replace` and regenerate the client.
2. **`clean-run.ts`.** Move run + item creation out of `MusicCleanService.start` into
   `createCleanRun(tx, { albumId, userId, trackIds, removeAfter, replaceSourceId })`.
   - With `replaceSourceId` null, it is `146`'s exact rule: adopted tracks skipped and counted,
     `clean_nothing` on zero.
   - With it set, every track with a `filePath` gets an item, adopted ones with
     `allowAdopted: true`, and zero items returns `null` with no run.
   - `MusicCleanService.start` calls it unchanged in behaviour, so `146`'s tests must still pass
     untouched.
3. **`MusicCleanService` changes.**
   - `claim`: refuse an adopted track only when `!item.allowAdopted`.
   - `settle` (`DELETED`/`MISSING`): the two `musicTrackDownload.updateMany` calls exclude
     `mediaSourceId: run.replaceSourceId` when it is set.
   - `settle` (`REFUSED`/`FAILED`) on a replace run: discard the track's live row on
     `replaceSourceId`. If that row already has a `sourcePath`, append it to the source's
     `unmatchedFiles` (REQ-9), then call `MusicTorrentCleanupService.finishIfDone(replaceSourceId)`.
   - `afterRun`: call `filing.enqueuePendingForAlbum(albumId)` before the media-server notify.
4. **Filing gate.**
   - `MusicConversionService.converted`: skip `enqueueFiling` when
     `acquisition.isCleaning(albumId)`. Make that method public; it is private today.
   - `MusicFilingService.details`: throw `gone()` when the album is cleaning, before staging the
     cover.
   - `backfill`/`reconcileOrphans`: exclude rows whose album has an open clean.
   - Add `enqueuePendingForAlbum`.
5. **`music-replace.service.ts`.** `replace(albumId, newSourceId, userId)`, called after the new
   source is accepted:
   1. `lockAlbum` and re-assert not cleaning or retagging;
   2. `unwind` every other source of the album, shared torrents through `unwind`'s own share logic;
   3. in one transaction, ensure one live row on `newSourceId` for **every** track and
      `createCleanRun(replace)`;
   4. after commit, enqueue the clean items and `recomputeMusicAlbum`.

   It never calls `adoptHeld`.
6. **Torrent/magnet album path.** In `MusicTorrentService.attachAll`, branch on
   `busyKey === 'album'`:
   - replace the busy check with the replace-required check: refuse
     `MUSIC_ALBUM_REPLACE_REQUIRED { files, inFlight }` when `!force` and the album has a
     `filePath` track or `acquisitionInFlight`;
   - drop the pre-`add` `unwind(busy)` and `adoptHeld`;
   - have `writeSources`/`coveredTracks` cover every track for the album path;
   - after a successful `add` (or a join), call `MusicReplaceService.replace`.

   A failed `add` rolls back as today and leaves everything else as it was. The artist branch is
   unchanged line for line.
7. **Scan admits uploads.**
   - `scanSource`, `backfillScans` and `reconcileOrphans` accept `LOCAL_FOLDER` music sources: a
     new `MUSIC_SCAN_KINDS` constant beside `TORRENT_KINDS`.
   - `torrentAlbums`, `tick`, `syncProgress` and the file picker (lines using `TORRENT_KINDS` with
     `musicTorrentId`) stay torrent-only.
   - `selectedFiles` already walks the folder when `infoHash` is null.
8. **Cleanup branch.** In `MusicTorrentCleanupService.finish`, a source with no `musicTorrent` and
   kind `LOCAL_FOLDER` applies the same "every row finished" rule. It then deletes
   `source.downloadPath` only when `unmatchedFiles` is empty and no failed row still needs its
   input. There is no qBittorrent call.
9. **Upload session.** `MusicUploadService`:
   - **`start(albumId, force, userId)`:**
     - checks: music enabled, the caller owns the album, not cleaning or retagging, and the
       replace-required check;
     - returns the album's open session if one exists;
     - otherwise creates a `LOCAL_FOLDER`/`PENDING` source with `musicAlbumId` and
       `downloadPath = <downloads>/imports/<uuid>` and no rows.
   - **`ticket(mediaSourceId, userId)`:** mints only for an open music session of an album the
     caller owns.
   - **`finish(mediaSourceId, userId)`:**
     - `session_not_open` if the session is not open;
     - `session_empty` when the folder holds no audio or `.cue` file;
     - re-asserts REQ-10;
     - atomic `PENDING → READY`;
     - `MusicReplaceService.replace`, with the rows written `DOWNLOADING`/progress 1 as
       `completedTorrent` does;
     - `enqueueScan`;
     - returns the album.
   - Add the GraphQL resolver.
   - Session delete from `/downloads` already goes through `MusicAcquisitionService.delete` →
     `unwind`. Verify that `unwind` removes a row-less `LOCAL_FOLDER` source's `downloadPath`; if
     not, add that.
10. **tus.**
    - `SessionService` gains `findOpenMusicSession(mediaSourceId, userId)` (`LOCAL_FOLDER`,
      `PENDING`, `musicAlbumId` not null, the album owned by the user). The session branch of
      `onUploadCreate`/`handleUploadFinish` accepts either kind.
    - For a music session, `onUploadCreate` reads `metadata.filename` and throws
      `UploadHttpError(415, MUSIC_UPLOAD_NOT_AUDIO)` unless `isAudioPath || isCuePath`.
      `handleUploadFinish` checks it again before `moveIntoSession`.
11. **Album fields.**
    - `libraryFileCount` = tracks with `filePath` not null.
    - `acquisitionInFlight` = a live row under `ACTIVE_ROW_WHERE`, or a track in `146`'s
      `BUSY_TRACK`, ignoring an open `PENDING` upload session (it has no rows, so this holds by
      construction).
12. **Provenance and source.**
    - `musicProvenance`: `LOCAL_FOLDER` → provider `upload`, `SOURCE` = `sourcePath` (the cue
      suffix as for a torrent).
    - `musicTrackFileFacts.source`: `UPLOAD` when the newest file row is on a `LOCAL_FOLDER` source
      (the projection select gains the source kind).
13. **i18n and docs.** Add the two keys with the English text and their params, regenerate
    `schema.gql` and diff it against the spec, then write the `CLAUDE.md` section.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta (0.2.0):

- `MusicAlbum.libraryFileCount: Int!` and `acquisitionInFlight: Boolean!`;
- `MusicAlbumUploadSession { mediaSourceId, albumId }`;
- `startMusicAlbumUpload(albumId, force = false)`, `finishMusicAlbumUpload(mediaSourceId):
  MusicAlbum!` and `createMusicAlbumUploadTicket(mediaSourceId): UploadTicket!`;
- `MusicTrack.source` may read `UPLOAD`;
- the two album mutations unchanged in signature.

Errors, all keyed:

- `type_disabled` and `not_available`;
- `album_replace_required` with `{ files, inFlight }` (`Conflict`) on both album mutations and
  `startMusicAlbumUpload`;
- `clean_running` and `retag_running` on all three and on `finishMusicAlbumUpload`;
- `upload_not_audio` (tus 415);
- `session_not_found`, `session_not_open`/`session_closed`, `ticket_wrong_source`,
  `target_ambiguous` and `session_empty`, all existing;
- every `131`/`132` torrent refusal, unchanged.

`album_source_busy` must no longer be thrown by the album mutations. `MusicCleanItemDetails` and
every worker-facing operation are unchanged.

## Tests

Owed under Article IX, because each of these fails silently:

- `music-clean/music-clean.service.spec.ts`:
  - a replace item settling `DELETED` leaves the replace source's row live;
  - an adopted item without `allowAdopted` is refused at claim, and with it is handed out;
  - a replace `REFUSED` discards the replace row and adds its `sourcePath` to `unmatchedFiles`,
    both before and after the scan;
  - `afterRun` enqueues the album's pending filings;
  - all existing `146` cases unchanged.
- `music-acquisition/music-torrent.service.spec.ts` (or `music-replace.service.spec.ts`):
  - a failed `add` leaves the old source, its rows and the library untouched, with no clean run;
  - a successful add on an album with 8 filed + 2 adopted tracks creates 10 items (2 with
    `allowAdopted`) and rows for every track;
  - `!force` on an album with files throws `album_replace_required` with the counts;
  - a stray file in the folder is not adopted;
  - the artist path still answers `albums_source_busy`.
- `music-filing.service.spec.ts` / `music-conversion.service.spec.ts`: no filing is enqueued, and
  `details` answers gone, while a clean is open.
- `music-upload.service.spec.ts`:
  - `start` returns an open session instead of a second one;
  - `finish` on an empty folder throws `session_empty` and leaves the session `PENDING`;
  - `finish` during a retag throws and touches nothing;
  - `finish` readies the source and enqueues exactly one scan.
- `uploads/uploads.service.spec.ts`: a music session refuses a `.jpg` with 415 and accepts `.flac`
  and `.cue`.
- `music-torrent-cleanup` spec: a fully filed upload source removes its folder; one with unmatched
  files keeps it.
- `provenance.spec.ts`: `upload` provider and `SOURCE`.

Not owed: the GraphQL field resolvers for the two counts, which are thin reads, beyond one resolver
assertion that the pending session does not set `acquisitionInFlight`.

## Done when

```bash
bin/cli api npx prisma migrate status
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
git diff --stat services/api/src/schema.gql
```

All green, `146`'s existing specs unchanged and passing, and `schema.gql` matching `../spec.md`.
