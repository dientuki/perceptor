---
title: Music catalog and registration
spec_version: 0.6.0
author: Juan "Dientuki" Farias
created_at: 2026-11-25
last_updated: 2026-12-12
status: Implemented
services: [api, web]
---

# SPEC: Music catalog and registration (`spec.md`)

## Context & Goal

Perceptor knows two kinds of title today, films and series, both from TMDB. This spec adds a third,
music. It is the first of the music sketches on the `music` branch (`docs/spec/music/M1-music-catalog.md`,
kept beside it as reference), and every later one depends on it: YouTube Music acquisition
(M2), audio format (M3), filing and tags (M4), Spotify playlists (M5), torrent fallback (M6) and
new-release watching (M8). This spec **acquires nothing**. It lets a user find an artist or an
album, register it in their library, and browse what they registered. A registered artist is
shaped like a series: its albums play the role of seasons and its tracks the role of episodes. The
pages have their own design, built around the cover and the year.

The catalog is **MusicBrainz**, with covers from the **Cover Art Archive**. The sketch made Spotify
primary. That changed after Spotify's February 2026 Development Mode changes, in force for existing
apps since 9 March 2026: an app now works only while its owner pays for Premium, it serves at most
five users, search returns at most 10 rows, batch reads are gone, and album `label`/`popularity`
were removed. MusicBrainz needs no key and no subscription, so it works on every installation. It
also covers what Spotify lacks (the sketch's example is The Black Mages). Spotify does not appear in
this spec at all. Playlist import (M5) is the only thing that needs it, and M5 brings its own client
and adds the Spotify ids it needs.

The territory is `api`: `src/media/` (`mediaCapabilities`, the search fan-out), `src/settings/`
(two new catalog keys), a new MusicBrainz client beside `src/clients/tmdb/`, and new music modules
alongside `movies/`/`shows/`. In `web` it is the header search and `/search`, the sidebar, a new
`/music` area, and Settings → General. The "Search catalog" and "Register title in DB" rows of the
root `CLAUDE.md` gain music. No other pipeline stage changes.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Installation switch)**: Must add an installation-wide `music_enabled` Setting,
      editable by an administrator from Settings like `movies_enabled`/`shows_enabled` (`045`). It
      defaults to `false` on every installation, new and existing, because music cannot be acquired
      until M2 ships. `mediaCapabilities` must expose it as `musicEnabled`.
- [ ] **REQ-2 (Disabled means absent)**: While `music_enabled` is `false`, `web` must show no music
      anywhere: no sidebar entry, no music sections in search results, and `/music/**` answers 404.
      `api` must refuse every music operation in this spec with `error.media.type_disabled`
      (`type: "music"`), except `removeArtist`/`removeAlbum`, so a user can always leave. Rows already
      registered are kept, not deleted, when the switch is turned off.
- [ ] **REQ-3 (MusicBrainz contact)**: Must add an installation-wide `musicbrainz_contact` Setting
      (string, admin-only, empty by default). Every request to MusicBrainz must send the User-Agent
      `Perceptor/<version> ( <contact> )`. `<contact>` is the Setting when it is non-empty, and the
      project URL `https://github.com/dientuki/perceptor` otherwise. `<version>` is the running
      release tag, or `dev`. No other user or installation detail goes in the header.
- [ ] **REQ-4 (Search)**: Must search MusicBrainz for artists and for albums (release groups)
      matching a free-text query. The result has two lists, artists and albums, at most 10 rows each,
      in MusicBrainz's own relevance order. An artist row carries its name, MusicBrainz's
      disambiguation text, its type (person, group…) and country when known. An album row carries its
      title, its credited artist, its type, its first-release year and a cover URL when the Cover Art
      Archive has one. Each row says whether it is already registered and whether it is in the
      caller's own library. Rows are matched by MusicBrainz id.
- [ ] **REQ-5 (Search UI)**: The header search box and `/search` must show music matches in their
      own sections, "Artistas" and then "Álbumes", below the films/series results, which keep their
      current order and behaviour. A failed music search must not hide the films/series results, and
      the reverse also holds. Each failed half shows its own error in its own place.
- [ ] **REQ-6 (Register an artist)**: A user must be able to add an artist to their library from a
      search result or from the artist's page. Adding registers the artist (or reuses the existing
      row) and records that this user follows the artist's whole discography. The discography is
      fetched in the background, the same way a series' seasons are (`shows.service.ts`'s
      hydrate), and the operation returns before it finishes. Every release group credited to the
      artist is registered, whatever its primary type. This includes albums, EPs, singles,
      compilations, live albums, soundtracks, remixes and broadcasts. The one exception is a release
      group carrying any of MusicBrainz's non-music secondary types: `Spokenword`, `Interview`,
      `Audiobook` or `Audio drama`. Such a group is not registered by the discography fetch and does
      not appear on the artist page. It still appears in search results, and a user can still add it
      explicitly with REQ-7. Every registered release group is added to the user's library.
