---
title: Discogs and Apple Music (iTunes) as music catalogs beside MusicBrainz
spec_version: 0.5.0
author: Juan "Dientuki" Farias
created_at: 2026-12-06
last_updated: 2026-12-14
status: Implemented
services: [api, web, worker]
---

# SPEC: Additional music catalogs (`spec.md`)

## Context & Goal

Since `125-music-catalog`, MusicBrainz is the only music catalog Perceptor reads. Search
(`api`'s `src/music/music-search.service.ts`), registration and the background discography fetch
(`src/music/music-registration.service.ts`), editions and track lists all come from
`src/clients/musicbrainz/`, and covers come from the Cover Art Archive by release-group MBID
(`src/music/cover.ts`). The data model is MBID-keyed throughout: `MusicArtist.mbid`,
`MusicAlbum.mbid` and `editionMbid` are non-null and unique, `MusicTrack.recordingMbid` is
non-null, and the contract exposes them as `String!`. The worker's `music-file` job (`128`) writes
the MusicBrainz ids into every filed track's tags (`services/worker/src/music/write-tags.ts`).

That leaves two holes the user hits in practice. First, some artists and albums are not in
MusicBrainz at all, so they can't be found, registered or acquired. Second, and more often, an
artist is in MusicBrainz but their discography there stops years ago. The case that motivated this
spec is the artist Beckett: MusicBrainz and Discogs list their albums up to 2021, while Apple Music
lists them up to 2026. Following Beckett today registers only the albums up to 2021. On top of
that, an album MusicBrainz knows only partially is filed with missing tags and no embedded cover.

After this change, `/search` queries MusicBrainz, Discogs and Apple Music (through the public
iTunes Search API) in parallel for every music search, and merges the results so that each artist
or album appears once. An artist or album that only Discogs or iTunes knows can be registered from
that catalog. Following an artist merges their discography from every catalog linked to them, so
Beckett's albums from 2022 to 2026 arrive from iTunes beside the older ones from MusicBrainz.
MusicBrainz stays the authority for whatever it knows. The other catalogs add the albums it lacks
and fill the fields it left empty (cover, genres, release date), but never overwrite one. Tracks of
those albums are acquired, converted and filed through the existing pipeline, with no new
acquisition path. This touches the "Search catalog" and "Register title in DB" stages for music,
and the "Transcode" stage only where music filing writes tags and the cover.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Catalog sources)**: Must recognise three music catalog sources: `MUSICBRAINZ`,
      `DISCOGS` and `ITUNES` (Apple Music's public iTunes Search and Lookup API, which needs no
      key).
- [ ] **REQ-2 (Discogs token)**: Discogs search requires authentication. Must add a secret
      Setting `discogs_token` (a Discogs personal access token), entered by an administrator in
      Settings → Música next to the fanart.tv and TheAudioDB keys. Like every secret Setting it is
      write-only from `web`. Without a token, Discogs is never queried and counts as disabled
      (constitution Article XIII: no token ships in an image or in `.env`).
- [ ] **REQ-3 (Per-source switch)**: An administrator must be able to turn Discogs and iTunes on
      or off in Settings → Música (`music_catalog_discogs_enabled`,
      `music_catalog_itunes_enabled`). MusicBrainz can't be turned off. A disabled source is never
      queried, by search, registration, discography merge or enrichment. Both switches default to
      on, on a fresh install and on upgrade. Discogs stays inactive until a token is stored.
- [ ] **REQ-4 (Parallel search)**: `searchMusic` must query every enabled source in parallel for
      artists and albums, and return one merged list per kind. Each source's results are cached
      in Redis for 10 minutes per normalized query, like MusicBrainz today (`125` NFR-2), so a
      repeated search makes no outbound call.
- [ ] **REQ-5 (Merge and de-duplication)**: A result seen in more than one catalog must appear
      once. The row keeps the identity of the highest-priority catalog that knows it
      (`MUSICBRAINZ` > `DISCOGS` > `ITUNES`) and lists the others in `alsoIn`. Two album results
      are the same album when they share a barcode/UPC, or failing that, the same normalized
      artist name, normalized title and year. Normalizing a title drops edition markers
      (`- Single`, `- EP`, `(Deluxe Edition)`, `(Remastered 2015)` and the like). Inside one
      artist's merged discography (REQ-11, REQ-12) the year may differ when the later one belongs
      to a non-MusicBrainz source, because iTunes and Discogs often date an album by its reissue.
      Two artist results are the same artist when they
      are linked under REQ-11's rules. A name match alone never merges two artists, because
      namesakes are common.
