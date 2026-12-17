---
title: Upload files for one disc of a music album — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Upload files for one disc of a music album (`plan.md`)

## Approach

A disc upload is `147`'s album upload session with one more column: a `LOCAL_FOLDER` `PENDING`
`MediaSource` with `musicAlbumId` set, `musicTrackId` null and the new `musicDiscNumber` set. Every
piece of `147` is reused and narrowed to the disc's track ids rather than copied:

- **Session.** `MusicUploadService.start` (`services/api/src/music-acquisition/music-upload.service.ts`)
  gains a disc argument; `startMusicDiscUpload` is a second resolver entry into it. Closing stays
  `finishMusicAlbumUpload` and the ticket stays `createMusicAlbumUploadTicket`; both read the
  session's `musicDiscNumber` and branch, so `web` and tus need nothing new.
- **Replace.** `MusicReplaceService.replace` (`music-replace.service.ts`) gains an optional
  `trackIds`. With it, it unwinds only the disc's live rows through
  `MusicAcquisitionService.discardLiveRows` + `stopSuperseded` (the exact pair `161`'s
  `replaceDisc` uses) instead of unwinding every other source of the album, creates rows on the new
  source for those tracks only, and calls `createCleanRun` with those ids (it already takes
  `trackIds`). `counts`/`assertAccepted` already take `trackIds`. No second replace implementation.
- **Scan.** Unchanged job and matcher. `MusicTorrentService.scanned` already matches only the tracks
  holding a row on the source; for a disc source it passes `discCount: 1` instead of the album's
  disc count, because `torrent-match.ts`'s multi-disc mode reads `01 Title.flac` as "track 1, disc
  unknown" and would leave the disc's files to the weaker fallback (see Risks).
