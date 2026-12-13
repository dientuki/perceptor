---
title: Apple Music as the primary music catalog
spec_version: 0.7.0
author: Juan "Dientuki" Farias
created_at: 2026-12-07
last_updated: 2026-12-09
status: Implemented
services: [api, web]
---

# SPEC: Apple Music as the primary music catalog (`spec.md`)

## Context & Goal

Since `140-music-additional-catalogs`, `api` reads three music catalogs: MusicBrainz, Discogs, and
Apple Music through the public iTunes Search and Lookup API (`src/clients/itunes/`,
`src/music/catalog/`). `140` made MusicBrainz the authority: a search result, an album or a
discography entry known to MusicBrainz keeps MusicBrainz's identity, titles and track list, and the
other two only add albums MusicBrainz lacks and fill fields it left empty (`140` REQ-5, REQ-12,
REQ-13). A Spotify album or track link (`129` 0.2.0, `src/music-playlists/spotify-link.service.ts`)
and every Spotify playlist entry are still resolved against MusicBrainz alone.

Production showed that rule to be the wrong way round for the data that matters most to
acquisition. On 2026-12-06, MusicBrainz's discographies of Beckett and 30 Minutes to Japan stopped
years before Apple Music's. Andrew Hulshult's *Rise of the Triad* carries seven track titles in
MusicBrainz (`Mist Ache`, `Work Day`, `Task Force`, `How'd I Do?`, `Going Up?`, `MMMenu`,
`Funeral of Queen Mary`) that Apple Music, Discogs, Spotify and YouTube Music all write differently
(`Mistache`, `Workday`, `Taskforce`, `HowdidIdo`, `Elevator`, `M-M-M-Menu`,
`Funeral for Queen Mary`). All seven tracks failed `126`'s YouTube Music match with
`error.music.no_match`, because the scorer searched and compared the MusicBrainz titles. Apple
Music's catalog is fed by labels and distributors, and its names are the ones YouTube Music shows.

After this change, Apple Music is the source of truth for what a music album *is*: search results,
an artist's discography, album and track titles, track order, durations, release date and cover.
MusicBrainz is matched afterwards, only for what Apple does not publish: MusicBrainz ids, ISRCs,
artist credits, genres and the recording disambiguation `139` uses. Discogs fills what both lack.
An album Apple does not have still comes from MusicBrainz, then Discogs, exactly as `140` registers
it. A Spotify album link is its own source of truth for that album. A Spotify track link or playlist
entry is resolved on Apple Music first. This changes the "Search catalog" and "Register title in
DB" stages for music. Acquisition, conversion and filing (`126`–`128`, `131`, `132`) are unchanged:
they consume whatever titles and durations registration stored.

This spec builds on `140` and reuses all of its machinery: the iTunes, Discogs and MusicBrainz
clients and gates, the merged search and its partial-failure notice, artist catalog links, the
merged discography, `alsoIn`/`enrichedFrom`, filing without MusicBrainz ids and the non-Cover Art
Archive cover. It changes exactly these parts of `140`, which stay in force otherwise:

| `140` clause | What `142` does to it |
| :-- | :-- |
| REQ-5, REQ-12: priority `MUSICBRAINZ` > `DISCOGS` > `ITUNES` | Inverted to `ITUNES` > `MUSICBRAINZ` > `DISCOGS` (REQ-1) |
| REQ-8: an album from another catalog has exactly one edition | No longer true for `ITUNES`: Apple collections are grouped into editions (REQ-6, REQ-13) |
| REQ-11: linking read from MusicBrainz's side | Also read from Apple's side, for an artist registered from Apple (REQ-3) |
| REQ-13: enrichment of a MusicBrainz album from the others | Unchanged for `MUSICBRAINZ` albums; the reverse, MusicBrainz enriching an `ITUNES` or `SPOTIFY` album, is new (REQ-8) |
| Out of Scope: "Spotify matching (`129`) against the new catalogs" | Brought in scope (REQ-11, REQ-12) |
| The fixed `US` storefront | Kept as the default; other storefronts derived from MusicBrainz (REQ-5) |

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Catalog priority)**: Wherever `140` ranks catalogs by priority (search merge,
      `140` REQ-5; merged discography, `140` REQ-12), the order must become `ITUNES` >
      `MUSICBRAINZ` > `DISCOGS`. A row or album known to several catalogs keeps the identity of
      the highest-priority one and lists the others in `alsoIn`, as today. A result only MusicBrainz
      or Discogs knows keeps that catalog's identity.
- [ ] **REQ-2 (iTunes switched off)**: With `music_catalog_itunes_enabled` off, search,
      registration and discography behave exactly as `140` ships them, with MusicBrainz first. A
      Spotify album link still follows REQ-11, and a Spotify track or playlist entry still resolves
      on MusicBrainz as `129` does.
