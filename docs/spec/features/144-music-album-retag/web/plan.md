---
title: Music Album Genre Edit and Retag — web slice
service: web
last_updated: 2026-12-12
status: Implemented         # 0.1.1 and 0.2.0 Implemented 2026-12-12
---

# PLAN: Music Album Genre Edit and Retag — `web` (`web/plan.md`)

## Scope

`web` adds one button to the album page, "Actualizar etiquetas", for an owner (`album.inLibrary`),
which opens a modal with the genre editor and the retag action, and shows the latest retag's
progress and outcome on the page. It reads `MusicAlbum.genres` (already effective, computed by
`api`), `genresEdited` and `lastRetag`, and calls `setMusicAlbumGenres` and `retagMusicAlbum`. It
does **not** compute effective genres, decide which tracks are retagged or show anything for
adopted files beyond the counter `api` returns. "Mi música"'s genre view needs no change: `api`
already returns effective genres through the same fields.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicAlbum.genresEdited`, `lastRetag`; `MusicAlbumRetag`, `MusicAlbumRetagFailure` types |
| `src/actions/music.ts` | Modified | album query selects the new fields; `setMusicAlbumGenresAction`, `retagMusicAlbumAction` |
| `src/components/music/RetagAlbumButton.tsx` | New | button + modal trigger (shape of `EditionButton.tsx`) |
| `src/components/music/RetagAlbumModal.tsx` | New | ordered genre list editor, reset, save, "Actualizar etiquetas" |
| `src/components/music/AlbumRetagStatus.tsx` | New | running progress / finished counts / failure list; refresh while running |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | mount the button in the owner column and the status block under the header |
| `messages/es.json`, `messages/en.json` | Modified | `music.retag.*` copy and the seven new `error.music.*` keys |

## Existing code to reuse

- `src/components/music/EditionButton.tsx` + `EditionModal.tsx` — button/modal shape with
  `useModal`, `Button size="sm" variant="outline"`, `className="w-full"` in the owner column.
- `src/components/ui/modal`, `src/components/ui/button/Button` — no new primitives.
- `src/components/media/SearchSubtitlesButton.tsx` — `router.refresh()` on a 4 s interval **only
  while** work is in flight (`lastRetag.status` `QUEUED`/`RUNNING`), stopped otherwise. This is the
  existing pattern for a per-title background job; do not introduce SWR or another poller.
- `src/components/settings/LibraryTagMigrationBlock.tsx` — how `123`'s counters and failure list
  (with translated `reasonKey`) are rendered; reuse its layout and wording style.
- `src/actions/music.ts` — `runMutation`, `connectionFailed`, `revalidatePath(`/music/albums/${id}`)`,
  as `setMusicAlbumEditionAction` does.
- `src/components/music/MusicGenreChips.tsx` — keep rendering `album.genres` unchanged.

## Steps

1. Types and the album query fields (`genresEdited`, `lastRetag { … failures { … } }`).
2. Actions: `setMusicAlbumGenresAction(albumId, genres | null)` and `retagMusicAlbumAction(albumId)`,
   each returning the existing `{ success } | { error }` shape and revalidating the album path.
3. `RetagAlbumModal`: starts from `album.genres` in order; add (free text, Enter or button),
   remove, move up/down; client-side hint for 1–10 names and 191 characters, but the server's
   `genres_invalid` is the authority and is shown inline. "Guardar géneros" calls the set action;
   "Volver a los géneros del catálogo" (only when `genresEdited`) sends `null`. "Actualizar etiquetas"
   saves pending genre changes first, then calls the retag action, then closes. Copy notes that the
   genres apply to every owner and that files the user brought in themselves are not touched.
4. `RetagAlbumButton` in the owner column of the album page, disabled while `lastRetag` is
   `QUEUED`/`RUNNING`.
5. `AlbumRetagStatus` under the header when `lastRetag` exists: running → `processed/total`;
   finished → retagged, skipped (adopted), missing, failed counts with the finish date in the
   user's date order (`096`), and one line per failure `disco-pista título — <reason>`.
6. i18n keys in both catalogs (Spanish copy from `../spec.md` error table, Rioplatense register).

## Contract obligations

Consumes from `../spec.md`: `MusicAlbum.genres` (effective), `genresEdited`, `lastRetag`
(`MusicAlbumRetag` with `status`, `total`, `processed`, `retagged`, `skippedAdopted`, `missing`,
`failed`, `failures { trackId discNumber position title reasonKey }`, `startedAt`, `finishedAt`),
`setMusicAlbumGenres(albumId, genres)` → `MusicAlbum`, `retagMusicAlbum(albumId)` →
`MusicAlbumRetag`. Errors and what `web` does:

- `error.music.genres_invalid` → inline in the modal, nothing saved, modal stays open;
- `error.music.retag_running`, `error.music.retag_busy` → notice in the modal/beside the button;
- `error.media.type_disabled`, `error.music.not_available` → the album page's existing handling;
- failure `reasonKey`s `retag_unwritable`, `retag_audio_changed`, `retag_failed`,
  `retag_interrupted` → translated in the outcome list; an unknown key falls back to the generic
  error text, never a raw key;
- `retag_running` may also come back from the existing acquisition buttons (download, torrent,
  magnet, checklist, edition) — they already render keyed errors; only the catalog entry is new.

## Tests

`web` has no unit test runner configured, and nothing here fails silently that the manual pass
does not show: a missing field renders nothing visible and the album page is checked in AC-1, AC-2,
AC-5–AC-9. The one silent risk, polling that never stops, is bounded by stopping on any status
other than `QUEUED`/`RUNNING` and by unmount; check it in the manual pass (network tab quiet after
the run finishes).

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments web
```

