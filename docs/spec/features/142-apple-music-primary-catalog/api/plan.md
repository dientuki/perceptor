---
title: Apple Music as the primary music catalog — api slice
service: api
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Apple Music as the primary music catalog — `api` (`api/plan.md`)

## Scope

`api` does all of the work: the migration, the contract change, the priority flip, Apple-first
registration and discography with grouped editions and storefronts, MusicBrainz enrichment of Apple
and Spotify albums, the Spotify album link as its own source, and the Apple step for Spotify tracks
and playlist entries. It does not touch `web` (the edition modal and the badge are `web`'s),
`worker` (filing already omits a null MusicBrainz tag since `140`) or `music` (it matches whatever
titles are stored).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `SPOTIFY` in `MusicCatalogSource`; `MusicAlbum.editionSourceId`; model `MusicAlbumEdition`; `MusicTrack.sourceTrackId` |
| `prisma/migrations/<ts>_music_apple_primary_catalog/` | New | The migration in `../plan.md` |
| `src/music/catalog/types.ts` | Modified | `CATALOG_SOURCE_PRIORITY` = `ITUNES`, `MUSICBRAINZ`, `DISCOGS`; `SPOTIFY` in `CATALOG_SOURCE_NAMES`; `storefront` and `sourceTrackId` on the catalog album/track types |
| `src/music/catalog/album-match.ts` | Modified | Apple edition markers (`Deluxe Edition`, `Deluxe Version`, `Expanded Edition`, `Remastered`, `Bonus Track Version`, `Karaoke Version`, `Instrumental Version`, `Japan Edition`, `Special Edition`, `Anniversary Edition`) in `normalizeAlbumTitle`'s decorations, plus a `hasEditionMarker(title)` export |
| `src/music/catalog/editions.ts` | New | Pure: `groupEditions(summaries)` (REQ-6 grouping: same artist, same `primaryType`, same normalized title) and `defaultEdition(group)` (no marker, then earliest date, then lowest id) |
| `src/music/catalog/musicbrainz-release-match.ts` | New | Pure: REQ-8's release choice (barcode hit, else same normalized title, same track count, every duration within `max(3 s, 2 %)`; two or more means none) and `matchTracks(album, release)` (by disc and position, duration in window) |
| `src/clients/itunes/client.ts` | Modified | `storefront` parameter on every public method (default `US`); `searchSongs(term, storefront?, priority?)` (`entity=song`); `album()` returns each track's Apple `trackId` |
| `src/clients/itunes/mappers.ts`, `types.ts` | Modified | `trackId` → `sourceTrackId`; `collectionId` on song results |
| `src/music/catalog/catalog-sources.service.ts` | Modified | Pass `storefront` through to iTunes; expose `searchSongs` |
| `src/music/music-registration.service.ts` | Modified | Apple-first `syncDiscography` (priority order, storefronts, grouping into `MusicAlbumEdition` rows); `createAlbum` writes edition rows, `editionSourceId`, track `sourceTrackId`; a public `registerAppleCollection(collectionId, storefront, userId, opts)` reused by the Spotify paths; `addArtistByReference` for `ITUNES` runs linking from Apple's side |
| `src/music/music-catalog-link.service.ts` | Modified | REQ-3: for an `ITUNES` artist with no MBID, search MusicBrainz artists by name, link one whose URL relations point at the Apple id, else fall back to the existing overlap rule |
| `src/music/music-enrichment.service.ts` | Modified | A MusicBrainz step for `ITUNES`/`SPOTIFY` albums (REQ-8), run after registration and after an edition switch; MusicBrainz genres replace Apple's single genre; Discogs fill (REQ-9) keeps `140`'s rule; NFR-4 unique-violation handling |
| `src/music/music-library.service.ts` | Modified | `editions()` lists `MusicAlbumEdition` rows for `ITUNES`; `setEdition(albumId, { editionMbid } \| { editionSourceId })`; `switchEdition` takes a catalog track list instead of `MbReleaseDetail`; `SPOTIFY`/`DISCOGS` keep `edition_unsupported` |
| `src/music/music.resolver.ts` | Modified | The two optional arguments and the `invalid_catalog_reference` check |
| `src/music/entities/music-edition.entity.ts`, `music-album.entity.ts` | Modified | `MusicEdition.mbid` nullable, `source`, `sourceId`, `storefront`; `MusicAlbum.editionSourceId` |
| `src/music/rows.ts` | Modified | Map `editionSourceId`. **Do not reset or revert this file**: it holds the user's uncommitted `GENRE_INCLUDE`/`genreNames` change. Edit in place only |
| `src/music-playlists/spotify-link.service.ts` | Modified | `importAlbum` registers a `SPOTIFY` album from the embed page (REQ-11) or reuses a matching registered one; no release-group search |
| `src/music-playlists/spotify-track-resolver.ts` | Modified | An Apple step before the MusicBrainz search (REQ-12), injected so the corpus spec can stub it |
| `src/music-playlists/apple-track-match.ts` | New | Pure: choose the Apple song for a Spotify entry (same primary artist, `recording-match.ts`'s title normalization, duration in window, one best) |
| `src/clients/spotify-embed/parse.ts`, `client.ts` | Modified | `parseEmbedAlbum` also returns `releaseDate`, the cover, and the album's artist id (`relatedEntityUri`); track ids are already there |
| `src/i18n/messages.en.ts` | Modified | `edition_unsupported` text: "This album has only one edition." |

## Existing code to reuse

- `src/music/catalog/album-match.ts`: `normalizeAlbumTitle`, `normalizeArtistName`, `sameAlbum`.
  Grouping and the Spotify reuse check build on them; no second normalizer.
- `src/music/catalog/merge-search.ts`: unchanged; it already orders by `CATALOG_SOURCE_PRIORITY`.
- `MusicRegistrationService.createAlbum`, `syncSummary`, `findMatch`, `linkFollowers`,
  `ensureArtist`: the Apple path and both Spotify paths register through these.
- `MusicCatalogLinkService.link` and its `linkByUrl`/`linkByOverlap`/`isTaken`/`write`.
- `MusicEnrichmentService`'s queue (`run`, `record`, `enrichedFrom`), so MusicBrainz enrichment
  shares the serialization and `140`'s `enrichmentCheckedAt` semantics.
- `MusicBrainzClient.searchAlbumReleaseGroups`, `editionsOfReleaseGroup`, `release`,
  `artistUrlRelations`, `searchArtists`: every MusicBrainz read goes through its 1.1 s gate.
- `ItunesClient.albumByUpc`: REQ-8's barcode round-trip.
- `MusicLibraryService.switchEdition` and `lockEdition`: the edition switch for Apple albums, with
  `edition_locked` and `unwindForAlbums` exactly as `125`/`126` do it.
- `recording-match.ts`: `baseTitle`, `primaryArtist`, the title normalizer and `matchInEdition`
  for the Apple step and the reuse checks.
- `SpotifyTrackResolver.recordMatch`/`sharedMatch`/`own`: unchanged around the new step.
- `src/clients/request-gate.ts` priorities: a user's search and a link import run at user priority,
  discography and enrichment at `background`.

## Steps

1. Schema and migration (`../plan.md` § Migrations); `prisma:generate`.
2. Contract: entities, resolver arguments and the `invalid_catalog_reference` check; regenerate
   `schema.gql` and diff it against `spec.md`.
3. Priority constant and names (`types.ts`). Run the existing merge and registration specs and fix
   expectations that encoded MusicBrainz-first. Each such change is REQ-1, so name it in the test.
4. `ItunesClient` storefront parameter, `searchSongs`, `sourceTrackId` in the mappers.
5. `editions.ts` (pure) and its spec.
6. Registration: Apple-first discography with storefronts (REQ-4, REQ-5), edition rows, default
   edition, `registerAppleCollection`. An Apple collection already in a `MusicAlbumEdition` row
   never creates an album. A new collection that groups with an existing album becomes an
   edition row of it.
7. Linking from Apple's side (REQ-3).
8. `musicbrainz-release-match.ts` (pure) and its spec. Then the MusicBrainz enrichment step in
   `MusicEnrichmentService` (REQ-8, REQ-9, NFR-4).
9. Edition list and switch for `ITUNES` (REQ-13), re-running step 8's enrichment after a switch.
10. Spotify album link (REQ-11): parse the extra embed fields; register as `SPOTIFY` (disc split
    from the Apple or MusicBrainz match; artist per REQ-11); reuse a matching registered album; then
    enrich and acquire.
11. Apple step in `SpotifyTrackResolver` (REQ-12) via `apple-track-match.ts`; MusicBrainz fallback
    unchanged; corpus spec stubs Apple.
12. `messages.en.ts`, `bin/comments api`, typecheck, tests.

## Contract obligations

`api` exposes exactly `spec.md`'s delta:

- `MusicCatalogSource.SPOTIFY`.
- `MusicEdition { mbid: String, source: MusicCatalogSource!, sourceId: String!, storefront: String, …unchanged }`.
  For a `MUSICBRAINZ` edition, `sourceId` is the release MBID and `storefront` is null.
- `MusicAlbum.editionSourceId: String`.
- `setMusicAlbumEdition(albumId: Int!, editionMbid: String, editionSourceId: String)`.

Errors, as listed in `spec.md`: `invalid_catalog_reference` for both/neither or the argument that
does not fit the album's source; `edition_not_in_album`; `edition_unsupported` for `SPOTIFY`/
`DISCOGS` (new English text); `edition_locked`; `catalog_source_unavailable` with `source` when
Apple fails on the edition list or switch. `importSpotifyLink` never raises
`spotify_album_no_match` for an album link.

The delta is read-only. If it is wrong, stop and report.

## Tests

Article IX: these units fail silently and are owed a spec, each case verified to fail with its
guard removed:

- `src/music/catalog/editions.spec.ts`: grouping by type and normalized title with real Apple
  titles (`Ghostlights` + `Ghostlights (Deluxe Edition)` grouped; `Ghostlights - Single` not;
  `Greatest Hits` vs `Greatest Hits, Vol. 2` not); default edition order.
- `src/music/catalog/musicbrainz-release-match.spec.ts`: barcode hit; count-and-duration hit; one
  duration out of window means no match; two candidates mean none; per-track copy skips a track
  whose duration is out of window.
- `src/music/music-registration.service.spec.ts` (extend): Apple identity wins over MusicBrainz in
  a discography; a later deluxe collection joins the existing album as an edition; a second
  storefront's collection is de-duplicated by id; with iTunes off, MusicBrainz identity (REQ-2).
- `src/music/music-enrichment.service.spec.ts` (extend): MusicBrainz fills ids, ISRCs,
  disambiguation and genres but never a title or duration; an `mbid` unique violation leaves the
  album unenriched and does not throw.
- `src/music/music-library.service.spec.ts` (extend): Apple edition switch replaces tracks and
  re-enriches; `edition_locked`; `invalid_catalog_reference`; `edition_unsupported` on `SPOTIFY`.
- `src/music-playlists/spotify-link.service.spec.ts` (extend): album link registers `SPOTIFY` with
  the embed's titles and order; reuse of a matching album; no reuse of a deluxe twin; Apple down
  still registers.
- `src/music-playlists/apple-track-match.spec.ts`: same artist and duration in window picks;
  another artist or duration out of window does not.
- `src/clients/itunes/client.spec.ts` (extend): `country` follows the storefront argument and
  defaults to `US`.
- `src/music-playlists/recording-match.corpus.spec.ts`: unchanged expectations, with the Apple
  step stubbed to no match.

Not owed: the entity and resolver argument plumbing (covered by the typecheck and the
`schema.gql` diff), and `messages.en.ts`.

## Done when

```bash
bin/cli api npx --no tsc --noEmit          # 0 errors
bin/npm api test                           # green, new suites included
bin/cli api npx prisma migrate status      # up to date
bin/comments api                           # PASS
git diff services/api/src/schema.gql       # exactly spec.md's delta
```

## Amendment 0.6.0 — albums a catalog flattens to one disc

Scope: REQ-24, REQ-25, AC-17, AC-18 (unit) and AC-16 (manual). No migration, no contract change.

Files:
- `src/music/catalog/musicbrainz-release-match.ts` — `matchTracks`.
- `src/music/catalog/musicbrainz-release-match.spec.ts` — new cases.

Reuse: `inPlayingOrder` (playing order, copies the array), `withinDurationWindow` (the window),
`chooseRelease`/`preferredOfOneGroup` (unchanged), `MusicEnrichmentService.writeTracks` (already
iterates `matchTracks`' pairs, so it needs no edit). Do not add a second matcher beside
`sameDurations`; that one serves REQ-11's disc-less embed list and stays as it is.

Steps:
1. Add a private `discCount(tracks)` = number of distinct `discNumber`s.
2. In `matchTracks`: when `discCount(album) !== discCount(release)` and
   `album.length === release.length`, zip `inPlayingOrder(album)` with `inPlayingOrder(release)`
   by index and keep the pairs inside `withinDurationWindow`. Otherwise keep today's slot pairing.
   Update the locator to `// Spec 142, REQ-8 REQ-24`.
3. Touch nothing that writes `discNumber`/`position` (REQ-25).

Tests (Article IX — a wrong pairing writes wrong ids into filed tags with no error anywhere;
verify each case fails with the new branch removed or forced on):
- `chooseRelease`: a one-disc album of 4 tracks against a release of discs 2+2 with the same
  durations in playing order is chosen (REQ-24).
- AC-17: the same, with one duration outside the window in playing order, chooses none.
- AC-18: album discs 3+2 against release discs 2+3 (same count, same disc count) with durations
  that only line up in playing order chooses none.
- `matchTracks`: the flattened case pairs each album track with the release track at the same
  playing-order index (assert release disc/position per album position), and skips one whose
  duration is out of window.
- `matchTracks`: different disc counts and different track counts still pair by slot.

Done when: typecheck 0 errors, `bin/npm api test` green, `bin/comments api` PASS,
`git diff services/api/src/schema.gql` empty.

## Amendment 0.7.0 — releases titled differently from their release group

Scope: REQ-26, REQ-27, NFR-7, AC-19 (manual), AC-20 and AC-21 (unit). No migration, no contract
change. Read `../plan.md` § Amendment 0.7.0 for the decisions and the risks.

Files:
- `src/clients/musicbrainz/client.ts`: new `searchAlbumReleases(title, artist)`.
- `src/clients/musicbrainz/types.ts`: `MbRawRelease` gains `'artist-credit'?: MbRawArtistCredit[]`.
  Add a search body type and an `MbReleaseSearchHit` (an `MbEdition` plus `releaseGroupMbid`,
  `artistMbid`, `artistName`).
- `src/clients/musicbrainz/mappers.ts`: map a hit by reusing `mapEdition` and the credit helpers
  `mapReleaseGroup` already uses (`creditText`, first credit's `artist.id`).
- `src/music/musicbrainz-releases.ts`: new pure `releaseSearchTitle(title, artistName)` (REQ-27).
- `src/music/music-enrichment.service.ts`: the fallback inside `findMusicBrainz`.
- Specs: `client.spec.ts`, `musicbrainz-releases` (new or existing spec file),
  `music-enrichment.service.spec.ts`.

Reuse: `request` and `escapeLucene` plus `ALBUM_SEARCH_LIMIT` in the client, following
`searchAlbumReleaseGroups`. Also `mapEdition`, `withoutArtistPrefix`, `sameReleaseTitle`,
`normalizeArtistName`, `preferredReleases`, `chooseRelease`, `countryOfArtist` and
`EditionOfGroup`. Do not add a second release matcher; the fallback ends in the same
`preferredReleases` → `chooseRelease` pair.

Steps:
1. Client: `searchAlbumReleases(title, artist)` sends `/release` with the query
   `release:"<title>" AND artist:"<artist>"` and `limit` = `ALBUM_SEARCH_LIMIT`, `'empty'`
   on 400 like the group search. It maps each `releases[]` entry to a hit and drops one without a
   `release-group` id.
2. `releaseSearchTitle(title, artistName)`:
   - apply `withoutArtistPrefix`;
   - remove bracketed parts, nested ones included, by repeatedly removing the innermost
     `(…)`/`[…]` until none is left;
   - drop a leading "The " (case-insensitive) and trim;
   - when the result is empty, return the original title.
   Example: `The Who- The Greatest Hits & More [International Version (Edited)]` with `The Who`
   becomes `Greatest Hits & More`.
3. `findMusicBrainz`, non-barcode branch: when `preferredReleases` returned `[]`, call a private
   `findByReleaseTitle(album, artistMbid)`:
   - Make one `searchAlbumReleases(releaseSearchTitle(album.title, album.artistName), album.artistName)`.
   - Keep a hit when all three hold:
     - `sameReleaseTitle(album.title, hit.title, album.artistName)`;
     - `hit.trackCount === album.tracks.length`;
     - the artist matches: with `artistMbid`, `hit.artistMbid === artistMbid`; otherwise
       `normalizeArtistName(hit.artistName) === normalizeArtistName(album.artistName)`.
   - Turn the kept hits into `EditionOfGroup[]` and run `preferredReleases(…, originOf, passes)`
     with `originOf = () => ({ year: null, country })`. Get `country` from `countryOfArtist`, only
     when more than one hit survives, mirroring the existing code. Use the same `chooseRelease`
     predicate.
   - Return the releases and, for REQ-20, the chosen release's group's `artistMbid` from the hit.
   - `findMusicBrainz` then runs its final `chooseRelease` over those releases, and sets
     `matchedArtist` from the hit when the release came from the fallback.
4. Errors: a thrown search (`catalog_unavailable` after retries) must behave like a thrown group
   search does at the same call sites today. Read how `enrich`/`reenrichClaimed` treat a throw from
   `findMusicBrainz` and keep that; do not catch it into "no match".
5. Locators: `// Spec 142, REQ-26` on the fallback and the client method, `// Spec 142, REQ-27` on
   the helper.

Tests (Article IX: a wrong release writes another recording's ids into filed tags with no error):
- `client.spec.ts`: the URL path `/ws/2/release`, the exact query string and `limit=25`; mapping of
  `release-group.id`, the first credit's id and name, and the `media` track counts.
- `releaseSearchTitle`: The Who's title gives `Greatest Hits & More`; a nested bracket is removed
  whole; a leading "The" is dropped; a title that is only a bracket is returned as is.
- `music-enrichment.service.spec.ts`:
  - The fallback finds the release when the group title differs: the group is *Greatest Hits*, and
    the search returns a 2-disc release titled *Greatest Hits & More*; with 0.6.0's playing order
    the album gets the group's `mbid` (AC-19 in unit form).
  - AC-20: passing hits of two groups give no match.
  - AC-21: an album matched through its group title calls `searchAlbumReleases` zero times.
  - A hit by a namesake (another artist MBID while the artist is linked) is ignored.
  - A hit with another track count is ignored without a `release()` lookup.
  - The barcode path never calls the search.
  Verify each case fails with its guard removed and note it in the report.

Done when: typecheck 0 errors, `bin/npm api test` green, `bin/comments api` PASS,
`git diff services/api/src/schema.gql` empty.