- [ ] **REQ-3 (Register an artist from Apple)**: Following an artist whose search row has
      `ITUNES` identity must register it with `source = ITUNES`, then link it to MusicBrainz and
      Discogs with `140` REQ-11's rules read from Apple's side. A MusicBrainz artist is linked when
      its URL relationships point at that Apple Music artist id. Otherwise it is linked when it
      shares the normalized name and at least two albums. The same ambiguity and
      one-link-per-catalog-id rules apply.
- [ ] **REQ-4 (Discography from Apple first)**: The background discography fetch of an artist
      linked to Apple Music must take every Apple collection of that artist (REQ-5's storefronts),
      group them into albums (REQ-6), and register each with `ITUNES` identity. The albums only
      MusicBrainz or Discogs know are added after that, as `140` REQ-12 does. The exclusion of
      spoken word, interviews, audiobooks and audio drama applies wherever a catalog classifies a
      release that way.
- [ ] **REQ-5 (Storefront from MusicBrainz)**: Apple's catalog differs per country storefront.
      Search, and every Apple read with no better clue, must use the `US` storefront. When an
      Apple artist is linked to a MusicBrainz artist whose area resolves to a country other than
      `US`, its discography must also be read from that country's storefront, and the union
      de-duplicated by Apple collection id. An album known to MusicBrainz and not found in the
      artist's storefronts must be looked up in the storefront of the MusicBrainz release's country
      before it is registered from MusicBrainz. No setting is added. An album remembers the
      storefront it was read from (REQ-7).
- [ ] **REQ-6 (Editions of an Apple album)**: Apple lists every edition of a record as its own
      collection (`Deluxe Edition`, `Remastered`, `Karaoke Version`, `Expanded`, `Bonus Track
      Version`, a country edition…). Collections of one artist must be grouped into one album when
      they share the type (album, single, EP or compilation) and the title after dropping
      `140` REQ-5's edition markers. A single or EP named after an album never joins that album's
      group. Each collection of the group is one of the album's editions. The default edition is
      the one whose title carries no edition marker. If none or several qualify, the earliest
      release date wins, then the lowest Apple collection id. Any owner can switch editions with
      `125` REQ-8's rules, including `error.music.edition_locked` while a track is in flight.
- [ ] **REQ-7 (Apple album content)**: An `ITUNES` album's content is `140` REQ-8's, read from
      its selected edition, plus the storefront and Apple id of each edition and track. Track
      titles are stored exactly as Apple writes them, and MusicBrainz enrichment (REQ-8) never
      replaces them.
- [ ] **REQ-8 (MusicBrainz enrichment)**: After an `ITUNES` or `SPOTIFY` album is registered, and
      after each edition switch, `api` must look for the matching MusicBrainz release:
      1. a release whose barcode Apple's UPC lookup resolves to the album's selected Apple
         collection;
      2. otherwise, a release of the linked MusicBrainz artist with the same normalized title, the
         same track count, and every track's duration within `max(3 s, 2 %)` of the album's track
         at the same disc and position.

      When one release matches, the album stores its release-group MBID and release MBID, and its
      barcode if it has none. Each track matched by disc and position, with its duration inside
      that window, stores the recording MBID, ISRCs, artist credit, artist MBIDs and recording
      disambiguation. When MusicBrainz has genres for the release group, they replace Apple's
      single genre. Titles, order, durations, release date and cover are never taken from
      MusicBrainz. No match, or two or more candidates, leaves the album without MusicBrainz data
      and logs the case. It is never an error.
- [ ] **REQ-9 (Discogs fill)**: For an `ITUNES` or `SPOTIFY` album, Discogs, when enabled, may fill
      only what both Apple and MusicBrainz left empty: genres (Discogs genres and styles), a release
      date, or a cover. It never replaces a value.
- [ ] **REQ-10 (Cover)**: An `ITUNES` album's cover is Apple's. The Cover Art Archive is used only
      when Apple has none. Filing stages and squares it as `138` and `140` REQ-17 do.
- [ ] **REQ-11 (Spotify album link)**: `importSpotifyLink` with an album link must register the
      album with `source = SPOTIFY`, the Spotify album id as `sourceId`, and the album name, artist
      line, release date, cover, and each track's title, order and duration exactly as Spotify's
      embed page lists them. It no longer searches MusicBrainz release groups to decide whether the
      album exists, so `error.music.spotify_album_no_match` is no longer raised for an album link.
      - **Disc numbers.** The embed page gives no disc numbers. When REQ-8's track-count and
        duration rule matches the album to an Apple collection or a MusicBrainz release, the disc
        split is taken from that match. Otherwise every track is disc 1.
      - **Artist.** The album attaches to a registered artist linked to the Apple artist of the
        matched Apple collection. Failing that, it attaches to the artist of the matched
        MusicBrainz release. Failing both, a new artist is registered with `source = SPOTIFY`, the
        Spotify artist id and the embed's artist name, not followed, as `addMusicAlbum` does today.
      - **Enrichment.** The album is enriched by REQ-8 and REQ-9. An album already registered that
        the same rule matches is reused unchanged, and only acquired, with no `SPOTIFY` duplicate.
      - **Acquisition.** Every track is acquired, as `129` 0.2.0 does.
- [ ] **REQ-12 (Spotify track link and playlist entries)**: A Spotify track link (`129` REQ-16) or
      playlist entry (`129` REQ-4) must first be resolved on Apple Music. Apple's song search, for
      the entry's primary artist and title, must yield a track by the same artist whose duration is
      within `max(3 s, 2 %)`. The Apple album holding that track is then registered by REQ-4's
      grouping, REQ-6 and REQ-7. If it is already registered, the entry resolves to the track of
      the selected edition that has the same Apple track id, or failing that the same normalized
      title and a duration in the window. When the album is new, the edition that contains the
      track is selected. When Apple has no such track, or is disabled or unreachable, the entry
      resolves on MusicBrainz exactly as `129` does today. The installation-wide match per Spotify
      track (`SpotifyTrackMatch`) and its manual correction are unchanged.
- [ ] **REQ-13 (Edition switch for non-MusicBrainz albums)**: `musicAlbumEditions` must list an
      `ITUNES` album's editions (REQ-6), and `setMusicAlbumEdition` must switch to one by its source
      id. `SPOTIFY` and `DISCOGS` albums have exactly one edition and still answer
      `error.music.edition_unsupported`.
- [ ] **REQ-14 (Existing rows)**: Artists and albums registered before this spec keep their source,
      identity, titles and tracks. No boot pass re-identifies them, and `140` REQ-14's boot pass
      keeps its own markers and does not run again. Removing an album and adding it again from
      search registers it under REQ-1's priority. A file already in the library is adopted by
      `128`'s rule (same folder, same track-number prefix) when the new registration's album folder
      resolves to the same name, and is never renamed or overwritten (constitution Article XII).
- [ ] **REQ-15 (Provenance in the UI)**: A `SPOTIFY` album or artist shows a Spotify badge and links
      to its `open.spotify.com` page, like the other sources in `140` REQ-15. The album page's
      edition switch lists `ITUNES` editions by title, release date, storefront and track count.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Apple rate limit)**: Every Apple request, in every storefront, goes through `140`'s
      single iTunes gate (20 requests a minute) with a user's search ahead of background work. A
      discography of N collections costs one lookup per storefront plus one per collection. It runs
      in the background and never delays a search or a page.
