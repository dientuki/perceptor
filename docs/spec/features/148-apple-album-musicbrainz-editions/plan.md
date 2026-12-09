---
title: Apple and MusicBrainz Album Union — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Apple and MusicBrainz Album Union (`plan.md`)

## Approach

Everything new happens in `api`'s `src/music/`. `web` only shows what `api` returns and adds one
button.

**Editions.** The MusicBrainz half of the list already exists:
- `MusicLibraryService.editions()` (`src/music/music-library.service.ts`) maps
  `MusicBrainzClient.editionsOfReleaseGroup()` for a `MUSICBRAINZ` album.
- `appleEditionList()` does the same for an `ITUNES` album.

The union concatenates the two lists. No third mapping is added: the MusicBrainz row mapping becomes
one private function used by both branches.

**Switching.** Every switch already goes through `switchEdition()` (the `144`/`146` refusals, the
`126` unwind, the locked track replacement). A switch to a release reuses it with
`MusicBrainzClient.release()`'s tracks, which `setEdition`'s MusicBrainz branch already passes
there. A `SPOTIFY` album's switch back needs the embed page's tracks laid out into discs.
`SpotifyAlbumRegistrar.register()` (`src/music-playlists/spotify-album-registrar.ts`) already builds
exactly that list. Its track-building half is extracted into a public method and reached from
`MusicLibraryService` through a `ModuleRef` token, which is the `MUSIC_TORRENT_ATTACHER` pattern
(`music-fallback.service.ts`). `MusicPlaylistsModule` imports `MusicModule`, so a direct injection
would be a module cycle.

**Which edition is selected.** The new column `MusicAlbum.editionSource` is set to `MUSICBRAINZ`
only by a user's switch to a release, and cleared by any switch to an own edition. `editionMbid`
alone cannot tell a selected release from one enrichment matched (spec REQ-2).

**Genres.** `MusicAlbumGenre` gains a `fromApple` flag.
- Registration sets it on an `ITUNES` album's genre.
- `MusicEnrichmentService.writeMusicBrainz()` and `inheritArtistGenres()` stop deleting the flagged
  row: they replace only the unflagged ones.
- `effectiveFilingGenres()` (`src/music-acquisition/music-file-tags.ts`) reserves one of the
  `music_genres_max` places for the flagged genre. It serves both filing and retag, so one change
  covers both.

**Search again.** `MusicEnrichmentService` gains `reenrich(albumId)`. It runs the existing
`matchMusicBrainz()` without writing first, then replaces the previous match in one guarded
transaction.
- It runs **outside** the service's serial `queue`. The queue exists to keep background enrichments
  apart, and a user waiting on a button must not sit behind an artist's whole discography. Every
  MusicBrainz request still passes the one gate.
- A Redis claim `music:enrich:<albumId>` (`SET NX`, the `music:discography:<id>` pattern in
  `music-registration.service.ts`) keeps one search per album and is also checked by
  `setEdition()`.

**Alternatives rejected:**
- **Storing MusicBrainz releases in `music_album_editions`.** It would need a refresh rule. The list
  is cheap to read live (one gated request), and `125` already reads it live.
- **A worker job for the search.** Enrichment has always lived in `api`, and a request that waits a
  few seconds behind the gate is acceptable for a button press.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the new mutation, the three new error keys and every behaviour |
| 2 | `web` | Consumes `reenrichMusicAlbum` and the new keys. It can start once the contract below is frozen, but its manual check needs step 1 running |

The two can run in parallel once this plan is approved: `web`'s part does not depend on any field
`api` has not already published, apart from the mutation named in the spec.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`setMusicAlbumEdition` keeps its two nullable arguments.** It is tempting to add an `editionSource`
  argument now that one album mixes catalogs. The argument name already says the catalog
  (`editionMbid` is MusicBrainz), and `web` already sends the right one by `MusicEdition.source`.
- **`MusicAlbum.editionMbid` keeps meaning "where the track data comes from"**, set by enrichment
  too. Do not clear it on an Apple edition just because the edition is not "the" release: the
  album page links it, and `worker` tags it.
- **`editionSource` is not exposed.** `MusicEdition.selected` is the only reading of it. Adding it to
  `MusicAlbum` would be a second, unfrozen way to answer the same question.
- **`reenrichMusicAlbum` returns `MusicAlbum!`, not an outcome enum.** "No match" is the album with
  `mbid: null`, deliberately not an error (REQ-8).
