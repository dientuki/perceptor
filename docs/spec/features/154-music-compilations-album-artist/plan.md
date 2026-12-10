---
title: Music Compilations, Track Artists and "Aparece en" — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Compilations, Track Artists and "Aparece en" (`plan.md`)

## Approach

Three pieces, all decided in `api`, with `web` and `worker` as consumers.

**The compilation flag.** `MusicAlbum.compilation` replaces the one test that exists today,
`isVariousArtists(artist.mbid)` in `services/api/src/music-acquisition/library-path.ts`, at its two
callers: `albumFolder()` (through `music-library-paths.service.ts`) and `buildMusicFileTags()`
(`music-file-tags.ts`). `isVariousArtists` survives only as one input of the derivation. The
derivation runs once, in `MusicRegistrationService.createAlbum()`
(`services/api/src/music/music-registration.service.ts`), the single place a `MusicAlbum` row is
created; each catalog mapper already knows the answer (`clients/itunes/mappers.ts` reads
`collectionArtistName`, `clients/discogs/mappers.ts` has `VARIOUS_ARTISTS_ID = 194`,
`music-playlists/spotify-album-registrar.ts` has the embed's `artistLine`), so `CatalogAlbum` gains a
`compilation` boolean the mappers fill and `createAlbum()` stores. A joined album (`150`'s
`findSameAlbumId`) keeps its own flag.

**Retags.** Both automatic retags reuse `144`'s `MusicRetagService.createRetag(tx, albumId,
origin)` (`music-acquisition/music-retag.service.ts`), which already locks the album, answers
`retag_running`/`retag_busy`/`clean_running` and skips adopted files — the same entry point `153`'s
cover rework drives in bulk. The switch (REQ-7) calls it inside its own transaction and refuses
with the returned key. The Setting (REQ-6) does **not** start retags itself: saving a changed
`music_compilations_album_artist` stamps `retagOwedAt` on every compilation album holding a
Perceptor-filed file, in one `updateMany` from `settings/`, and a one-minute sweep in
`music-acquisition/` (the `music-hold-release.service.ts` cron pattern) calls `createRetag` for each
marked album, clearing the mark when it starts and leaving it when the album is busy. The same sweep
runs once at boot. This one mechanism covers REQ-6's "start now", "retry when idle" and "survive a
restart", and keeps `settings/` free of a dependency on `music-acquisition/` (which would close a
module cycle). Rejected alternative: hooking "album became idle" into `TitleStatusService`
(`title-status/`), a leaf module that must not depend on the retag service.

**Track artists.** Each catalog mapper emits, per track, the artists the catalog itself separates
(REQ-10) as a new `CatalogTrack.artists` list. It is stored for **every** track as
`MusicTrack.creditedArtists` (JSON, the `artistMbids` precedent), because `ARTISTS` (REQ-15) applies
to every track and the separator Spotify uses (`,` + U+00A0) is erased by the current registrar
(`artistLine.replace(/\s/gu, ' ')`) before the credit is stored. For a compilation only, a
`MusicTrackArtist` row links each entry to a `MusicArtist` (REQ-11), resolved by MBID, then catalog
link, then unique normalized name (`normalizeArtistName`, already used by the registration's
namesake search), else created through the existing `ensureArtist()` path minus the discography.
"Mi música → Artistas" and `musicArtist(id)` widen `heldArtistWhere` (`music/ownership.ts`) with an
appearance clause; `MusicArtist.appearsOn` is a new field resolver.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the derivation, the linking and every GraphQL field the others read. |
| 2a | `web` | Reads `MusicAlbum.compilation`, `setMusicAlbumCompilation`, `MusicArtist.appearsOn`, `MusicTrack.artists` and the new Setting. |
| 2b | `worker` | Reads `MusicFileTags.artists` and writes `ARTISTS`. |

2a and 2b run in parallel once step 1's schema is generated: they share no file and no contract
between themselves. `worker` must ship with or after `api`: an older `api` answers a query
selecting `artists` with a validation error and every filing fails (see Risks).

## Contract Freeze

The `## GraphQL Contract Delta` of `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`MusicTrack.artists` is empty for a non-compilation**, although `creditedArtists` is stored for
  every track. The field is the linking view (REQ-14); the tag list travels separately in
  `MusicFileTags.artists`, which is filled for every track.
- **`MusicFileTags.artists` carries names, not ids**, and the worker never splits a credit
  (NFR-2). Splitting in Python "because the credit is right there" would reintroduce the guessing
  REQ-10 forbids.
- **`setMusicAlbumCompilation` refuses while busy** with the existing `retag_busy`/`retag_running`
  keys instead of saving and deferring like the Setting does. That asymmetry is in the spec
  (REQ-7 vs REQ-6) and is deliberate: the user is on the page and can wait; the Setting touches
  albums nobody is looking at.
- **`MusicArtistAppearance.tracks` lists only the linked tracks**, not the whole album.

## Migrations

One migration, `music_compilations_track_artists`, owned by `api`:

