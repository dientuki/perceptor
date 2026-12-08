---
title: Apple Music as the primary music catalog — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Apple Music as the primary music catalog (`plan.md`)

## Approach

This is a re-weighting of `140`, not a new pipeline. `140` already ships every moving part: the
iTunes client and its 20-a-minute gate (`services/api/src/clients/itunes/`), the merged search
(`src/music/catalog/merge-search.ts`), the catalog priority constant
(`src/music/catalog/types.ts`'s `CATALOG_SOURCE_PRIORITY`), artist links
(`src/music/music-catalog-link.service.ts`), the per-source discography merge
(`MusicRegistrationService.syncDiscography`/`syncSource`/`syncSummary`), the album matcher
(`src/music/catalog/album-match.ts`), background enrichment with its own queue
(`src/music/music-enrichment.service.ts`), and filing without MusicBrainz ids. `142` changes five
things on top of that, all inside `api`:

1. **Priority.** `CATALOG_SOURCE_PRIORITY` becomes `ITUNES`, `MUSICBRAINZ`, `DISCOGS`. Every
   reader of the constant (search merge, the discography loop) follows. With iTunes switched off
   the constant still yields MusicBrainz first, which is REQ-2 for free. No second priority list.
2. **Editions of an Apple album.** A pure grouping function sits beside `album-match.ts` and reuses
   its `normalizeAlbumTitle`. Its edition-marker list is extended with Apple's spellings. The
   groups are persisted in a new `MusicAlbumEdition` table, so a deluxe collection Apple publishes
   later joins its group on the next fetch instead of becoming a second album. The edition switch
   generalizes `MusicLibraryService.switchEdition`, which already unwinds and replaces tracks for a
   MusicBrainz release, to take a catalog track list. It does not add a second switch path.
3. **MusicBrainz as enrichment.** `MusicEnrichmentService` today skips MusicBrainz as a source to
   enrich *from*. It gains a MusicBrainz step for `ITUNES` and `SPOTIFY` albums. The release choice
   (REQ-8: barcode via iTunes UPC lookup, else track count plus every duration) is a new pure
   module, so the strict rule is unit-testable. The per-track copy of recording MBID, ISRCs,
   credits and disambiguation runs inside the same queue and gates the `140` enrichment already
   uses.
4. **Storefront.** `ItunesClient` keeps `US` as the default but takes a storefront per call. The
   only new inputs are the MusicBrainz artist's `country` (already on `CatalogArtist`) and the
   MusicBrainz release's country. No setting is added, as the user chose in `spec.md`.
5. **Spotify.** `spotify-link.service.ts`'s album path stops searching MusicBrainz release groups
   and registers the embed page as a `SPOTIFY` album through the same `createAlbum` path `140`
   uses for an external album. `SpotifyTrackResolver.resolve` gains an Apple step in front of its
   MusicBrainz search: an iTunes song search, then an album registered by the same code a
   discography fetch uses. The shared `SpotifyTrackMatch` table and the playlist run around the
   resolver are untouched, so a track link and a playlist entry still cannot match differently.

**Alternative considered: a fork of `140`'s registration for Apple-first albums.** Rejected: it
would duplicate `createAlbum`, `syncSummary` and the enrichment queue, and the two would drift.

**Alternative considered: re-identifying existing MusicBrainz albums at boot.** Rejected by REQ-14
and the user's choice. The production install's music data may be wiped by hand instead.

`web` changes little: the edition modal reads `source`/`sourceId` instead of `mbid`, the edition
button shows for `ITUNES` albums too, and `SPOTIFY` gets a badge label. `worker` and `music` do
not change. `worker` already omits a null MusicBrainz tag (`140` REQ-16), and `music` consumes
whatever titles registration stored.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api`: migration, enum, priority constant, `MusicEdition`/`setMusicAlbumEdition` contract | Owns the schema and the frozen SDL every other step reads |
| 2 | `api`: storefront in `ItunesClient`, grouping, Apple-first discography and registration | Needs the `MusicAlbumEdition` table from step 1 |
| 3 | `api`: MusicBrainz enrichment of Apple/Spotify albums | Needs Apple albums to exist (step 2) to have something to enrich |
| 4 | `api`: Spotify album link and Apple step in the track resolver | Reuses step 2's registration and step 3's enrichment |
| 5 | `web`: edition modal, edition button gate, `SPOTIFY` badge | Consumes the SDL from step 1; can start as soon as step 1 regenerated `schema.gql` |

Steps 2–4 are sequential inside `api`. Step 5 can run **in parallel** with steps 2–4 once step 1
has landed, because `web` only depends on the contract shape, not on what `api` registers.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`MusicEdition.mbid` stays, nullable.** `web` could key the modal on `sourceId` alone, but
  removing `mbid` would break the existing `MUSICBRAINZ` path that sends `editionMbid`. Both stay,
  and `sourceId` is the key `web` uses.
- **`setMusicAlbumEdition` keeps two optional arguments, not one generic `editionId`.** A single
  argument would silently accept an Apple id for a MusicBrainz album and fail as `not_in_album`
  much later. The pair makes the mismatch `invalid_catalog_reference` up front (AC-13).
- **No new field on `importSpotifyLink`'s result.** It is tempting to return how the album was
  resolved (Spotify, Apple, MusicBrainz). `album.source` already says it.
- **`error.music.spotify_album_no_match` stays in the key catalog.** It is no longer raised for an
  album link, but `web` still maps it, and removing the key is a separate clean-up.
- **No storefront setting.** REQ-5 derives it. Adding an admin field "while we're here" changes
  the frozen settings surface.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`
and `web` (Constitution, Article VIII).

## Migrations

1. `music_apple_primary_catalog`:
   - `MusicCatalogSource` gains `SPOTIFY`.
   - `music_albums.editionSourceId VARCHAR(191) NULL`.
   - New table `music_album_editions` (`id`, `albumId` FK cascade, `source`, `sourceId`,
     `storefront CHAR(2) NULL`, `title`, `releaseDate VARCHAR(10) NULL`, `trackCount INT`), unique
     `(source, sourceId)`, index `albumId`.
   - `music_tracks.sourceTrackId VARCHAR(64) NULL`.
2. Backfill: none. Every new column is nullable. Existing albums keep `editionSourceId` null, read
   as `sourceId`, and have no edition rows, which is right: they are `MUSICBRAINZ` (editions read
   live from MusicBrainz, as today) or single-edition `DISCOGS`/`ITUNES` rows from `140`.

Reversibility: dropping the table and columns loses only the grouping of Apple albums registered
after the change. Rolling the enum back fails while any `SPOTIFY` row exists, so a rollback means
deleting those albums first.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Grouping merges two different records with similar titles (`Greatest Hits` / `Greatest Hits Vol. 2`, `Ghostlights` / `Ghostlights - Single`) | Silent: one album shows the wrong edition's tracks and acquires them | Group only within the same type and the exact normalized title; the marker list strips edition words only, never numbers or volumes. `grouping.spec.ts` with real Apple titles, each case verified to fail when its guard is removed |
| MusicBrainz enrichment picks the wrong release | Silent and permanent: wrong MBIDs and ISRCs are written into filed tags, and a wrong `recordingDisambiguation` makes `139`'s matcher accept a live version | REQ-8's strict rule (UPC lookup round-trip, else equal track count and every duration in window); two candidates mean none. Per-track copy also requires that track's duration in window. Fault-injection tests |
| An Apple collection looked up in the wrong storefront answers empty | Silent: `lookupById` reads it as `not_found`, and the album is skipped with only a log line | Store the storefront on every edition row and always look the collection up in its own storefront. Test that a non-`US` edition is re-read with its storefront |
| `music_albums.mbid` is unique, and two Apple groups match one MusicBrainz release group | Background `P2002` in enrichment; the album stays unenriched with an unhandled rejection in the queue | NFR-4: catch the unique violation, leave the second album without MusicBrainz data, log it |
| Apple's gate (20/min) with two storefronts doubles a big discography's time | The discography claim (`music:discography:<id>`) expires mid-fetch and a second fetch starts | The claim is already refreshed after each album (`syncSource`); storefront reads go through the same loop. Live pass on a large artist (AC-2) |
| `recording-match.corpus.spec.ts` replays MusicBrainz answers only | With an Apple step in front, the corpus either hits the network or changes meaning | The Apple step is injected; the corpus spec stubs it as "no match", which keeps the replay exactly `129`'s. A new spec covers the Apple step |
| A Spotify album link reuses a different registered album (standard vs deluxe) | Silent: the wrong track list is acquired | Reuse only under REQ-8's track-count-and-duration rule, never by title alone. Test with a deluxe twin |
| `140`'s boot backfill (`MusicCatalogBackfillService`) re-runs linking under the new priority | Unwanted re-registration of existing artists' albums with Apple identity | REQ-14: its markers (`catalogLinksCheckedAt`, `enrichmentCheckedAt`) are already set on upgraded rows; the plan adds no new marker and no new boot pass |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/comments api
bin/cli web npx --no tsc --noEmit
bin/comments web
git diff services/api/src/schema.gql
```

The `schema.gql` diff must show exactly the `spec.md` delta: `SPOTIFY` in `MusicCatalogSource`,
`MusicEdition.mbid` nullable plus `source`/`sourceId`/`storefront`, `MusicAlbum.editionSourceId`,
and `setMusicAlbumEdition`'s two optional arguments.

Manual pass, on the dev stack with iTunes enabled. A live acquisition files into the production
library (`/mnt/perceptor`), so point dev's music path elsewhere or stop before downloading:

1. AC-1: search `Rise of the Triad`, add it, check the 30 Apple titles and, after enrichment,
   `music_albums.mbid`. Downloading it is the only way to see the seven YouTube matches; do it
   only with the library path repointed.
2. AC-2, AC-3: follow Beckett and 30 Minutes to Japan; compare the album list with Apple Music.
3. AC-4, AC-5: an artist with a deluxe edition and a title-track single; switch editions.
4. AC-6: a Japanese artist known to MusicBrainz with an album only on the `JP` storefront.
5. AC-7, AC-8, AC-9: the Spotify album link from the spec on a clean album and on the one from
   step 1; the Spotify track `Mistache`.
6. AC-10–AC-13: an Apple-only album; Apple cut (block `itunes.apple.com` in the `api` container);
   iTunes switched off; `setMusicAlbumEdition` with the wrong argument from the GraphQL playground.
7. AC-14: on a database with a MusicBrainz album already filed, remove and re-add it.
