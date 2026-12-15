---
title: One acquisition modal per music track, with a file upload — web slice
service: web
last_updated: 2026-12-15
status: Approved         # Draft | Approved | Implemented
---

# PLAN: One acquisition modal per music track, with a file upload — `web` (`web/plan.md`)

## Scope

`web` replaces the track row's two controls with one button and one modal, adds the single-file
upload section and the replacement warning, and handles every error in the spec's table. It does
not decide anything the `api` decides: whether a track holds a library file is learnt from
`error.music.track_replace_required`, never inferred from the status shown. Read `../spec.md` and
`../plan.md` first.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/music/TrackAcquireButton.tsx` | New | the one button per owned track (REQ-1), opens the modal |
| `src/components/music/TrackAcquireModal.tsx` | New | the one modal: heading with catalog duration, candidates + link, upload, search (REQ-2, REQ-2a, REQ-2b) |
| `src/components/music/TrackUploadSection.tsx` | New | the single-file tus upload for one track |
| `src/components/music/TrackList.tsx` | Modified | renders `TrackAcquireButton` instead of `TrackCorrectionButton` + `AcquireTrackButton` |
| `src/components/music/TrackCorrectionModal.tsx`, `TrackCorrectionButton.tsx`, `AcquireTrackButton.tsx` | Deleted | folded into the new modal (REQ-3, AC-16) |
| `src/actions/music.ts` | Modified | `setMusicTrackYoutubeAction(trackId, youtube, force)` |
| `src/actions/uploads.ts` | Modified | `startMusicTrackUploadAction(trackId, force)` |
| `src/lib/music-upload.ts` | New | `MUSIC_AUDIO_EXTENSIONS`/`isMusicAudioFile`, moved out of `ImportSeasonFilesModal.tsx` (which keeps `.cue` on top for albums) |
| `messages/en.json`, `messages/es.json` | Modified | new keys under `music.trackAcquire`, the two new error keys |

`PlaylistEntryCorrectionModal.tsx` is out of scope (spec § Out of Scope) and keeps calling
`setMusicTrackYoutubeAction` without `force`.

## Existing code to reuse

- `TrackCorrectionModal.tsx`: the candidates table **as it is** (thumbnail, title + selected mark +
  watch link, channel, duration, kind, score with passed, Pick) and the paste-link form. Move the
  markup into the new modal; do not redesign it (REQ-2b). Its `music.correction` keys stay.
- `AcquireTrackButton.tsx`: the `hasAcceptedYoutubeNotice()` → `YoutubeNoticeModal` gate and the
  `acquireMusicTrackAction` + `router.refresh()` flow, now behind the search section's button. The
  same gate now also wraps a candidate pick and a pasted link (REQ-4); the upload never opens it.
- `lib/music-duration.ts` `formatTrackDuration` for the heading (`Descargar "<title>" (2:06)`,
  title alone when `durationMs` is null).
- `components/import/importFileModal.tsx`: the single-file `tus.Upload` pattern (endpoint,
  `Authorization: Bearer <ticket>`, `parseRestErrorBody`, progress). Metadata is
  `{ mediaSourceId, filename }` exactly as `ImportSeasonFilesModal.tsx` sends for a music album.
- `ImportSeasonFilesModal.tsx`'s `translateUploadError` / halting-keys approach for tus error
  bodies (415, 401, 403, 409).
- `ReplaceMusicSourceModal.tsx` (or `AlbumReplaceWarning`) for the replacement warning; add a
  one-track variant prop rather than a new modal.
- `lib/graphql-error.ts` and the existing `music.acquisition`/`errors` catalogs for inline errors.

## Steps

1. Actions: `startMusicTrackUploadAction(trackId, force)` returning
   `{ mediaSourceId, token, expiresAt }` or a keyed error; `setMusicTrackYoutubeAction` gains
   `force` (default `false`).
2. `lib/music-upload.ts`; `ImportSeasonFilesModal.tsx` imports from it (no behaviour change).
3. `TrackUploadSection`: one file input (`accept` = audio extensions, no `.cue`), client-side
   extension check before any call, `startMusicTrackUploadAction`, then tus; on success
   `router.refresh()` and close the modal.
4. `TrackAcquireModal`: sections by status per REQ-2 (candidates only when stored candidates exist
   on `MISSING`; upload not on `DOWNLOADING`; search only on `MISSING`/`ERROR`), heading per REQ-2a.
5. Replacement warning: any action answering `error.music.track_replace_required` opens the warning
   naming the track; its confirm repeats the same action with `force: true`. That handler is the
   only place `force: true` is sent.
6. `TrackAcquireButton` + `TrackList`: one button, label "Descargar tema" on `MISSING`/`ERROR`,
   "No es este" otherwise; shown for the statuses in REQ-1 (now `COMPLETED` too). Delete the three
   old components.
7. Catalog keys in both locales, Rioplatense `es`; the two new error keys with the spec's copy.

## Contract obligations

Consumes `../spec.md` § GraphQL Contract Delta, retyped by hand:

- `startMusicTrackUpload(trackId, force)` → `MusicTrackUploadSession { mediaSourceId, trackId,
  token, expiresAt }`.
- `setMusicTrackYoutube(trackId, youtube, force)`.
- Every row of the error table, with its listed reaction: inline in the modal for every key except
  `track_replace_required`, which opens the warning; tus `409 session_not_open` refreshes the page;
  `convert_unreadable` is shown by the existing `DownloadErrorLine` under the track.

Read-only. A mismatch with the running `schema.gql` is a stop-and-report.

## Tests

`web` has no unit test runner for components; the silent failures here are caught by review and
the manual pass:

- `force: true` sent from anywhere but the warning's confirm (deletes a library file on a click).
- The YouTube notice skipped on a candidate pick or link (REQ-4).
- An unhandled error key rendering nothing (the modal looks idle after a refusal).

The `[verify]` task walks AC-1, AC-2, AC-6, AC-8 to AC-10, AC-13 to AC-16 in the browser.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit                         # 0 errors
bin/npm web run lint                                         # clean
bin/comments web                                             # clean
grep -rn "TrackCorrectionModal\|AcquireTrackButton\|TrackCorrectionButton" services/web/src   # nothing
```
