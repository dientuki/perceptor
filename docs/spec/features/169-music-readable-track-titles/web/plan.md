---
title: Readable music track titles and artist names — web slice
service: web
last_updated: 2026-12-15
status: Implemented
---

# PLAN: Readable music track titles and artist names — `web` (`web/plan.md`)

## Scope

`web` shows the "Convertir a legible" button, the review table and the two-line names, and makes
sure every search it starts sends the catalog values. It computes nothing about scripts or
romaji: `api` says whether there is anything to convert (`hasJapaneseNames`) and what to propose
(`musicReadableNames`). `api` owns the conversion, the effective values, tags, paths and retags.

Read `../spec.md` (frozen contract) and `../plan.md` before starting. Writes stay inside
`services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicTrack.catalogTitle`, `titleEdited`; `MusicArtist.catalogName`, `nameEdited`; `MusicAlbum.hasJapaneseNames`; `MusicReadableNames` and its two proposal types; the three new error keys if the key list there is exhaustive |
| `src/actions/music.ts` | Modified | the album and artist queries read the new fields; `getMusicReadableNamesAction(albumId)`; `setMusicReadableNamesAction(albumId, tracks, artists)` with the existing `{ error, errorKey, params }` shape |
| `src/components/music/ReadableNamesButton.tsx` | New | the button, shown while `hasJapaneseNames` and the caller owns the album; opens the modal |
| `src/components/music/ReadableNamesModal.tsx` | New | loads the proposals, the two-group table, Guardar / Cancelar |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | the button beside the "Temas" heading; the album torrent search gets `album.artist.catalogName` |
| `src/components/music/TrackList.tsx` | Modified | the catalog title in small type under an edited title |
| `src/app/(dashboard)/music/artists/[id]/page.tsx`, `src/components/music/ArtistHeader.tsx` | Modified | the artist torrent search gets `artist.catalogName`; the header shows the catalog name small under an edited name |
| `messages/es.json`, `messages/en.json` | Modified | the button, the table's headings, the empty state, the three error copies |

## Existing code to reuse

- `RetagAlbumModal.tsx` / `RetagAlbumButton.tsx`: the hand album title's modal. Same `Modal` from
  `@/components/ui/modal`, same header/scrollable body/footer layout, and the same way of showing a
  `catalogTitle` beside an edited value (its `catalogTitle` line).
- `setMusicAlbumTitleAction` in `src/actions/music.ts`: the mutation action shape (`runMutation`,
  `connectionFailed`, `revalidatePath("/music", "layout")`).
- `translateErrorKey` and the album page's existing refusal display for the three new keys and
  `busyReason`'s key (already translated for the retag).
- `TrackList.tsx`'s existing secondary line style (`text-theme-sm text-gray-500
  dark:text-gray-400`) for the catalog title.

## Steps

1. **Types and queries.** Add the fields to the album query (`getMusicAlbum`), including inside
   `tracks { … }` and `artist { … }` and the compilation `artists { artist { … } }`, and to the
   artist query (`getMusicArtist`).
2. **Actions.** `getMusicReadableNamesAction(albumId)` runs the query; `setMusicReadableNamesAction`
   sends every row the owner left in the table: an untouched row with its proposal, an emptied row
   as `null`.
3. **`ReadableNamesModal.tsx`.**
   - On open, call the query; while it runs show a spinner (the dictionary takes about a second).
   - Two groups, "Temas" (position, catalog title, input) and "Artistas" (catalog name, input),
     each input seeded with the proposal. A group with no rows is not shown.
   - Guardar sends everything once; on success close and `router.refresh()`; on a refusal keep the
     modal open with the copy and the rows as edited.
   - No script detection and no conversion in `web`.
4. **`ReadableNamesButton.tsx` and placement.** Beside the "Temas" heading (`t("album.tracks")`)
   on the album page, only when `album.inLibrary && album.hasJapaneseNames`. One button for the
   whole album, all discs: the heading is the track list's single title (decided here, see
   Report).
5. **Two-line names.** In `TrackList.tsx`, when `track.titleEdited`, render the catalog title
   small under `track.title`. In the artist header, the same with `nameEdited`/`catalogName`.
   Everything else (`album.artist.name`, credits, `/downloads`, Mi música) already receives the
   effective value from `api` and needs no change.
6. **Searches keep the catalog.** `albums/[id]/page.tsx` line ~208 (`artistName={album.artist.name}`
   for the album torrent search) becomes `album.artist.catalogName`, next to the `albumTitle=
   {album.catalogTitle}` already there. `artists/[id]/page.tsx`'s `SearchArtistTorrentButton
   artistName={artist.name}` becomes `artist.catalogName`. Search the tree for any other place that
   sends `artist.name` or `track.title` into an action that searches (`grep -rn "artistName=\|query"
   src/components/music`) and switch it the same way.
7. **Messages** in both catalogs; `check-messages.mjs`.

## Contract obligations

Consumed from `../spec.md`:

| Key | Where | Does |
| :-- | :-- | :-- |
| `error.music.not_available` (existing) | query and mutation | the existing copy, modal closes |
| `error.music.track_not_in_album` | mutation | copy in the modal, rows kept |
| `error.music.artist_not_in_album` | mutation | copy in the modal, rows kept |
| `error.music.readable_name_too_long` | mutation | copy with `{ name }`, rows kept |
| `busyReason`'s key (`error.music.retag_busy`, existing) | mutation | its existing copy, rows kept |

`MusicTrack.title` and `MusicArtist.name` are effective values: never send them to a search
(Contract Freeze in `../plan.md`).

## Tests

`web` has no unit suite. Nothing here can fail silently except step 6, which is checked by hand in
the manual pass (the torrent modal's default query shows the Japanese name after a save) and named
in `../plan.md`'s Risks. No tests owed.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```