- [ ] **REQ-7 (Register an album)**: A user must be able to add a single album from a search result
      or from an artist's page. This registers the album and its artist (or reuses them) and adds only
      that album to the caller's library. It does not make the user follow the whole discography.
- [ ] **REQ-8 (One edition per album)**: An album is a MusicBrainz release group. Its tracks come
      from exactly one release of that group, the *edition*. At registration Perceptor picks it from
      the group's `Official` releases: the one with the most tracks, and on a tie the earliest release
      date, then the lowest MusicBrainz id. When the group has no `Official` release, it picks from all
      of the group's releases by the same rule. A user who owns the album must be able to list the
      group's releases (title, date, country, format, track count, disambiguation) and switch the
      album to another one. Switching replaces the album's tracklist with the new edition's. The
      edition is installation-wide, the same for every owner, like `Movie.isShort`. Video media
      (DVD-Video, Blu-ray, VHS and the like) are not music: they never count toward a release's
      track count and never contribute tracks (0.1.1).
- [ ] **REQ-9 (Track data)**: Each track must carry its disc number, its position on the disc, its
      title, its duration when known, its MusicBrainz recording id and its ISRCs when MusicBrainz has
      them. An album must carry its title, its type (primary and secondary types as MusicBrainz names
      them), its first-release date, its cover URL, the chosen edition's MusicBrainz release id and its
      barcode when known. ISRC and barcode are stored because they are what M2 and M5 match on, and
      MusicBrainz returns them in the same request.
- [ ] **REQ-10 (Genres)**: Each album and each artist must carry the genres MusicBrainz assigns to it
      (its curated `genres`, not free-form `tags`), in a form that can be listed and filtered by
      genre. A title with no genre has an empty list. An album never inherits its artist's genres.
- [ ] **REQ-11 (Never registered twice)**: An artist, an album and a track each exist at most once per
      MusicBrainz id, whoever registered them. Two users who register the same artist share one row,
      and so do two concurrent registrations of it. Each user's ownership is recorded separately, the
      same way `UserShow` records a series.
- [ ] **REQ-12 (Library page)**: A "Mi música" sidebar entry must open `/music`. It shows only what
      the caller has started to download, through a view switch: **Artistas**, **Álbumes** or
      **Géneros** (Amendments 0.2.0, 0.3.0, 0.5.0). A *started album* is one in the caller's library
      (`UserMusicAlbum`) with at least one track whose status is not `MISSING`: queued, downloading,
      paused, encoding, downloaded, filed or failed. An album in the caller's library none of whose
      tracks was ever acquired (registered by following an artist and never touched) is not shown
      here; it stays reachable from its artist page, `/downloads` and `/music/playlists`.
      - Artists: one card per artist the caller holds, sorted by name: followed, or with at least
        one album in the caller's library, started or not (Amendments 0.5.0). An artist leaves the
        list when the caller neither follows it nor owns any of its albums.
      - Albums: one card per started album (cover, title, artist, year), sortable by artist, by
        title or by year. A card whose album is not `COMPLETED` carries a badge: the album's status
        while it is in flight or failed, **Incompleto** otherwise (part of it filed, the rest
        missing).
      - Genres: one card per genre present on the caller's started albums, with its count of
        started albums. Opening one shows those albums.

      The filtering is done by `api`, so `totalCount`, `totalPages` and the genre counts count
      started albums only. When the caller has no started album, each view shows an empty
      state that says so. The page is paginated and keeps its view, sort and
      page in the URL, with the same page sizes, redirect-to-canonical rule and cookie as `117`'s
      library pages.
