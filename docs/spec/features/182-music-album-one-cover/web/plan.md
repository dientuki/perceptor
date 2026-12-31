---
title: One cover picture for every track of an album — web slice
service: web
last_updated: 2026-12-31
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: One cover picture for every track of an album — `web` (`web/plan.md`)

## Scope

Two pieces of UI: the warning on a mixed album's page, and the check's block in Settings → Música. `api` decides whether an album is mixed,
which tracks to list and whether a retag can help. `web` only shows it.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/types/music.ts` | Modified | `MusicAlbumCoverMismatch` and its track; `MusicCoverCheck`; `coverMismatch` on the album detail type |
| `services/web/src/actions/music.ts` | Modified | `coverMismatch { fixable tracks { trackId discNumber position title adopted } }` in the album page's query, beside `lastRetag` |
| `services/web/src/actions/music-cover-check.ts` | New | `getMusicCoverCheck`, `startMusicCoverCheck` |
| `services/web/src/components/music/AlbumCoverMismatch.tsx` | New | The warning |
| `services/web/src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Renders it above `AlbumRetagStatus` |
| `services/web/src/components/settings/MusicCoverCheckBlock.tsx` | New | The button and the latest check |
| `services/web/src/components/settings/SettingsForm.tsx` | Modified | Renders the block under `MusicCoverReworkBlock`, on the same tab |
| `services/web/src/app/(dashboard)/settings/page.tsx` | Modified | Loads the latest check beside `getMusicCoverRework()` |
| `services/web/messages/es.json`, `en.json` | Modified | New copy, both files |

## Existing code to reuse

- `src/actions/music-cover-rework.ts` and `MusicCoverReworkBlock.tsx` are the pattern for the check: fields constant, error handling, 4 s
  `router.refresh()` while in flight, the stamp shown only after mount, and a running conflict shown as a notice, not an error.
- `retagMusicAlbumAction(albumId)` for the warning's action. No new action.
- `NOTICE_CLASS`/`ERROR_CLASS` and `NOTICE_KEYS` as in `RetagAlbumModal.tsx`: `retag_running` and `retag_busy` are notices.

## Steps

1. **Types and queries.** Leave the list queries alone: only the album page reads `coverMismatch`.
2. **`AlbumCoverMismatch`**, rendered when `album.coverMismatch` is not null:
   - a title saying the files of this album do not all carry the same cover;
   - the listed tracks, with the disc number only when the album has more than one disc;
   - when any listed track is `adopted`, that Perceptor will not change that file, with those tracks marked;
   - when `fixable` and `album.inLibrary`, a button that calls `retagMusicAlbumAction` and refreshes. Otherwise no button.

   `api` answers `coverMismatch: null` as soon as the retag exists, so the warning goes away by itself and `AlbumRetagStatus` takes over.
   On an error, show its text in the block and keep the button.
3. **`MusicCoverCheckBlock`**: label, a description saying it only reads the files and that mixed albums are flagged on their own page, the
   status (`Revisando {processed} de {total} archivos`), the dates, and the counts of missing and failed files. The button is disabled while
   a check is queued or running. No confirmation modal: nothing is written. Do not show or suggest a number of mixed albums (decision 2).
4. **Copy.** `es` in the existing Rioplatense register. `errors.music.cover_check_running` is, in Spanish,
   `Ya se están revisando las portadas de la biblioteca.` The warning goes under `music.coverMismatch` and the block under
   `settings.music.coverCheck`.

## Contract obligations

From `../spec.md` § GraphQL Contract Delta, retyped by hand:

- `MusicAlbum.coverMismatch` is nullable. Null also means "never checked", so never render "all covers match".
- `musicCoverCheck` is nullable: no check ever ran. Show only the button.
- A new check can already be `COMPLETED` with `total: 0`.
- Errors of `startMusicCoverCheck`: `error.music.cover_check_running` (new) and `error.media.type_disabled` (existing). Errors of the
  warning's button: `retagMusicAlbum`'s, already translated.

The delta is read-only. If it is wrong, stop and report.

## Tests

None owed. Both pieces show what `api` answers, and a failure is visible on the page. The rule that can fail silently, which track differs,
lives in `api` and is tested there.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

`tsc` has 0 errors and both catalogs have the same keys. Do not run `bin/npm web run build`: the dev stack is up. Check both pieces in the
browser at desktop and mobile width.
