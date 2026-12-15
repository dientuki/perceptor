---
title: One acquisition modal per music track, with a file upload — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-15
status: Approved         # Draft | Approved | Implemented
---

# PLAN: One acquisition modal per music track, with a file upload (`plan.md`)

## Approach

Two halves, both built on what `147` (album upload), `126` (correction) and `146` (clean) already
do. Nothing new is invented on the pipeline side: an uploaded track file enters exactly where a
matched torrent file enters today, as a `READY` `MusicTrackDownload` row with a `relativePath`, and
from there `127`'s conversion, `128`'s filing and `136`'s provenance run unchanged.

**The track upload session is a `LOCAL_FOLDER` `MediaSource` with a new nullable
`MediaSource.musicTrackId`.** The spec's data-model table suggested `LOCAL_FILE`; this plan picks
`LOCAL_FOLDER` instead (spec table amended in the same commit) because every downstream reader of a
music upload already keys on it: `provenance.ts` (`PROVIDER=upload`, `SOURCE` = path inside the
upload), `music-download.projection.ts` (the `UPLOAD` source icon), and
`music-torrent-cleanup.service.ts` (folder removal for a torrent-less source). `LOCAL_FILE` would
have needed a new branch in each, which is the "second way" this repo tries not to grow.
`musicTrackId` is what tells a track session from `147`'s album session; every reader that means
"album session" must add `musicTrackId: null`.

- **Open** (`startMusicTrackUpload`): new `MusicTrackUploadService` in `music-acquisition/`, beside
  `MusicUploadService`. Refusals in the spec's order, then inside one transaction under
  `lockAlbum`: supersede (delete) a still-`PENDING` session of the same track, create the new
  session folder under `path_downloads/imports/<uuid>` (same as `147`), and mint the tus ticket with
  the existing `UploadTicketsService.mint({ mediaSourceId })`.
- **Close** (no mutation; REQ-12): `uploads.service.ts`'s music branch already moves the finished
  file into the session folder. For a track session it then calls `MusicTrackUploadService.close`,
  which flips the source `PENDING → READY` (guarded `updateMany`, so a second file answers
  `session_not_open`), discards the track's live rows exactly as `setYoutube` does, creates one
  `READY` row with `readyRowData`'s shape (lifted out of `music-torrent.service.ts` into a shared
  helper so both use one spelling), and either enqueues the conversion or, when `force` was
  accepted, opens a one-track clean first.
- **Replace** (REQ-9): one helper, `MusicTrackReplace`, used by both the upload close and
  `setYoutube(force)`. It is `MusicReplaceService.replace` narrowed to one track:
  `createCleanRun(tx, { trackIds: [trackId], replaceSourceId, includeAdopted: true, … })` in the
  same transaction that creates the new row, clean items enqueued after commit. `146`'s clean
  already holds filing until the run settles (`afterRun` → `enqueuePendingForAlbum`) and already
  withdraws the replacement row when an item fails (`withdrawReplaceRow`), which is exactly REQ-9's
  "the new file is filed only after the clean succeeded". The `force` flag for an upload travels
  from `startMusicTrackUpload` to `close` on the session row (a new nullable column is avoided: the
  signed ticket's existing `force` + `isReplaceAuthorised` marker, as `027` does for film uploads).
- **`web`**: one `TrackAcquireModal` replaces `TrackCorrectionModal` and `AcquireTrackButton`'s
  direct call. Its upload section is a single-file tus upload following `importFileModal.tsx`'s
  single-file pattern; the replacement warning reuses `ReplaceMusicSourceModal`.

Alternative rejected: reusing `147`'s album session with a track hint. Closing an album session runs
`MusicReplaceService.replace`, which unwinds every other source of the album and cleans every
track: the opposite of REQ-8.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | owns the migration, the new mutation, the `force` argument and both new keys |
| 2 | `web` | consumes all of the above; nothing to render or call before it exists |

`web` can start once `api`'s `schema.gql` shows the delta (the contract is frozen by this plan's
approval, so `web` may code against `spec.md` in parallel and verify against the real schema at
the end). No step for `worker` or `music`: both stay untouched, and a task that finds it needs
either is a stop-and-report (spec NFR-3).

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **No `finishMusicTrackUpload` mutation.** `147` has one; this feature closes the session when its
  one file lands (REQ-12). Adding a finish mutation reintroduces the "abandoned session blocks the
  album" bug REQ-12 exists to prevent.
- **`MusicTrackUploadSession` carries the ticket itself** (`token`, `expiresAt`). Do not reuse
  `createMusicAlbumUploadTicket` for it: that guard checks an *album* session, and widening it to
  track sessions changes `147`'s contract.