- [ ] **NFR-2 (MusicBrainz load)**: Enrichment (REQ-8) goes through MusicBrainz's existing
      1.1 s gate and Redis cache. It runs in the background after registration; an album is usable
      (visible, acquirable) before its enrichment finishes.
- [ ] **NFR-3 (Partial failure)**: Apple unreachable or rate limited during search keeps `140`
      REQ-6's partial results and notice. During a discography fetch, the albums from the other
      catalogs are registered, and Apple is retried on the artist's next fetch. During a Spotify
      track or playlist entry, the entry falls back to MusicBrainz (REQ-12). During a Spotify album
      link, the album still registers from Spotify, unenriched by Apple.
- [ ] **NFR-4 (Identity)**: At most one album per `(source, sourceId)`. An Apple collection belongs
      to at most one album's editions, installation-wide. At most one artist link per
      `(source, sourceId)`, `SPOTIFY` included. The MBID uniqueness from `140` stays: two
      albums matching the same MusicBrainz release group leave the second without MusicBrainz data,
      and the case is logged.
- [ ] **NFR-5 (Contract compatibility)**: The fields this spec makes nullable are handled as
      nullable in `web` before `api` ships, and all of it ships under one `PERCEPTOR_TAG`.
      `worker` already treats every MusicBrainz id in `MusicFileTags` as optional (`140` REQ-16)
      and needs no change.
- [ ] **NFR-6 (No credentials)**: Apple's and Spotify's public endpoints need no key, and none is
      added (constitution Article XIII). No user's personal data is sent to Apple or Spotify.

## GraphQL Contract Delta

