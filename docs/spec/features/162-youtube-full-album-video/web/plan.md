---
title: YouTube full-album video split — web slice
service: web
last_updated: 2026-12-15
status: Approved
---

# PLAN: YouTube full-album video split — `web` (`web/plan.md`)

## Scope

`web` lets `161`'s disc input on the album page take a single-video link, and shows a disc video's
states. It adds:
- reading;
- the REQ-6 warning with `Cortar igual` and `Descartar`;
- done, with how many tracks were cut and where the segments came from;
- failed, with each new error and its params.

It never classifies a link beyond `161`'s host check (`api` decides video versus playlist), never
parses anything and never polls. Every state is refreshed by the user (`router.refresh()` on
Actualizar), as in `161`. Track rows and `/downloads` need no change: they already show each
track's status, progress and error from `api`.

**Prerequisite:** `161`'s `web` slice is merged (`DiscYoutubePlaylistInput.tsx`, the actions, the
`disc` variant of `AlbumReplaceWarning`).

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `YoutubePlaylistReadKind.DISC_VIDEO`, `YoutubeAlbumImportState.AWAITING_CONFIRMATION`, `YoutubeDiscSegmentSource`, the widened `MusicAlbumDiscYoutubePlaylist`, `MusicTrack.youtubeSegmentStartMs/EndMs` (typed, not displayed), the six new error keys |
| `src/actions/music.ts` | Modified | `getMusicAlbum` reads `kind`, `segmentSource`, `videoDurationMs`, `tracksDurationMs`; `confirmMusicAlbumDiscVideoDurationsAction(albumId, disc)`, `dismissMusicAlbumDiscYoutubePlaylistAction(albumId, disc)` with the existing `{ error, errorKey, params }` result shape |
| `src/components/music/DiscYoutubePlaylistInput.tsx` (`161`) | Modified | placeholder; state line per `kind`; the `AWAITING_CONFIRMATION` block; `Descartar` on `FAILED`; the new error copies with params |
| `src/components/music/YoutubeAlbumImportList.tsx` (`161`) | Modified | an `AWAITING_CONFIRMATION` row is never expected; render it as reading rather than crash |
| `messages/es.json`, `messages/en.json` | Modified | every string of `../spec.md` § Strings and the six error copies |

## Existing code to reuse

- `DiscYoutubePlaylistInput.tsx` (`161`): the form, the `album_replace_required` confirmation and
  `force` retry, the reading line and Actualizar. Extend it; do not add a second input.
- `YoutubeNoticeModal` + `hasAcceptedYoutubeNotice`: a disc video downloads, so the notice gates it
  as it gates a disc playlist.
- The existing duration formatter used by the track list (`M:SS`) for the warning's two durations
  and the mismatch params. Do not write another.
- `fetchGraphQL` and the action result shape of `setMusicAlbumDiscYoutubePlaylistAction`.

## Steps

1. Types and keys; the new fields in `getMusicAlbum`'s query.
2. The two actions.
3. `DiscYoutubePlaylistInput.tsx`:
   - the placeholder `Pegá la playlist o el video del disco de YouTube`;
   - `READING` with `kind: DISC_VIDEO` → `Leyendo el video de YouTube…`;
   - `AWAITING_CONFIRMATION` → the warning with both durations, `Cortar igual` (confirm, then
     `router.refresh()`) and `Descartar` (dismiss, then refresh);
   - `DONE` → `{replaced} temas cortados del video` plus the `segmentSource` suffix;
   - `FAILED` → the copy for its key with params, and `Descartar`.

   A confirm answered with `album_replace_required` (the disc gained files since an unforced paste)
   shows the error and invites pasting again.
4. Messages in both catalogs; `check-messages.mjs`.

## Contract obligations

Consumes the SDL of `../spec.md` (0.2.0). Errors and what `web` does:

| Key | Where | Does |
| :-- | :-- | :-- |
| every `161` disc-input key | disc mutation | unchanged from `161` |
| `error.music.video_unavailable` | stored on the disc | its existing copy, `Descartar` |
| `error.music.youtube_disc_video_not_vod` | stored | copy, `Descartar` |
| `error.music.playlist_unavailable` | stored | existing copy; paste again |
| `error.music.youtube_disc_segment_count_mismatch` | stored | copy with `{ segments, tracks }` |
| `error.music.youtube_disc_segment_duration_mismatch` | stored | copy with `{ position, title }` and `segment`/`track` formatted `M:SS` from ms |
| `error.music.youtube_disc_track_duration_unknown` | stored | copy |
| `error.music.youtube_disc_video_duration_mismatch` | stored | copy with `video`/`tracks` formatted from ms |
| `error.music.youtube_disc_replace_clean_failed` | stored | `161`'s copy |
| `error.music.youtube_disc_nothing_to_confirm` | confirm action | inline, with a refresh |
| `error.music.not_available` | confirm/dismiss | inline |
| `error.music.album_replace_required` | confirm action (rare) | inline, invite pasting again with the confirmation |