- **Filing after clean, failed items, manual assign, `/downloads`, provenance.** All reached
  unchanged through `replaceSourceId` on the clean run (`147` REQ-8/REQ-9), the source's rows
  (`165`'s `assignableFiles` offers only tracks with a `not_in_torrent` row on that source) and the
  existing music projection, which gains `discNumber`.
- **Disc-scoped gates (REQ-9, REQ-10, REQ-16).** Three predicates in `music-acquisition.service.ts`
  change scope instead of new gates being added beside them:
  1. `activeSource`/`hasActiveTorrent` ignore disc sources (`musicDiscNumber: { not: null }`), as
     they already ignore `170`'s track sources; `assertNoOpenAlbumUpload` ignores open disc sessions.
  2. A new `assertDiscFree(client, albumId, discNumber)` refuses `error.music.disc_upload_open` when
     the disc has an open disc session or a disc source with an active row (`ACTIVE_ROW_WHERE`).
  3. `hasOpenClean` (`clean-run.ts`) gains an optional disc: a clean then counts only when it
     *touches* the disc — an item on a track of that disc, or `removeAfter`, or `switchAfter`, or a
     `replaceSource` that is album-scoped (`musicDiscNumber` and `musicTrackId` both null). Derived
     from existing columns: no migration on `MusicAlbumClean`.
  Each disc-scoped caller passes its disc; every other caller keeps the album-wide answer.

The alternative of a new `MediaSource.kind` for disc uploads was rejected: `LOCAL_FOLDER` is what the
`UPLOAD` icon, provenance (`PROVIDER=upload`) and folder cleanup key on, as `170` already found for
track uploads.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | Constitution Article XII exception 5's **Check** lists the entry points that may create clean items; `startMusicDiscUpload` is a new one (see Risks). A PATCH amendment through `/constitution` names it before the code exists. |
| 1 | `api` | Owns the migration, the schema fields, the gates and the error key `web` reads. |
| 2 | `web` | Renders `discCounts`, `Download.discNumber` and calls `startMusicDiscUpload`; cannot be exercised before the schema has them. |

Step 2 may start in parallel with step 1 once this plan is approved: the contract is frozen, and
`web` touches no `api` file. It cannot be verified before step 1 lands.

## Contract Freeze

The `## GraphQL Contract Delta` of `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **No `finishMusicDiscUpload`/`createMusicDiscUploadTicket`.** Closing and the ticket stay the
  `147` mutations keyed by `mediaSourceId`; the session says which disc it is. Adding twins would be
  two ways to close one kind of session.
- **`error.music.disc_upload_open` carries `{ disc }`** and is also raised by the disc playlist paste,
  its read report, the `170` track actions and `acquireMusicTrack`. `web` must handle it in each of
  those places, not only in the new modal.
- **`clean_running` keeps its key and copy.** REQ-16 changes *when* it is raised, never its shape.
- **`MusicAlbum.libraryFileCount`/`acquisitionInFlight` keep meaning the whole album.** The per-disc
  figures live only in `discCounts`.

If the contract must change mid-flight: stop, amend `spec.md`, re-approve and re-brief both services.

## Migrations

1. `media_source_music_disc_number` — adds `MediaSource.musicDiscNumber Int?` (no default, no index
   beyond what Prisma adds; the column is only read together with `musicAlbumId`).
2. Backfill: none. No existing row is a disc upload, and null means "not a disc source" everywhere.

Reversibility: dropping the column turns any disc session left in the database into a `147` album
session. Roll back only with no disc session open or in flight (`SELECT COUNT(*) FROM media_sources
WHERE musicDiscNumber IS NOT NULL`).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Closing a disc session runs `147`'s album-wide unwind | Every other disc's downloads are cancelled and every library file of the album deleted, with a success answer | `replace` takes `trackIds`; an Article IX test closes a disc 2 session on a two-disc fake and asserts disc 1's rows, files and clean items are untouched |
| Scan in multi-disc mode | `01 Title.flac` under a disc 2 upload is read as "disc unknown", ambiguous across nothing yet scored weaker; tracks land `not_in_torrent` and the files sit unmatched, no error | `scanned` passes `discCount: 1` for a disc source; a test with untagged `01..12` files on a two-disc album asserts 12 matches |
| A disc source still counts as "album torrent active" | Every YouTube action on the other disc answers `album_torrent_active` while the upload converts; looks like a correct refusal | `activeSource` excludes disc sources; test asserts a disc 1 `acquireMusicTrack` succeeds with a disc 2 source active |
| REQ-16 too loose | A disc playlist written while that disc's own files are being cleaned: the new filing adopts or races the old file, a library file is lost with no error | `hasOpenClean(…, disc)` keeps album-scoped, `removeAfter` and `switchAfter` cleans blocking every disc; tests for each of those three plus "item on this disc" |
| REQ-16 too strict (today's behaviour) | AC-15 fails: the disc 1 read is reported while disc 2 is cleaned and fails `clean_running` | Test of `assertGates` with a disc 2 clean open passes for disc 1 |
| `147` album session and disc session confused | `finishMusicAlbumUpload` on a disc session runs the whole-album replace, or `MusicUploadService.start` returns a disc session as the album's | Every album-session reader filters `musicDiscNumber: null` (`openMusicSessionWhere`'s callers, `start`'s open-session lookup, `assertNoOpenAlbumUpload`); test opens a disc 2 session then the album session and asserts two different ids |
| Constitution Check drift | Article XII exception 5's Check enumerates the clean-creating entry points; a new one not named there makes the mechanical check false. `161`/`170` already added unnamed ones | Step 0: PATCH amendment naming `startMusicDiscUpload` (and, while there, `161`'s disc paste and `170`'s track actions). Implementation does not wait on the wording but `/implement` must not close without it |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments api
bin/comments web
bin/cli api npx prisma migrate status
```

Manual pass on a two-disc album the dev library may write to (`Music-dev`), covering the spec's
acceptance criteria:

1. AC-1: two-disc album shows an import button under each `Disco N`; a one-disc album shows none.
2. AC-2, AC-4, AC-5: upload `01..12` FLAC under `Disco 2` (and separately a FLAC image + `.cue`);
   close; watch `/downloads` show `Disco 2`, every track `COMPLETED`, disc 1 untouched. Leave one
   bogus file to see it unmatched and the manual assign offering disc 2 tracks only.
3. AC-3, AC-11: repeat on a `COMPLETED` disc 2 with one file replaced by a symlink on the host.
4. AC-6, AC-7, AC-14: with a disc 2 session open, Descargar on a disc 1 track and paste under
   `Disco 1` (accepted), paste under `Disco 2` (refused), open disc 2 from a second tab (same id).
5. AC-9, AC-10, AC-16: run "Actualizar etiquetas", attach a magnet, start a whole-album "Limpiar",
   and check each refusal copy.
6. AC-12, AC-13: delete an open session from `/downloads`; add a magnet over an open disc session.
7. AC-15: paste a playlist under `Disco 1`, close a disc 2 upload before the read reports; check
   `api` logs that disc 1's read was applied with disc 2's clean still `RUNNING`.
8. AC-8: pick a `.jpg`.