```graphql
enum MusicCatalogSource {
  MUSICBRAINZ
  DISCOGS
  ITUNES
  """An album registered from a Spotify album link, or its artist (REQ-11)."""
  SPOTIFY
}

type MusicEdition {
  """MusicBrainz release id; null for an Apple Music edition (was String!)."""
  mbid: String
  """The catalog this edition comes from."""
  source: MusicCatalogSource!
  """The edition's id in `source` (the release MBID for MUSICBRAINZ, the collection id for ITUNES)."""
  sourceId: String!
  """ISO 3166-1 alpha-2 storefront the edition was read from (ITUNES only, REQ-5)."""
  storefront: String
  # title, date, country, format, trackCount, disambiguation, selected unchanged
}

type MusicAlbum {
  """The selected edition's id in `source` (REQ-6). Equals sourceId for a single-edition album."""
  editionSourceId: String
  # every other field unchanged; editionMbid is the matched release MBID, null without a match
}

type Mutation {
  """Exactly one of `editionMbid` (a MUSICBRAINZ album) or `editionSourceId` (an ITUNES album) (REQ-13)."""
  setMusicAlbumEdition(albumId: Int!, editionMbid: String, editionSourceId: String): MusicAlbum!
}
```

`searchMusic`, `addMusicArtist`, `addMusicAlbum`, `importSpotifyLink` and the playlist operations
keep their shape. Only the source priority behind them (REQ-1) and what they register change.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `setMusicAlbumEdition` with both or neither of `editionMbid`/`editionSourceId`, or the one that does not fit the album's source | `BadRequestException`, `error.music.invalid_catalog_reference` | `Referencia de catálogo inválida.` |
| `setMusicAlbumEdition` with an `editionSourceId` that is not one of the album's editions | `BadRequestException`, `error.music.edition_not_in_album` (unchanged) | existing text |
| `musicAlbumEditions`/`setMusicAlbumEdition` on a `SPOTIFY` or `DISCOGS` album | `BadRequestException`, `error.music.edition_unsupported` (text changes) | `Este álbum tiene una sola edición.` |
| `setMusicAlbumEdition` on an `ITUNES` album while a track is in flight | `error.music.edition_locked` (unchanged) | existing text |
| `musicAlbumEditions`/`setMusicAlbumEdition` on an `ITUNES` album and Apple unreachable after retries | `ServiceUnavailableException`, `error.music.catalog_source_unavailable` (param `source`) | `No se pudo consultar {source}. Probá de nuevo en un rato.` |
| `importSpotifyLink` with an album link | `error.music.spotify_album_no_match` is no longer raised (REQ-11); the embed errors of `129` are unchanged | — |

Enrichment (REQ-8, REQ-9), storefront reads (REQ-5) and grouping (REQ-6) reach no client: they
run in the background and log what they could not do.

What each consumer does with them:

- `web`: the edition switch reads `source`/`sourceId`/`storefront` and sends `editionSourceId` for
  an `ITUNES` album and `editionMbid` for a `MUSICBRAINZ` one. It hides the switch for `SPOTIFY`
  and `DISCOGS` albums, so `edition_unsupported` is only a guard. `catalog_source_unavailable` is
  shown inline in the edition dialog. `SPOTIFY` gets a badge and an `open.spotify.com` link
  wherever the other sources have theirs. Every read of `MusicEdition.mbid` handles `null`.
- `worker`, `music`: nothing. They read stored titles, durations and optional MBIDs as today.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicCatalogSource` | add `SPOTIFY` | — | no |
| `MusicAlbum` | add `editionSourceId` (selected edition's id in `source`) | nullable | no — existing albums keep `null`, read as `sourceId` |
| `MusicAlbumEdition` (new) | one row per edition of a non-MusicBrainz album: `albumId`, `source`, `sourceId`, `storefront?`, `title`, `releaseDate?`, `trackCount`; unique `(source, sourceId)` (NFR-4) | — | no — only `ITUNES` albums registered after this spec have rows |
| `MusicTrack` | add `sourceTrackId` (Apple track id or Spotify track id, REQ-7, REQ-12) | nullable | no |
| `MusicArtistCatalogLink` | allows `source = SPOTIFY` through the enum | — | no |

No existing column changes meaning. No music row is rewritten (REQ-14). The production install
may have its music data wiped by hand instead, but the spec does not require it.

## Acceptance Criteria

- [ ] **AC-1 (Hulshult)**: Searching `/search` for `Rise of the Triad` shows one album row badged
      Apple Music, with MusicBrainz in `alsoIn`. Adding it registers 30 tracks titled as Apple
      writes them (`Mistache`, `Workday`, `Taskforce`, `HowdidIdo`, `Elevator`, `M-M-M-Menu`,
      `Funeral for Queen Mary`…), and `music_albums.mbid` is the MusicBrainz release group once
      enrichment finishes. Downloading it matches all seven of those tracks on YouTube Music with
      no hand pick.
- [ ] **AC-2 (Beckett)**: Following Beckett from search registers them with `source = ITUNES`, and
      their discography lists the albums through 2026 once the background fetch finishes. An album
      MusicBrainz also knows appears once, with Apple identity and a non-null `mbid`.
- [x] **AC-3 (30 Minutes to Japan)**: Following 30 Minutes to Japan shows every album Apple Music
      lists for them in the `US` storefront.
- [ ] **AC-4 (Editions)**: An artist with a standard and a deluxe collection of one album on Apple
      (picked at test time) shows one album. Its default edition is REQ-16's (0.2.0), and
      the edition switch lists both. Switching to the other edition replaces the track list.
      Switching while a track downloads follows `126` REQ-9 (the download is unwound first;
      `error.music.edition_locked` only on a race) (0.2.0).
- [ ] **AC-5 (Single beside its album)**: An Apple single named after its album (picked at test
      time) is registered as its own single, never as an edition of the album.
- [ ] **AC-6 (Storefront)**: A followed artist whose MusicBrainz area is Japan, and who has an album
      only in Apple's Japanese storefront (picked at test time), gets that album registered with
      `ITUNES` identity and storefront `JP`.
- [x] **AC-7 (Spotify album)**: `importSpotifyLink` with
      `https://open.spotify.com/album/1d406pelhH3cxxeT2Zi6GU` on an install where the album is not
      registered creates a `SPOTIFY` album with Spotify's 30 titles in Spotify's order, and
      acquires every track. Importing the same link again acquires the same album with no second
      row.
