---
title: Music Edition Switch Replaces the Album — web slice
service: web
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Edition Switch Replaces the Album — `web` (`web/plan.md`)

## Scope

`web` shows `147`'s replacement warning in the edition dialog, sends `force: true` only after the
user accepts it, and shows a pending switch, and its outcome, in the album's clean panel. It does
not decide anything: whether a warning is owed is `api`'s call (`album_replace_required`). The
counts it reads up front only avoid a refused first call.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/actions/music.ts` | Modified | `SET_MUSIC_ALBUM_EDITION_MUTATION` gains `$force: Boolean`; `setMusicAlbumEditionAction(albumId, edition, force)`; the `lastClean` fragment (around line 128) selects `switchAfter`, `switched` |
| `src/types/music.ts` | Modified | `MusicAlbumClean.switchAfter`, `switched` |
| `src/components/music/EditionButton.tsx` | Modified | passes `libraryFileCount`, `acquisitionInFlight` through |
| `src/components/music/EditionModal.tsx` | Modified | the warning step and the `force` retry |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | passes the two counts to `EditionButton` (already loaded for `AlbumAcquisitionButtons`) |
| `src/components/music/AlbumCleanStatus.tsx` | Modified | pending and abandoned switch lines |
| `messages/es.json`, `messages/en.json` | Modified | new `music.clean.status` keys; `music.edition.download` rewritten |

## Existing code to reuse

- `src/components/import/AlbumReplaceWarning.tsx` — the warning itself (`target`, `files`,
  `inFlight`, `otherOwners`). Reuse it as is. Do not write an edition-specific copy. `target` is the
  chosen edition's label (source name plus title/date, as the list row shows it).
- `src/components/music/ReplaceMusicSourceModal.tsx` / `AlbumAcquisitionButtons.tsx` — how `147`
  decides to show the warning up front (`libraryFileCount > 0 || acquisitionInFlight`), and how it
  falls back on `error.music.album_replace_required` from a first call made with stale counts. Copy
  that two-way trigger.
- `AlbumCleanStatus`'s `removeAfter`/`removed` handling — `removalDue`, `REMOVAL_POLLS`, the
  `removing`/`removalFailed`/`removalFailedFiles` lines. The switch lines are the same three states.
- `translateErrorKey(tErrors, "error.music.edition_locked")` — the abandoned message already exists
  in `errors` (`El álbum empezó a descargarse mientras cambiabas la edición. Probá de nuevo.`).

## Steps

1. **Action and types.** Add `$force: Boolean` to the mutation and pass it only when the caller
   says so. Select `switchAfter` and `switched` in the `lastClean` fragment. Extend
   `MusicAlbumClean`.
2. **Wiring.** `page.tsx` passes `libraryFileCount`/`acquisitionInFlight` to `EditionButton`, which
   forwards them to `EditionModal`.
3. **`EditionModal`.** Choosing an edition other than the current one, when `libraryFileCount > 0
   || acquisitionInFlight`, shows `AlbumReplaceWarning` inside the modal before the confirm button
   acts. Confirming then calls with `force: true`. The current edition never shows the warning. If
   a call without `force` answers `error.music.album_replace_required`, switch to the warning step
   the way `importMagnetModal.tsx` does for the same key (its `CONFIRM_KEYS` list), and let confirm
   repeat the call with `force: true`.
   Every other key is shown inline as today, and the modal stays open. On success, close and
   `router.refresh()`.
4. **`music.edition.download`.** The current copy says library files are not touched, which this
   feature makes false. Rewrite it. Proposed `es`: `Si el álbum tiene archivos o una descarga en
   curso, se borran antes del cambio y hay que volver a bajarlo.`. Add the `en` equivalent.
5. **`AlbumCleanStatus`.**
   - While in flight and `switchAfter`: show `switchPending`, `La edición cambia cuando termine la
     limpieza.`
   - After `COMPLETED` with `switchAfter && !switched && failed === 0`: poll for up to `REMOVAL_POLLS`
     with `switching`, `Cambiando la edición...`. After that, show `edition_locked`'s message.
   - With `switchAfter && !switched && failed > 0`: show `switchFailedFiles`, `No se cambió la
     edición porque algunos archivos no se pudieron borrar.`
   - With `switched`: show nothing extra; the tracklist already shows the new edition.

## Contract obligations

Consumes exactly `spec.md`'s delta:

- `setMusicAlbumEdition(…, force: Boolean = false)`;
- `MusicAlbumClean.switchAfter`, `switched`.

Errors it must handle on the edition call:

| Key | Handling |
| :-- | :-- |
| `error.music.album_replace_required` `{ files, inFlight }` | show `AlbumReplaceWarning`, confirm repeats with `force: true` |
| `error.music.clean_running` | inline |
| `error.music.retag_running` | inline |
| `error.music.enrichment_in_progress` | inline |
| `error.music.edition_not_in_album` | inline, reload the list (existing) |
| `error.music.edition_unsupported`, `error.music.invalid_catalog_reference` | inline |
| catalog errors (`catalog_unavailable` and the Apple/Spotify ones already handled) | inline |
| `error.music.not_available` | inline |
| `error.media.type_disabled` | inline |

`edition_locked` never arrives as an error of this call. It is read from `lastClean` (step 5).

## Tests

`web` has no test runner (`package.json` has no `test` script). Nothing here fails silently in a
way a unit test would catch that the manual pass does not. The one silent risk is sending `force`
without the user's acceptance, and a review of `EditionModal` covers it: `force: true` appears only
in the confirm handler of the warning step.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All green, then the manual pass in `../plan.md` § Verification.

## Departure found in the live pass

`AlbumReplaceWarning` is not reused as is: its `147` sentence named the chosen edition as the thing
holding files and promised an acquisition. It takes `variant="switch"`, with its own copy
(`music.replace.switchWarning`, `switchWarningNoFiles`).
