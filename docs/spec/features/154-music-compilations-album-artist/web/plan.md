---
title: Music Compilations, Track Artists and "Aparece en" — web slice
service: web
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Compilations, Track Artists and "Aparece en" — `web` (`web/plan.md`)

## Scope

`web` shows and edits what `api` decides: the album artist Setting in Settings → Música, the
compilation checkbox on every album page, the "Aparece en" group on an artist's page, and each
compilation track's artists as links. It derives nothing: whether an album is a compilation, who
appears on it and which artists are listed all come from `api`.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/settings/MusicLibraryPanel.tsx`, `SettingsForm.tsx`, `src/actions/settings.ts` | Modified | "Artista de recopilaciones" field, sent with the other Música keys |
| `src/components/music/CompilationToggle.tsx` | New | Checkbox + action, inline error, "the folder does not move" note when a file is filed |
| `src/actions/music.ts` | Modified | `setMusicAlbumCompilationAction`; `compilation`, `appearsOn`, `tracks { artists }` in the album and artist queries |
| `src/types/music.ts` (or the existing music types file) | Modified | Hand-typed `compilation`, `MusicTrackArtist`, `MusicArtistAppearance` |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Renders `CompilationToggle` |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | "Aparece en" group; "Quitar" hidden for an appearance-only artist |
| `src/components/music/TrackList.tsx` | Modified | Compilation track artists as links to their pages |
| `messages/en.json`, `messages/es.json` | Modified | New strings and `error.setting.expected_album_artist` |

## Existing code to reuse

- `src/components/music/ArtistAlbumGroup.tsx` — the accordion with the Bajado/Todo filter; "Aparece
  en" is one more instance, with `isDownloadedAlbum` from `src/lib/music-artist-groups.ts`. Do not
  write a second accordion.
- `src/components/music/AlbumCard.tsx` — the card inside the group; the linked track titles go
  under it.
- `src/components/settings/MusicLibraryPanel.tsx` — the existing "Carpeta de recopilaciones" field
  is the pattern for the new one.
- `src/components/music/RetagAlbumButton.tsx` / `AlbumRetagStatus.tsx` — after a successful switch
  that started a retag, refresh the page so `144`'s progress shows; no new progress UI.
- `src/lib/graphql-client.ts`'s `fetchGraphQL` and the existing `extensions.i18n` error handling in
  `src/actions/music.ts`.

## Steps

1. Types and queries: add the fields to the album and artist reads.
2. Settings: the field, its label/help, sent on every save of the Música tab; the error renders
   beside it.
3. `CompilationToggle` on the album page: optimistic off, on error revert and show the translated
   key (`retag_busy`, `retag_running`, `not_available`, `type_disabled`); on success
   `router.refresh()`.
4. Artist page: "Aparece en" after the type groups, hidden when `appearsOn` is empty, each album
   card listing its linked track titles; hide "Quitar" when `!artist.followed &&
   artist.albums.length === 0`.
5. Track list: on a compilation, each `track.artists` entry with an `artist` links to
   `/music/artists/<id>`; one with `artist: null` is plain text.
6. Messages in `en` and `es` (Rioplatense register for `es`).

## Contract obligations

Consumes `../spec.md` § GraphQL Contract Delta. Errors it must handle and show:
`setMusicAlbumCompilation` → `error.media.type_disabled`, `error.music.not_available`,
`error.music.retag_running`, `error.music.retag_busy` (each: checkbox returns to its previous value,
message beside it); `updateSettings` → `error.setting.expected_album_artist` (beside the field,
stored value unchanged).

## Tests

- `CompilationToggle` — a refused action reverts the checkbox and shows the message (AC-8); the
  silent failure is a checkbox that reads "on" while the album is not.
- Artist page grouping helper, if logic is added to `src/lib/music-artist-groups.ts` — an
  appearance-only artist yields only the "Aparece en" group and no Remove.
- Nothing else here can fail silently: the settings field and links are rendered values checked in
  the manual pass.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web test
bin/comments web
```