- [x] **AC-8 (Spotify album already registered)**: With *Rise of the Triad* already registered
      from Apple (AC-1), importing its Spotify link reuses that album and creates no `SPOTIFY` row.
- [x] **AC-9 (Spotify track)**: `importSpotifyLink` with the Spotify track `Mistache`
      (`spotify:track:0GteA0yEBrkbjnDs1h9elH`) registers the Apple album *Rise of the Triad
      (Original Game Soundtrack)* and acquires only `Mistache`.
- [ ] **AC-10 (failure, no MusicBrainz match)**: An Apple album MusicBrainz does not have (picked at
      test time) registers with `mbid` null and Apple's genre. Its filed files carry no
      `MUSICBRAINZ_*` tag, and the `api` log records the missing match.
- [ ] **AC-11 (failure, Apple down)**: With Apple unreachable, a search shows MusicBrainz and
      Discogs results with the notice naming Apple Music. A Spotify track link resolves through
      MusicBrainz as before. A Spotify album link still registers the album from Spotify.
- [x] **AC-12 (failure, iTunes off)**: With `music_catalog_itunes_enabled` off, searching
      `Rise of the Triad` shows the MusicBrainz row, and adding it registers MusicBrainz's titles,
      exactly as `140` does.
- [x] **AC-13 (failure, edition reference)**: `setMusicAlbumEdition` on an `ITUNES` album with an
      `editionMbid` answers `error.music.invalid_catalog_reference`, and on a `SPOTIFY` album
      answers `Este álbum tiene una sola edición.`
- [ ] **AC-14 (Existing rows)**: After upgrading an install with MusicBrainz albums, every one
      keeps its source, titles and tracks. Removing one whose filed folder name Apple's title
      reproduces, and adding it again from search, registers it with `ITUNES` identity and adopts
      the files already in the library without writing new ones.

## Out of Scope

- **Re-identifying the existing library.** No pass moves a MusicBrainz album to Apple's identity or
  renames its tracks (REQ-14). Removing and re-adding an album, or wiping the music data of an
  install, are the ways to get Apple's titles for it.
- **Renaming files already filed.** Constitution Article XII. A re-registered album whose Apple
  title differs from its old folder name is filed into a new folder.
- **A storefront setting.** REQ-5 derives the storefront from MusicBrainz, at the user's choice. An
  artist MusicBrainz does not know is read from `US` only.
- **Spotify as a search or discography source.** Spotify's Web API needs OAuth and, for a
  development app, a Premium owner. Only its public embed pages are read, per link (`129`).
- **Apple Music API (MusicKit).** It needs a paid Apple Developer account. The public iTunes API is
  enough for this spec.
- **Artist images.** Logos and photos stay MBID-keyed (`130`): an `ITUNES` artist linked to
  MusicBrainz gets them, an unlinked one does not.
- **Re-matching tracks already in `ERROR`.** Tracks that failed YouTube matching on MusicBrainz
  titles stay as they are until the album is re-registered or a candidate is picked by hand.

## Amendments

### 0.2.0 — default edition by original year and artist country (2026-12-07)

Asked by the user during implementation. It replaces REQ-6's default-edition rule and the order of
`125` REQ-8's automatic choice, for every catalog. It changes no contract and no schema.

