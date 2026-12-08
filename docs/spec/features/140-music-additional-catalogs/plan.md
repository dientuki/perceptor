---
title: Discogs and Apple Music (iTunes) as music catalogs — Implementation Plan
spec_version: 0.3.0
last_updated: 2026-12-06
status: Implemented
---

# PLAN: Additional music catalogs (`plan.md`)

## Approach

**One catalog-neutral album shape, three adapters.** Today `MusicRegistrationService.createAlbum`
takes a MusicBrainz `MbReleaseGroup` plus an `AlbumContent` that holds an `editionMbid`. The core
of this feature is to make that writer take a catalog-neutral `CatalogAlbum`/`CatalogTrack`/
`CatalogArtist` shape (`source`, `sourceId`, `sourceUrl`, nullable MBIDs, title, type, date,
barcode, cover URLs, genres, tracks). MusicBrainz, Discogs and iTunes each map into it. The
existing MusicBrainz path (`addAlbum(mbid)`, `addArtist(mbid)`, `syncDiscography`, the Spotify
link path in `music-playlists/spotify-link.service.ts`) keeps its public signatures and behaviour,
and only its last step goes through the neutral writer. Everything downstream of the album row
(YouTube matching `126`, conversion `127`, filing `128`, torrents `131`/`132`) reads names,
positions and durations, never the source. It works on a non-MusicBrainz album without changes,
except for the few places that read an MBID, listed per service.

The alternative was a parallel `addAlbumFrom…` path per catalog with its own writer. It is
rejected because it would duplicate the race handling (`isUniqueViolation` re-read), the
owner/follower linking and the genre writer. Those are exactly what keeps registration
idempotent today (`125` NFR-4).

**Two new clients, one shared gate.** `api` gains `src/clients/discogs/` and
`src/clients/itunes/`, shaped like `src/clients/musicbrainz/` (raw types, mappers, a typed error,
the `retry-after.ts` helper). The three existing clients each carry a private copy of the same
serialized gate (`turn`/`nextStartAt`). The new clients need a different limit: a window of N
requests per minute, because iTunes allows ~20 a minute but a search needs two calls back to back.
So one small `src/clients/request-gate.ts` is introduced and used by both new clients. The three
existing clients are deliberately not migrated to it: that refactor touches MusicBrainz's gate
(`125` AC-13) and belongs to its own change.

**Search fan-out.** `MusicSearchService.search` keeps its cache-then-enrich shape. The single
MusicBrainz fetch becomes one fetch per enabled source, each with its own Redis key, its own 8 s
timeout, and its own failure recorded in `unavailableSources`. A failed or timed-out source is
never cached. Merging (REQ-5) is a pure function over the per-source rows, so it is testable
without a network. An artist row merges into another only through a link already stored in
`MusicArtistCatalogLink`. Search never looks up URL relationships per result, because that would
add a MusicBrainz request per row against its 1.1 s gate.