---

# 0.2.0 — hand album title (REQ-16, REQ-20, REQ-21)

## Scope

A title field in the existing "Actualizar etiquetas" dialog, its save and reset, the rename's
outcome in the existing retag status, and the torrent search prefill moving to the catalog title.
Every other place that shows an album title needs **no change**: `MusicAlbum.title` already
arrives as the effective title from `api`.

## Files

- `src/actions/music.ts` — `MUSIC_ALBUM` query (`:254`) adds `catalogTitle`, `titleEdited` and
  `lastRetag { rename { fromTitle toTitle outcome reasonKey } }`; new
  `setMusicAlbumTitleAction(albumId, title | null)` beside `setMusicAlbumGenresAction` (`:738`),
  same error envelope handling.
- `src/types/music.ts` — the album type gains `catalogTitle`, `titleEdited`; the retag type gains
  `rename`.
- `src/components/music/RetagAlbumModal.tsx` — title input above the genres.
- `src/components/music/RetagAlbumButton.tsx` — passes `title`, `catalogTitle`, `titleEdited`.
- `src/components/music/AlbumRetagStatus.tsx` — the rename line.
- `src/app/(dashboard)/music/albums/[id]/page.tsx` — props for the button (`:231`); `albumTitle`
  of `AlbumAcquisitionButtons` (`:207`) becomes `album.catalogTitle` so the torrent search is
  prefilled with the catalog title (REQ-17). `CleanAlbumButton`'s `albumTitle` (dialog copy) stays
  the effective title.
- `messages/en.json`, `messages/es.json` — `music.retag.title*` labels and the four new
  `errors.music.*` keys of the spec table (es copy verbatim from the spec).

## Existing code to reuse

- `RetagAlbumModal`'s genre editor patterns: inline `ERROR_CLASS` for a validation error, the
  `NOTICE_KEYS` notice for `retag_running`/`retag_busy` (add nothing for those), its submit flow.
- `AlbumRetagStatus`'s counters and failures list; the rename is one more line above them.
- `router.refresh()` after a save, as the genre save does.

## Steps

1. Types and the action.
2. Dialog: an input (`maxLength` 512) prefilled with `title`; under it, while `titleEdited`, the
   catalog title as a hint and a "Restaurar" button that calls the action with `null`. Saving
   sends the title only when it changed (trimmed); genres keep their own save as today. On
   `title_invalid` or `rename_target_exists` show the translated error inline and keep the dialog
   open with the typed value. On success close and refresh.
3. Status: when `lastRetag.rename` is set, show `fromTitle → toTitle` and, by `outcome`: pending
   (null) "Renombrando la carpeta…", `RENAMED`/`UNCHANGED` nothing extra (the counters follow),
   `FAILED` the translated `reasonKey`. While the rename is pending `total` is 0: show no counters
   rather than `0 de 0`.
4. Page props, prefill change.

## Contract obligations

Read only what `../spec.md` § 0.2.0 delta defines. Do not send the title to `retagMusicAlbum`;
the title save itself starts the retag. Treat the returned album's `title` as possibly still the
old one (`../plan.md` Contract Freeze): refresh and read `lastRetag`.

## Tests

`web` has no unit test runner for components; nothing owed under Article IX. Covered by
`bin/cli web npx tsc --noEmit`, `bin/npm web run lint` and the manual pass (AC-14, AC-16, AC-17,
AC-18, AC-19).

## Done when (0.2.0)

```bash
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments web
```