- **A `SPOTIFY` album with no release group still answers `edition_unsupported`** for both
  operations. Do not list its single own edition: a one-row list with no alternative is what
  `edition_unsupported` already means.

## Migrations

1. `music_album_union`, two columns:
   - `MusicAlbum.editionSource MusicCatalogSource?` (nullable, no default);
   - `MusicAlbumGenre.fromApple Boolean @default(false)`.

   Both are safe on a populated table: `null` and `false` are today's meaning.
2. Backfill: none (spec NFR-4).
   - An album whose user had picked a MusicBrainz edition cannot exist yet.
   - The Apple genre of an album enriched earlier was already deleted, so there is nothing to flag.
     It comes back on a search again.

Reversible: dropping both columns loses only which release a user selected (the album would read as
on its own edition while holding a release's tracks until its next switch) and the Apple flag (the
genre would be replaced at the next enrichment).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Two editions read `selected` | `EditionModal` selects whichever comes first; a no-op switch "does nothing" on the wrong row, silently | `api` test: an enriched Apple album lists its matched release unselected; a switched one lists only the release selected |
| `writeMusicBrainz`'s `mbid: null` guard | A search again on an album that already has a match writes nothing and reports success with the old data | The search's write is its own guarded update, conditioned on the previous `mbid`, `editionSource: null` and `editionSourceId` (fault-injected test) |
| A background enrichment and a search again on one album | Both write; the second overwrites with a different match | The claim plus the same guarded write. A background run of a checked album already returns early |
| Enrichment re-runs on a MusicBrainz-selected album | REQ-8's title/duration match against MusicBrainz's own titles rewrites the selected release's ids | `run()` skips an album whose `editionSource` is `MUSICBRAINZ`, and `reenrich` refuses it (test) |
| Apple genre lost at enrichment | The flag is ignored by one of the two genre writers; the genre silently vanishes | Tests on both `writeMusicBrainz` and `inheritArtistGenres` paths, fault-injected by dropping the `fromApple: false` filter |
| Genre cut drops Apple's genre | `effectiveFilingGenres` sorts the flagged genre by votes and cuts it at 3 | Test with 4 MusicBrainz genres and max 3; and max 1 gives Apple's |
| Spotify switch back with no disc split | A 2-disc album comes back as 20 tracks on disc 1, enrichment can no longer match it | Reuse the registrar's layout step, never re-derive it; test that the layout callback is used |
| Search again behind the serial queue | The button hangs for minutes during an artist's discography fetch, with no error | `reenrich` does not enqueue on `this.queue` (test the ordering with a blocked queue) |

## Verification

The dev stack is not the place to run these (see memory: measuring without the dev stack). From the
repo root:

```bash
docker run --rm --user 1000:1000 -v "$PWD/services/api":/app -w /app -e HOME=/tmp node:26.13.1-alpine sh -c 'npm test --silent -- src/music src/music-acquisition src/music-playlists; ./node_modules/.bin/tsc --noEmit -p tsconfig.json'
docker run --rm --user 1000:1000 -v "$PWD/services/web":/app -w /app -e HOME=/tmp node:26.13.1-alpine sh -c './node_modules/.bin/tsc --noEmit -p tsconfig.json && node scripts/check-messages.mjs'
docker run --rm --user 1000:1000 -v "$PWD":/repo -w /repo -e HOME=/tmp node:26.13.1-alpine node tools/comments/check.mjs
```

Manual pass, on a stack running the new images (AC numbers from `spec.md`):
1. *Moonglow*: open Ediciones, count 9 rows, Apple selected (AC-1). Switch to the 2-CD release.
   Check the two discs, title, cover and the `music_albums` row (AC-2). Switch back (AC-3).
2. ZZ Top (album 1156): press "Volver a buscar en MusicBrainz" (AC-6). Then open Ediciones (AC-4).
3. An Apple album whose genre MusicBrainz lacks: search again, then check genres and the filed tag
   after "Actualizar etiquetas" (AC-5).
4. Start a download on *Moonglow* and switch (AC-7). Send a foreign MBID with `curl` against
   `/graphql` (AC-8).
5. Block `musicbrainz.org` from the `api` container (e.g. a bad `/etc/hosts` entry) and repeat
   editions, switch and search again (AC-9). Search again on the 2-CD selection and on a
   MusicBrainz album (AC-10). An unmatched Apple album (AC-11).
