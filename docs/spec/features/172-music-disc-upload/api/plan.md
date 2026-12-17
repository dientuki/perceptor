---
title: Upload files for one disc of a music album — api slice
service: api
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Upload files for one disc of a music album — `api` (`api/plan.md`)

## Scope

`api` adds the disc upload session, narrows `147`'s replace to a disc, scans a disc source as one
disc, and makes three existing gates disc-aware (REQ-9, REQ-10, REQ-16). It owns the migration, the
new mutation, the new `MusicAlbum.discCounts`/`MusicAlbumUploadSession.discNumber`/`Download.discNumber`
fields and the new error key.

It does **not** touch the `worker` (the scan is `music-torrent-scan`, the clean is `music-clean`,
both unchanged), `music`, or the tus transport beyond what `147` already accepts for a
`mediaSourceId` session. Writes stay inside `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MediaSource.musicDiscNumber Int?` |
| `prisma/migrations/<ts>_media_source_music_disc_number/` | New | the column |
| `src/music-acquisition/music-upload.service.ts` | Modified | `start(albumId, discNumber \| null, force, userId)`; `finish` branches on the session's disc |
| `src/music-acquisition/music-upload.resolver.ts` | Modified | `startMusicDiscUpload`; `discCounts` field resolver on `MusicAlbum` |
| `src/music-acquisition/entities/music-album-upload-session.entity.ts` | Modified | `discNumber: Int` nullable |
| `src/music-acquisition/entities/music-album-disc-counts.entity.ts` | New | `MusicAlbumDiscCounts` |
| `src/music-acquisition/music-replace.service.ts` | Modified | `ReplaceInput.trackIds?`; `counts` reports an open disc session as in flight |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `activeSource` / `assertNoOpenAlbumUpload` exclude disc sources; new `assertDiscFree`; `isCleaning`/`assertNotCleaning` take an optional disc; `acquire` skips tracks of a busy disc; `acquireTrack`/`setYoutube` gated by the track's disc |
| `src/music-acquisition/clean-run.ts` | Modified | `hasOpenClean(client, albumId, discNumber?)` |
| `src/music-acquisition/music-track-upload.service.ts` | Modified | `start`/`close` gated by the track's disc (`assertDiscFree`, disc-scoped clean gate) |
| `src/music-acquisition/music-torrent.service.ts` | Modified | `scanned` passes `discCount: 1` for a disc source |
| `src/music-acquisition/music-download.projection.ts` | Modified | `discNumber` from `musicDiscNumber` |
| `src/downloads/entities/download.entity.ts` | Modified | `discNumber: Int` nullable |
| `src/music-playlists/music-album-disc-playlist.service.ts` | Modified | `set` and `assertGates` use `assertDiscFree` and the disc-scoped clean gate |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_DISC_UPLOAD_OPEN` = `error.music.disc_upload_open`, `{disc}` |

## Existing code to reuse

- `music-upload.service.ts` (`147`) — the session, its folder under `imports/<uuid>`, the
  `PENDING`→`READY` flip, the empty-session refusal, the scan enqueue. Extend, do not copy.
- `music-replace.service.ts` (`147`) — `counts`/`assertAccepted` already accept `trackIds`;
  `replace` gets the same parameter.
- `MusicAcquisitionService.discardLiveRows` + `stopSuperseded` — the per-track unwind `161`'s
  `replaceDisc` uses; the disc branch of `replace` uses exactly this pair instead of `unwind(others)`.
- `clean-run.ts`'s `createCleanRun` with `trackIds`, `replaceSourceId` and `includeAdopted: true` —
  the clean of `147` REQ-8/REQ-9; filing waits on `replaceSourceId` as it does for `147`.
- `music-source-activity.ts`'s `ACTIVE_ROW_WHERE` — the one definition of "row in flight" for
  `assertDiscFree`.
- `MusicTorrentService.scanned` / `torrent-match.ts`'s `matchFiles` — unchanged matcher; only the
  `discCount` option differs for a disc source.
- `music-download.projection.ts` — the music `/downloads` row; a disc source is one more album row.
- `uploads/session.service.ts`'s `findOpenMusicSession` and `uploads.service.ts` — already accept any
  open album session by `mediaSourceId`; verify they filter `musicTrackId: null` only, so a disc
  session passes.
- `testing/music-prisma.fake.ts` and `testing/music-harness.ts` — every new test runs on these.

## Steps

1. **Migration.** Add `musicDiscNumber Int?` to `MediaSource`; generate
   `media_source_music_disc_number`; `bin/npm api run prisma:generate`.
2. **Error key.** `MUSIC_DISC_UPLOAD_OPEN` with English text
   `Disc {disc} has an upload in progress. Finish or cancel it before changing it.`
3. **Clean gate (REQ-16).** `hasOpenClean(client, albumId, discNumber?)`: without a disc, unchanged.
   With one, an open run counts when `removeAfter || switchAfter`, or its `replaceSource` has both
   `musicDiscNumber` and `musicTrackId` null, or it has an item whose track's `discNumber` equals
   the disc. Thread an optional disc through `isCleaning`/`assertNotCleaning`.
4. **Source gates (REQ-9, REQ-10).** In `activeSource`, exclude `musicDiscNumber: { not: null }` in
   both modes. In `assertNoOpenAlbumUpload`, add `musicDiscNumber: null`. Add
   `assertDiscFree(client, albumId, discNumber)`: refuse `disc_upload_open {disc}` when an open disc
   session of that disc exists, or a disc source of that disc has a row matching `ACTIVE_ROW_WHERE`.
5. **Session (REQ-1–4, REQ-10, REQ-11, REQ-12).** `MusicUploadService.start` takes `discNumber`:
   for a disc, `album_disc_not_found` when the album has no track on it, then
   `assertNoActiveTorrent`, `assertNoOpenAlbumUpload`, `assertNotRetagging`, the disc-scoped clean
   gate, `replacer.assertAccepted(albumId, force, discTrackIds)`; the open-session lookup filters
   `musicDiscNumber` (= disc, or null for the album session) so the two never return each other;
   the create writes `musicDiscNumber`. Resolver `startMusicDiscUpload` calls it; the existing
   `startMusicAlbumUpload` passes null. The session entity returns `discNumber`.
6. **Close (REQ-5, REQ-11, REQ-12).** `finish` reads `musicDiscNumber`. For a disc session it runs
   the step-5 gates again (refusal rolls `READY` back to `PENDING`, as today) and calls
   `replacer.replace({ …, trackIds: discTrackIds })`.
7. **Replace by disc (REQ-5).** In `replace`, when `trackIds` is given: under the album lock,
   `discardLiveRows(tx, trackIds)` instead of `unwind(others)`, rows on the new source for those
   tracks only, `createCleanRun({ trackIds, replaceSourceId: newSourceId, includeAdopted: true })`;
   after the transaction `stopSuperseded(superseded)`. Without `trackIds` behaviour is unchanged,
   except that `others` already includes open disc sessions — confirm `unwind` deletes a `PENDING`
   `LOCAL_FOLDER` source's folder and row; if it does not, delete it with
   `MusicFilesService.deleteFolder` there (REQ-11, AC-13). `counts` without `trackIds` also sets
   `inFlight` when an open disc session exists.
8. **Scan (REQ-6).** In `scanned`, when `source.musicDiscNumber !== null` pass `discCount: 1`.
   Candidates are already restricted to tracks with a row on the source.
9. **Disc-scoped callers (REQ-10, REQ-16).** Each passes the disc to the clean gate and calls
   `assertDiscFree`:
   - `MusicAlbumDiscPlaylistService.set` and `assertGates` (the report-time re-check);
   - `MusicTrackUploadService.start`/`close`, `MusicAcquisitionService.setYoutube` and
     `acquireTrack`, by the track's `discNumber`.
   `acquire` with `trackIds === null` (album Descargar, the `155` sweep) keeps the album-wide clean
   gate and leaves out tracks of a disc that `assertDiscFree` would refuse, instead of refusing.
10. **Projection and counts.** `Download.discNumber` from `musicDiscNumber`. `MusicAlbum.discCounts`
    (owners only, `[]` otherwise, like `libraryFileCount`): per disc ascending, `counts(albumId,
    discTrackIds)` plus the open disc session's id.
11. **Schema check.** Boot `api` in dev and diff `src/schema.gql` against the spec's SDL.

## Contract obligations

Exactly the SDL and error table of `../spec.md` § GraphQL Contract Delta: `startMusicDiscUpload`,
`MusicAlbumUploadSession.discNumber`, `MusicAlbumDiscCounts`, `MusicAlbum.discCounts`,
`Download.discNumber`, and `error.music.disc_upload_open` with `params.disc`. `clean_running`,
`album_replace_required`, `album_disc_not_found`, `album_torrent_active`, `album_upload_open`,
`upload_not_audio` and the `error.upload.*` keys keep their shapes. `finishMusicAlbumUpload` and
`createMusicAlbumUploadTicket` keep their signatures and accept a disc session.

## Tests

Each new file opens with the sentence naming the silent failure (Article IX). All on
`testing/music-prisma.fake.ts`, fault-injected: each case is checked to fail with its rule removed.

- `music-disc-upload.service.spec.ts` (new) — closing a disc 2 session on a two-disc album leaves
  disc 1's live rows, files and statuses untouched and creates clean items for disc 2 only; a
  refused open or close (retag, clean touching the disc, torrent, album session) changes nothing;
  opening twice returns the same id; a disc session and the album session never return each other;
  a whole-album replace over an open disc session counts it as in flight and removes it.
- `clean-run.spec.ts` (extend) — `hasOpenClean` with a disc: an item on another disc only → false;
  an item on this disc, `removeAfter`, `switchAfter`, an album-scoped `replaceSource` → true each.
- `music-acquisition.service.spec.ts` (extend) — with a disc 2 source active, disc 1's
  `acquireTrack` succeeds and disc 2's is refused `disc_upload_open`; album Descargar skips disc 2's
  tracks.
- `music-upload-scan.spec.ts` (extend) — untagged `01..12` files on a disc 2 source of a two-disc
  album match all 12 disc 2 tracks and none of disc 1.
- Disc playlist (extend the existing disc playlist spec beside `music-album-disc-playlist.service.ts`)
  — a disc 1 read reported while disc 2's replace clean is `RUNNING` is applied; with a whole-album
  clean open it fails `clean_running`.

Not owed: the resolver wiring and the entity fields (a mismatch is a loud GraphQL error, and the
schema diff in step 11 covers it); the error message text.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/comments api
bin/cli api npx prisma migrate status
```

All green, `migrate status` reports the new migration applied, and `src/schema.gql` matches the
spec's SDL.