The delta is read-only; if it is wrong, stop and report.

## Tests

`web` has no unit suite for these components, and nothing here fails silently. A missing state, a
wrong copy or a wrong duration format is visible on the disc, and every server outcome arrives as a
keyed error. No tests owed.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Never `bin/npm web run build` with the dev stack up. The manual pass in `../plan.md` §
Verification covers the screens.

## Amendment 0.4.0 — review table (2026-12-13)

Read `../spec.md` REQ-16 to REQ-20, the 0.4.0 strings and error rows, then `../plan.md` §
Amendment 0.4.0. Writes stay inside `services/web/` and this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `AWAITING_REVIEW`; `YoutubeDiscSegmentReviewRow`; `reviewSegments`, `segmentsReviewed` on the disc playlist; the new error key |
| `src/actions/music.ts` | Modified | `getMusicAlbum` reads the two fields; `confirmMusicAlbumDiscVideoSegmentsAction(albumId, disc, segments, acceptOutOfWindow)` with the existing `{ error, errorKey, params }` shape |
| `src/lib/disc-video-review.ts` | New | pure helpers: `parseClock`, row length and difference, `isOutOfWindow`, contiguous-edit propagation, REQ-18's suggestions |
| `src/components/music/DiscVideoReviewModal.tsx` | New | the table (REQ-17), suggestions (REQ-18), checkbox and `Cortar`/`Descartar` (REQ-19) |
| `src/components/music/DiscYoutubePlaylistInput.tsx` | Modified | the `AWAITING_REVIEW` block opening the modal; `Revisar cortes` beside `Cortar igual`; the done suffix `, revisados a mano` |
| `src/lib/disc-video-error-params.ts` | Modified | nothing to format for `segments_invalid` (`position` is a number); add it only if the key list there is exhaustive |
| `messages/es.json`, `messages/en.json` | Modified | every 0.4.0 string and the new error copy |

### Existing code to reuse

- `Modal` from `@/components/ui/modal` and `TrackCorrectionModal`'s layout (header, scrollable
  body, footer buttons) and its `ExternalLink` icon for the ▶ links.
- `formatTrackDuration` (`src/lib/music-duration.ts`) for every displayed time. `parseClock` is its
  inverse and lives beside the review helpers, not in a second formatter.
- `runVideoAction` and `busyAction` in `DiscYoutubePlaylistInput.tsx` for the confirm and dismiss
  calls, and `translateErrorKey` + `formatDiscVideoErrorParams` for refusals shown in the modal.
- `dismissMusicAlbumDiscYoutubePlaylistAction`, unchanged, for `Descartar`.

### Steps

1. Types, query fields, the action.
2. `disc-video-review.ts`:
   - `parseClock("M:SS" | "H:MM:SS")` → ms or null;
   - a row edit propagates to the neighbour's matching edge only when the two were contiguous
     (REQ-17);
   - `isOutOfWindow(row)` from `trackDurationMs` and `toleranceMs` (null → never);
   - `suggestions(rows)`: for rows N, N+1 contiguous with differences of opposite sign, the move
     of their shared edge by −diff(N) when it puts both inside; for a row over its window with no
     such move, the two trims. Never suggests for a short row with nothing to borrow.
3. `DiscVideoReviewModal.tsx`:
   - columns `Tema`, `Inicio`, `Fin`, `Dura`, `Catálogo`, `Diferencia`, marked rows highlighted;
   - text inputs per start and end, seeded from `reviewSegments` with `formatTrackDuration`;
   - ▶ per start and end: `<a href="https://www.youtube.com/watch?v=<id>&t=<s>s" target="_blank"
     rel="noopener noreferrer">`, no iframe and no fetch;
   - suggestion buttons per row, filling the fields;
   - `Cortar igual los temas marcados` shown only while a row is marked; `Cortar` disabled while a
     field does not parse or while a row is marked and the box is unticked;
   - on `Cortar`, the action with every row in ms; on success close and `router.refresh()`; on a
     refusal, keep the modal open with the copy, the edits intact.
4. `DiscYoutubePlaylistInput.tsx`: `AWAITING_REVIEW` shows the two 0.4.0 review lines and
   `Revisar cortes` (opens the modal) and `Descartar`; `AWAITING_CONFIRMATION` gains `Revisar
   cortes` beside `Cortar igual`; the done line appends `, revisados a mano` when
   `segmentsReviewed`. Polling stays limited to `READING`.
