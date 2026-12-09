---
title: Music Album Replace — web slice
service: web
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Album Replace — `web` (`web/plan.md`)

## Scope

`web` replaces the album page's single "Buscar torrent" button with an episode's three buttons
(search, import files, magnet) and their three modals. It shows the replacement warning (REQ-7)
before anything is sent, drives the multi-file upload for an album, and shows `UPLOAD` as a track
source.

It does **not**:

- decide what is replaced or in what order (`api` does);
- change the artist page's torrent search: `SearchMusicTorrentModal`'s artist target keeps its
  checklist, its magnet form and its `albums_source_busy` handling exactly;
- change the YouTube buttons, `CleanAlbumButton` or `RemoveMusicButton`.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | `SearchMusicTorrentButton` replaced by `AlbumAcquisitionButtons` |
| `src/components/music/AlbumAcquisitionButtons.tsx` | New | Client wrapper: `SeasonAcquisitionButtons` + the three modals for the album |
| `src/components/music/SearchMusicTorrentButton.tsx` | Removed | Its only caller is the album page |
| `src/components/music/SearchMusicTorrentModal.tsx` | Modified | Album target: no magnet form; `album_replace_required` and the warning instead of `album_source_busy` |
| `src/components/import/importMagnetModal.tsx` | Modified | A `musicAlbum` target calling `addMagnetToMusicAlbumAction` |
| `src/components/import/ImportSeasonFilesModal.tsx` | Modified | Generalized to a session target, season or music album |
| `src/components/import/AlbumReplaceWarning.tsx` | New | The album's warning text: file count, in-flight, other owners, cannot be undone |
| `src/types/media.ts`, `src/lib/acquisition-target.ts` | Modified | `AcquisitionTarget` gains `musicAlbum`; completed/label helpers handle it |
| `src/actions/uploads.ts` | Modified | `startMusicAlbumUploadAction`, `createMusicAlbumUploadTicketAction`, `finishMusicAlbumUploadAction` |
| `src/actions/music.ts` | Modified | The album query reads `libraryFileCount`, `acquisitionInFlight` |
| `src/components/music/TrackSourceIcon.tsx` | Modified | An `UPLOAD` icon and label |
| `messages/en.json`, `messages/es.json` | Modified | The warning, the two new error keys, the `UPLOAD` source label, the files modal's music copy |
| `services/web/CLAUDE.md` | Modified | A `147` section |

## Existing code to reuse

- `components/shows/SeasonAcquisitionButtons.tsx`: the three buttons with the episode's icons,
  order and titles. Use it as is; do not copy it under `music/`.
- `components/import/importMagnetModal.tsx`: the episode's magnet modal, with the
  `needsConfirm`/`force` retry flow and `error.magnet.*` handling.
- `components/import/ImportSeasonFilesModal.tsx`: the tus engine (chunking, retries, concurrency
  4, pause/resume, halting keys, delete on cancel via `deleteDownloadAction`). Parameterize it
  rather than forking it.
- `components/import/ReplaceWarning.tsx`: the visual style that `AlbumReplaceWarning` copies; same
  classes, different message.
- `components/music/SearchMusicTorrentModal.tsx`: the music results table, ranking columns and
  "best candidates" toggle stay; only its album-target branches change.
- `album.otherOwners`, already read by `EditionButton`/`CleanAlbumButton`.
- `actions/music-torrents.ts`: `addTorrentToMusicAlbumAction` and `addMagnetToMusicAlbumAction`,
  already taking `force`.

## Steps

1. **Types and actions.**
   - Add `{ kind: "musicAlbum"; albumId; albumTitle; artistName; libraryFileCount;
     acquisitionInFlight; otherOwners }` to `AcquisitionTarget`.
   - `isAcquisitionTargetCompleted` → `libraryFileCount > 0 || acquisitionInFlight`.
   - The label is `<Artist> — <Album>`.
   - Add the three upload actions, mirroring the season ones.
   - Add `libraryFileCount` and `acquisitionInFlight` to the album query.
2. **`AlbumReplaceWarning`.** It renders `music.replace.warning`, with `files`, an in-flight
   sentence when `acquisitionInFlight`, an other-owners sentence when `otherOwners > 0`, and "no se
   puede deshacer".
3. **Magnet modal.**
   - The `musicAlbum` branch calls `addMagnetToMusicAlbumAction(albumId, magnet, force)`.
   - It shows `AlbumReplaceWarning` instead of `ReplaceWarning` for this kind.
   - `error.music.album_replace_required` sets `needsConfirm` (the same path as the
     `already_completed` keys).
