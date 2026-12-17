---
title: Edit a music track's title and artists by hand — web slice
service: web
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Edit a music track's title and artists by hand — `web` (`web/plan.md`)

## Scope

`web` owns:

- the pencil button on each track row;
- the edit modal, with its title field, artist chips and artist search;
- the two server actions;
- the retyped fields;
- the Spanish and English copy, including the four new error keys.

`web` does not decide anything `api` decides. The effective artists, "Aparece en", Mi música →
Artistas and the tags all come from `api`, and the existing pages already render them. The artist
page and Mi música need no change: they read `appearsOn` and the artist list, which `api` widens.

Read `../spec.md` (all of it; the contract is frozen) and `../plan.md`, especially its Contract
Freeze. Writes stay inside `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicTrack.artistsEdited`, `MusicTrack.catalogArtists`; `MusicTrackArtistInput`; `MusicTrackDetailsResult`; `MusicArtistChoice` (the `MusicArtist` fields the picker shows) |
| `src/actions/music.ts` | Modified | `TRACK_FIELDS` gains `artistsEdited` and `catalogArtists { name artist { id } }`; `getMusicArtistChoicesAction(query)`; `setMusicTrackDetailsAction(trackId, title, artists)` |
| `src/components/music/TrackEditButton.tsx` | New | pencil icon button opening the modal; same size and ring as `TrackAcquireButton` |
| `src/components/music/TrackEditModal.tsx` | New | REQ-2's modal |
| `src/components/music/TrackList.tsx` | Modified | renders `TrackEditButton` for owners on every row, before `TrackAcquireButton`, whatever the status (REQ-1) |
| `messages/es.json`, `messages/en.json` | Modified | `music.trackEdit.*` copy; `errors.music.track_artists_count`, `track_artist_invalid`, `artist_not_found`, `track_artist_duplicate` with the Spanish strings from `../spec.md` |

## Existing code to reuse

- `src/components/music/TrackAcquireButton.tsx`: the button's class (`BUTTON_CLASS`, already
  `whitespace-nowrap shrink-0`) and the `useModal` open/close pattern. The pencil is icon-only, with
  an `aria-label`, and keeps `max-md:min-h-11`.
- `src/components/music/RetagAlbumModal.tsx`: the genre chip list, with move up, move down and
  remove buttons and their `aria-label`s, and the typed-text suggestion list under the input.
  Follow it for the artist chips and results. Do not add a drag-and-drop library: the arrows meet
  REQ-2's "arrows or drag".
- `src/components/indexers/AddIndexerModal.tsx`: the debounced server search (`setTimeout` plus a
  `stale` flag in a `useEffect`). Use 250 ms and skip under 2 characters (NFR-3).
- `src/components/music/ReadableNamesModal.tsx`: `ERROR_CLASS`, `INPUT_CLASS`, the
  `Modal`/`Button` components, and the error handling: `result.error` shown inside the modal,
  `router.refresh()` on `error.music.not_available`.
- `runMutation`/`connectionFailed` and `revalidatePath("/music", "layout")` in
  `src/actions/music.ts`, exactly as `setMusicReadableNamesAction` does.
- `src/components/music/MusicCover.tsx` or the artist card's image rendering for the 32 px photo in
  a result row, if it fits. Otherwise a plain `<img>` with the same hotlink rules `ArtistCard` uses.

## Steps

1. **Types and fields.** Extend `MusicTrack` and `TRACK_FIELDS`. Every query that spreads
   `TRACK_FIELDS` gets the two fields; nothing else changes.
2. **Actions.**
   - `getMusicArtistChoicesAction(query)` runs `musicArtistChoices(query)` and selects `id`,
     `name`, `catalogName`, `disambiguation` and `thumbUrl`.
   - `setMusicTrackDetailsAction(trackId, title, artists | null)` runs `setMusicTrackDetails`,
     selects the track's `id`, and revalidates `/music`.
