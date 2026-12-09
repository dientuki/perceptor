---
title: Music Library Clean — web slice
service: web
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music Library Clean — `web` (`web/plan.md`)

## Scope

`web` adds the "Limpiar" action to the album page for an owner (`album.inLibrary`), shows the
latest clean's progress and outcome, and adds the "Borrar también los archivos de la biblioteca"
checkbox to the album's Remove dialog.

It reads `MusicAlbum.cleanableTrackCount`, `MusicAlbum.lastClean`, `MusicAlbum.otherOwners`
(existing) and `MusicTrack.cleanable`, and calls `cleanMusicAlbum`.

It does **not** decide which tracks are deletable beyond showing `cleanable`, and it never computes
a track's status afterwards: `api` returns it. It does not call `removeMusicAlbum` when the checkbox
is checked; `api` removes the album when the clean succeeds.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicTrack.cleanable`; `MusicAlbum.cleanableTrackCount`, `lastClean`; `MusicAlbumClean`, `MusicAlbumCleanFailure` |
| `src/actions/music.ts` | Modified | album query selects the new fields; `cleanMusicAlbumAction(albumId, trackIds \| null, removeAfter)` |
| `src/components/music/CleanAlbumButton.tsx` | New | button + modal trigger, shape of `RetagAlbumButton.tsx` |
| `src/components/music/CleanAlbumModal.tsx` | New | the track picker and confirmation |
| `src/components/music/AlbumCleanStatus.tsx` | New | progress / outcome / failures, shape of `AlbumRetagStatus.tsx` |
| `src/components/music/RemoveMusicButton.tsx` | Modified | album only: the checkbox; when checked, it calls the clean action with `removeAfter` |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | mount the button in the owner column beside `RetagAlbumButton`, and the status block beside `AlbumRetagStatus` |
| `messages/es.json`, `messages/en.json` | Modified | `music.clean.*`, `music.remove.deleteFiles*`, the seven new `error.music.clean_*` keys |

## Existing code to reuse

- `src/components/music/RetagAlbumButton.tsx` + `RetagAlbumModal.tsx`: button/modal shape
  (`useModal`, `Button size="sm" variant="outline"`, `className="w-full"`), disabled while a run is
  `QUEUED`/`RUNNING`.
- `src/components/music/AlbumRetagStatus.tsx`: counters, the finish date in the user's date order
  (`096`), one line per failure `disco-pista título — <reason>`, and the `router.refresh()` interval
  only while the run is open. Follow it exactly; do not add another poller.
- `src/components/music/MusicAlbumChecklist.tsx`: the checkbox list pattern (ticked set, "N
  seleccionados" count) for the track picker.
- `src/components/music/RemoveMusicButton.tsx`: the existing dialog; add the checkbox and keep the
  artist variant untouched.
- `src/components/downloads/DownloadErrorLine.tsx`: translated `reasonKey` rendering with the
  generic fallback.
- `src/actions/music.ts`: `runMutation`, `connectionFailed`, ``revalidatePath(`/music/albums/${id}`)``,
  as `retagMusicAlbumAction` does.

## Steps

1. Types and query fields: `cleanable` on each track, plus `cleanableTrackCount` and
   `lastClean { id status total processed deleted skippedAdopted missing failed failures { trackId
   discNumber position title reasonKey } removeAfter removed startedAt finishedAt }`.
2. `cleanMusicAlbumAction`, returning the existing `{ success } | { error }` shape and revalidating
   the album path.
3. `CleanAlbumModal` covers REQ-1 and REQ-2 in one place, a choice the plan makes (see Decisions):
   - it lists the album's `cleanable` tracks by disc, all ticked;
   - non-cleanable `COMPLETED` tracks are listed greyed with "Lo trajiste vos; no se borra";
   - the confirmation names the album (or the ticked tracks when not all are ticked) and says
     "Se van a borrar N archivos de la biblioteca. No se puede deshacer.";
   - when `otherOwners > 0`, it adds "Otros usuarios también tienen este álbum; lo pierden también."
     (REQ-8, AC-13);
   - all ticked → `trackIds: null`, otherwise the ticked ids;
   - thrown keys render inline and the modal stays open.
4. `CleanAlbumButton` in the owner column, shown only when `cleanableTrackCount > 0`, disabled while
   `lastClean` is `QUEUED`/`RUNNING`.
5. `AlbumCleanStatus`:
   - running → `processed/total`;
   - finished → "N archivos borrados", skipped, missing and failed counts, and the failure list;
   - a `removeAfter` run with `removed: false` and `failed > 0` adds "No se quitó el álbum porque
     algunos archivos no se pudieron borrar."
6. `RemoveMusicButton` (album only): the "Borrar también los archivos de la biblioteca" checkbox,
   unchecked by default, shown only when `cleanableTrackCount > 0`.
   - Checked → `cleanMusicAlbumAction(id, null, true)`. On success, close and stay on the album page
     (it is removed asynchronously); the status block shows progress. Navigate to `/music` once a
     refresh finds the album gone (the page's existing not-available handling).
   - Unchecked → today's `removeMusicAlbumAction`, unchanged.
7. i18n keys in both catalogs: Spanish copy from `../spec.md`'s error table, Rioplatense register.

## Decisions

- **One picker for REQ-1 and REQ-2.** The spec says chosen tracks are cleaned "from the album's
  track list". `TrackList.tsx` is a server component with no selection state. Making it a client
  component with checkboxes would touch every track row and the acquisition buttons it renders.
  The picker lives in the clean modal instead, which lists the same tracks. If the user wants
  per-row checkboxes in the table itself, that is a `web`-only follow-up.

## Contract obligations

Consumes from `../spec.md`:

- `MusicTrack.cleanable`;
- `MusicAlbum.cleanableTrackCount` and `lastClean` (`MusicAlbumClean`, every field);
- `cleanMusicAlbum(albumId, trackIds, removeAfter)` → `MusicAlbumClean`.

Errors and what `web` does with them:

- `error.music.clean_nothing`, `clean_track_invalid`, `clean_running`, `clean_busy`,
  `retag_running` → inline in the modal (or the Remove dialog), which stays open;
- `error.media.type_disabled`, `error.music.not_available` → the album page's existing handling;
- the failure `reasonKey`s `clean_refused`, `clean_failed` and `clean_interrupted` → translated in
  the outcome list. An unknown key falls back to the generic text, never a raw key;
- `clean_running` may also come back from the existing acquisition buttons, the edition switch and
  "Actualizar etiquetas", which already render keyed errors. Only the catalog entry is new.

## Tests

`web` has no unit test runner configured. What could fail silently here is covered by the manual
pass:

- a count that disagrees with what is deleted (AC-1, AC-3, AC-4);
- the Remove dialog removing without cleaning (AC-9, AC-11);
- a poller that never stops: it stops on any status other than `QUEUED`/`RUNNING` and on unmount.
  Check that the network tab is quiet after a run.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments web
```