4. **Files modal.**
   - Generalize the target to `season | musicAlbum`.
   - Pick the start, ticket and finish actions by kind.
   - The music kind:
     - sets `accept` to exactly the extensions `api` accepts, `AUDIO_EXTENSIONS` in
       `services/api/src/music-acquisition/torrent-files.ts`: `.flac .mp3 .m4a .ogg .opus .wav
       .ape .wv .aiff .alac` plus `.cue`; `web` cannot import it, so keep one constant beside the
       modal with a `// Spec 147, REQ-4` locator;
     - refuses any other picked file client-side with `error.music.upload_not_audio` before
       starting tus;
     - uses `AlbumReplaceWarning`;
     - treats `album_replace_required` as the confirm step.
   - `clean_running`/`retag_running` on finish keep the session open and show the message, as a
     non-halting error.
   - The season path must behave exactly as today.
5. **Search modal, album target only.**
   - Remove the magnet form.
   - Replace the `SOURCE_BUSY_KEY` handling with `album_replace_required`: show
     `AlbumReplaceWarning` and retry with `force: true`.
   - When `libraryFileCount > 0 || acquisitionInFlight`, show the warning before the first add, as
     the episode modal does.
   - The artist target is untouched; add a check by reading the diff.
6. **`AlbumAcquisitionButtons`.** It holds the three `useModal` states and passes the
   `musicAlbum` target to all three modals. Place it where `SearchMusicTorrentButton` was, full
   width in that column (`flex justify-stretch` so the three buttons share it). Delete
   `SearchMusicTorrentButton.tsx`.
7. **`TrackSourceIcon`.** Add an `UPLOAD` case with a `lucide-react` upload icon and label
   `t("UPLOAD")`.
8. **Messages.**
   - `es` copy, from the spec's table:
     - `error.music.album_replace_required`: `Este álbum ya tiene {files} archivos en la
       biblioteca. Si seguís, se borran y se cancela lo que esté en curso.`
     - `error.music.upload_not_audio`: `Solo se aceptan archivos de audio y .cue.`
   - Add the warning strings (Rioplatense register) and the `UPLOAD` label.
   - `en` equivalents.
   - Check that `/downloads` labels a music `LOCAL_FOLDER` source sensibly, like a season upload
     row, and add the label if it falls through to a raw kind.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta (0.2.0), read-only:

- `MusicAlbum.libraryFileCount: Int!`, `acquisitionInFlight: Boolean!`;
- `startMusicAlbumUpload(albumId, force)` → `{ mediaSourceId, albumId }`;
- `createMusicAlbumUploadTicket(mediaSourceId)` → `UploadTicket`;
- `finishMusicAlbumUpload(mediaSourceId)` → `MusicAlbum`;
- the tus metadata key `mediaSourceId`, as the season upload sends it;
- `MusicTrack.source` ∈ `YOUTUBE | TORRENT | UPLOAD | null`.

Every error and what `web` does with it:

| Key | Where | `web` does |
| :-- | :-- | :-- |
| `error.music.album_replace_required` | album magnet, album torrent add, `startMusicAlbumUpload` | Show `AlbumReplaceWarning`; accept repeats the call with `force: true` |
| `error.music.clean_running`, `error.music.retag_running` | all four calls | Inline message, modal stays open; on finish the session stays open |
| `error.music.upload_not_audio` | tus 415, and client-side pre-check | Inline per-file error; file not uploaded |
| `error.upload.session_not_found`/`session_not_open`/`session_closed`/`ticket_wrong_source`/`target_ambiguous` | tus, finish | Existing halting handling of the season modal |
| `error.upload.session_empty` | finish | Existing season handling |
| `error.media.type_disabled`, `error.music.not_available` | all | Inline message |
| `error.magnet.*`, `torrent_client_unauthorized`, `torrent_client_rejected` | magnet, torrent add | Existing inline handling |
| `error.music.albums_source_busy` | artist target only | Unchanged |

## Tests

`web` has no unit test runner (`services/web/package.json` declares none). Article IX's silent
failure here is the season upload regressing while the modal is generalized. It is covered by the
manual pass in `../plan.md`, plus one season upload of two files after the change.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All green, and the manual pass in `../plan.md` steps 1–11 reaches every acceptance criterion. Do
not run `bin/npm web run build` while the dev stack is up.
