---
title: One acquisition modal per music track, with a file upload — api slice
service: api
last_updated: 2026-12-15
status: Approved         # Draft | Approved | Implemented
---

# PLAN: One acquisition modal per music track, with a file upload — `api` (`api/plan.md`)

## Scope

`api` owns the one-track upload session (open, tus close, conversion hand-off), the `force`
argument on `setMusicTrackYoutube` with the one-track replacement through `146`'s clean, the
migration and the two new error keys. It does **not** touch the conversion or filing rules (the
`worker` consumes the same `music-convert`/`music-file` jobs it does today, NFR-3) and renders no
UI. Read `../spec.md` and `../plan.md` first; the approach and the risks are there.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + migration `media_source_music_track` | Modified / New | `MediaSource.musicTrackId Int?`, relation to `MusicTrack` (`onDelete: Cascade`), index |
| `src/music-acquisition/music-track-upload.service.ts` | New | `start(trackId, force, userId)`, `close(mediaSourceId, uploadId)` |
| `src/music-acquisition/music-track-upload.resolver.ts` | New | `startMusicTrackUpload` |
| `src/music-acquisition/entities/music-track-upload-session.entity.ts` | New | `MusicTrackUploadSession` |
| `src/music-acquisition/music-track-replace.ts` | New | one-track replace: row + clean run in one transaction, items enqueued after commit |
| `src/music-acquisition/ready-row.ts` | New | `readyRowData` lifted out of `music-torrent.service.ts`, unchanged |
| `src/music-acquisition/music-torrent.service.ts` | Modified | imports `readyRowData`; `backfillScans`/`MUSIC_SCAN_KINDS` query excludes `musicTrackId != null` |
| `src/music-acquisition/music-upload.service.ts` | Modified | `start` looks for an open **album** session only (`musicTrackId: null`) |
| `src/music-acquisition/music-upload-session.ts` | Modified | `openMusicSessionWhere` adds `musicTrackId: null`; new `openMusicTrackSessionWhere` |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `setYoutube(…, force)`; `retry` routing for a track-upload row; `assertNoOpenAlbumUpload` helper |
| `src/music-acquisition/music-acquisition.resolver.ts` | Modified | `setMusicTrackYoutube` gains `force: Boolean = false` |
| `src/uploads/session.service.ts` | Modified | `findOpenMusicSession` (album only) + `findOpenMusicTrackSession` |
| `src/uploads/uploads.service.ts` | Modified | music branch: a track session moves the file, then calls `MusicTrackUploadService.close` |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_TRACK_REPLACE_REQUIRED`, `MUSIC_ALBUM_UPLOAD_OPEN` |
| `docs/spec/graphql-contract.md` | — | not this slice: `[docs]` task |

## Existing code to reuse

- `music-upload.service.ts` `start`: the session folder (`path_downloads/imports/<uuid>`,
  `MusicFilesService.sourceDir`, delete the row if `mkdir` fails). Copy the shape, not the album
  lookup.
- `uploads/upload-tickets.service.ts` `mint(target, force)` with `{ mediaSourceId }`, and
  `isReplaceAuthorised(upload.id)`: the replace marker written at tus `POST` from the signed
  ticket. This is where `close` reads `force`, never from metadata or a column.
- `uploads.service.ts` `assertMusicFile` (415 `music_upload_not_audio`) and `moveIntoSession`.
  A track session must additionally refuse `.cue` (spec REQ-5): `isAudioPath` from
  `torrent-files.ts`, not a second extension list.
- `music-acquisition.service.ts`: `ownedTrack`, `lockAlbum`, `assertNoActiveTorrent`,
  `assertNotRetagging`, `assertNotCleaning`; `setYoutube`'s discard-live-rows block and its
  post-commit `stopRow`/`stopConversion`/`stopFiling`/`settleDiscVideos` (extract it into one
  private `supersedeTrackRows` used by `setYoutube` and `close`, rather than copying it).
- `music-replace.service.ts` `counts(albumId, [trackId])` for "the track holds a library file"
  (`filePath` not null, adopted included), and `replace`'s clean-run block as the template for
  `music-track-replace.ts` (`createCleanRun` with `trackIds: [trackId]`, `includeAdopted: true`,
  `replaceSourceId`, `removeAfter: false`, `switchAfter: false`).
- `MusicCleanService`'s `withdrawReplaceRow` and `afterRun` → `filing.enqueuePendingForAlbum`:
  already hold filing behind the clean and withdraw the row of a failed item. No change there;
  verify it keys on `(replaceSourceId, trackId)` so it works with a one-track run.
- The conversion enqueue `music-torrent.service.ts` `scanned` uses for a matched `READY` row;
  call the same producer method from `close`.
- `TitleStatusService.recomputeMusicTrack` after every write, as `setYoutube` does.
- `provenance.ts` and `music-download.projection.ts` key on `LOCAL_FOLDER`: no change, which is
  why the kind was chosen (see `../plan.md`).

## Steps

1. Migration and schema: `MediaSource.musicTrackId`. `bin/npm api run prisma:migrate`.
2. Error keys `error.music.track_replace_required` (`ConflictException`) and
   `error.music.album_upload_open` (`ConflictException`) with English messages.
3. Narrow every album-session reader to `musicTrackId: null`: `openMusicSessionWhere`,
   `MusicUploadService.start`'s open lookup, `SessionService.findOpenMusicSession` (also guards
   `createMusicAlbumUploadTicket` in `uploads.resolver.ts`), and the `backfillScans` query. Add
   `openMusicTrackSessionWhere`/`findOpenMusicTrackSession`.
4. Lift `readyRowData` to `ready-row.ts`; torrent service imports it, no behaviour change.
5. `assertNoOpenAlbumUpload(client, albumId)`: an album session (`LOCAL_FOLDER`, `PENDING`,
   `musicTrackId: null`) exists → `album_upload_open`.
6. `music-track-replace.ts` and `supersedeTrackRows`.
7. `setYoutube(trackId, youtube, userId, force = false)`: after the existing checks, if
   `counts(albumId, [trackId]).files > 0` and not `force` → `track_replace_required`; with `force`,
   create the row and the one-track clean in the same transaction. Without a file, unchanged.
8. `MusicTrackUploadService.start`: `assertMusicEnabled`, `ownedTrack`, `assertNoActiveTorrent`,
   `assertNotRetagging`, `assertNotCleaning`, `assertNoOpenAlbumUpload`, the file check, then the
   transaction (lock, delete a `PENDING` track session of the same track and its folder after
   commit, create the new one), `mkdir`, `mint({ mediaSourceId }, force)`.
9. `startMusicTrackUpload` resolver + entity (user principal, as `startMusicAlbumUpload`).
10. `uploads.service.ts`: a track session refuses non-audio and `.cue` before the move, moves the
    file, then `close(mediaSourceId, upload.id)`. `close`: guarded `PENDING → READY`
    (`count === 0` → `UploadHttpError(409, upload.session_not_open)`), re-run the refusals of step 8
    (torrent, retag, clean) since time passed, `supersedeTrackRows`, create the `READY` row via
    `readyRowData` (`durationMs`/`codec` null: no probe here, `127` probes), then: track holds a
    file → `isReplaceAuthorised` must be true (else 409 `track_replace_required`, source back to
    `PENDING`) and `music-track-replace`; otherwise enqueue conversion. Recompute the track.
11. `retry`: a row whose source has `musicTrackId` set goes only through `retryFiling` /
    `retryConversion`; otherwise answer not retryable. It must never reach the YouTube branch.
12. Typecheck, tests, `schema.gql` diff equal to the spec delta.

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta: `MusicTrackUploadSession`, `startMusicTrackUpload`,
`setMusicTrackYoutube(force)`, and every key of the error table, thrown at the listed condition.
The tus responses keep `147`'s status codes (415, 401, 403, 409). Read-only: a mismatch is a
stop-and-report.

## Tests

Article IX: each of these fails silently in production.

- `music-upload-session.spec.ts` / `music-upload.service.spec.ts` — with an open **track** session,
  `startMusicAlbumUpload` creates a new album session and `finishMusicAlbumUpload` refuses the track
  session id (defends against a one-track upload replacing the whole album).
- `music-track-upload.service.spec.ts` — refusal order (torrent, retag, clean, album session, file
  without `force`); a second `start` deletes the first `PENDING` session; `close` creates exactly one
  `READY` row with the uploaded path and enqueues one conversion; a second file to the same session
  is 409; a track holding a file with the marker opens a one-track clean and enqueues **no**
  conversion before it; without the marker nothing changes.
- `music-track-replace.spec.ts` — the clean run covers only that track and `includeAdopted` is true
  (fault-inject `trackIds: null` → the test fails).
- `music-torrent-scan.spec.ts` (extend) — `backfillScans` ignores a `READY` track-upload source.
- `music-acquisition.service.spec.ts` (extend) — `setYoutube` on a filed track without `force` is
  `track_replace_required` and writes nothing; with `force` creates the row and a one-track clean;
  on an unfiled track `force` changes nothing. `retry` on a track-upload row never enqueues a
  YouTube download.
- `provenance.spec.ts` — add one case for a track-upload source: `PROVIDER=upload`, `SOURCE` the
  bare file name (should already pass; it pins the kind choice).

Not owed: the resolver and entity (thin, covered by the `schema.gql` diff and the manual pass).

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit      # 0 errors
bin/npm api test                          # green, new suites included
bin/cli api npx prisma migrate status     # up to date
bin/comments api                          # clean
git diff services/api/src/schema.gql      # exactly the spec delta
```
