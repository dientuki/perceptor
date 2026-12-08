---
title: Additional music catalogs — api slice
service: api
last_updated: 2026-12-06
status: Implemented
---

# PLAN: Additional music catalogs — `api` (`api/plan.md`)

## Scope

`api` owns everything that decides something in this feature:
- the migration and its backfill;
- the Discogs and iTunes clients;
- the catalog-neutral registration writer;
- search fan-out and merging;
- artist linking and the merged discography;
- enrichment and the boot pass;
- the cover fallback in filing;
- the nullable MBIDs in `MusicFileTags`;
- the three new settings;
- the new error keys.

It does not render anything (`web`), and it does not write tags (`worker`, which only turns four
fields optional). It does not touch YouTube matching or torrents: those read titles, positions and
durations, which a non-MusicBrainz album has.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_additional_catalogs/` | Modified / New | Enums, nullable MBIDs, `MusicArtistCatalogLink`, album source columns, backfill SQL (see `../plan.md` § Migrations) |
| `prisma/seeds/settings.ts` | Modified | Seed `discogs_token` (empty), `music_catalog_discogs_enabled`/`music_catalog_itunes_enabled` (`true`) |
| `src/settings/settings.catalog.ts` | Modified | `discogs_token: { kind: 'secret' }`, two booleans |
| `src/clients/request-gate.ts` | New | Serialized gate with a "N starts per window" limit and a `pause(ms)` for `Retry-After` |
| `src/clients/discogs/{client,types,mappers,errors,positions}.ts` | New | Discogs API v2: search, artist, artist releases, master, release |
| `src/clients/itunes/{client,types,mappers,errors}.ts` | New | iTunes Search/Lookup: search, artist albums, album tracks, UPC lookup |
| `src/clients/musicbrainz/{client,types,mappers}.ts` | Modified | `artistUrlRelations(mbid)` and `releaseGroupUrlRelations(mbid)` (`inc=url-rels`); URL → (source, id) parsing in `mappers.ts` |
| `src/music/catalog/types.ts` | New | `CatalogArtist`, `CatalogAlbum`, `CatalogTrack`, `CatalogSourceFailure` |
| `src/music/catalog/album-match.ts` | New | REQ-5's normalization and album matcher, pure |
| `src/music/catalog/merge-search.ts` | New | REQ-5's search merge, pure |
| `src/music/catalog/catalog-sources.service.ts` | New | Which sources are enabled (settings + token), adapters per source to the neutral shape |
| `src/music/music-search.service.ts` | Modified | Per-source fetch, timeout, cache, `unavailableSources`, merge, registered-row lookup by (source, sourceId) |
| `src/music/music-registration.service.ts` | Modified | Neutral writer; `addAlbum`/`addArtist` accept a catalog reference; merged `syncDiscography`; claim keyed by artist id |
| `src/music/music-catalog-link.service.ts` | New | REQ-11 linking |
| `src/music/music-enrichment.service.ts` | New | REQ-13 |
| `src/music/music-catalog-backfill.service.ts` | New | REQ-14 boot pass |
| `src/music/music.resolver.ts` | Modified | Optional `mbid`/`source`/`sourceId` arguments, reference validation |
| `src/music/music-library.service.ts` | Modified | `edition_unsupported` for an album with no MBID; `resumeIfPending` without an MBID |
| `src/music/rows.ts`, `src/music/entities/*.ts` | Modified | New fields, `catalogLinks`, nullable MBIDs, `trackData` from `CatalogTrack` |
| `src/music/artist-images.service.ts` | Modified | Skip artists with no MBID (lookup, boot pass, refresh task) |
| `src/music/music-metadata-backfill.service.ts`, `src/music/music-disambiguation-backfill.service.ts` | Modified | `where` adds `mbid: { not: null }` / `editionMbid: { not: null }` |
| `src/music-acquisition/music-cover.service.ts` | Modified | `CoverAlbum` with nullable MBIDs plus `coverOriginalUrl`; fallback candidate |
| `src/music-acquisition/music-filing.service.ts`, `entities/music-file-tags.entity.ts` | Modified | Nullable MBIDs; `artistMbids` falls back to `[]` when the artist has no MBID |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | Five new keys, two changed English texts |
| `src/schema.gql` | Regenerated | Never hand-edited (Article IV) |
| `services/api/CLAUDE.md` | Modified | Music section: catalogs, linking, enrichment, limitations |

## Existing code to reuse

- `src/clients/musicbrainz/client.ts`: the template for both new clients (retry loop, status to
  typed error, `fetch` with an `AbortSignal.timeout`, User-Agent from `user-agent.ts`). Reuse
  `userAgent(perceptorVersion(), map['musicbrainz_contact'])` for Discogs (NFR-7). Do not build a
  second User-Agent.
- `src/clients/retry-after.ts`: `boundedRetryAfterMs` for every 429/503.
- `src/clients/theaudiodb/client.ts`: the pattern for reading a key Setting per call, returning
  "not configured" when it is empty, and keeping the secret out of logs (its `secrets` list).
- `src/music/music-search.service.ts`: `readCache`/`writeCache`, `normalizeQuery` from
  `indexer.service.ts`, `enrich()`. Extend these, do not fork them.
- `src/music/music-registration.service.ts`: `createAlbum` (transaction, owners/followers,
  `isUniqueViolation` re-read), `ensureArtist`, `ensureGenres`, `linkOwners`/`linkFollowers`,
  `linkExistingAlbums`, the Redis discography claim. These become source-neutral rather than
  getting siblings.
- `src/music/release-group-filter.ts`: `isMusicReleaseGroup` is the one exclusion of spoken word
  and similar types. Each adapter maps its source's classification onto MusicBrainz's
  secondary-type vocabulary (`Spoken word`, `Interview`, `Audiobook`, `Audio drama`, `Compilation`,
  `Live`) so this single filter applies.
- `src/music/music-disambiguation-backfill.service.ts`: the exact shape of the REQ-14 pass.
- `src/music/cover.ts`: `coverUrl` stays the Cover Art Archive display URL for MusicBrainz albums.
- `src/settings/settings.service.ts` `getMap()`: settings read per call, never cached in a field.
- `src/i18n/i18n-error.ts`: `i18nError.badRequest/notFound/unavailable` with params, for
  `catalog_source_unavailable`'s `{source}`.

## Steps

1. **Migration and settings.** Schema, migration with the backfill SQL of `../plan.md` §
   Migrations, the seed and the catalog entries. Regenerate the client. Every existing test must
   still pass with the MBID columns nullable (add `!`/guards only where the type checker demands
   it, and make each guard a real branch, not a cast).
2. **Neutral shape and writer.** Add `src/music/catalog/types.ts`. Map MusicBrainz into it
   (`MbReleaseGroup` + release detail to `CatalogAlbum`, `MbArtist` to `CatalogArtist`). Make
   `createAlbum`/`ensureArtist`/`trackData` take the neutral shape. Lookups that used `mbid` use
   `(source, sourceId)`, and an artist is found through its link row. `ensureArtist` writes the
   `REGISTRATION` link in the same transaction as the artist. The discography claim key becomes the
   artist id (same `music:discography:` prefix). The MusicBrainz behaviour is unchanged: the
   existing registration specs must pass untouched apart from fixture fields.
3. **Album matcher.** `album-match.ts` implements REQ-5:
   - title normalization: case, accents, punctuation, a leading `the`, and edition markers
     (`- Single`, `- EP`, any parenthesised or bracketed `deluxe|remaster(ed)?( \d{4})?|expanded|
     anniversary|bonus track(s)?|edition|version` group);
   - a barcode match first (digits only, leading zeros ignored);
   - the in-artist year relaxation (later year from a non-MusicBrainz source only).
   Pure, with no I/O.
4. **Request gate.** `request-gate.ts`, with unit tests for the window limit and for `pause`.
5. **iTunes client.**
   - Search: `search?term&media=music&entity=musicArtist` and `entity=album`, `limit=10`/`25`.
   - Lookups: `lookup?id=<artistId>&entity=album&limit=200`, `lookup?id=<collectionId>&entity=song`,
     and `lookup?upc=<barcode>`.
   - `country=US` for every call (decision, see the report).
   - Gate: 20 starts per 60 s.
   - Mapping:
     - A `collectionName` ending in ` - Single`/` - EP` becomes `primaryType` `Single`/`EP` with
       the suffix stripped. Otherwise `Album`.
     - `collectionArtistName` `Various Artists` gets secondary type `Compilation`.
     - `releaseDate` is cut to `YYYY-MM-DD`, and `primaryGenreName` is the single genre.
     - The cover display URL is `artworkUrl100` rewritten to `250x250bb`. `coverOriginalUrl` is the
       same URL rewritten to `3000x3000bb`.
     - `sourceUrl` is `collectionViewUrl`/`artistViewUrl` with tracking parameters (`uo`) removed.
     - `sortName` is the name.
   - Errors: a non-JSON body or a 5xx is `unavailable`. A lookup with `resultCount: 0` is
     `not_found`.
6. **Discogs client.** `Authorization: Discogs token=<discogs_token>`, gate 60 starts per 60 s.
   - **Calls:** `database/search?type=artist|master&q=…`, `artists/<id>`,
     `artists/<id>/releases?sort=year` (paged, keeping only `role: Main` and `type: master`, plus
     `type: release` rows with no master), `masters/<id>`, and `releases/<id>` for barcode and
     formats.
   - **Album ids:** `sourceId` is `master:<id>` or `release:<id>`.
   - **Artist names:** a trailing ` (n)` numeric suffix is dropped from the name and kept as
     `disambiguation`.
   - **Album types:** formats map to types — `Single`/`EP`/`Album`/`LP` to the primary type; the
     `Compilation`, `Live` and `Spoken Word`/`Interview` descriptions and genres to secondary types.
   - **Genres:** `genres` then `styles`.
   - **Covers:** `coverUrl` is the first `images[].uri150`, and `coverOriginalUrl` the first
     `images[].uri`.
   - **Errors:** a 401 is a distinct `unauthorized` error. No token means the client is not
     configured and is never called.
7. **Discogs positions.** `positions.ts` parses tracklist positions:
   - `1`, `1.`, `01` → disc 1;
   - `1-3`, `CD1-3`, `2.05` → disc 1/2, track 3/5;
   - vinyl sides `A1…B4` → one disc, numbered sequentially in tracklist order;
   - `heading`/`index` rows skipped, and sub-tracks (`1a`, `1b`) folded into their parent.
   A collision after parsing is logged with the release id, and the album is still written with
   sequential positions.
8. **MusicBrainz URL relationships.** Add the two `inc=url-rels` lookups, plus
   `parseCatalogUrl(url)` → `{ source: DISCOGS | ITUNES, kind: artist | album, id }` for
   `discogs.com/artist/<id>`, `discogs.com/master/<id>`, `discogs.com/release/<id>`,
   `music.apple.com/<cc>/artist/<slug>/<id>`, `music.apple.com/<cc>/album/<slug>/<id>` and
   `itunes.apple.com/…/id<id>`.
9. **Catalog sources service.** Enabled sources come from the settings (Discogs requires a
   non-empty token). It provides `search(source, query)`, `artist(source, id)`,
   `albumsOfArtist(source, id)`, `album(source, id)` and `albumByBarcode(source, barcode)`, all in
   the neutral shape.
10. **Search.**
    - Fetch: one fetch per enabled source, each in `Promise.race` with an 8 s timer. Cache key
      `music:search:v2:<source>:<normalized>`. Cache only a result that arrived in time.
    - Merge with `merge-search.ts`: album rows by the matcher. Artist rows merge only through
      stored links (`MusicArtistCatalogLink`). The row keeps the highest-priority source, `alsoIn`
      collects the rest, and order follows MusicBrainz's ranking, then each source's own.
    - `unavailableSources`: every failed or timed-out source. If every enabled source failed, throw
      `catalog_unavailable`.
    - `enrich()`: looks registered rows up by `(source, sourceId)`, and for artists through the link
      table. Artist images (`catalogImages`) are looked up only for rows with an MBID.
11. **Registration by reference.**
    - Resolver: exactly one of `mbid` or `source`+`sourceId`, else `invalid_catalog_reference`.
      `source: MUSICBRAINZ` delegates to the MBID path.
    - Disabled source: `catalog_source_disabled`.
    - Errors: the client's `not_found` becomes `error.music.not_found`, `unavailable` becomes
      `catalog_source_unavailable` with `{source}`, and a Discogs 401 becomes
      `discogs_unauthorized`.
    - `addAlbum` from Discogs or iTunes: find the artist through its link (REQ-10), else register
      the artist from the same source (`REGISTRATION` link), then call the neutral writer.
    - `addArtist` from Discogs or iTunes: the same, then follow, then run the merged discography
      (step 13).
12. **Linking (`music-catalog-link.service.ts`).**
    - For each enabled source the artist is not linked to, rule 1: if the artist has an MBID, read
      its URL relationships.
    - Rule 2:
      - search that source for the artist's name and keep candidates with an equal normalized
        name, at most 5;
      - drop candidates already linked to another artist;
      - fetch each candidate's albums and count matches against the artist's registered albums
        plus, when MusicBrainz is linked, its MusicBrainz release groups;
      - link only if exactly one candidate reaches 2.
    - Write the link with its reason, and log every decision at `log` level (linked, ambiguous,
      none).
    - Stamp `catalogLinksCheckedAt` once every enabled source was attempted without a transport
      error.
13. **Merged discography.**
    - Run linking first, then for MusicBrainz followed by every other linked, enabled source in
      priority order: `albumsOfArtist`, filter with `isMusicReleaseGroup`, then each album:
      - if it matches a registered album of the artist, link followers and enrich (step 14);
      - else create it with its own identity.
    - A source that fails is logged and leaves `discographySyncedAt` unset, so `resumeIfPending`
      retries the fetch on the next read of the artist page (REQ-12, AC-9). One album's failure
      keeps today's per-group behaviour.
14. **Enrichment.**
    - Trigger: called detached after a MusicBrainz album is created, and by step 13 for a match.
    - Matching: by barcode through `albumByBarcode` (iTunes `upc`, Discogs search `barcode=`); else
      through the release group's URL relationships; else by the matcher within the artist's linked
      sources.
    - Writes go through a guarded `updateMany`, one field at a time:
      - cover: only after a Cover Art Archive `HEAD` of `release-group/<mbid>/front-250` answered
        404. It sets `coverUrl` and `coverOriginalUrl`.
      - genres: only when the album has no genre row. Votes descend in the source's order (n…1) so
        `128`'s ordering stays stable.
      - date: only when empty or less precise.
    - Each source that filled anything is appended to `enrichedFrom`.
    - `enrichmentCheckedAt` is stamped only when every source answered (a transport error leaves
      it null for the next boot).
15. **Boot pass.** `music-catalog-backfill.service.ts`, shaped like the disambiguation backfill.
    It runs (a) steps 12–13 for followed artists with `catalogLinksCheckedAt` null, then (b)
    step 14 for albums with `enrichmentCheckedAt` null and (no genre or a MusicBrainz cover not yet
    probed). Five consecutive failures stop it until the next boot.
16. **Editions, images, older backfills.**
    - `musicAlbumEditions`/`setMusicAlbumEdition` on an album with `mbid` null:
      `edition_unsupported`.
    - `ArtistImagesService` lookups and the `refresh_artist_images` task skip artists with no
      MBID.
    - The `128`/`139` backfills skip albums with no MBID.
    - `resumeIfPending` takes the artist id rather than an MBID.
17. **Filing.**
    - `MusicCoverService.stage`: Cover Art Archive candidates only when the album has MBIDs, then
      `coverOriginalUrl` as the `original` tier. The existing size cap and the `138` tier logic
      are unchanged.
    - `music-filing.service.ts` passes null MBIDs through.
    - `artistMbids` is `[]`, never `[null]`, when the artist has no MBID.
    - `isVariousArtists(null)` stays false.
18. **Errors and English texts** in `error-keys.ts`/`messages.en.ts`, then regenerate
    `schema.gql`, then update `services/api/CLAUDE.md`.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta:
- `MusicCatalogSource`, `MusicCatalogLinkReason` and `MusicCatalogLink`;
- the nullable `mbid`/`artistMbid`/`editionMbid`/`recordingMbid`;
- `source`/`sourceId`/`sourceUrl`/`alsoIn`/`artistSourceId` on the search results;
- `unavailableSources` (non-null, `[]` when clean);
- `catalogLinks` (its own source always included) and `enrichedFrom`;
- the four nullable `MusicFileTags` MBIDs, with `artistMbids` still a non-null list.

Mutations keep their names with optional arguments.

Errors exactly as in the spec's table:
- `invalid_catalog_reference`, `catalog_source_disabled`, `edition_unsupported` → `BadRequestException`;
- `not_found` → `NotFoundException`;
- `catalog_unavailable`, `catalog_source_unavailable` (param `source`), `discogs_unauthorized` →
  `ServiceUnavailableException`.

`source: MUSICBRAINZ, sourceId: <mbid>` must behave exactly as `mbid: <mbid>`.

## Tests

Owed under Article IX, each defending a silent failure:

- `src/music/catalog/album-match.spec.ts`:
  - reissue years and edition markers (real Beckett MusicBrainz/iTunes title pairs, captured once
    into the fixture);
  - barcode with leading zeros;
  - two MusicBrainz albums of the same title are never merged;
  - a different album is never matched.
- `src/music/catalog/merge-search.spec.ts`: priority order, `alsoIn`, artists not merged by name
  alone, and merged when a link exists.
- `src/clients/discogs/positions.spec.ts`: vinyl sides, `CD2-4`, `2.05`, headings, sub-tracks and
  a collision.
- `src/clients/discogs/client.spec.ts`:
  - the token goes in the header, never in a logged message;
  - a 401 maps to `unauthorized`, a 429 pauses the gate, and no token means no call;
  - the master/release id prefixes.
- `src/clients/itunes/client.spec.ts`: the ` - Single`/` - EP` mapping, the artwork URL rewrite,
  `resultCount: 0` → not found, and `country=US` on every call.
- `src/clients/request-gate.spec.ts`: the window limit and `pause`.
- `src/clients/musicbrainz/mappers.spec.ts`: `parseCatalogUrl` over every URL form in step 8.
- `src/music/music-search.service.spec.ts`:
  - one source down returns the others plus `unavailableSources`;
  - all down throws `catalog_unavailable`;
  - a timed-out source is not cached;
  - the cache keys carry the `v2` prefix.
- `src/music/music-catalog-link.service.spec.ts`:
  - links through a URL relationship;
  - two overlaps link, one does not;
  - two passing candidates link nothing;
  - an already-linked candidate is skipped (AC-7).
- `src/music/music-registration.service.spec.ts`:
  - the merged fetch registers the union with the MusicBrainz identity winning;
  - a failing source leaves `discographySyncedAt` null (AC-9);
  - `source: MUSICBRAINZ` is equivalent to `mbid`;
  - the reference validation errors;
  - a concurrent create of the same `(source, sourceId)` re-reads the row.
- `src/music/music-enrichment.service.spec.ts`:
  - never overwrites a filled field;
  - a cover only after an explicit 404;
  - a network error leaves the marker null.
- `src/music/music-catalog-backfill.service.spec.ts`: runs once, stops after five failures, and
  skips what is already stamped.
- `src/music-acquisition/music-cover.service.spec.ts`: the `coverOriginalUrl` fallback, and an
  album with no MBID never asks the Cover Art Archive.
- `src/music-acquisition/music-filing.service.spec.ts`: an album with no MBID yields null MBIDs
  and `artistMbids: []`.

Not owed:
- the resolver argument plumbing, beyond the validation already covered in the registration spec;
- `catalog-sources.service.ts` beyond the enable/disable matrix, which gets one small spec, since
  its adapters are covered through the client mapper specs.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/comments api
```

Every command exits 0, `migrate status` reports the database up to date, `schema.gql` matches
`../spec.md`'s delta, and both backfill counts in `../plan.md` § Migrations return 0.