- [ ] **REQ-6 (Partial failure)**: A source that fails (unreachable, timeout, rate limited, Discogs
      token rejected) must not fail the search. The results of the others are returned, and that
      source is listed in `unavailableSources`. `web` shows a short notice naming it. The search
      fails with `error.music.catalog_unavailable` only when every enabled source failed.
- [ ] **REQ-7 (Register from another catalog)**: `addMusicArtist`/`addMusicAlbum` must accept
      either an `mbid` (unchanged behaviour) or a `source` plus `sourceId` from a search result.
      An artist or album registered from Discogs or iTunes stores that source and its id, and has
      no MBID. Registering the same `source`/`sourceId` twice reuses the existing row, as an MBID
      does today.
- [ ] **REQ-8 (Album content from another catalog)**: An album whose identity is Discogs or iTunes
      must get its track list from that source: disc number, position, title, and duration when
      the source has it. It also gets its type (album/single/EP/compilation, when the source says
      so), release date at the precision the source has it, barcode when known, cover URL and
      genres (Discogs genres and styles, iTunes primary genre). Such an album has exactly one
      edition; it never offers an edition switch.
- [ ] **REQ-9 (Artist catalog links)**: An artist must hold at most one link per source: its MBID,
      its Discogs artist id, its iTunes artist id. The source it was registered from is always
      linked. The page of every artist with a link shows each linked catalog, with a link to that
      catalog's page (REQ-15).
- [ ] **REQ-10 (Artist of an album from another catalog)**: Registering an album from Discogs or
      iTunes must attach it to the registered artist that holds a link to the album's artist in
      that source. When no registered artist holds that link, the album registers its artist from
      the same source, without following it, as `addMusicAlbum` does today.
- [ ] **REQ-11 (Linking an artist across catalogs)**: When an artist is followed, `api` must try to
      link it to every enabled source it is not linked to yet:
      1. **URL relationship**: when the artist has an MBID and MusicBrainz's URL relationships for
         it point at a Discogs artist page or an Apple Music/iTunes artist page, that id is linked.
      2. **Discography overlap**: otherwise, among the other source's artists whose normalized
         name equals the artist's, the one that has at least two albums matching albums already in
         the artist's discography (REQ-5's album rule) is linked.
      Two or more candidates passing rule 2 means no link: the artist stays unlinked to that
      source, and the case is logged. A candidate already linked to another registered artist is
      never linked again (NFR-5).
- [ ] **REQ-12 (Merged discography)**: The background discography fetch of a followed artist must
      read every linked, enabled source, and register the union of their albums. An album known
      to several sources (REQ-5) is registered once, with the identity of the highest-priority
      source and enriched from the others (REQ-13). Every source applies the same exclusion of
      spoken word, interviews, audiobooks and audio drama wherever it classifies a release that
      way. A source that fails during the fetch does not fail the fetch: the albums from the
      others are registered, and the failed source is retried on the next fetch of that artist.
- [ ] **REQ-13 (Enrichment of MusicBrainz albums)**: For an album registered from MusicBrainz,
      `api` must look up the same album in the enabled sources: by barcode, by the release
      group's MusicBrainz URL relationships, or by iTunes UPC lookup. It fills only what
      MusicBrainz left empty: a cover when the Cover Art Archive has none, genres when MusicBrainz
      has none, and a release date when MusicBrainz has none or only a less precise one. A field
      MusicBrainz filled is never overwritten, and an enriched field is never re-fetched per view.
      The album records which sources enriched it (`enrichedFrom`).
- [ ] **REQ-14 (Existing library)**: A one-time pass at `api` boot must, for an install that
      predates this spec, (a) run REQ-11 and REQ-12 for every followed artist, adding the albums
      the other catalogs know and MusicBrainz lacks, and (b) run REQ-13 for every registered album
      that has no cover or no genres. Like `139`'s disambiguation backfill, it never re-runs for an
      artist or album it already checked.
