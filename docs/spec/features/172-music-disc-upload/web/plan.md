---
title: Upload files for one disc of a music album — web slice
service: web
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Upload files for one disc of a music album — `web` (`web/plan.md`)

## Scope

`web` adds the import button under each `Disco N` heading of a multi-disc album, opens `147`'s
multi-file modal scoped to that disc with a disc warning, shows `Disco N` on the `/downloads` row of
a disc upload, and handles the new `error.music.disc_upload_open` everywhere `api` can raise it.

It does **not** decide anything `api` decides: which tracks a file matches, what the warning counts,
whether a disc is busy. It reads `discCounts` and the error keys. Writes stay inside `services/web/`
and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/media.ts` | Modified | `musicAlbum` target gains optional `discNumber?: number` |
| `src/types/music.ts` | Modified | `MusicAlbumDiscCounts`; `MusicAlbum.discCounts` |
| `src/actions/music.ts` | Modified | album query selects `discCounts { discNumber libraryFileCount acquisitionInFlight openUploadSessionId }` |
| `src/actions/uploads.ts` | Modified | `startMusicDiscUploadAction(albumId, discNumber, force)` |
| `src/lib/download-fields.ts` + `Download` type | Modified | select and type `discNumber` |
| `src/lib/acquisition-target.ts` | Modified | label of a disc target (the album label plus the disc) |
| `src/components/import/ImportSeasonFilesModal.tsx` | Modified | a `musicAlbum` target with `discNumber` starts through `startMusicDiscUploadAction`, titles itself with the disc, warns with the disc upload variant |
| `src/components/import/AlbumReplaceWarning.tsx` | Modified | a `discUpload` variant |
| `src/components/music/DiscUploadButton.tsx` | New | the icon button + modal for one disc |
| `src/components/music/TrackList.tsx` | Modified | renders `DiscUploadButton` beside `DiscYoutubePlaylistInput` when `multiDisc && owned` |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | passes `discCounts`, `otherOwners`, album title and artist to `TrackList` |
| `src/components/downloads/DownloadRow.tsx` | Modified | music label adds `Disco {number}` when `discNumber` is set |
| `messages/en.json`, `messages/es.json` | Modified | the strings of `../spec.md` and `error.music.disc_upload_open` |

## Existing code to reuse

- `components/import/ImportSeasonFilesModal.tsx` (`068`/`147`) — the multi-file tus modal, its
  per-file progress, the `.cue`/audio extension filter, `finishMusicAlbumUploadAction` and
  `createMusicAlbumUploadTicketAction`. The disc upload is this modal with the disc carried on the
  target; no second modal.
- `components/shows/SeasonAcquisitionButtons.tsx` — where `147`'s import icon and tooltip come from;
  `DiscUploadButton` uses the same import button (only that one) so the icon and tooltip match.
- `components/import/AlbumReplaceWarning.tsx` — already has `acquisition`/`switch`/`disc` variants;
  add `discUpload`, since the existing `disc` copy speaks of a playlist.
- `lib/graphql-error.ts`'s `translateErrorKey` — how `DiscYoutubePlaylistInput` and
  `TrackAcquireModal` already show a keyed refusal inline; `disc_upload_open` needs only its catalog
  entry there.
- `components/music/DiscYoutubePlaylistInput.tsx` — layout neighbour under the disc heading.

## Steps

1. Types and queries: `discCounts` on the album query and type; `discNumber` on `Download`
   (`download-fields.ts`) and on `MusicAlbumUploadSession`; `startMusicDiscUploadAction` returning the
   discriminated `{ error } | { success, mediaSourceId }` shape the other upload actions use.
2. Target: `musicAlbum` gains `discNumber?`. `isAcquisitionTargetCompleted` keeps reading
   `libraryFileCount`/`acquisitionInFlight` (the caller fills them from the disc's `discCounts`
   entry); `buildAcquisitionTargetLabel` appends the disc.
3. Modal: in `ImportSeasonFilesModal`, a `musicAlbum` target with `discNumber` calls
   `startMusicDiscUploadAction`; title `Subir archivos al disco {number}`; the warning uses
   `AlbumReplaceWarning` with `variant="discUpload"`. `album_replace_required` opens the warning and
   accept resends with `force: true` (existing flow). Every other key, `disc_upload_open` included,
   shows inline and keeps the modal open; a refused close keeps the session.
4. `DiscUploadButton`: the import icon button, `useModal`, and the modal with a target built from the
   disc's `discCounts` entry plus `otherOwners`.
5. `TrackList`: render `DiscUploadButton` next to `DiscYoutubePlaylistInput` only when the album has
   more than one disc and the viewer owns it (REQ-1); a one-disc album renders none.
6. `/downloads`: `DownloadRow`'s music label becomes `{artist} — {album} · Disco {number}` when
   `discNumber` is non-null.
7. Strings: `es` copy verbatim from `../spec.md` (tooltip reuses `147`'s; title; `discUploadWarning`
   with `{files}` plural and the "No se puede deshacer." sentence; `/downloads` disc label; the
   `disc_upload_open` error with `{disc}`) and the `en` equivalents.

## Contract obligations

Consumed, from `../spec.md` § GraphQL Contract Delta: `startMusicDiscUpload(albumId, discNumber,
force)`, `MusicAlbumUploadSession.discNumber`, `MusicAlbum.discCounts` (`discNumber`,
`libraryFileCount`, `acquisitionInFlight`, `openUploadSessionId`), `Download.discNumber`, and the
unchanged `finishMusicAlbumUpload`/`createMusicAlbumUploadTicket`.

Every error in the table has a reaction:

- `album_replace_required` → the disc warning, accept resends with `force: true`.
- `disc_upload_open` → inline in the disc upload modal, under the disc playlist input, and in
  `TrackAcquireModal` (all three only need the catalog entry, they already render keyed errors).
- `type_disabled`, `not_available`, `album_disc_not_found`, `album_torrent_active`,
  `album_upload_open`, `retag_running`, `clean_running`, the edition/rename keys → inline, modal open.
- `upload_not_audio` → refused before tus, as `147`; tus `415` shown the same way.
- `error.upload.*` (ticket expired, wrong source, not open), `session_empty` → inline, session kept.
- A clean's failure → already shown on the album page through `lastClean`; nothing new.

The delta is read-only; if it is wrong, stop and report.

## Tests

Nothing in this slice fails silently in the Article IX sense: a wrong mutation, a missing field or a
missing catalog entry surfaces as a visible error or untranslated key in the manual pass, and the
disc-vs-album decision is `api`'s and tested there. No new test file is owed. The type check covers
the target union and the new fields.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments web
```

All green, and the manual pass in `../plan.md` § Verification reaches AC-1, AC-7, AC-8 and the
`/downloads` label of AC-2 from the UI. Never run `bin/npm web run build` while the dev stack is up.
