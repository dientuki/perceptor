---
title: Music Compilations, Track Artists and "Aparece en" — api slice
service: api
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Compilations, Track Artists and "Aparece en" — `api` (`api/plan.md`)

## Scope

`api` owns everything decided in this feature: the migration and backfills, deriving the
compilation flag at registration, separating and storing track artists, linking a compilation's
track artists to `MusicArtist` rows, the widened artist listing, the `appearsOn`/`artists`/
`compilation` fields, `setMusicAlbumCompilation`, the `music_compilations_album_artist` Setting, the
owed-retag mark and sweep, and the new values in `MusicFileTags`. It does **not** write tags
(`worker` does, from `MusicFileTags.artists`) and renders nothing (`web`). It never moves or
deletes a library file (Article XII).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_compilations_track_artists/` | Modified / New | Columns and table from `../plan.md` § Migrations, with the compilation backfill SQL |
| `prisma/seeds/settings.ts` | Modified | `music_compilations_album_artist = Various Artists` |
| `src/settings/settings.catalog.ts`, `settings.service.ts` | Modified | New kind `tag_text` (trim, 1–255 chars) and `SETTING_EXPECTED_ALBUM_ARTIST`; changed value stamps `retagOwedAt` |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `error.setting.expected_album_artist` |
| `src/music/catalog/types.ts` | Modified | `CatalogAlbum.compilation`, `CatalogTrack.artists: CatalogTrackArtist[]` (`name`, `mbid`, `source`, `sourceId`) |
| `src/clients/musicbrainz/mappers.ts`, `src/clients/itunes/mappers.ts`, `src/clients/discogs/mappers.ts`, `src/music-playlists/spotify-album-registrar.ts`, `src/music/spotify-album-tracks.ts` | Modified | Emit `compilation` and per-track `artists` (REQ-2, REQ-10) |
| `src/music/rows.ts` | Modified | `trackData()` writes `creditedArtists` |
| `src/music/track-artists.ts` | New | Pure: split rules per source, normalization, resolution order (REQ-10, REQ-11) |
| `src/music/track-artist-links.service.ts` | New | Links a compilation's tracks to artists (REQ-11, REQ-12) |
| `src/music/music-registration.service.ts` | Modified | Stores `compilation`; links after create (after enrichment for `ITUNES`); `ensureArtist` variant with no discography |
| `src/music/music-enrichment.service.ts` | Modified | Copies `artists` into `creditedArtists` with `artistMbids`; links an `ITUNES` compilation once settled |
| `src/music/music-library.service.ts` | Modified | `writeEdition` relinks (REQ-12); `holdersOf` counts links; artists page and `findArtist` use the widened clause; `removeArtist` does not |
| `src/music/ownership.ts` | Modified | `appearanceArtistWhere(userId)` and `listedArtistWhere(userId)` = held OR appearance |
| `src/music/music-album.resolver.ts`, `src/music/music-artist.resolver.ts`, `src/music/music-track.resolver.ts`, entities | Modified | `compilation`, `setMusicAlbumCompilation`, `appearsOn`, `MusicTrack.artists` |
| `src/music/music-compilation.service.ts` | New | `setCompilation(albumId, userId, value)`: ownership, lock, link/unlink view, `createRetag` in the same transaction |
| `src/music-acquisition/library-path.ts`, `music-library-paths.service.ts` | Modified | `albumFolder` takes `compilation: boolean` instead of `artistMbid` |
| `src/music-acquisition/music-file-tags.ts` + entity | Modified | `albumArtist`, `compilation`, `artists` per REQ-3/REQ-15 |
| `src/music-acquisition/music-owed-retag.service.ts` | New | One-minute cron + boot run over `retagOwedAt` (REQ-6) |
| `src/music/music-track-artists-backfill.service.ts` | New | Boot passes: `creditedArtists` from stored data, then link unlinked compilations |

## Existing code to reuse

- `music-acquisition/music-retag.service.ts` — `createRetag(tx, albumId, origin)` is the only way
  to start a retag; its busy keys are the switch's refusals. Do not reimplement the busy check.
- `music-acquisition/music-cover-rework.service.ts` — the bulk loop over albums calling
  `createRetag` and tolerating busy ones; the owed sweep follows it.
- `music-acquisition/music-hold-release.service.ts` — `@Cron` every minute plus a boot run; copy
  that shape for the owed sweep.
- `music/music-registration.service.ts` — `ensureArtist()` (create + `130` image lookup, `P2002`
  re-read), `findArtistId(source, sourceId)` and `normalizeArtistName()` for REQ-11's resolution.
  Do not write a second artist-creation path; add a flag to skip the discography.
- `music/music-disambiguation-backfill.service.ts` / `music-metadata-backfill.service.ts` — the
  per-album `…BackfilledAt` boot-pass pattern for `creditedArtistsBackfilledAt`.
- `music/ownership.ts` — `heldArtistWhere`, `ownedAlbumWhere`; extend, do not inline new clauses
  in the service.
- `music-acquisition/library-path.ts` — `isVariousArtists`/`VARIOUS_ARTISTS_MBID` stay as the
  MusicBrainz input of the derivation.
- `settings/settings.service.ts` — `isFolderName`-style validator next to it for `tag_text`.

## Steps

1. Schema, migration (with the compilation backfill SQL) and seed.
2. `CatalogAlbum.compilation` and `CatalogTrack.artists` in the types and every mapper:
   MusicBrainz from the artist-credit list; Spotify by splitting the raw `artistLine` on
   `/, /u` **before** the registrar's whitespace normalization; Discogs from the track's
   `artists`; iTunes one entry (`credit`, `ITUNES`, `artistId`). `trackData()` stores them.
3. `track-artists.ts` (pure) and its spec.
4. Registration: store `compilation`; after `createAlbum` of a new compilation, link (non-`ITUNES`
   immediately, `ITUNES` after enrichment). Enrichment copies the matched release's `artists`
   into `creditedArtists` with the MBIDs, then links an `ITUNES` compilation.
5. `track-artist-links.service.ts`: per track, delete its link rows and recreate them from
   `creditedArtists`, skipping the album's own artist, resolving MBID → catalog link → unique
   normalized name → create (no discography; ambiguous name → `artistId` null, logged).
6. Filing: `albumFolder` and `buildMusicFileTags` read `album.compilation`; `albumArtist` becomes
   the Setting for a compilation; `artists` from `creditedArtists` names.
7. Setting `music_compilations_album_artist`: kind, validation, seed; on a changed value one
   `updateMany` sets `retagOwedAt`/`retagOwedById` on compilations with a Perceptor-filed track.
8. Owed sweep: every minute and at boot, for each marked album, in one transaction: `createRetag`;
   on success clear the mark; on a busy key keep it; an album removed meanwhile is gone with its row.
9. `setMusicAlbumCompilation`: `assertMusicEnabled`, ownership (`not_available`), lock, write the
   flag, link when switched on, `createRetag` when the album holds a filed file and refuse with its
   key (rolling back the flag) when busy; a manual or automatic retag clears `retagOwedAt`.
10. Listing: `listedArtistWhere` in `page()` (ARTISTS view, search included) and `findArtist`;
    `holdersOf` counts `MusicTrackArtist` rows; `removeArtist` unchanged.
11. Field resolvers: `MusicAlbum.compilation`, `MusicTrack.artists` (empty unless the album is a
    compilation), `MusicArtist.appearsOn` (owned compilations with a linked track, one query per
    artist page, not per album).
12. `writeEdition` (`151`) relinks after replacing the tracklist of a compilation.
13. Boot passes: `creditedArtists` backfill per `../plan.md` § Decisions, then link compilations
    with no link row.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta: `MusicAlbum.compilation`,
`MusicTrackArtist`, `MusicTrack.artists`, `MusicArtistAppearance`, `MusicArtist.appearsOn`,
`MusicFileTags.artists`, `setMusicAlbumCompilation(albumId, compilation)`, and the
`music_compilations_album_artist` key on `settings`/`updateSettings`, with the error table's keys:
`type_disabled`, `not_available`, `retag_running`, `retag_busy`, `setting.expected_album_artist`.
`musicFileDetails` and `musicRetagDetails` both answer `tags.artists`.

## Tests

- `src/music/track-artists.spec.ts` — Spotify splits on `,`+U+00A0 only (`Earth, Wind & Fire` with
  an ordinary space stays one); iTunes never splits; resolution order and the ambiguous-name null.
- `src/music/track-artist-links.service.spec.ts` — a compilation creates rows and new artists
  without a discography claim; the *Various Artists* album artist is never linked; an `ITUNES`
  compilation links nothing before enrichment; relink replaces, not appends.
- `src/music/music-compilation.service.spec.ts` — switch on/off with a filed file starts a retag;
  busy refuses with the key and leaves the flag unchanged (AC-8); not owned → `not_available`.
- `src/music-acquisition/music-owed-retag.service.spec.ts` — busy album keeps its mark, idle album
  starts and clears it, a second save leaves one mark, a removed album is skipped.
- `src/music-acquisition/music-file-tags.spec.ts`, `library-path.spec.ts` — compilation by flag
  (an `ITUNES` album with no MBID), Setting value as album artist, `artists` order; folder unchanged
  after a flip once a file is filed.
- `src/music/music-library.service.spec.ts` — appearance-only artist listed for the owner, hidden
  for another user and after the switch is off; `removeAlbum` keeps an artist that still has links.
- `src/settings/settings.service.spec.ts` — blank and 256-character album artist refused; a changed
  value marks only filed compilations; the same value marks nothing.
- Mapper specs (`clients/*/mappers.spec.ts`, `spotify-album-registrar` spec) — `compilation` and
  `artists` per catalog, including the measured `Seal, Mikey Dread`.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
bin/cli api npx prisma migrate status
```

All green, and `git diff services/api/src/schema.gql` matches `../spec.md` § GraphQL Contract
Delta.