- **REQ-16 (Default edition)**: The default edition is chosen by these filters in order. A filter no
  edition passes is skipped, so one edition is always chosen.
  1. MusicBrainz only: official releases (unchanged from `125`). Apple only: editions that are not
     karaoke or instrumental versions.
  2. Released in the album's original year (the release group's first release year; for Apple, the
     earliest release year in the group).
  3. Released in the artist's country (the release country for MusicBrainz, the storefront for
     Apple). An artist with no known country skips this filter.
  4. Among what is left: the most tracks, then the earliest date, then the lowest id.
- AC-4 was reworded: it expected the standard edition, and expected `edition_locked` where the
  existing switch unwinds the download first.
- The rule applies when an album is registered. An album already registered keeps its edition.
- A Spotify link keeps `129` REQ-15b's choice by the link's year and track count.
- **Data model wording**: `editionSourceId` of a `MUSICBRAINZ` album reads the selected release
  MBID (`editionMbid`), not `sourceId`, which is the release group.

### Live pass (2026-12-07, dev stack, `worker` and `music` stopped, no download)

| AC | Result |
| :-- | :-- |
| 1 | **Not met.** Apple titles and `mbid` hold; a matching probe without download finds 6 of the 7 tracks. `Mistache` is not among the 6 song results the matcher reads |
| 2 | **Not met.** `ITUNES`, albums through 2026, shared albums carry `mbid`; `Vocal Free` appears twice (Apple `Vocal Free (Instrumentals)`, MusicBrainz `Vocal Free`) |
| 3 | Holds: the 2 collections Apple lists |
| 4 | Not verified: one album, two editions and the switch hold (*Ghostlights*); switching during a download was not exercised |
| 5 | Not verified: no single named after its album was found; unit tests only |
| 6 | Not verified: no `JP`-only album was picked; unit tests only |
| 7, 8, 9 | Hold (acquisitions queued, then removed) |
| 10 | Not verified: `mbid` null, one genre and the log hold; filed tags need a download |
| 11 | **Not met as written.** Search notice and album link hold; with Apple blocked, the `Mistache` track answers `playlist_no_match`, because MusicBrainz titles it `Mist Ache` |
| 12, 13 | Hold |
| 14 | Not verified: needs filed files |

*Ghostlights* got no MusicBrainz data: several releases match and REQ-8 then takes none.

### 0.3.0 — several matching MusicBrainz releases (2026-12-07)

Approved by the user. It replaces REQ-8's "two or more candidates leaves the album without
MusicBrainz data".

- **REQ-17**: When several releases of **one release group** pass REQ-8's rule (by barcode or by
  title, track count and durations), one is chosen with REQ-16's filters: official, the release
  group's original year, the artist's country, then earliest date and lowest MBID. When the
  passing releases belong to different release groups, none is taken, as before.
- Fixed with it: Apple's UPC lookup can answer several collections for one barcode; any of them
  being the selected one counts. Seen live on *Ghostlights*, which now gets its release group,
  release, genres and 13 recording ids (this supersedes the note under the live pass).

### 0.4.0 — Spotify albums MusicBrainz knows under a shorter title (2026-12-08)

Approved by the user after a production album (a Spotify live album of Bersuit Vergarabat) got no
MusicBrainz data and no genre. It changes no contract and no schema. An album already marked as
checked is not looked up again; removing and re-adding it is the way to enrich it.

- **REQ-18 (Live venue)**: A release or release group title also matches when the album's title
  equals it once a bracketed `(Live in|at|from …)` is removed from the album's title. Only that side
  is stripped, and REQ-8's track-count and duration rule still applies.
- **REQ-19 (No linked artist)**: REQ-8's second rule also applies when the album's artist has no
  MusicBrainz link, over the release groups found by title whose artist name is the same. Releases
  of two different groups still take none (REQ-17).
- **REQ-20 (Link from the match)**: A Spotify artist is linked like an Apple one before the lookup.
  When a release is then matched for an artist with no MusicBrainz link, that release's artist is
  linked, unless another artist already holds it. This does not require `140` REQ-11's two albums.
- **REQ-21 (Registered namesake)**: Before a Spotify album or track link creates an artist for an
  Apple collection, every registered artist with the same normalized name and no Apple link is
  linked (`140` REQ-11, REQ-3), and the one that gets that Apple artist id is used. A namesake that
  does not get it is left alone, so two bands of one name stay apart. Artists already duplicated
  are not merged.
- **REQ-22 (One album for Spotify)**: An artist registered from Spotify is linked by name when it
  shares **one** album with exactly one namesake, instead of `140` REQ-11's two. Following an artist
  that is already registered asks no catalog and works whatever its source.