**Linking and merged discography.** A new `MusicCatalogLinkService` in `api`'s `src/music/`
implements REQ-11: the MusicBrainz URL relationships first, then name candidates confirmed by two
overlapping albums. `syncDiscography` becomes "for each linked, enabled source, fetch its albums,
then register each one or enrich its match". MusicBrainz goes first, so the MusicBrainz identity
wins (REQ-5's priority). The album matcher of REQ-5 is one pure function
(`src/music/catalog/album-match.ts`), shared by search merging, discography merging, linking
(rule 2) and enrichment. A second matcher anywhere is a bug.

**Enrichment and backfill.** REQ-13 is a `MusicEnrichmentService` called after a MusicBrainz
album is created (detached, like `ArtistImagesService.lookup`). REQ-14 is a boot pass shaped
exactly like `MusicDisambiguationBackfillService`
(`services/api/src/music/music-disambiguation-backfill.service.ts`): detached from
`onApplicationBootstrap`, per-row marker (`catalogLinksCheckedAt`, `enrichmentCheckedAt`), and it
stops after consecutive failures.

**Covers.** A MusicBrainz album's `coverUrl` is always a Cover Art Archive URL today, even when
the archive holds no image (`src/music/cover.ts`). So enrichment cannot read "no cover" off the
row. It probes the archive's release-group front once (`HEAD`, 404 means none). The filing-side
`MusicCoverService.stage` keeps its Cover Art Archive tiers first, and falls back to
`MusicAlbum.coverOriginalUrl` (amended into the spec's data model, 0.3.0) when every archive
candidate misses or the album has no MBID.

**Worker.** `services/worker/python/music_tag.py` already skips a tag whose value is absent
(`present()`/`strings()`). The worker slice is the TypeScript side: `MusicFileTags` turns
nullable, plus a test that a null MBID writes no tag in any of the three containers.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, both clients, the contract and every behaviour; nothing else can be exercised before it |
| 2 | `web` | Reads `source`/`sourceId`/`catalogLinks`/`unavailableSources` and sends the new mutation arguments |
| 2 | `worker` | Reads the four `MusicFileTags` MBIDs as nullable |
| 3 | `orch` | `docs/spec/graphql-contract.md` § 140, the root `CLAUDE.md` pipeline rows, `docs/spec/history.md`, the manual pass with a real Discogs token |

`web` and `worker` run in parallel once `api` has landed the schema (the contract is frozen now,
so both may start from `spec.md` at step 1 if they keep to it, but they can't be verified until
`api` serves it). The `api` slice is large. Its steps are ordered so that the migration and the
neutral writer land first and the MusicBrainz path is green before any new client is wired in.

## Contract Freeze

`spec.md` § GraphQL Contract Delta is frozen as of `status: Approved` (0.3.0).

- **`mbid` stays on every type, now nullable.** It is tempting to drop it in favour of
  `source`/`sourceId`. Don't: the Spotify correction modal, the edition modal and the album
  page's MusicBrainz link read it, and removing it breaks them with no compile error.
- **`addMusicArtist`/`addMusicAlbum` keep their names and take optional arguments.** Do not add
  `addMusicAlbumFromCatalog`. `web` sends `source` + `sourceId` for every search result, MusicBrainz
  included. `api` must accept `source: MUSICBRAINZ, sourceId: <mbid>` as equivalent to `mbid`.
- **`sourceId` is an opaque string.** Discogs album ids are prefixed (`master:123`,
  `release:456`, see the `api` plan), and iTunes ids are numeric strings. `web` never parses it,
  never builds a URL from it, and only shows `sourceUrl`.
- **Partial search failure is data, not an error.** `unavailableSources` is non-null and empty on
  a clean search. `web` must not treat a non-empty list as a failure.
- **`MusicFileTags.artistMbids` stays a non-null list.** It is empty when unknown, never `null`.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api`,
`web` and `worker` (Constitution, Article VIII).

## Migrations

One Prisma migration, `music_additional_catalogs`, owned by `api`:

1. Create the enums `MusicCatalogSource` and `MusicCatalogLinkReason`.
2. `music_artists`: `mbid` becomes `NULL`able (the unique index stays: MariaDB allows many
   `NULL`s in a unique index). Add `source` (default `MUSICBRAINZ`) and `catalogLinksCheckedAt
   NULL`.
3. Create `music_artist_catalog_links` (`artistId` FK cascade, `source`, `sourceId VARCHAR(191)`,
   `sourceUrl NULL`, `linkedBy`, `createdAt`), unique `(source, sourceId)` and `(artistId, source)`.
4. `music_albums`: `mbid`, `editionMbid` become `NULL`able. Add `source` (default `MUSICBRAINZ`),
   `sourceId VARCHAR(191) NULL` for now, `sourceUrl NULL`, `enrichedFrom JSON` (default `[]`),
   `enrichmentCheckedAt NULL`, `coverOriginalUrl VARCHAR(1000) NULL`.
5. `music_tracks`: `recordingMbid` becomes `NULL`able.
6. Backfill in the same migration's SQL:
   - `UPDATE music_albums SET sourceId = mbid`.
   - `INSERT INTO music_artist_catalog_links (artistId, source, sourceId, linkedBy, …) SELECT id,
     'MUSICBRAINZ', mbid, 'REGISTRATION', … FROM music_artists`.
7. `music_albums.sourceId` becomes `NOT NULL`, and the unique `(source, sourceId)` is added.

Verify the backfill with `bin/mysql -e "select count(*) from music_albums where sourceId is null or
sourceId <> mbid"` (expect 0) and `bin/mysql -e "select count(*) from music_artists a left join
music_artist_catalog_links l on l.artistId = a.id and l.source = 'MUSICBRAINZ' where l.artistId is
null"` (expect 0). This is AC-13.

The new settings (`discogs_token`, `music_catalog_discogs_enabled`,
`music_catalog_itunes_enabled`) go through the settings catalog and the production seed, as
`fanart_client_key` did in `133`. They are not part of the migration.

Reversibility: dropping the new columns and the table loses only what a re-run of linking and
enrichment can rebuild. Albums registered from Discogs or iTunes have `mbid NULL`, so restoring
`NOT NULL` on `mbid` fails until they are deleted. A rollback after such albums exist means
deleting them first. Roll `api`, `web` and `worker` back together (one `PERCEPTOR_TAG`).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A reissue dated differently by iTunes/Discogs is not recognised as the MusicBrainz album | Silent: the album appears twice in the artist's discography, both acquirable, both filed into two folders | REQ-5's edition-marker normalization and the in-artist year relaxation (spec 0.3.0); `album-match.spec.ts` with real Beckett/iTunes title pairs; AC-1 counts each pre-2021 album once |
| Two different albums with the same title by one artist (a re-recording, a self-titled second album) merge | Silent: one album never registers | The relaxation applies only when the later year belongs to a non-MusicBrainz source, and never between two MusicBrainz albums; the case is logged at `debug` with both ids |
| Rule 2 links a namesake | Silent: an unrelated artist's albums land in the followed artist's discography and get acquired by followers | Two overlapping albums required, ambiguity means no link, an already-linked candidate is never re-linked (NFR-5); the link and its reason are visible on the artist page; AC-7 |
| Old-shape search cache entries after upgrade | `music:search:<q>` entries written by the previous image lack `source`/`sourceId`; reading them yields a non-null GraphQL error for 10 minutes | New per-source keys under a new prefix (`music:search:v2:<source>:<q>`); the old keys expire unread |
| Discogs vinyl positions (`A1`, `B2`, `1-3`, `CD2-4`) mis-parsed | Silent: wrong disc/track numbers, so the tags and filenames are wrong, or two tracks collide on `(albumId, discNumber, position)` and `skipDuplicates` drops one silently | Position parser with unit tests over real Discogs tracklists; sides fold into one disc numbered sequentially; `heading`/`index` rows skipped; a collision is logged, never skipped quietly |
| Timeout race: a source answers after its 8 s timeout and its result is cached | The next search serves a result the user never saw — harmless — but a late error must not be cached as empty | Only a result that arrived inside the timeout is cached; a timed-out source is not cached |
| Discogs token leaks | Token in logs or in `settings` | `discogs_token` is `kind: 'secret'` in `settings.catalog.ts`; the client never logs the URL or headers; unit test that the token never appears in a logged message (as `133` did for TheAudioDB) |
| Enrichment overwrites a MusicBrainz field | Silent: tags change on the next filing | Enrichment writes only through a guarded `updateMany` whose `where` requires the field empty (or less precise, for the date); unit test per field |
| Cover Art Archive probe treated as "no cover" on a network error | Silent: an iTunes cover replaces a CAA cover that exists | Only an explicit 404 counts as none; any other outcome leaves the album for the next boot (marker not stamped) |
| `syncDiscography` claim key still keyed by MBID | A non-MusicBrainz artist has no MBID; two concurrent fetches of it both run | The claim key moves to the artist id; `releaseDiscographyClaims` keeps the same prefix so stale claims are still released at boot |
| A source turned on after an artist was followed never links | Silent: no new albums | Each discography fetch re-tries linking for unlinked, enabled sources. The boot pass covers the upgrade. Turning a source on later re-runs nothing on its own: recorded as a limitation in the `api` CLAUDE.md |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/comments
bin/cli api npx prisma migrate status
```

Manual pass (dev stack, `music_enabled` on, a real Discogs personal token in Settings → Música).
Remember that dev files into the production library: do not acquire beyond AC-5's single album.

1. Upgrade: run the migration on a database with registered music. Run both backfill counts above
   (AC-13). Open a MusicBrainz album page: edition switch present, nothing changed.
2. Beckett (AC-1, AC-2): follow Beckett from search. Watch `api`'s logs for the link and the merged
   fetch, then open the artist page. The iTunes link is listed, the 2022–2026 albums are present,
   and no album appears twice. On a database that already followed Beckett before the upgrade,
   restart `api` and check the same. Restart again and check that no catalog request for Beckett is
   logged.
3. Search (AC-3, AC-4, AC-6): search an album absent from MusicBrainz, then one present in both,
   then repeat within 10 minutes and grep the logs for outbound requests.
4. Register and acquire one non-MusicBrainz album (AC-5). Then `bin/mysql -e "select mbid, source,
   sourceId from music_albums where id = …"`. Inspect a filed file with `mediainfo`/`ffprobe`: no
   `MUSICBRAINZ_*` tag, a square cover.
5. Failures:
   - Invalid Discogs token (AC-8).
   - iTunes switched off, then `addMusicAlbum(source: ITUNES, …)` from GraphQL (AC-11), plus a
     call with both `mbid` and `source`.
   - Every outbound request blocked: `docker network disconnect` of `api` from its egress, or
     block the hosts in its `/etc/hosts` (AC-10).
   - iTunes blocked during a discography fetch, then unblocked (AC-9).
6. Namesake (AC-7): follow a MusicBrainz artist with a common name and no Apple Music URL
   relationship, and check that no iTunes link appears.
7. AC-12: register a MusicBrainz album with no Cover Art Archive image, and check the cover and
   `enrichedFrom`.
8. AC-14: open an iTunes album page. There is no edition switch, and the source link opens Apple
   Music.