- [ ] **REQ-15 (Provenance in the UI)**: Every search result, album and artist page must show the
      catalog it comes from, with a link to that catalog's page for the artist or album.
- [ ] **REQ-16 (Filing without MusicBrainz ids)**: When a filed track lacks a MusicBrainz id, the
      `music-file` job writes every other tag as today (`128`, `136`) and leaves out that id's
      MusicBrainz tag. The tag is omitted, never written empty. A track of a non-MusicBrainz album
      is filed in the same layouts, folders and naming as any other.
- [ ] **REQ-17 (Cover from another catalog)**: An album whose cover comes from Discogs or iTunes
      must have it staged for filing like a Cover Art Archive cover (`138`), from the largest image
      that source offers. The cover is still squared to `music_cover_size` and never enlarged.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Rate limits)**: Each source must have its own in-process gate, like MusicBrainz's
      1.1 s gate (`125`). Discogs: at most 60 requests a minute with a token. iTunes: at most
      20 requests a minute. A `429` response pauses that source only, honouring `Retry-After`
      (`src/clients/retry-after.ts`). REQ-14's boot pass goes through the same gates and never
      delays a user's search behind it.
- [ ] **NFR-2 (Search latency)**: A source that has not answered within 8 s is listed in
      `unavailableSources` for that search, and the others are returned without waiting for it.
- [ ] **NFR-3 (Migration)**: The MBID columns of `MusicArtist`, `MusicAlbum` (`mbid`,
      `editionMbid`) and `MusicTrack` (`recordingMbid`) become nullable. Every existing artist and
      album gets `source = MUSICBRAINZ`, and every existing artist gets one MusicBrainz link with
      its MBID. No row loses data, and no existing behaviour changes for a MusicBrainz album.
- [ ] **NFR-4 (Contract compatibility)**: `web` and `worker` retype the contract by hand. Every
      field this spec turns nullable must be handled as nullable in both before the `api` change
      is released. The three ship together under one `PERCEPTOR_TAG`, as always.
- [ ] **NFR-5 (Identity)**: The database must enforce at most one album row per `(source,
      sourceId)`, and at most one artist link per `(source, sourceId)`, so one catalog artist
      never belongs to two Perceptor artists. The MBID uniqueness stays.
- [ ] **NFR-6 (No credential leak)**: `discogs_token` is never logged, never returned by
      `settings`, and never sent anywhere but Discogs.
- [ ] **NFR-7 (User-Agent)**: Discogs requests send the same User-Agent MusicBrainz gets
      (`Perceptor/<version> ( <musicbrainz_contact or project URL> )`). No user's personal data is
      sent to any catalog.

## GraphQL Contract Delta