5. Messages in both catalogs; `check-messages.mjs`.

### Contract obligations

| Key | Where | Does |
| :-- | :-- | :-- |
| `error.music.youtube_disc_segments_invalid` | confirm segments | copy with `{ position }`, in the modal |
| `error.music.youtube_disc_segment_duration_mismatch` | confirm segments | its copy in the modal (only reachable if the checkbox state and `api` disagree) |
| `error.music.youtube_disc_nothing_to_confirm` | confirm segments | copy, close the modal, refresh |
| REQ-2 gate keys | stored on the read after the claim | shown on the disc as any `FAILED` read |

### Tests

`web` has no unit suite. `disc-video-review.ts` is pure and the one place a bug could mislead, but
not silently: a wrong suggestion or a wrong mark shows on the row, and `api` validates every
confirmation (`../spec.md` NFR-5 as amended). No tests owed. Keep the module free of React and
`@/` imports so a test can be added later without moving code.

### Done when

```bash
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Never `bin/npm web run build` with the dev stack up.


## Amendment 0.5.0 — a video in another order (2026-12-15)

Read `../spec.md` REQ-21 to REQ-23, the 0.5.0 error row and AC-25 to AC-29. Then read `../plan.md`
§ Amendment 0.5.0, especially why there is no SDL change and how the notice is inferred. Writes
stay inside `services/web/` and this directory. No type or query changes.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/lib/disc-video-review.ts` | Modified | `isReorderedSeed(rows)`; `videoOrderOf(parsed)`; `editBoundary` and the move suggestion by video adjacency; the swap suggestion |
| `src/components/music/DiscVideoReviewModal.tsx` | Modified | the notice above the rows; `{n}.º en el video` beside a row's position; the swap button |
| `messages/es.json`, `messages/en.json` | Modified | the notice, the place label, `Intercambiar con «{other}»`, the new `youtube_disc_segments_invalid` copy |

### Existing code to reuse

- `fieldMs`, `parseRows`, `isOutOfWindow`, `insideWindow`, `differenceMs` and `applySuggestion`, all
  in the same module. The swap is a new `Suggestion` kind handled by `applySuggestion`, not a
  second apply path.
- `formatTrackDuration` for every written field, as today.

### Steps

1. `disc-video-review.ts`:
   - `isReorderedSeed(rows: ReviewRow[]): boolean`. True when some `rows[i].startMs <
     rows[i-1].startMs`. Called on `reviewSegments` as received, never on edits.
   - `videoOrderOf(parsed): (number | null)[]`. Each row's 1-based place when the parsed rows are
     sorted by start, null while a start does not parse.
   - `editBoundary` (REQ-22): on a start edit, find the row *j ≠ index* whose current end equals
     this row's old start, and move *j*'s end with it. On an end edit, find the row whose start
     equals the old end. Do not look at `index − 1`/`index + 1`. When no row touches, nothing else
     moves.
   - `suggestions`, move: iterate over pairs of rows (a, b) where `a.endMs === b.startMs`, whatever
     their indices. The rest of the rule is unchanged. The `move` suggestion carries `nextRow: b`
     instead of assuming `row + 1`, and `applySuggestion` writes `b`'s start.
   - `suggestions`, swap (REQ-23): for every pair of rows both outside their window, when row *a*'s
     segment fits *b*'s window and *b*'s fits *a*'s, push `{ kind: "swap", row: a, otherRow: b,
     otherTitle }` on *a* and the mirror on *b*. Swaps do not mark rows as covered, so trims may
     still show beside them.
   - `applySuggestion`, swap: exchange both rows' start and end texts.
2. `DiscVideoReviewModal.tsx`:
   - the notice `El video tiene los temas en otro orden; revisá los cortes antes de cortar.` above
     the table when `isReorderedSeed(reviewSegments)`;
   - beside the position, `{n}.º en el video` when the row's video place differs from its position;
   - the swap button rendered with the other suggestions.
3. Messages in both catalogs. Replace the `youtube_disc_segments_invalid` copy with spec 0.5.0's
   `es` text and an English equivalent. Run `check-messages.mjs`.

### Contract obligations

| Key | Where | Change |
| :-- | :-- | :-- |
| `error.music.youtube_disc_segments_invalid` | confirm segments, in the modal | new copy, same `{ position }` |
| the rest of 0.4.0's table | — | unchanged |

### Tests

`web` has no unit suite, and 0.4.0's reasoning still holds. A wrong notice, place label or swap is
visible on the row, and `api` validates every confirmation, overlaps in any order included (`api`
owes that test). No tests owed. Keep the module free of React and `@/` imports (`./music-duration` is its only
import).

### Done when

```bash
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Never `bin/npm web run build` with the dev stack up.