- **REQ-22 (Inherited genres)**: An `ITUNES` or `SPOTIFY` album that got no genre from MusicBrainz
  takes the genres of the same artist's other albums that have MusicBrainz data (most albums first,
  at most 5), else the artist's stored genres. They replace Apple's single genre, which stays only
  when neither exists. An album enriched before the artist had any such album is not revisited.

### 0.5.0 — album titles that start with the artist name (2026-12-08)

Approved by the user after a production album (a Spotify link to ZZ Top's *ZZ Top's Greatest Hits*,
18 tracks, 1992) got no MusicBrainz data and no genre. MusicBrainz titles that release group
*Greatest Hits*, so the title search found nothing to compare and the title rule could not match.
It changes no contract and no schema. As in 0.4.0, an album already marked as checked is not
looked up again.

- **REQ-23 (Artist name prefix)**: A release or release group title also matches when the album's
  title equals it once a leading "`<artist>'s `" (straight or curly apostrophe) or
  "`<artist> - `", "`<artist> – `", "`<artist> — `", "`<artist>: `" is removed, where `<artist>` is
  the album's artist name, compared case-insensitively. Only the album's side is stripped. A title
  that is the artist name alone, or that merely starts with it ("Queen II"), is kept as it is. It
  combines with REQ-18, and REQ-8's track-count and duration rule still applies.
- When REQ-19's title search runs (an artist with no MusicBrainz link) and REQ-23 shortens the
  title, MusicBrainz is searched with both titles, one request each, and the release groups are
  merged by MBID. An album whose title carries no such prefix costs no extra request.
- [ ] **AC-15 (Artist name prefix)**: A Spotify album link whose title starts with "`<artist>'s `" (picked at test time,
  e.g. *ZZ Top's Greatest Hits*) gets its release group, release, genres and recording ids, and its
  artist is linked to MusicBrainz (REQ-20).

### 0.6.0 — albums a catalog flattens to one disc (2026-12-09)

Approved by the user after a production album got no MusicBrainz data and so offered no edition to
switch to. The album was a Spotify link to The Who's *The Greatest Hits & More [International
Version (Edited)]* (album 1735 on `ptor`, 35 tracks). Its title already matches *Greatest Hits &
More* under REQ-23 and the bracketed edition marker. MusicBrainz releases it on two discs (19 + 16
tracks, release group `0d1ac15a-0a66-4255-a618-d61db0a2c3bd`), but Spotify's embed page lists all 35
on disc 1. REQ-8 compares each track with the one "at the same disc and position", so track 20 of
disc 1 has nothing to compare with and every release is rejected. Compared in playing order, all 35
durations of the Australian release (`91063af8-b04a-414e-ade9-3807843be3f1`) fall inside REQ-8's
window. This amendment changes no contract and no schema. As in 0.4.0, an album already marked as
checked is not looked up again on its own. `148`'s "Volver a buscar en MusicBrainz" is how an owner
enriches one.

- [ ] **REQ-24 (Playing order when discs differ)**: When the album and a release split their tracks
      into a different number of discs, REQ-8's second rule must compare the tracks in playing
      order, first disc first and by position within a disc, instead of by disc and position. The
      track count must still be equal and every duration must still fall within
      `max(3 s, 2 %)`. Each track pairs with the release's track at the same index in that order.
      That pair also decides REQ-8's per-track data: recording MBID, ISRCs, artist credit, artist
      MBIDs and disambiguation. When both sides have the same number of discs, the comparison stays
      by disc and position, unchanged. REQ-17's choice among several passing releases is unchanged.
- [ ] **REQ-25 (Layout is the album's)**: A match under REQ-24 never changes the album's own disc
      numbers or positions. The tracklist stays the catalog's (REQ-8: order is never taken from
      MusicBrainz). Switching to a MusicBrainz edition (`148`) takes that release's tracks and
      therefore its discs, as any MusicBrainz edition already does.
- [x] **AC-16 (Flattened discs)**: After "Volver a buscar en MusicBrainz" on The Who's *The Greatest
      Hits & More [International Version (Edited)]* (Spotify `3DJhm4cXLwOuuV7YopBIrO`), the album
      stores release group `0d1ac15a-0a66-4255-a618-d61db0a2c3bd`. All 35 tracks carry a recording
      MBID, the edition dialog lists that group's releases beside the Spotify edition, and the
      album's tracks still read disc 1, positions 1–35.
- [x] **AC-17 (failure, flattened but different)**: A single-disc album whose track count equals a
      two-disc release, but with one duration outside the window in playing order, still gets no
      MusicBrainz data, and the `api` log records the missing match. Covered by a unit test of the
      release match, with no live album needed.