```graphql
enum MusicCatalogSource {
  MUSICBRAINZ
  DISCOGS
  ITUNES
}

"""How an artist got linked to a catalog (REQ-9, REQ-11)."""
enum MusicCatalogLinkReason {
  REGISTRATION
  URL_RELATION
  DISCOGRAPHY_OVERLAP
}

type MusicCatalogLink {
  source: MusicCatalogSource!
  sourceId: String!
  """The artist's page in that catalog."""
  sourceUrl: String
  linkedBy: MusicCatalogLinkReason!
}

type MusicArtistSearchResult {
  """Null when MusicBrainz does not know this artist (was String!)."""
  mbid: String
  """The catalog this row's identity comes from (REQ-5)."""
  source: MusicCatalogSource!
  """The artist's id in `source` (the MBID when source is MUSICBRAINZ)."""
  sourceId: String!
  """The artist's page in `source`."""
  sourceUrl: String
  """Other catalogs where the same artist was found (REQ-5)."""
  alsoIn: [MusicCatalogSource!]!
  # name, disambiguation, artistType, country, artistId, logoUrl, thumbUrl, inLibrary unchanged
}

type MusicAlbumSearchResult {
  """Null when MusicBrainz does not know this album (was String!)."""
  mbid: String
  """Null when the album's artist is not a MusicBrainz artist (was String!)."""
  artistMbid: String
  source: MusicCatalogSource!
  sourceId: String!
  """The album's artist id in `source`. Null when the source's search does not give it (Discogs)."""
  artistSourceId: String
  sourceUrl: String
  alsoIn: [MusicCatalogSource!]!
  # title, artistName, primaryType, secondaryTypes, year, coverUrl, albumId, inLibrary unchanged
}

type MusicSearchResults {
  artists: [MusicArtistSearchResult!]!
  albums: [MusicAlbumSearchResult!]!
  """Enabled sources that failed or timed out for this search (REQ-6, NFR-2)."""
  unavailableSources: [MusicCatalogSource!]!
}

type MusicArtist {
  """Null for an artist registered from another catalog (was String!)."""
  mbid: String
  """The catalog the artist was registered from."""
  source: MusicCatalogSource!
  """Every catalog the artist is linked to, its own source included (REQ-9)."""
  catalogLinks: [MusicCatalogLink!]!
  # every other field unchanged
}

type MusicAlbum {
  """Null for an album registered from another catalog (was String!)."""
  mbid: String
  """Null for an album registered from another catalog (was String!)."""
  editionMbid: String
  source: MusicCatalogSource!
  sourceId: String!
  sourceUrl: String
  """Catalogs that filled fields its own source left empty (REQ-12, REQ-13)."""
  enrichedFrom: [MusicCatalogSource!]!
  # every other field unchanged
}

type MusicTrack {
  """Null for a track of an album registered from another catalog (was String!)."""
  recordingMbid: String
  # every other field unchanged
}

"""Read by worker's music-file job."""
type MusicFileTags {
  recordingMbid: String      # was String!
  releaseMbid: String        # was String!
  releaseGroupMbid: String   # was String!
  albumArtistMbid: String    # was String!
  artistMbids: [String!]!    # unchanged; empty when unknown
  # every other field unchanged
}

type Mutation {
  """Exactly one of `mbid` or (`source` + `sourceId`) (REQ-7)."""
  addMusicArtist(mbid: String, source: MusicCatalogSource, sourceId: String): MusicArtist!
  addMusicAlbum(mbid: String, source: MusicCatalogSource, sourceId: String): MusicAlbum!
}
```

The new Settings (`discogs_token` secret, the two `music_catalog_*_enabled` booleans) go through
the existing `settings`/`updateSettings` surface, exactly as `fanart_client_key` and
`theaudiodb_api_key` do. They add no operation.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `searchMusic` and every enabled source failed or timed out | `ServiceUnavailableException`, `error.music.catalog_unavailable` (text changes) | `No se pudo consultar ningún catálogo de música. Probá de nuevo en un rato.` |
| `searchMusic` and only some sources failed | none — `unavailableSources` lists them | notice: `No se pudo consultar {sources}; se muestran los demás resultados.` (`web` catalog key `music.search.sources_unavailable`) |
| `addMusicArtist`/`addMusicAlbum` with neither `mbid` nor `source`+`sourceId`, with both, or with only one of `source`/`sourceId` | `BadRequestException`, `error.music.invalid_catalog_reference` | `Referencia de catálogo inválida.` |
| `addMusicArtist`/`addMusicAlbum` with a `source` that is disabled, or `DISCOGS` with no token stored | `BadRequestException`, `error.music.catalog_source_disabled` | `Ese catálogo no está habilitado en esta instalación.` |
| `addMusicArtist`/`addMusicAlbum` and the source answers that the id does not exist | `NotFoundException`, `error.music.not_found` (text changes) | `El catálogo no tiene ese artista o álbum.` |
| `addMusicArtist`/`addMusicAlbum` and Discogs or iTunes is unreachable or errors after retries | `ServiceUnavailableException`, `error.music.catalog_source_unavailable` (param `source`) | `No se pudo consultar {source}. Probá de nuevo en un rato.` |
| `addMusicArtist`/`addMusicAlbum` with `source: DISCOGS` and Discogs rejects the token (401) | `ServiceUnavailableException`, `error.music.discogs_unauthorized` | `Discogs rechazó el token configurado en Settings → Música.` |
| `musicAlbumEditions`/`setMusicAlbumEdition` on an album not registered from MusicBrainz | `BadRequestException`, `error.music.edition_unsupported` | `Este álbum no viene de MusicBrainz y no tiene otras ediciones.` |

