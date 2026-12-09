---
title: Apple and MusicBrainz Album Union — api slice
service: api
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Apple and MusicBrainz Album Union — `api` (`api/plan.md`)

## Scope

`api` owns all of this feature's behaviour:
- the migration;
- the union of editions and the two new switches;
- the genre union, including the place reserved in filed tags;
- `reenrichMusicAlbum` with its claim;
- the three new error keys.

`api` does not render anything and writes no copy beyond the English messages in
`src/i18n/messages.en.ts`; `web` owns the Spanish. Writes stay inside `services/api/` and this
directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_album_union/` | Modified / New | `MusicAlbum.editionSource MusicCatalogSource?`, `MusicAlbumGenre.fromApple Boolean @default(false)` |
| `src/music/music-library.service.ts` | Modified | `editions()` union, `setEdition()` for `ITUNES`/`SPOTIFY` + `editionMbid`, Spotify switch back, claim check |
| `src/music/music-enrichment.service.ts` | Modified | `reenrich()`, Apple-genre-preserving writes, skip a MusicBrainz-selected album |
| `src/music/music-registration.service.ts` | Modified | flag an `ITUNES` album's genres `fromApple` in `createAlbum()` |
| `src/music/music-album-enrichment.resolver.ts` | New | `reenrichMusicAlbum` (or a method on `music-album.resolver.ts` if that file already hosts album mutations; follow the neighbour) |
| `src/music/spotify-album-tracks.ts` | New | the `SPOTIFY_ALBUM_TRACKS` token and its one-method port type |
| `src/music-playlists/spotify-album-registrar.ts` | Modified | extract `tracksOf(spotifyId)` from `register()` |
| `src/music-playlists/music-playlists.module.ts` | Modified | `{ provide: SPOTIFY_ALBUM_TRACKS, useExisting: SpotifyAlbumRegistrar }` |
| `src/music-acquisition/music-file-tags.ts` | Modified | `effectiveFilingGenres()` reserves the Apple genre's place |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_ENRICHMENT_UNSUPPORTED`, `MUSIC_ENRICHMENT_NOT_APPLICABLE`, `MUSIC_ENRICHMENT_IN_PROGRESS` |
| `src/music/music.resolver.ts` | Modified | `setMusicAlbumEdition`'s description only (the SDL comment in the spec) |

## Existing code to reuse

- `MusicLibraryService.switchEdition()`: the only place tracks of an album are replaced. It already
  applies `144` REQ-12, `146` and `126` REQ-9 (unwind, lock). Every new switch goes through it.
- `MusicLibraryService.setEdition()`'s MusicBrainz branch: `musicBrainz.release()`, the
  `NotFoundException` → `edition_not_in_album` mapping and the `releaseGroupMbid !== album.mbid`
  check. Reuse it for `ITUNES`/`SPOTIFY`, do not copy it.
- `MusicLibraryService.editions()`'s MusicBrainz mapping. Lift it into one private function and use
  it for both the `MUSICBRAINZ` album and the union's tail.
- `appleEditionList()` / `setAppleEdition()`: the Apple half and the Apple switch-back. The latter
  already clears `mbid`/`editionMbid`/`enrichmentCheckedAt` and enqueues `enrichment.enrich()`;
  add `editionSource: null`.
- `MusicEnrichmentService.matchMusicBrainz()` / `searchByTitle()` / `chooseRelease()`: the whole
  matching. `reenrich` must not grow a second matcher; split `matchMusicBrainz` into a pure "find"
  that returns the release (or `null` plus whether the Apple lookup failed) and the existing writer.
- `writeMusicBrainz()`: keep its write for the first enrichment. The search again needs a replacing
  write guarded on the previous `mbid`. Share the per-track update loop (`matchTracks`) and the
  genre write between them rather than copying.
- `ensureGenres()` (`src/music/rows.ts`): genre rows.
- `rankedGenres()` (`src/music/catalog/types.ts`) and `CatalogSourcesService.album()`: Apple's genre
  for the search again (`primaryGenreName`, via `clients/itunes/mappers.ts`).
- The Redis `SET NX` claim pattern of `music:discography:<artistId>` in
  `music-registration.service.ts`, including its release in a `finally`.
- `MUSIC_TORRENT_ATTACHER` (`src/music-acquisition/music-fallback.service.ts`): the `ModuleRef`
  token pattern for reaching a provider of a module that imports yours.
- `parseEditionReference()` in `music.resolver.ts`: unchanged, still enforces exactly one argument.
- `ownedAlbum()` / `ownedAlbumWhere()` (`src/music/ownership.ts`): the ownership gate for the new
  mutation, answering `error.music.not_available`.

## Steps

1. **Migration.** Add both columns. Run `prisma migrate dev` through the throwaway container
   approach the repo uses when the dev stack is down, or `bin/npm api run prisma:migrate` with it
   up. Check `prisma generate` output compiles.