3. **`TrackEditModal`.**
   - Initial title: `track.title`. Show `track.catalogTitle` under the field.
   - Initial chips: `track.artistsEdited ? track.artists : track.catalogArtists`. A chip is
     `{ artistId, name }` when `artist` is set, `{ name }` (plain) otherwise.
   - The search adds a result as `{ artistId, name }`, and only when that `artistId` is not already
     a chip. Results show the name, the disambiguation and the photo.
   - Guardar sends the title as typed, so `api` normalizes empty or catalog-equal values. Artists
     are sent as the chips in order: `{ artistId }` for a row, `{ name }` for a plain one. Guardar
     is disabled while there are no chips, which is the client half of `track_artists_count`.
   - "Volver al original" shows only while `titleEdited || artistsEdited`. It sends `title: null,
     artists: null` after the owner confirms inline, without a second modal.
   - On success: close and `router.refresh()`. On a refusal: show `result.error` in the modal and
     keep every field. On `error.music.not_found` or `error.music.not_available`: close and
     `router.refresh()`.
4. **`TrackEditButton`** and the row change in `TrackList`. `TrackList` already receives `owned`.
   The pencil goes in the same `flex` cell, first.
5. **Copy.** `music.trackEdit`:
   - es: `editTrack` "Editar tema", `title` "Título", `catalogTitle` "Original: {title}",
     `artists` "Artistas", `searchArtist` "Buscar artista…", `noResults` "Ningún artista coincide",
     `moveUp`/`moveDown`/`removeArtist` with `{artist}`, `reset` "Volver al original",
     `resetConfirm` "¿Volver al título y los artistas del catálogo?", `save` "Guardar", `cancel`
     "Cancelar";
   - en: the same keys in English;
   - the four `errors.music.*` keys with the spec's Spanish and their English.

   Run `bin/cli web node scripts/check-messages.mjs`.

## Contract obligations

`web` consumes, from `../spec.md`:

- `MusicTrack.artistsEdited: Boolean!` and `catalogArtists: [MusicTrackArtist!]!`, where
  `MusicTrackArtist` is `{ name, artist { id } }`. `artists` stays effective and may be `[]`;
  `TrackList`'s existing `artistCredit` fallback must keep working.
- `musicArtistChoices(query: String!): [MusicArtist!]!`, at most 20, `[]` under 2 characters.
- `setMusicTrackDetails(trackId: Int!, title: String, artists: [MusicTrackArtistInput!]):
  MusicTrack!`. `artists: null` is the reset; `[]` is never sent.
- Every error, handled:

  | Key | What `web` does |
  | :-- | :-- |
  | `error.music.not_available` | shows it, closes and refreshes |
  | `error.music.not_found` | shows it, closes and refreshes |
  | `error.music.track_artists_count` | shows it in the modal (should not happen, Guardar is disabled with no chips) |
  | `error.music.track_artist_invalid` | shows it in the modal |
  | `error.music.artist_not_found` | shows it in the modal; the owner removes that chip |
  | `error.music.track_artist_duplicate` | shows it in the modal |
  | `error.music.readable_name_too_long` | shows it in the modal; the field is `maxLength` 1024 as well |
  | `busyReason`'s conflict key (as `setMusicAlbumTitle`) | shows it in the modal, fields kept (AC-9) |

## Tests

`web` has no unit test harness for components (see `services/web/CLAUDE.md`). Nothing in this slice
fails silently in a way a test here would catch:

- a missing or misnamed field fails `tsc` against the retyped types, or fails loudly as a GraphQL
  error on the page;
- the copy is checked by `check-messages.mjs`.

The manual pass in `../plan.md` covers the behaviour.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

All green, and the manual pass in `../plan.md` § Verification steps 1–3, 9 and 10 seen in the
browser.

## Amendment 0.2.0

No change. REQ-11's rename is entirely `api` and `worker`; the modal and its copy are untouched, and
the album page already reads `filePath`-independent fields.