A failure while linking (REQ-11) or merging (REQ-12) a discography reaches no client: it happens in
the background, is logged, and is retried on the next fetch.

What each consumer does with them:

- `web`: in search, it renders partial results with the `unavailableSources` notice and the full
  error state only for `catalog_unavailable`. The add buttons show the error key's text inline and
  leave the row addable, except `catalog_source_disabled`, which hides the add button for that row.
  The album page hides the edition switch when `source` is not `MUSICBRAINZ`, so
  `edition_unsupported` is only a guard. The artist page lists `catalogLinks`. Every `mbid` read
  in `web` (`types/music.ts`, `actions/music.ts`, the music components) handles `null`. The add
  action sends `source` + `sourceId` for every result, an MBID only for a `MUSICBRAINZ` one.
- `worker`: it treats the four `MusicFileTags` MBID fields as optional and omits the matching tag
  when one is null (REQ-16). No new error.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicCatalogSource` | new enum `MUSICBRAINZ`/`DISCOGS`/`ITUNES` | — | — |
| `MusicCatalogLinkReason` | new enum `REGISTRATION`/`URL_RELATION`/`DISCOGRAPHY_OVERLAP` | — | — |
| `MusicArtist` | `mbid` becomes nullable (still unique); add `source MusicCatalogSource` | `source` default `MUSICBRAINZ` | no |
| `MusicArtistCatalogLink` | new: `artistId`, `source`, `sourceId`, `sourceUrl?`, `linkedBy`, `createdAt`; unique `(source, sourceId)` and `(artistId, source)` | — | yes — one `MUSICBRAINZ`/`REGISTRATION` link per existing artist (NFR-3) |
| `MusicArtist` | add `catalogLinksCheckedAt DateTime?` (REQ-14's marker) | null | filled by the boot pass |
| `MusicAlbum` | `mbid`, `editionMbid` become nullable (`mbid` still unique) | nullable | no |
| `MusicAlbum` | add `source`, `sourceId`, `sourceUrl?`; unique `(source, sourceId)` | `source` default `MUSICBRAINZ` | yes — `sourceId = mbid` |
| `MusicAlbum` | add `enrichedFrom Json` (list of sources), `enrichmentCheckedAt DateTime?` | `[]` / null | REQ-14's boot pass fills it |
| `MusicAlbum` | add `coverOriginalUrl String?` — the largest cover a non-Cover Art Archive source offers, staged for filing (REQ-17) | null | filled by registration and enrichment |
| `MusicTrack` | `recordingMbid` becomes nullable | nullable | no |
| `Setting` rows | `discogs_token` (secret, empty), `music_catalog_discogs_enabled` (true), `music_catalog_itunes_enabled` (true) | seeded per REQ-3 | seeded, not backfilled |

## Acceptance Criteria

- [x] **AC-1 (Beckett)**: With iTunes enabled, following the artist Beckett from MusicBrainz shows,
      once the background fetch finishes, their albums from 2022 to 2026 from iTunes beside the
      albums up to 2021. Each album up to 2021 appears once, with MusicBrainz identity. The
      artist page lists an iTunes link, and `linkedBy` is `URL_RELATION` or
      `DISCOGRAPHY_OVERLAP`.
- [ ] **AC-2**: On an install upgraded with Beckett already followed, the first boot after the
      upgrade adds the same 2022–2026 albums with no user action, and a second boot adds nothing
      and makes no catalog request for Beckett.
- [x] **AC-3**: With iTunes and Discogs (token stored) enabled, searching `/search` for an album
      MusicBrainz does not have (pick one confirmed absent at test time) shows it with its source
      badge.
- [x] **AC-4**: Searching for an album that both MusicBrainz and iTunes know (same UPC) shows one
      row, badged MusicBrainz, whose `alsoIn` contains `ITUNES`.
- [x] **AC-5**: Registering an album from AC-3 creates a `music_albums` row with `mbid` NULL,
      `source` set to that catalog and its tracks listed with titles and positions. Downloading it
      fills the library with tagged files carrying no `MUSICBRAINZ_*` tag, and the embedded cover
      is square at `music_cover_size`.
- [x] **AC-6**: Running the same search twice within 10 minutes makes no second outbound request
      to any catalog (visible in `api`'s logs).
- [ ] **AC-7 (failure, namesake)**: Following a MusicBrainz artist whose name iTunes shares with an
      unrelated artist, with no URL relationship and fewer than two matching albums, links nothing
      to iTunes and adds no iTunes album.
- [ ] **AC-8 (failure)**: With Discogs enabled and an invalid `discogs_token`, a search still
      returns MusicBrainz and iTunes results and shows the notice naming Discogs.
      `addMusicAlbum(source: DISCOGS, …)` fails with `Discogs rechazó el token configurado en
      Settings → Música.`, and no row is written.
- [ ] **AC-9 (failure)**: With iTunes unreachable while a followed artist's discography is
      fetched, the MusicBrainz and Discogs albums are registered, the failure is logged, and the
      next fetch adds the iTunes albums once iTunes is reachable again.
- [ ] **AC-10 (failure)**: With every enabled source unreachable (for example, `api`'s outbound
      network cut), a search shows `No se pudo consultar ningún catálogo de música. Probá de nuevo
      en un rato.`
- [ ] **AC-11 (failure)**: `addMusicAlbum` with both `mbid` and `source`/`sourceId` answers
      `error.music.invalid_catalog_reference`, and `addMusicAlbum(source: ITUNES, …)` with iTunes
      switched off answers `error.music.catalog_source_disabled`.
- [ ] **AC-12**: A MusicBrainz album whose release group has no Cover Art Archive image, but which
      iTunes finds by UPC, shows iTunes' cover after registration, and `enrichedFrom` lists
      `ITUNES`. Its MusicBrainz title, date and genres are unchanged.
- [ ] **AC-13**: After upgrading an existing install, every pre-existing artist and album reads
      `source = MUSICBRAINZ`, every artist has a MusicBrainz link with its MBID, and a MusicBrainz
      album's page, edition switch and filing behave exactly as before.
- [x] **AC-14**: The album page of an iTunes album shows no edition switch, and its source link
      opens the album's page on Apple Music.

## Out of Scope

- **Bandcamp.** Dropped: Bandcamp has no public API, and its terms of use restrict automated
  access to its site.
- **Watching for new releases (M8).** The merged discography (REQ-12) is read when an artist is
  followed and by REQ-14's one-time pass. An album an artist releases after that arrives only
  through M8, or by adding it by hand from search.
- **Unlinking a wrongly linked artist from the UI.** REQ-11's two-album threshold and the
  ambiguity rule are the safeguard, and every link is visible on the artist page. Removing a link
  (and the albums it brought) is its own feature if the rule turns out too loose.
- **Moving an album from another catalog to MusicBrainz once MusicBrainz adds it.** A row keeps
  the source it was registered from. Re-identifying it, and re-tagging its filed files, is its own
  feature.
- **Spotify matching (`129`) against the new catalogs.** Playlist entries and Spotify album/track
  links still resolve against MusicBrainz only. Letting an unmatched Spotify track fall back to
  iTunes or Discogs is a natural follow-up, but it changes `129`'s shared match table.
- **ISRC from the new catalogs.** The iTunes Search API exposes no ISRC, and Discogs has none.
  Tracks of non-MusicBrainz albums carry an empty `isrcs`. YouTube matching (`126`) does not use
  ISRC, so acquisition is unaffected.
- **Apple Music API (MusicKit).** It needs a paid Apple Developer account. The public iTunes API
  covers search, track lists, durations and artwork.
- **Downloading or buying from Apple Music.** It is a catalog here, not an acquisition source.
  Acquisition stays YouTube Music (`126`) and torrents (`131`).
- **Artist images from the new catalogs.** Logos and photos stay with fanart.tv/TheAudioDB (`130`,
  MBID-keyed). An artist with no MBID has no logo or photo unless a later spec adds a lookup.

## Amendments

### 0.5.0 — 2026-12-14: *Various Artists* is never linked

REQ-11's name-and-overlap rule compares an artist's albums with each namesake's whole discography.
*Various Artists* has no discography to compare: the artist is a placeholder for compilations, so no
namesake can share an album with it and the comparison always ends in "not linked". It still pays
for it: MusicBrainz's *Various Artists* is paged 100 release groups per request behind the 1.1 s
gate, and Discogs reads up to five namesakes, and `api` repeats the pass for every compilation it
enriches (spec `142`, REQ-8). Measured on 2026-12-14: 2,248 MusicBrainz `/release-group` requests
in 45 minutes (711 answered 503) from artist 189 alone, which held a Spotify playlist import's
enrichment (spec `157`) until its 10-minute deadline.

`MusicCatalogLinkService.link()` must return at once, without any request to any catalog, for an
artist that is *Various Artists*: its `mbid` is MusicBrainz's *Various Artists* id, or its
normalized name equals `various artists`, or a stored MusicBrainz link holds that id. It stamps
`catalogLinksCheckedAt` and answers complete, so the boot pass does not pick it again. Nothing
else in REQ-11 changes: a real artist still links by URL, then by overlap. Not covered: the
repeated pass for a real artist whose link fails (503), the missing page cap on
`releaseGroupsOfArtist`, and a `link()` gate on `catalogLinksCheckedAt`.

### 0.4.0 — 2026-12-07: `artistSourceId` is nullable

Discogs' search returns no artist id, only `"Artist - Title"`. `MusicAlbumSearchResult.artistSourceId`
changes from `String!` to `String`. No consumer needs it to add an album (`source` + `sourceId`). Approved
by the user during `/implement`, before any consumer was written.

### 0.4.0 note — `discogs_token` in `settings` (NFR-6)

`settings` and `updateSettings` return the literal `stored` for a stored token and an empty value
otherwise, and `updateSettings` ignores an entry whose value is `stored`. No schema change.

### Live pass — 2026-12-07 (dev stack, real Discogs token)

| AC | Result |
| :-- | :-- |
| AC-1 | **Not met in full.** Beckett links Discogs (`URL_RELATION`) and iTunes (`DISCOGRAPHY_OVERLAP`) and shows albums up to 2026 (18 MusicBrainz, 6 Discogs, 27 iTunes). Up to 2021 some duplicates remain: `Tapeless - テープレス` (Discogs) beside `Tapeless` (iTunes), `Top-Run: Soundtrack` (Discogs) beside `Top Run`. `Vocal Free (Instrumentals)` is a different recording. |
| AC-2 | Not verified: Beckett was not followed before the upgrade on this database. The boot pass ran for other followed artists. |
| AC-3 | Holds: Discogs-only and Apple-only rows show their badge. |
| AC-4 | Holds: one row badged MusicBrainz with Apple Music (and Discogs) under `alsoIn`, merged on artist, title and year (iTunes search gives no UPC). |
| AC-5 | Holds: `Wiley Beckett / Disco Nights` (iTunes) filed with no MusicBrainz tag and a 500x500 cover. An artist known to MusicBrainz keeps its artist ids on a non-MusicBrainz album (REQ-16 omits only missing ids). The Discogs album `master:126929` registered with 6 tracks, none matched on YouTube Music. |
| AC-6 | Holds: the repeated search logged no catalog request. |
| AC-7, AC-9, AC-10, AC-12 | Not verified live; covered by unit tests. |
| AC-8, AC-11 | Not verified live (needs an invalid token or a direct GraphQL call); covered by unit tests. |
| AC-13 | Partly: 10 artists and 427 albums preserved as `MUSICBRAINZ`, both backfill counts 0, a MusicBrainz album page keeps its edition switch. Filing a MusicBrainz album after the upgrade was not exercised. |
| AC-14 | Holds. |

Found and fixed during the pass: `/search` answered 500 until the Discogs and Apple artwork hosts were added
to `web`'s image configuration. Observed and left: Daft Punk never finishes syncing because one MusicBrainz
release group answers not found; `Blue Lines (2012 Mix/Master)` registered before the matcher fix stays on dev.

After the pass, the matcher was fixed for the AC-1 duplicates (a trailing `: Soundtrack` qualifier and a
non-Latin translated title after a dash). Re-observed the same day by removing and following Beckett again: **AC-1
holds** (18 MusicBrainz, 5 Discogs, 26 iTunes; `Tapeless` and `Top Run` once each).