2. **Error keys.** Add the three keys and their English messages:
   - `enrichment_unsupported` (`BadRequest`): "This album is not completed from MusicBrainz.";
   - `enrichment_not_applicable` (`BadRequest`): "The selected edition already comes from
     MusicBrainz.";
   - `enrichment_in_progress` (`Conflict`): "This album is already being searched on MusicBrainz.".
3. **Registration genre flag.** In `createAlbum()`, an `ITUNES` content writes its genre links with
   `fromApple: true`. Nothing else at registration changes.
4. **Genre writers keep Apple's genre.** In `writeMusicBrainz()` and `inheritArtistGenres()`:
   - delete only `{ albumId, fromApple: false }`;
   - create the new links with `skipDuplicates`, so a MusicBrainz genre equal to Apple's keeps the
     single flagged row (same `genreId`, the composite key).

   `apply()`'s Discogs fill (`genreCount === 0`) is unchanged.
5. **Filing cut.** In `effectiveFilingGenres()`, select `fromApple`. When a flagged row exists and
   `max >= 1`:
   - take the flagged genre;
   - add the top `max - 1` of the others by the existing `topGenres` order.

   Overrides (`144`) and the artist fallback are unchanged. The written order follows `topGenres`'
   order with the Apple genre appended last, unless the spec's AC needs otherwise.