- **`acquireMusicTrack` gains no `force`.** It is offered only on `MISSING`/`ERROR`.
- **`setMusicTrackYoutube(force)` defaults to `false`** and keeps every current refusal; a caller
  that never sends `force` (the playlist correction, `129`) must behave exactly as today on a track
  with no library file.
- **The tus metadata stays `mediaSourceId` + `filename`.** No `trackId` key: the session row knows
  its track, and a client-supplied track id would be forgeable.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief both
services (Article VIII).

## Migrations

1. `media_source_music_track` — adds `MediaSource.musicTrackId Int?` with a relation to
   `MusicTrack` (`onDelete: Cascade`: a track that disappears in an edition switch takes its
   unfinished session with it; `151` unwinds live sources before replacing tracks anyway) and an
   index on it.
2. Backfill: none. No existing row is a one-track upload; every existing `LOCAL_FOLDER` music
   source is a `147` album session and correctly reads `musicTrackId = NULL`.

Reversibility: dropping the column is safe only with no track session open; a rollback while one
is open would make it read as an album session and its close would replace the whole album.
Rolling back means draining open track sessions first.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| An album-session reader not narrowed to `musicTrackId: null` | `startMusicAlbumUpload` finds a track session and returns it as the album's open session; `finishMusicAlbumUpload` on it replaces the **whole album**. No error anywhere. | `api` task lists every `LOCAL_FOLDER` + `PENDING` reader (`music-upload.service.ts` `start`, `openMusicSessionWhere`, `findOpenMusicSession`, `MUSIC_SCAN_KINDS` backfill) and a test per reader with a track session present (fault injection: drop the filter, the test fails). |
| Boot `backfillScans` picks up a track source | A closed track upload (`READY`, `LOCAL_FOLDER`) gets a `music-torrent-scan`, whose match marks the album's other tracks `not_in_torrent`. Silent. | Exclude `musicTrackId != null` from `MUSIC_SCAN_KINDS`' query; test it. |
| Retry on an uploaded row falls through to the YouTube path | `retry()` ends in the YouTube re-search branch for any non-torrent source: the owner's file is silently replaced by a YouTube download. | `retry()` routes a track-upload row only to `retryFiling`/`retryConversion`; anything else answers not retryable. Test. |
| Replace without clean (`force` lost between start and close) | The upload converts, filing finds the old file and **adopts** it (`128`): the track reads `COMPLETED` with the old file, the upload is deleted. No error. | The close reads `force` from the ticket's replace marker, never from the client; AC-6 checks the library file's provenance changed. |
| Clean fails after the new row exists | New row files over nothing, or stays `READY` forever. | Reuse `withdrawReplaceRow` (already discards the replacement row of a failed item); AC-12. |
| `web` sends `force` without showing the warning | A library file is deleted on a plain click. | `force: true` only from the warning's confirm handler; reviewed in the diff. |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments api
bin/comments web
git diff services/api/src/schema.gql
```

`git diff services/api/src/schema.gql` must show exactly the spec's delta: the new type, the new
mutation and `setMusicTrackYoutube`'s `force`.

Manual pass (dev stack, `music_enabled` on, `music_format` Opus, conversion on), one per AC:

1. A `MISSING` track with no candidates: one button, the modal shows link, upload, search (AC-1).
   An `ERROR` track with candidates: candidates, link, upload, search, title with the catalog
   duration (AC-2).
2. Upload an MP3 to a `MISSING` track: it reaches `COMPLETED`; `ffprobe` on the library file shows
   MP3 at the upload's bitrate; `ffprobe -show_format` lists `PERCEPTOR_PROVIDER=upload` and the
   file name as `PERCEPTOR_SOURCE` (AC-3). A FLAC files as Opus (AC-4). A clearly wrong-length file
   files anyway (AC-5).
3. On a `COMPLETED` track: upload → warning; cancel leaves the file; confirm deletes it and files
   the new one, album page shows the clean (AC-6). Pick a candidate the same way; the filed file's
   `PERCEPTOR_SOURCE` is the new watch URL (AC-7).
4. Failure paths: a `.txt` and a `.cue` (AC-8); add a torrent to the album then try an upload
   (AC-9); open an album upload in another tab then try a track upload (AC-10); upload a `.mp3`
   renamed text file (AC-11); `chmod a-w` the album folder on the host, confirm a replace, see the
   clean fail and the old file stay (AC-12, restore permissions after).
5. Start an upload, close the tab mid-way, upload again (AC-13). `/downloads` during conversion
   shows the track under its album with the upload icon (AC-14). Search without the YouTube notice
   cookie shows the notice; upload never does (AC-15). Run AC-16's `grep`.