1. `MusicAlbum.compilation Boolean @default(false)`, `retagOwedAt DateTime?`,
   `retagOwedById String?` (the user recorded as the retag's `requestedById`, see Decisions), and
   `creditedArtistsBackfilledAt DateTime?` (the `128`/`139` per-album backfill marker pattern).
2. `MusicTrack.creditedArtists Json @default("[]")`.
3. New `MusicTrackArtist` (`music_track_artists`): `trackId` (cascade), `position`, `name`
   VarChar(512), `artistId Int?` (cascade on artist delete), `@@unique([trackId, position])`,
   index on `artistId`.
4. Backfill in the same SQL migration: `compilation = true` where the album's artist has the
   *Various Artists* MBID, or the artist's `source` is `ITUNES`, `DISCOGS` or `SPOTIFY` and its name is
   exactly `Various Artists` or `Various` (REQ-9; `SPOTIFY` added, see Decisions). Verified by
   `bin/mysql -e "select count(*) from music_albums where compilation"` against the count of the
   same `where` before the migration.
5. Boot passes (TypeScript, detached, idempotent): fill `creditedArtists` from stored data for
   albums with `creditedArtistsBackfilledAt` null, then link every compilation that has no
   `MusicTrackArtist` row (REQ-12). Neither calls a catalog (NFR-4) nor starts a retag (REQ-9).

Reversibility: dropping the migration loses the flags and links; the files on disk are unaffected
(only future filings and retags read them).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Spotify's U+00A0 separator erased before the split | `Seal, Mikey Dread` becomes one artist; no error | Split from the raw embed `artistLine` in the registrar, before the existing normalization; test with the measured `Seal, Mikey Dread` |
| Apple compilation linked before enrichment fills MBIDs | A combined bogus artist (`Seal & Mikey Dread`) is created and listed under Artistas | Link an `ITUNES` album only after `MusicEnrichmentService` settles it (`enrichmentCheckedAt` set), from the stored MBIDs; test that registration of an `ITUNES` compilation creates no `MusicTrackArtist` before enrichment |
| Artist row deleted under a link | `removeAlbum`/`removeArtist` delete an artist with `holdersOf() === 0`; the cascade silently drops UB40 from every "Aparece en" | `holdersOf()` counts `MusicTrackArtist` rows; fault-injected test |
| Owed mark never cleared or never honoured | Albums keep the old `ALBUMARTIST` forever, or retag every minute | The sweep clears the mark in the same transaction that creates the retag; tests for busy → kept, idle → started and cleared, removed album → no-op |
| Worker deployed against an older `api` | `musicFileDetails` with `artists` fails validation; every filing fails | Order of Work; `PERCEPTOR_TAG` is one version for all images (root `CLAUDE.md`) |
| Folder moves on flag change | A file filed under `Artist/` is re-pathed to `Recopilaciones/` on a later track | Unchanged `128` rule (album folder fixed at first filing); test that a flag flip after a filing keeps the stored folder |
| `heldArtistWhere` widened everywhere | `removeArtist` on an appearance-only artist deletes it and its links | Only the library page and `findArtist` use the widened clause; `removeArtist` keeps the old one (see Decisions) |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli web npx --no tsc --noEmit
bin/npm web test
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/comments
bin/cli api npx prisma migrate status
```

Manual pass, with `music_enabled` on and a test library under `Music-dev`:

1. Settings → Música shows "Artista de recopilaciones" = `Various Artists`; saving it blank shows the
   error (AC-7).
2. Paste `https://open.spotify.com/album/564QhHk9uWBLfCSG1guclu`: the album page shows the
   compilation checkbox on and 13 tracks (AC-3). Acquire; check with
   `ffprobe -show_entries format_tags` that files sit under `Recopilaciones/50 First Dates (…)/`
   with `ALBUMARTIST`, `COMPILATION=1`, `ARTIST=Seal, Mikey Dread` and two `ARTISTS` (AC-1, AC-5c).
3. "Mi música → Artistas" lists UB40, Seal, Mikey Dread; UB40's page shows only "Aparece en"
   (AC-5b). A second user sees none of them.
4. Paste *Smash* (The Offspring): checkbox off, filed under `The Offspring/Smash/` (AC-3).
5. Register a Howard Shore soundtrack from Apple (AC-2), switch it on before acquiring (AC-3b).
6. Change the Setting to `Varios` while one album has a track downloading: the others retag within a
   minute, the busy one after its track files; restart `api` in between (AC-4, AC-4b).
7. Toggle the switch off on a filed compilation (AC-5, AC-5d), and during a download (AC-8).
8. After the migration on a copy of the dev database: an old MusicBrainz *Various Artists* album
   reads `compilation: true` with no retag started (AC-6).

## Decisions the spec left open

- **`creditedArtists` on every track.** The spec's data model names only `MusicTrackArtist`, for
  compilations. REQ-15 needs the separated names for every track and REQ-12 needs them again when
  an album is switched on, so they are stored per track as catalog data; links stay
  compilation-only, as specified.
- **Owed retag author.** `MusicAlbumRetag.requestedById` is required but read nowhere. The owed
  retag records the user whose save or switch caused it, kept in `MusicAlbum.retagOwedById`.
- **REQ-6 latency.** The Setting's retags start on the next sweep tick (at most one minute), not
  inside the `updateSettings` request.
- **Backfill includes `SPOTIFY`.** REQ-9 names Apple and Discogs; a `152` album whose artist row is
  named `Various Artists` is included too, matching REQ-2.
- **Old tracks keep one artist.** The `creditedArtists` backfill uses only stored data: one MBID →
  one artist named by the credit; no MBID → the credit as one artist, except a `SPOTIFY` credit
  containing `, `, which is left empty (its separator was erased) and so links nothing and writes
  no `ARTISTS`; several MBIDs → entries linked by MBID only to rows that already exist, names taken
  from those rows. A re-registration or edition switch writes the full list.
- **Appearance-only artists are not removable.** `removeArtist` keeps the current
  `heldArtistWhere` (followed or owning an album); `web` hides "Quitar" when the artist is neither
  followed nor holds albums. Removing the compilation is how such an artist leaves the list.
- **A name-only artist (Spotify track artists, Apple credits) has no catalog link.** Following it
  fetches no discography until `140`'s catalog-link pass links it; this is accepted, since the
  spec puts discography for linked artists out of scope.