- [x] **AC-18 (Same layout unchanged)**: An album and a release with the same number of discs but a
      track moved between them, for example disc 1 with 10 tracks and disc 2 with 8 against 9 and 9,
      still match only by disc and position, and so do not match. Covered by a unit test.

### Live pass for 0.6.0 (2026-12-09, dev stack, `music` stopped while importing, no download)

| AC | Result |
| :-- | :-- |
| 16 | **Not met.** Album registered from the Spotify link (35 tracks, disc 1, positions 1–35); the import and "Volver a buscar en MusicBrainz" both log `no single MusicBrainz release matches`, and no `mbid` or recording id is stored |
| 17, 18 | Hold (unit tests) |

Cause: release group `0d1ac15a-0a66-4255-a618-d61db0a2c3bd` is titled *Greatest Hits*. Only two of
its releases (AU `91063af8`, FR `e557d634`, 19 + 16 tracks) are titled *Greatest Hits & More*.
`api` filters release groups by the group's title before it reads any release, so these two are
never compared. The text of 0.6.0 above, "its title already matches", holds for the release title
only. The title search used with an unlinked artist also returns nothing for this album. REQ-24
is not reached by this album until a release can be found by its own title.

### 0.7.0 — releases titled differently from their release group (2026-12-09)

Approved by the user after 0.6.0's live pass left AC-16 not met. MusicBrainz release group
`0d1ac15a-0a66-4255-a618-d61db0a2c3bd` is titled *Greatest Hits*; its Australian and French
releases (35 tracks) are titled *Greatest Hits & More*. REQ-8's second rule reads the releases of a
group only when the **group's** title matches the album, so those two are never compared. A release
search for `"Greatest Hits & More"` by The Who returns exactly those two releases. The same search
with the album's leading "The" returns nothing. It changes no contract and no schema. As in 0.4.0,
an album already marked as checked is not looked up again on its own; "Volver a buscar en
MusicBrainz" (`148`) is how an owner enriches one.

- [ ] **REQ-26 (Find a release by its own title)**: When the release groups matched by title (REQ-8,
      REQ-18, REQ-19, REQ-23) give no release that passes, `api` must search MusicBrainz **releases**
      by the album's title and artist. A found release counts when its own title matches the album
      under the same title rules, its artist is the album's (its linked MusicBrainz artist, or, with
      no link, an equal artist name as in REQ-19), and its track count equals the album's. Every
      other rule is unchanged: durations compared by disc and position or in playing order (REQ-8,
      REQ-24), REQ-17's choice within one release group, and no match when the passing releases
      belong to different groups. The album then takes the release group of the chosen release.
      REQ-20 links the artist from that release.
- [ ] **REQ-27 (What is searched)**: The searched title is the album's title without the artist
      prefix (REQ-23), without any bracketed part, nested brackets included, and without a leading
      "The". A title left empty by this is searched as it is.
- [ ] **NFR-7 (Cost)**: REQ-26 costs at most one release search per enrichment, only when no release
      passed through the group titles, and passes the same MusicBrainz gate as every other request.
      The releases it returns are filtered by title and track count before any of them is read.
- [x] **AC-19 (Release title)**: AC-16 holds.
- [x] **AC-20 (failure, two groups)**: When the release search returns passing releases of two
      different release groups, the album gets no MusicBrainz data. Covered by a unit test.
- [x] **AC-21 (No extra request)**: An album matched through its release group's title makes no
      release search. Covered by a unit test.

Relation with `150`: its REQ-14 (a known release group skips the title check) does not cover this
case, because the Spotify album and the MusicBrainz row of this group differ in title and track
count and are never folded. When a release group is already known under `150` REQ-14, no release
search is made. Both change how `findMusicBrainz` chooses its candidates, so the two are
implemented one after the other, never at once.

### Live pass for 0.7.0 (2026-12-09, dev stack, no download)

| AC | Result |
| :-- | :-- |
| 16, 19 | Hold. "Volver a buscar en MusicBrainz" on album 907 stored release group `0d1ac15a-0a66-4255-a618-d61db0a2c3bd` (edition `91063af8`), 35 of 35 recording ids, tracks still disc 1, positions 1–35; the edition dialog lists the Spotify edition and the group's releases (BR, US and CA with 19 tracks, AU and FR with 35); artist 30 is linked to MusicBrainz `9fdaa16b-a6c4-4831-b87c-bc9ca8ce7eaa` |
| 20, 21 | Hold (unit tests) |


### Spec 164 (2026-12-13)

- **ISRC removed (2026-12-13, spec `164`).** `164` supersedes every passage of this spec that reads, stores, exposes or writes an ISRC: `MusicTrack.isrcs` and the ISRC tag no longer exist, and the matching acceptance criteria no longer apply.