6. **Union of editions.** In `editions()`:
   - a `MUSICBRAINZ` album: unchanged;
   - an `ITUNES` album with `mbid`: `appleEditionList()` + the MusicBrainz tail;
   - a `SPOTIFY` album with `mbid`: one synthesized row (`source: SPOTIFY`, `sourceId`, title,
     `firstReleaseDate`, track count from the album's tracks) + the tail;
   - a `SPOTIFY` album without `mbid`, or a `DISCOGS` album: `edition_unsupported` (keep
     `assertEditable`, narrowed).

   `selected`:
   - when `editionSource === MUSICBRAINZ`, only the tail row equal to `editionMbid`;
   - otherwise only the own selected row, and every tail row reads `false`.

   A MusicBrainz failure in the tail is caught, logged, and leaves the own editions (NFR-2). Only
   the tail call is wrapped, never the Apple read.
7. **Switch to a release.** In `setEdition()`, accept `editionMbid` for `MUSICBRAINZ`, and for
   `ITUNES`/`SPOTIFY` when `mbid` is set. With no `mbid` on `ITUNES`, answer
   `edition_not_in_album`.
   - Fetch the release, then the same group check.
   - Call `switchEdition()` with `{ editionMbid, barcode, editionSource: MUSICBRAINZ }`. Keep
     `mbid`, `enrichmentCheckedAt` and genres.
   - A MusicBrainz `ServiceUnavailable` propagates as `catalog_unavailable`, before anything is
     unwound: `release()` is called before `switchEdition()`.
   - Same-selection no-op: `editionSource === MUSICBRAINZ && editionMbid === requested`.
8. **Switch back.** Both paths write `editionSource: null`:
   - `ITUNES`: `setAppleEdition()`. Its no-op check must also require `editionSource === null`, or
     switching back to the edition that was selected before the release is refused as a no-op.
   - `SPOTIFY`: `editionSourceId` equal to the album's `sourceId` is the only accepted id, else
     `edition_not_in_album`. It is a no-op when `editionSource` is `null`. Otherwise read
     `tracksOf(sourceId)` through the `SPOTIFY_ALBUM_TRACKS` token (`ModuleRef.get(…, { strict:
     false })`), then call `switchEdition()` with `{ editionSource: null, mbid: null,
     editionMbid: null, enrichmentCheckedAt: null }` and fire `enrichment.enrich()` like
     `setAppleEdition()`.

   An embed failure keeps its own `playlist_unavailable` key.
9. **Registrar extraction.** Move the track-building half of `SpotifyAlbumRegistrar.register()`
   (embed read, `findOnApple`, `findOnMusicBrainz`, `inPlayingOrder`, the entry mapping) into
   `tracksOf(spotifyId): Promise<CatalogTrack[]>`, and have `register()` call it. `register()`'s
   behaviour is unchanged (its existing specs must stay green).
10. **Enrichment skips a selected release.** `run()` returns at once for an album with
    `editionSource === MUSICBRAINZ` (load the column in `load()`).
11. **Search again.** `MusicEnrichmentService.reenrich(albumId)`:
    - **Claim.** Take `music:enrich:<albumId>` (`SET NX`, a TTL well above one run, released in
      `finally`). If it is not taken, answer `enrichment_in_progress`.
    - **Refusals.** Load the album; refuse `MUSICBRAINZ`/`DISCOGS` with `enrichment_unsupported`,
      and `editionSource === MUSICBRAINZ` with `enrichment_not_applicable`.
    - **Find.** Run the pure find half of `matchMusicBrainz`. Pass an album view with `mbid: null`,
      so it searches as a first enrichment would. Run it outside `this.queue`.
    - **Apple failure.** If the Apple barcode lookup failed, answer
      `catalog_source_unavailable { source: ITUNES }`, unless a release was found anyway.
    - **Apple's genre.** For an `ITUNES` album, read it again from Apple
      (`catalog.album(ITUNES, editionSourceId ?? sourceId, …, storefront)`); a failure is the same
      `ITUNES` error.
    - **Replace, in one transaction guarded on the `mbid`, `editionSource` and `editionSourceId`
      read at the start:**
      - set `mbid`/`editionMbid` (or `null`), and the barcode only when the album has none;
      - null `recordingMbid`, `isrcs`, `artistMbids` and `recordingDisambiguation` on every track,
        then apply `matchTracks` (keep `artistCredit`, see the decision below);
      - replace the unflagged genres with the release group's, or the inherited ones, and upsert the
        flagged Apple genre;
      - stamp `enrichmentCheckedAt`.

      If the guard matched nothing, answer `enrichment_in_progress` (a switch got in between).
    - **Unique violation.** If the release group belongs to another album, write the no-match
      result.
    - **After the write.** Link the artist (`linkMatchedRelease`) as `matchMusicBrainz` does today.
    - **Errors.** A MusicBrainz failure anywhere before the write propagates as
      `catalog_unavailable` (NFR-2).
12. **`setEdition()` respects the claim.** If `music:enrich:<albumId>` is held, answer
    `enrichment_in_progress` before any read.
13. **Resolver.** Add `reenrichMusicAlbum(albumId: Int!): MusicAlbum!`, which checks
    `assertMusicEnabled()`, then ownership (`not_available`), then calls `reenrich`, then returns
    the album through the library's `loadAlbum` shape (genres included). Update
    `setMusicAlbumEdition`'s description to the spec's text.
14. Regenerate `schema.gql` by booting the app or the generator script. Check the diff:
    `reenrichMusicAlbum` and the two descriptions, nothing else.

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta: the operation shapes, `selected` semantics (REQ-2)
and every row of its error table, with the keys spelled as listed. In particular:
- `setMusicAlbumEdition` raises `enrichment_in_progress` while a search runs;
- `reenrichMusicAlbum` raises `catalog_source_unavailable` with `source: ITUNES` when Apple fails.

## Tests

Owed under Article IX. Each case must fail with its rule removed; check by fault injection, as the
repo does.

- `src/music/music-library.service.spec.ts`:
  - **Union list.** Own editions first, then the MusicBrainz tail. Defends against the tail
    replacing the Apple rows.
  - **Exactly one selected**, for both "enriched" and "switched" states. Defends against two radios
    checked.
  - **MusicBrainz failure in the tail** returns the Apple rows.
  - **Switch to a release** writes the release's tracks with `editionSource: MUSICBRAINZ` and leaves
    `source`/`sourceId`/title/cover/genres.
  - **A release of another group**, and `editionMbid` on an `ITUNES` album without `mbid`: both
    `edition_not_in_album`, with nothing unwound.
  - **MusicBrainz down before the unwind.** Defends against a lost download for a failed switch.
  - **Apple switch back** clears `editionSource`. **Spotify switch back** uses the port's tracks.
  - **No-op rules** for both directions.
  - **A held claim** refuses `setEdition`.
- `src/music/music-enrichment.service.spec.ts`:
  - **Apple genre** survives `writeMusicBrainz` and `inheritArtistGenres`, and is not duplicated when
    MusicBrainz lists it.
  - **`run()` skips** a MusicBrainz-selected album.
  - **`reenrich`:**
    - replaces a previous match and clears stale track ids;
    - writes no-match as `mbid: null`;
    - keeps everything on a MusicBrainz failure;
    - refuses with each of the three keys;
    - the guard rejects a concurrent switch;
    - does not wait on a blocked `queue`.
- `src/music-acquisition/music-file-tags.spec.ts` (or the existing spec covering
  `effectiveFilingGenres`):
  - 4 MusicBrainz genres plus Apple's at max 3 keeps Apple's;
  - max 1 is Apple's;
  - an override ignores the flag.
- `src/music-playlists/spotify-album-registrar.spec.ts`: the existing cases stay green after the
  extraction. Add one for `tracksOf` with a 2-disc layout.
- Not owed: the resolver wiring (covered by the service tests plus the schema diff) and the
  migration (no backfill logic).

## Done when

```bash
docker run --rm --user 1000:1000 -v "$PWD/services/api":/app -w /app -e HOME=/tmp node:26.13.1-alpine sh -c 'npm test --silent; ./node_modules/.bin/tsc --noEmit -p tsconfig.json'
docker run --rm --user 1000:1000 -v "$PWD":/repo -w /repo -e HOME=/tmp node:26.13.1-alpine node tools/comments/check.mjs api
```

Every suite is green, `tsc` reports 0 errors, the comments gate passes, and `git diff
services/api/src/schema.gql` shows only the spec's delta.

**Decision recorded here:** a search again keeps each track's `artistCredit`. Apple's credit cannot
be restored without re-reading every track, and a MusicBrainz credit written by the earlier match is
still correct for the same recording more often than not. Only the id fields are cleared.