- [ ] **REQ-13 (Artist page)**: `/music/artists/<id>` must show the artist (name, disambiguation,
      country, genres, whether the caller follows the whole discography) and every registered album
      of the artist as cover cards with year and type, grouped by primary type (Albums, EPs,
      Singles, Other), newest first within a group. Each card says whether it is in the caller's
      library, and a card that is not has an add button. While the background discography fetch is
      still running, the page says so and shows what has arrived.
      - **Order** (Amendments 0.6.0): every group, `Aparece en` (`154`) included, lists its albums
        newest first, in both views and under both filters. The key is the album's
        `firstReleaseDate`; a date known only to the month or year counts as that period's first
        day, and an album with no date falls back to its year. Albums with neither come last.
        Equal keys order by title, A to Z.
      - **Card content** (Amendments 0.6.0): a card of the artist's own albums no longer repeats
        the artist's name, which the header already shows. An `Aparece en` card keeps it, since
        that album belongs to another artist. Under the status badge (or the add button), the card
        shows the album's effective genres (`144`: the owner's hand-set list when there is one,
        else the catalog genres) as chips, every one of them, wrapping. An album with no genres
        shows none and leaves no empty row.
      - **Grid or list** (Amendments 0.6.0): a two-way switch in the page shows the albums as
        today's cover grid or as a list. It applies to every group on the page at once. A list row
        shows, left to right, a small cover, the title, the genres and the year, then the status
        badge or the add button; an `Aparece en` row also keeps the artist's name and the tracks
        the artist appears on. The type is not repeated in a row (the group already names it).
      - The chosen view is remembered in a cookie of its own, not in the URL and not in
        `perceptor_library_display` (`117`), so choosing list here never changes `/movies` or
        `/shows`. It is persistent like `117`'s cookie and is the default for every artist page,
        on every visit, until the user switches again. With no cookie, or a value that is neither
        view, the page shows the grid. The page renders in the remembered view on first paint, with
        no flash of the other one.
      - Each group with at least one album is an accordion, like a series' season accordion
        (Amendments 0.2.0). Its header shows the group name, how many of its albums are downloaded
        out of how many it lists (`1 de 12`), and a two-way filter: **Bajado** or **Todo**.
      - **Bajado** shows only the group's downloaded albums: in the caller's library and
        `COMPLETED` (not REQ-12's *started*, Amendments 0.3.0). **Todo** shows every album of the group, as before.
      - On load, a group with at least one downloaded album starts open on **Bajado**. A group with
        none starts closed on **Todo**, and its **Bajado** option is disabled.
      - Opening, closing and the filter are per group and local to the page: they are not in the
        URL, not stored, and reset on reload. A group that fills in while the discography fetch is
        running follows the same rule when the page is next rendered.
- [ ] **REQ-14 (Album page)**: `/music/albums/<id>` must show the cover, title, artist, year, type,
      genres and chosen edition, plus the track list. Each track shows disc and position, title and
      duration. An album with more than one disc is grouped by disc. The edition switch from REQ-8 is
      on this page.
- [ ] **REQ-15 (Scoped to the caller)**: The artist and album pages and their queries must answer
      for a caller who holds that artist (at least one album) or that album, and must answer
      `Recurso no disponible para este usuario` otherwise, the same scoping as `show(id)`.
      Search results are not scoped: anyone can see and add any artist or album.
- [ ] **REQ-16 (Remove)**: A user must be able to remove an album or a whole artist from their
      library.
      - Removing an artist drops every album of that artist from the caller's library and stops
        following its discography.
      - Removing the last album of a followed artist also stops following that artist.
      - When the last owner removes a title, its rows (artist, albums, tracks, genres links) are
        deleted from Perceptor. An artist row is kept while any album of it is still owned.

      Nothing exists on disk for music yet, so nothing on disk is touched (Article XII is unaffected).
- [ ] **REQ-17 (No acquisition status)**: Music titles carry no acquisition status in this spec. No
      `status` field exists on any music type, and no page shows one. M2, which is the first spec
      that can change one, adds it.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (MusicBrainz rate limit)**: All MusicBrainz requests from one installation must stay
      at or under one request per second, across every caller at once: searches, background
      discography fetches and edition switches. A `503` from MusicBrainz (its rate-limit answer) must
      be retried after a backoff, never surfaced as a missing title. Cover Art Archive requests are
      not counted against this limit.
- [ ] **NFR-2 (Search cache)**: A repeated music search for the same normalized query within 10
      minutes must be served from Redis without calling MusicBrainz, as `040` does for Prowlarr. The
      per-user `inLibrary`/registered flags are computed per request and never cached.
- [ ] **NFR-3 (Background fetch survives)**: A discography fetch interrupted by an `api` restart must
      not leave an artist half-registered forever. The next registration or page view of that artist
      resumes it. Two fetches of the same artist never run at once, like the series hydrate claim
      (`show:hydrate:<tmdbId>`). An album whose own fetch fails is skipped, logged and retried on the
      next resume. One album's failure does not stop the rest of the discography.
- [ ] **NFR-4 (Large discographies)**: An artist with hundreds of release groups must register
      without the request timing out. The mutation returns once the artist row exists, and albums
      appear on the artist page as they arrive. At one request per second this can take minutes, and
      that is accepted.
- [ ] **NFR-5 (Catalog unavailable)**: When MusicBrainz cannot be reached or answers an error after
      retries, search, registration and edition switch fail with `error.music.catalog_unavailable`.
      Nothing is registered half-way by a failed synchronous call: the artist or album row is written
      only after its own data has been read.
- [ ] **NFR-6 (Covers are links)**: Cover URLs point at the Cover Art Archive (a 250 px thumbnail for
      cards, 500 px on the album page). Perceptor downloads and stores no image in this spec. A
      missing cover shows a placeholder.
- [ ] **NFR-7 (Migration)**: Every new table starts empty and no existing row changes. `music_enabled`
      and `musicbrainz_contact` are seeded by the production seed with their defaults on installations
      that lack them. No backfill.

## GraphQL Contract Delta

Additive only. Music ids are `Int` (Perceptor's own row ids). MusicBrainz ids are `String`
(UUIDs) and never reuse `MediaSearchResult`, whose `id` is a TMDB integer. `searchAllMedia`,
`searchMedia`, `addMedia` and `MediaSearchResult` are unchanged. The `music_enabled` and
`musicbrainz_contact` keys go through the existing `settings`/`updateSettings`, so they add no
operation.

```graphql
type MediaCapabilities {
  # existing fields unchanged
  musicEnabled: Boolean!
}

enum MusicLibraryView {
  ARTISTS
  ALBUMS
  GENRES
}

enum MusicAlbumSort {
  ARTIST
  TITLE
  YEAR
}

type MusicArtistSearchResult {
  mbid: String!
  name: String!
  disambiguation: String
  artistType: String
  country: String
  """Perceptor's MusicArtist.id when anyone registered it, else null."""
  artistId: Int
  """True when the caller holds at least one album of this artist."""
  inLibrary: Boolean!
}

type MusicAlbumSearchResult {
  """MusicBrainz release-group id."""
  mbid: String!
  title: String!
  artistName: String!
  artistMbid: String!
  primaryType: String
  secondaryTypes: [String!]!
  year: Int
  coverUrl: String
  """Perceptor's MusicAlbum.id when anyone registered it, else null."""
  albumId: Int
  inLibrary: Boolean!
}

type MusicSearchResults {
  artists: [MusicArtistSearchResult!]!
  albums: [MusicAlbumSearchResult!]!
}

type MusicArtist {
  id: Int!
  mbid: String!
  name: String!
  disambiguation: String
  artistType: String
  country: String
  genres: [String!]!
  """True when the caller follows this artist's whole discography (REQ-6)."""
  followed: Boolean!
  """True while the background discography fetch has not finished (REQ-13)."""
  discographyPending: Boolean!
  """Every registered album of this artist, owned by the caller or not."""
  albums: [MusicAlbum!]!
}

type MusicAlbum {
  id: Int!
  mbid: String!
  title: String!
  artist: MusicArtist!
  primaryType: String
  secondaryTypes: [String!]!
  """ISO date, as precise as MusicBrainz has it (YYYY, YYYY-MM or YYYY-MM-DD)."""
  firstReleaseDate: String
  year: Int
  coverUrl: String
  genres: [String!]!
  editionMbid: String!
  barcode: String
  inLibrary: Boolean!
  """Empty until the album's own fetch has finished."""
  tracks: [MusicTrack!]!
}

type MusicTrack {
  id: Int!
  recordingMbid: String!
  discNumber: Int!
  position: Int!
  title: String!
  """Milliseconds."""
  durationMs: Int
  isrcs: [String!]!
}

type MusicEdition {
  """MusicBrainz release id."""
  mbid: String!
  title: String!
  date: String
  country: String
  format: String
  trackCount: Int!
  disambiguation: String
  selected: Boolean!
}

type MusicGenreCount {
  name: String!
  albumCount: Int!
}

type MusicLibraryPage {
  view: MusicLibraryView!
  """Filled for view ARTISTS."""
  artists: [MusicArtist!]!
  """Filled for view ALBUMS."""
  albums: [MusicAlbum!]!
  """Filled for view GENRES."""
  genres: [MusicGenreCount!]!
  totalCount: Int!
  page: Int!
  pageSize: Int!
  totalPages: Int!
}

type Query {
  searchMusic(query: String!): MusicSearchResults!
  musicLibraryPage(
    view: MusicLibraryView! = ALBUMS
    sort: MusicAlbumSort! = ARTIST
    genre: String
    page: Int! = 1
    pageSize: Int! = 24
  ): MusicLibraryPage!
  musicArtist(id: Int!): MusicArtist
  musicAlbum(id: Int!): MusicAlbum
  musicAlbumEditions(albumId: Int!): [MusicEdition!]!
}

type Mutation {
  """Registers the artist and follows its whole discography. Returns before the discography arrives."""
  addMusicArtist(mbid: String!): MusicArtist!
  """Registers one album (release group) and its artist; adds only that album to the caller's library."""
  addMusicAlbum(mbid: String!): MusicAlbum!
  setMusicAlbumEdition(albumId: Int!, editionMbid: String!): MusicAlbum!
  removeMusicArtist(id: Int!): TitleRemoval!
  removeMusicAlbum(id: Int!): TitleRemoval!
}
```

`musicLibraryPage` returns only the caller's downloaded albums (in their library and `COMPLETED`)
and what derives from them: artists with at least one, genres counted over them (REQ-12,
Amendments 0.2.0). `musicLibraryPage`'s `sort` applies to view `ALBUMS` and is ignored by the other two views. `genre`
narrows view `ALBUMS` to one genre and is ignored by the others. `pageSize` is clamped to
12/24/48/96, as in `117`, and is never an error. `TitleRemoval` is the existing `067` type:
`deleted` is true when the caller was the last owner, as REQ-16 defines it.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` is `false`, any operation above except the two removals | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` |
| MusicBrainz unreachable, or an error after retries (search, add, edition list, edition switch) | `ServiceUnavailableException`, `error.music.catalog_unavailable` | `No se pudo consultar MusicBrainz. Probá de nuevo en un rato.` |
| `addMusicArtist`/`addMusicAlbum` with an mbid MusicBrainz does not know (404), or a malformed UUID | `NotFoundException`, `error.music.not_found` | `MusicBrainz no tiene ese artista o álbum.` |
| `musicArtist`/`musicAlbum`/`musicAlbumEditions`/`setMusicAlbumEdition`/remove on an id the caller does not hold (or that does not exist) | `NotFoundException`, `error.music.not_available` (the music twin of `error.show.not_available`) | `Recurso no disponible para este usuario` |
| `setMusicAlbumEdition` with a release that is not in the album's release group | `BadRequestException`, `error.music.edition_not_in_album` | `Esa edición no pertenece a este álbum.` |
| Empty or whitespace-only `searchMusic` query | none, returns empty lists | — |

Consumers:

- `web`'s search treats `type_disabled` as "no music section" and `catalog_unavailable` as an inline
  error in the music sections only (REQ-5).
- `web`'s add buttons show `not_found` and `catalog_unavailable` as a toast and leave the card
  addable.
- `web`'s pages map `not_available` to the existing 404/"not available" rendering.
- `edition_not_in_album` shows in the edition dialog and keeps it open.

`worker` consumes nothing here.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicArtist` | new: `mbid` (unique), `name`, `sortName`, `disambiguation`, `artistType`, `country`, `discographySyncedAt` | `disambiguation`/`artistType`/`country`/`discographySyncedAt` nullable | No |
| `MusicAlbum` | new: `mbid` (release group, unique), `artistId`, `title`, `primaryType`, `secondaryTypes`, `firstReleaseDate`, `coverUrl`, `editionMbid`, `barcode`, `tracksSyncedAt` | type/date/cover/barcode/`tracksSyncedAt` nullable | No |
| `MusicTrack` | new: `albumId`, `recordingMbid`, `discNumber`, `position`, `title`, `durationMs`, `isrcs`; unique per (`albumId`, `discNumber`, `position`) | `durationMs` nullable, `isrcs` empty list | No |
| `MusicGenre` | new: `name` (unique), with album↔genre and artist↔genre links | — | No |
| `UserMusicArtist` | new: (`userId`, `artistId`) — the caller follows the whole discography | — | No |
| `UserMusicAlbum` | new: (`userId`, `albumId`) — the album is in the caller's library | — | No |
| `Setting` | rows `music_enabled` (`false`), `musicbrainz_contact` (empty) via the production seed | — | Seeded, no data backfill |

All new tables start empty (NFR-7). A track's recording can appear on several albums (a
compilation, a live album), and each album keeps its own `MusicTrack` row: a track belongs to its
album, as an episode belongs to its season. The `Music` prefix keeps these models apart from
`Show`/`Episode`/`Track`-like names elsewhere in the schema.

## Acceptance Criteria

- [x] **AC-1**: Given a fresh install, `mediaCapabilities { musicEnabled }` returns `false`, the
      sidebar has no "Mi música", and `/music` answers 404. After an admin turns music on in
      Settings, all three change.
- [x] **AC-2**: With music off, `searchMusic(query: "Queen")` fails with `error.media.type_disabled`,
      and `/search?q=Queen` shows films/series only, with no error.
- [x] **AC-3**: With music on, searching "The Black Mages" in the header shows an "Artistas" section
      containing The Black Mages and an "Álbumes" section containing their albums, below the
      films/series results.
- [x] **AC-4**: With MusicBrainz blocked from the `api` container, searching "Queen" still shows the
      TMDB films/series results, and the music sections show the catalog-unavailable message. No row
      is written to any music table.
- [x] **AC-5**: Adding The Black Mages from search returns at once. The artist page first shows the
      discography as pending, then fills with album cards grouped by type. Every one of the artist's
      MusicBrainz release groups is present, except those with a non-music secondary type (REQ-6),
      and every one is in the caller's library. Adding an artist whose MusicBrainz discography
      includes an `Interview` release group leaves that group off the artist page. Adding that group
      from search with `addMusicAlbum` still registers it.
- [x] **AC-6**: User A adds one album of an artist from search. User B adds the same artist.
      `bin/mysql` shows one `MusicArtist` row and one row for that album. A's artist page shows only
      that album as owned and the rest with add buttons. B's shows all as owned, followed.
- [x] **AC-7**: Two browser tabs press "Add" on the same, never-registered artist at the same time.
      Both succeed and exactly one `MusicArtist` row exists.
- [x] **AC-8**: An album with a deluxe edition registers the edition with the most tracks. Its page
      lists those tracks grouped by disc. Switching to the standard edition in the edition dialog
      replaces the track list, and the other owner of the album sees the same switch.
- [x] **AC-9**: `setMusicAlbumEdition` with a release id from a different release group fails with
      `error.music.edition_not_in_album`, and the track list is unchanged.
- [x] **AC-10**: `addMusicArtist(mbid: "00000000-0000-0000-0000-000000000000")` fails with
      `error.music.not_found`, and nothing is written.
- [x] **AC-11**: User B opening `/music/albums/<id>` for an album only user A holds sees
      `Recurso no disponible para este usuario`.
- [x] **AC-12**: `/music?view=GENRES` lists each genre on the caller's downloaded albums (Amendments
      0.2.0; re-verified by AC-19) with a count. Opening
      one lists exactly those albums. `/music?view=ALBUMS&sort=YEAR` orders by year, and a bad `view`
      value redirects to the canonical URL.
- [x] **AC-13**: After adding a large discography (an artist with 100+ release groups), the `api`
      log shows MusicBrainz requests never more than one per second, and searches issued meanwhile
      still answer (served from cache or queued, never a 503 to the user).
- [x] **AC-14**: Restarting `api` while a discography fetch is half done, then opening the artist
      page, resumes it. The page ends with every release group, and none of them is duplicated.
- [x] **AC-15**: With `musicbrainz_contact` empty, a captured request to MusicBrainz carries
      `User-Agent: Perceptor/<version> ( https://github.com/dientuki/perceptor )`. After an admin sets
      it to an email address, the next request carries that address instead.
- [x] **AC-16**: The last owner removing an artist deletes its `MusicArtist`, `MusicAlbum` and
      `MusicTrack` rows. Removing one album while another album of that artist is still owned keeps
      the artist row. With music turned off, `removeMusicAlbum` still succeeds.
- [x] **AC-17**: Repeating the same music search within 10 minutes makes no second MusicBrainz
      request (checked in the `api` log), yet a result just added by the caller reads `inLibrary:
      true`.
- [x] **AC-18**: A user follows Daft Punk (every release group registered and in their library) and
      downloads only *Discovery* until it reads `COMPLETED`. `/music?view=ALBUMS` shows exactly one
      card, *Discovery*, with `totalCount` 1. `/music?view=ARTISTS` shows Daft Punk.
- [x] **AC-19**: In AC-18's state, `/music?view=GENRES` lists only *Discovery*'s genres, each with
      count 1, and opening one lists *Discovery* alone.
- [ ] **AC-20**: An album with 12 tracks, 11 of them `COMPLETED` and one `ERROR`, is on `/music`
      with an **Error** badge, and its artist has a card (Amendments 0.3.0). Once the last track is
      `COMPLETED`, the badge goes away without any other action. An album a playlist brought in for
      one track (`129`) is on `/music` once that track is queued, with its status or **Incompleto**.
- [ ] **AC-21**: A user who follows an artist and has started nothing of it sees a card for it in
      `/music?view=ARTISTS` but none of its albums in Álbumes; with nothing followed or owned, each
      view shows the empty state (Amendments 0.5.0).
- [ ] **AC-25**: A user who adds one album and leaves it paused (or `MISSING`) sees its artist in
      `/music?view=ARTISTS`; after removing every album of that artist, the artist's card is gone
      (Amendments 0.5.0).
- [ ] **AC-24**: While *Use Your Illusion I* downloads, `/music?view=ALBUMS` shows it with a
      **Descargando** badge and `/music?view=ARTISTS` shows Guns N' Roses. When the queue stops with
      some tracks filed and the rest `MISSING`, the card reads **Incompleto** (Amendments 0.3.0).
- [x] **AC-22**: Daft Punk's artist page in AC-18's state shows Albums open on **Bajado** with
      *Discovery* alone and `1 de N` in its header, while EPs, Singles and Other start closed on
      **Todo** with **Bajado** disabled. Switching Albums to **Todo** shows every album with its
      add/owned state as before; opening Singles shows every single. Reloading restores the
      initial state.
- [ ] **AC-23**: An album another user downloaded (`COMPLETED`) that is not in the caller's library
      counts as not downloaded on the caller's artist page: it is hidden under **Bajado** and shows
      its add button under **Todo**.
- [ ] **AC-26** (Amendments 0.6.0): On Dance With the Dead's artist page, Albums lists *Driven to
      Madness* (2022) first and *Out of Body* (2013) last, and the three 2014 albums appear in
      `firstReleaseDate` order (title A to Z where the dates are equal), under **Bajado** and
      **Todo** and in both views. An album with no date and no year is listed after every dated one.
      An `Aparece en` group is ordered the same way.
- [ ] **AC-27** (Amendments 0.6.0): The cards of an artist's own albums show the title, year and
      type with no artist name, and the album's genres as chips under the status badge; an album
      whose owner set genres by hand (`144`) shows that list, not the catalog's. An album with no
      genres shows no chips and no blank row. An `Aparece en` card still shows its artist's name.
- [ ] **AC-28** (Amendments 0.6.0): Switching the page to list shows every group as rows of small
      cover, title, genres and year, followed by the status badge or the add button, and the add
      button still works from a row. Opening another artist's page, reloading, and signing out and
      in again all open in list; switching back to grid is remembered the same way. `/movies` and
      `/shows` keep their own view.
- [x] **AC-29** (failure, Amendments 0.6.0): With the artist-page view cookie deleted, or set by hand
      to a value that is neither view, the artist page renders the grid with no error, and the next
      switch writes a valid value.
- [x] **AC-30** (Amendments 0.6.0): The **Bajado**/**Todo** filter, the `N de M` count and the
      accordions behave exactly as AC-22 says in both views; the view switch neither opens, closes
      nor refilters a group.

## Out of Scope

- **Spotify, in any form.** No Spotify client, no credentials Setting and no `spotifyId` column.
  Playlist import (M5) is the only thing that needs Spotify, and it adds the client and the ids,
  matching by the ISRC/barcode stored here.
- **Acquisition status and any download.** No `status` on music types (REQ-17), no YouTube Music
  (M2), no torrents (M6), no format choice (M3).
- **Files, tags, embedded covers, library layout, media server.** That is M4. Nothing in this spec
  writes to either media root.
- **Refreshing a registered artist or album from MusicBrainz, and new-release watching.** A
  discography is fetched once at registration, plus the NFR-3 resume. Picking up later releases is
  M8. A per-title Refresh button like `069`'s can come with it.
- **Music on the home billboard, `/calendar`, `/downloads` and the TMDB list import.** None of them
  has anything to show until something can be acquired.
- **Per-user edition choice.** The edition is installation-wide (REQ-8), like `isShort`. Per-user
  would mean per-user tracklists for one album row.
- **Phone sync (M7).**

## Amendments

### 0.6.0 (2026-12-12, user request)

- **Artist page album list.** The user asked for five changes to the artist page's album groups;
  four belong to REQ-13 here, the fifth (the artist's name shown beside the logo) to
  `130-music-artist-images` 0.3.0.
  - Newest first, always: the year-only sort left albums of the same year in no defined order and
    `Aparece en` unsorted. The key is now `firstReleaseDate`, then year, then title.
  - Each card shows the album's genres under its status.
  - A card of the artist's own albums drops the artist's name, redundant on that artist's page.
    `Aparece en` keeps it.
  - A grid/list switch for the whole page, remembered in a persistent cookie of its own (the user
    chose persistent, like `117`'s library view, over a per-tab or per-login memory).
- Changed: REQ-13. New: AC-26 to AC-30. **Contract.** No shape change: `MusicAlbum.genres` (`144`'s
  effective list) and `MusicAlbum.firstReleaseDate` already exist; `web` starts asking for them on
  `musicArtist { albums, appearsOn { album } }`. No data model change, no migration, `web` only. The
  status goes back to Draft so the change goes through `/plan-feature`.

### 0.5.0 (2026-12-09, user decision)

- **Artistas lists every artist the caller holds, not only started ones.** An album added and
  paused, `MISSING` or anything else, and an artist followed with nothing downloaded yet, should
  still give the artist a card; removing every album of the artist (which also drops the follow,
  REQ-16) is what takes it off. The Artistas filter is now REQ-15's *held* clause
  (`heldArtistWhere`: followed, or owning any album), and its search matches through any owned
  album. Álbumes and Géneros keep 0.3.0's *started* rule. Changed: REQ-12, AC-21. New: AC-25. No contract shape
  change, no migration.

### 0.3.0 (2026-12-02, user decision)

- **"Mi música" shows started albums, not only complete ones.** 0.2.0's `COMPLETED` rule hid an
  album being downloaded, and one half filed, together with its artist: *Use Your Illusion I* with
  some tracks already in the library showed neither the album nor Guns N' Roses. An album half
  filed reads `MISSING` (`126`'s derivation), so the album status alone cannot express it. The rule
  is now *started*: in the caller's library with at least one track not `MISSING`. A followed
  artist's untouched discography still stays off `/music`, which is what 0.2.0 was for. A card not
  `COMPLETED` shows its status (in flight, error) or **Incompleto**. A playlist that brings in one
  track of an album puts that album back on `/music` once the track is queued. Changed: REQ-12,
  REQ-13 (wording only), AC-20, AC-21. New: AC-24. The artist
  page's **Bajado** filter (REQ-13) is unchanged and still means `COMPLETED`.
- **Contract.** No shape change; `musicLibraryPage` and `MusicGenreCount.albumCount` widen from
  `COMPLETED` albums to started ones. `web` already receives `MusicAlbum.status`. No migration.

### 0.2.0 (2026-12-02, user decision)

- **"Mi música" shows only what is downloaded.** Following an artist registers its whole
  discography into the caller's library (REQ-6), so `/music` filled with albums of which nothing was
  downloaded (Daft Punk: one album downloaded, the whole discography listed). The user decided
  `/music` shows only *downloaded albums*: in the caller's library and `COMPLETED` (`128`), the
  whole album, not one track. Artists and Genres follow the same rule. Changed: REQ-12, AC-12. New:
  AC-18 to AC-21. A playlist that brings in one track of an album (`129`) no longer puts that album
  on `/music`; `129` 0.2.2 rewords the criteria that said so.
- **Artist page groups are accordions with a filter.** Each type group (Albums, EPs, Singles,
  Other) is an accordion like the season accordion, with a downloaded count and a **Bajado**/**Todo**
  filter; a group with something downloaded starts open on **Bajado**, the others closed on
  **Todo**. Changed: REQ-13. New: AC-22, AC-23.
- **Contract.** No shape change. `musicLibraryPage` keeps its arguments and type; what each view
  returns, `totalCount` and `MusicGenreCount.albumCount` narrow to downloaded albums.
  `MusicArtist.albums` is unchanged (every registered album); `web` filters it on `inLibrary` and
  `MusicAlbum.status`, which it already receives. No data model change, no migration. The status
  goes back to Draft so the change goes through `/plan-feature`.

### 0.1.1 (2026-12-01, bug fix found during `129` 0.2.0's live pass, user decision)

- **Video media are not tracks.** *Follow the Cipher* (release group
  `9f6e8ec7-2dda-43da-bf5d-1771bb8fd4d8`) has a `CD:11` edition and a `CD:11 + DVD-Video:16` one.
  REQ-8's "most tracks" counted the DVD's music videos, vlogs and interviews, picked the CD+DVD
  edition and registered all 27 items as tracks, which music acquisition then tried to download
  from YouTube. `api`'s MusicBrainz mappers now skip video media both in an edition's track count
  and in its track list; the format label still names every medium, and disc numbers keep
  MusicBrainz's positions. Both editions now count 11 and the lowest id picks the CD+DVD one, which
  lists exactly its 11 CD tracks. One service, no schema or contract change. Albums registered
  before the fix keep their stored tracks.

### 0.4.0 (2026-12-08, user request)

- **REQ-23 (Library search)**: `/music` has a search box. `musicLibraryPage` takes an optional
  `search: String`, matched as a substring (case and accents ignored by the collation) against
  artist name, album title and the album's effective genres, over the caller's library only. Albums
  shows matching albums, Artists the artists matching by name or through one of those albums,
  Genres the genres matching by name or holding an album whose title or artist matches. The term
  lives in the URL (`?q=`), is kept across views and is not remembered in the cookie.
- **Artist order.** Artists, and Albums sorted by artist, order by the displayed artist name, not
  `sortName`: MusicBrainz writes `Bowie, David` while the other catalogs repeat the name, so the
  list did not read as alphabetical. Changed: REQ-12.

### Spec 164 (2026-12-13)

- **ISRC removed (2026-12-13, spec `164`).** `164` supersedes every passage of this spec that reads, stores, exposes or writes an ISRC: `MusicTrack.isrcs` and the ISRC tag no longer exist, and the matching acceptance criteria no longer apply.
