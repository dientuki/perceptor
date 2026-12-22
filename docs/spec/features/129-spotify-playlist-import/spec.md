---
title: Spotify playlist import
spec_version: 0.3.0
author: Juan "Dientuki" Farias
created_at: 2026-11-30
last_updated: 2026-12-22
status: Implemented
services: [api, web]
---

# SPEC: Spotify playlist import (`spec.md`)

> Since 0.2.0 the import bar also takes album and track links (REQ-15 to REQ-17).
> Since 0.3.0 (REQ-18) a playlist downloads nothing until Descargar is pressed on its page.

## Context & Goal

This is the music sketch `docs/spec/music/M5-spotify-playlist-import.md`, which is kept beside it
as reference. It is the flow the user described first. `/music` gets a bar where the user pastes a
Spotify playlist link. Perceptor reads the playlist and finds each track in its own catalog. The
catalog is `125`'s MusicBrainz artists and albums. Each track's album is registered into the
user's library, and only the playlist's tracks are acquired, through `126`'s existing path. From
there `127` converts them and `128` files them, with no change to either. The playlist itself
is stored as a per-user list, the same shape as `109`'s TMDB lists. Each entry points at a
`MusicTrack` filed under its real artist and album, so a track that sits in three playlists is one
row and one download.

**How the playlist is read.** The Spotify Web API was checked first and does not fit. Since the
February 2026 Development Mode changes, a development-mode app works only while its owner pays for
Premium, it serves at most five allowlisted users, and Extended Quota Mode is open to registered
businesses only. Worse, `GET /playlists/{id}/items` now answers 403 unless the signed-in user owns
or collaborates on the playlist. An administrator's credentials therefore cannot read a playlist
the user merely found. Instead, this spec reads the public **embed page**,
`https://open.spotify.com/embed/playlist/<id>`. It needs no account, no key and no OAuth, and it
works for any public playlist, Spotify's editorial ones included. It was checked on 2026-11-30.
The page carries a Next.js `__NEXT_DATA__` JSON blob with the playlist's name, owner label and
cover. Its track list holds at most **100** entries. Each entry carries the Spotify track id, the
title, one comma-joined artist line and the duration in milliseconds. It has **no album, no ISRC
and no per-artist ids**. So a track is found on MusicBrainz by artist, title and duration, not by
ISRC. The page is unofficial: Spotify can change it at any time, and reading it is outside
Spotify's developer terms. The spec treats that as an accepted risk. NFR-1 and NFR-2 keep the
damage small when it breaks.

**Album and track links (0.2.0).** The same bar also takes a Spotify album or track link, by user
decision. The album embed page (`embed/album/<id>`) has the same shape as a playlist's: a name, a
`subtitle` holding the artist line, and a `trackList` of up to the album's tracks. The track embed
page (`embed/track/<id>`) has no list: one entity with its title, an `artists` array, a duration and
a release date. An album link is not a list to keep. It registers the whole album and acquires
every track, exactly as Add followed by Download album on `/search` would, and nothing appears
under Playlists. A track link registers the track's album and acquires only that track, the same
steps one playlist entry goes through (REQ-4 to REQ-6), sharing REQ-8's match.

The territory is `api`'s `src/music/` (registration and the MusicBrainz recording search), a new
playlist module beside it shaped like `src/tmdb-lists/`, a small embed reader under `src/clients/`,
and `src/music-acquisition/`, whose `acquireMusicTrack` path this spec calls without changing.
In `web` it is the `/music` header bar and a new `/music/playlists` area. No pipeline stage
changes. The "Register title in DB" row of the root `CLAUDE.md` gains a second entry point for
music, and `music`, `worker`, the queue payloads and the library are untouched.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Paste bar)**: `/music` must show a bar for pasting a Spotify link. It accepts
      `https://open.spotify.com/<kind>/<id>` for the kinds `playlist`, `album` and `track`, with or
      without a query string (`?si=…`) and with or without an `intl-<locale>/` path segment, plus
      the `spotify:<kind>:<id>` URIs. `<id>` is 22 base-62 characters. Any other link, an artist
      link included, is refused with `error.music.playlist_url_invalid` (0.2.0). A playlist link
      follows REQ-2 onward; an album link follows REQ-15, a track link REQ-16.
- [ ] **REQ-2 (Read the playlist)**: Importing reads the playlist's embed page once and stores the
      playlist for the caller with its Spotify id, name, owner label and cover URL. It also stores
      every entry the page lists, in the page's order: Spotify track id, title, artist line and
      duration. The playlist then appears in the caller's playlists at once. Matching and
      acquisition (REQ-4 to REQ-7) run in the background, and the operation returns before they
      finish, the same way `125`'s discography fetch does.
- [ ] **REQ-3 (Truncation is visible)**: When the page lists exactly 100 entries, the playlist must
      be marked as possibly truncated. Its page then says that Spotify shows only the first 100
      tracks of a playlist, so later tracks may be missing. Perceptor makes no other request to
      find the rest.
- [ ] **REQ-4 (Find each track on MusicBrainz)**: For each entry not yet matched, `api` must search
      MusicBrainz recordings (one request, up to 100 results) by the entry's base title (the title
      before any ` - <suffix>` and without a `(feat. …)`/`(with …)` clause) and its first credited
      artist; scoring still uses the full Spotify title. A recording
      qualifies on the same rule `126` REQ-3 uses against YouTube:
      - the normalized title and the normalized artist each score at least 0.85;
      - the recording carries no version marker the entry lacks, and the entry none the recording
        lacks (live, remix, acoustic, instrumental, demo, …);
      - when both have a duration, they differ by no more than the greater of 3 s and 2 %.

      From the qualifying recordings' release groups, the album is chosen in this order:
      1. an `Official` release;
      2. primary type `Album` with no secondary type, then `EP`, then `Single`, then anything else;
      3. the earliest first-release date;
      4. the lowest MusicBrainz id.

      The numbers were measured against a corpus of 11 real playlists (Amendments 0.1.1) and kept.
      They are not part of the GraphQL contract, so adjusting them does not reopen the freeze.
- [ ] **REQ-5 (Register the album, own it, match the track)**: The chosen album is registered
      through `125`'s single-album path (`addMusicAlbum`'s semantics: the album and its artist,
      reusing existing rows, never following the whole discography). It is added to the caller's
      library (`UserMusicAlbum`). The entry is then matched to one `MusicTrack` of that album's
      current edition. The match is the track whose recording is the chosen recording, and
      otherwise the track that passes REQ-4's title and duration rule. An album's edition is never
      switched by an import, so `126` REQ-9's edition lock is never in the way. When no track of the
      edition matches, the entry stays unmatched with `error.music.playlist_track_not_in_album`,
      and the album stays registered and owned.
- [ ] **REQ-6 (Acquire only the playlist's tracks; when, superseded by REQ-18)**: Each matched entry's track must be acquired
      exactly as `acquireMusicTrack` would acquire it for the caller. The rest of the album stays
      `MISSING`, with its own download button on the album page. A track already `DOWNLOADED`,
      `COMPLETED` or in flight is left alone (`126` REQ-2's idempotence). `127` and `128` then
      convert and file it unchanged.
- [ ] **REQ-7 (Unmatched entries)**: An entry with no qualifying recording must read unmatched with
      `error.music.playlist_no_match`. Its playlist row shows the Spotify title and artist line and
      a link that opens `/search` prefilled with `<artist> <title>`, so the user can find the
      album by hand, and the correction dialog (REQ-8b), which is how a found album is tied to the
      entry. Every Sync (REQ-9) repeats the recording search for unmatched entries; it does not
      consult the caller's library (0.1.2).
- [ ] **REQ-8 (Shared match per Spotify track)**: A Spotify track id that has been matched once
      must reuse that match for every playlist of every user, with no new MusicBrainz request. Only
      REQ-5's ownership step and REQ-6's acquisition run again, for the new caller. When the
      matched track's album is deleted, for example by its last owner (`125` REQ-16), the match is
      forgotten and the next import or Sync searches again.
- [ ] **REQ-8b (Manual correction, for every user)**: On any entry, matched or unmatched, the user
      who holds the playlist must be able to say "this is not the right one" and pick the right track
      instead. The dialog offers `125`'s music search, prefilled with the entry's artist and title,
      to find and add the right album (`addMusicAlbum`, unchanged). It then lists that album's tracks
      to choose one. Choosing a track:
      - replaces the shared match for that Spotify track id **for every user and every playlist**,
        and marks it as chosen by hand;
      - makes REQ-4 never overwrite that match. Only a later hand correction replaces it, and
        deleting the album forgets it, as REQ-8 says;
      - runs REQ-5's ownership step and REQ-6's acquisition for the caller at once. Every other
        user whose playlist holds the same Spotify track gets them on their next Sync;
      - never touches the previously matched track. Its album stays in the caller's library and its
        download or file stays as it is. The user removes or discards it through the existing album
        and download controls if they want it gone.
- [ ] **REQ-9 (Manual Sync only)**: A playlist's page must carry a **Sync** button. It reads the
      embed page again and replaces the stored entries with what the page lists now. New entries
      are matched and acquired as on import. Unmatched entries are tried again. No scheduled task
      re-reads playlists.
- [ ] **REQ-10 (Removal is from the list only)**: An entry that disappears from the playlist on
      Sync must be dropped from Perceptor's playlist and nothing else changes. Its album stays in
      the caller's library, its download is not touched, and its file in the library is never
      removed (Article XII). Removing a whole playlist (`removeMusicPlaylist`) drops the playlist
      and its entries the same way.
- [ ] **REQ-10b (A removed album is not brought back)**: When a user removes an album from their
      library (`removeMusicAlbum`, or `removeMusicArtist` for each of its albums), every entry in
      **that user's** playlists matched to a track of that album must be marked as removed by the
      user. The mark is kept by Spotify track id, so it survives the album row being deleted by its
      last owner (`125` REQ-16), which also forgets the shared match (REQ-8).
      - A Sync, or a later import of another playlist with the same track, must not run REQ-4,
        REQ-5 or REQ-6 for a marked entry. Its album is not re-added and the track is not acquired
        again.
      - A marked entry stays in the playlist. It shows the album it had, when the album still
        exists, and the text "Lo sacaste de tu biblioteca". It also carries a **Volver a agregar**
        button, which clears the mark and runs REQ-4 to REQ-6 for it at once.
      - A hand correction (REQ-8b) on a marked entry also clears the mark, because picking a track is
        explicit consent.
      - The mark is per user. Other users' playlists with the same track are unaffected.
- [ ] **REQ-11 (Playlists page)**: `/music` gains a **Playlists** entry next to its view switch.
      It opens `/music/playlists`, which lists the caller's playlists as cards with the
      cover, name, owner label, entry count, how many entries are matched and how many tracks are
      `COMPLETED`, and the sync state. `/music/playlists/<id>` shows the playlist header (with a
      link to it on Spotify), the truncation notice when REQ-3 applies, the Sync and Remove
      buttons, and the entries in Spotify's order. Each entry shows its position, title, artist
      line, duration, and either the matched album (cover, title, link to its album page) with the
      track's acquisition status, or the unmatched reason from REQ-5/REQ-7. The page refreshes while
      a sync is running, the same way the artist page does while `125`'s discography fetch runs.
- [ ] **REQ-12 (Per user, scoped)**: A playlist belongs to the user who imported it. The same
      Spotify playlist imported by two users is two playlists that share only REQ-8's match. A
      user's playlists and their pages answer only for that user, and `error.music.not_available`
      (`Recurso no disponible para este usuario`) for anyone else. Importing a playlist the
      caller already holds returns the existing playlist and runs a Sync. It never makes a second
      copy.
- [ ] **REQ-13 (Disabled music)**: While `music_enabled` is `false`, import and Sync are refused with
      `error.media.type_disabled` (`type: "music"`), and `web` shows neither the paste bar nor the
      playlists area (`/music/**` already answers 404, `125` REQ-2). `removeMusicPlaylist` keeps
      working. A sync that is running when music is turned off stops before its next acquisition and
      reads failed with `error.media.type_disabled`.
- [ ] **REQ-14 (Terms notice)**: Importing acquires from YouTube, so the first import in a browser
      must show `126` REQ-15's terms-of-service notice, the same notice and the same `web` cookie.
      This holds for all three kinds of link. The import bar also states that links are read from
      Spotify's public embed page, that only public playlists can be read, and that a playlist
      shows only its first 100 tracks.
- [ ] **REQ-15 (Album link)**: Pasting an album link reads the album's embed page once, then
      searches MusicBrainz release groups by the album's base title (REQ-4's rule) and its first
      credited artist, in one request. A release group qualifies when its normalized title and its
      normalized artist credit (or its first credited artist) each score at least 0.85 against the Spotify name and artist line,
      and neither side carries a version marker the other lacks (REQ-4's list, plus `deluxe`,
      `remaster`, `anniversary` and `edition` markers). Among qualifying release groups the album
      is chosen by the highest title score first, then in REQ-4's order. The chosen album is then registered and added to the caller's
      library through `125`'s single-album path (REQ-5's semantics), and **every** track of its
      current edition is acquired exactly as `acquireMusicAlbum` would acquire it for the caller
      (`126`, idempotent: tracks already held or in flight are left alone). The operation answers
      when the album is registered and its acquisition requested, and `web` then opens the album's
      page. Nothing is stored about the Spotify album itself, nothing appears under Playlists, and
      pasting the same link again does nothing new beyond `126`'s idempotence. When no release group
      qualifies, the operation fails with `error.music.spotify_album_no_match` and writes nothing;
      `web` shows the message with a link to `/search` prefilled with `<artist> <album>`.
- [ ] **REQ-15b (Album link edition)**: When an album link registers a release group that is not
      yet in Perceptor, its edition is chosen to match the Spotify album rather than by `125`
      REQ-8's "most tracks" rule. `api` also reads the album's public page
      (`open.spotify.com/album/<id>`, one request) for its `music:release_date` year. Among the
      group's editions (`Official` first, as in `125` REQ-8), those released that year are kept,
      then those with as many tracks as the embed page lists; each narrowing is skipped when it
      would leave nothing, and `125` REQ-8's ladder decides among what is left. A failed or
      dateless page read only drops the year step; it never fails the import. An album already
      registered keeps its edition, since the edition is shared by every owner.
- [ ] **REQ-16 (Track link)**: Pasting a track link reads the track's embed page once and treats
      the track as a single playlist entry with no playlist around it: REQ-8's shared match is
      reused when it exists, else REQ-4's recording search runs; REQ-5 registers and owns the album
      and matches the track; REQ-6 acquires only that track. A new match is stored as REQ-8's shared
      match. Pasting a track link is explicit consent, so it also clears the caller's REQ-10b mark
      for that Spotify track. The operation answers when the track's acquisition is requested, and
      `web` then opens the album's page. It fails, writing nothing beyond REQ-5's registration, with
      `error.music.playlist_no_match` (no qualifying recording; `web` adds REQ-7's `/search` link)
      or `error.music.playlist_track_not_in_album` (the album stays registered and owned, as in
      REQ-5).
- [ ] **REQ-17 (Album and track links answer in the request)**: Unlike a playlist, an album or track
      link is resolved inside the request, not in the background: it costs at most a handful of
      MusicBrainz requests through NFR-3's gate. `web` shows the bar's button as busy until it
      answers. A MusicBrainz failure after `125`'s retries fails the operation with
      `error.music.catalog_unavailable` and writes nothing.

- [ ] **REQ-18 (A playlist waits for Download, 0.3.0)**: No playlist, Spotify or YouTube (`161`),
      may acquire anything on import, on Sync, or when an entry is corrected (REQ-8b) or restored
      (REQ-10b). Matching, registering, owning and `161`'s video pinning are unchanged. The playlist
      page has a Descargar button that acquires, for the caller, the track of every matched entry
      exactly as REQ-6 describes: only the playlist's tracks, skipping those already held or in
      flight and unmatched entries. A track whose album refuses an acquisition (torrent active,
      clean or switch running) is skipped, does not stop the others, and keeps the refusal on its
      entry's row, matched or not. The button is disabled
      while the playlist reads `SYNCING` and when no matched track is left to download. Tracks a
      later Sync adds wait for the button too. REQ-14's terms notice moves from pasting a playlist
      to this button. A **track** link (REQ-16) still downloads at once. Downloads already queued
      when this ships are left alone.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (A broken embed page fails loudly and writes nothing)**: An embed page `api` cannot
      parse must fail with `error.music.playlist_unavailable`. That covers a missing `__NEXT_DATA__`
      blob, a changed JSON shape, an entity that is not a playlist, or an entry without a track id,
      title or artist line. Nothing is written on import: no playlist row and no partial entries.
      On Sync the stored entries stay exactly as they were and the playlist records the error.
      Failing this way is the expected outcome when Spotify changes the page, so the `api` log names
      the first missing field. Only that field is logged, never the page body.
- [ ] **NFR-2 (Polite and anonymous)**: Each import or Sync makes exactly one request to Spotify, a
      plain `GET` of the embed page. It sends no cookies, no credentials, and no Perceptor user or
      installation detail. The User-Agent is a generic browser string. A playlist, album or track
      Spotify answers with 404, or as private or unavailable, fails with
      `error.music.playlist_not_found`. A timeout, a network error or a 5xx fails with
      `error.music.playlist_unavailable`. The same holds for the album and track embed pages, and
      NFR-1's loud, write-nothing failure covers their shapes too.
- [ ] **NFR-3 (MusicBrainz budget)**: Every MusicBrainz request this spec makes passes through
      `125`'s one installation-wide gate (at most one request per 1.1 s, `503` retried). This covers
      recording searches and album registrations. A 100-track playlist with no cached matches
      therefore takes minutes, and that is accepted. A Spotify track already matched (REQ-8) or an
      album already registered costs no MusicBrainz request.
- [ ] **NFR-4 (One sync at a time, survives a restart)**: Two syncs of the same playlist never run at
      once. A second import or Sync while one runs returns the playlist as it is, with no error and no
      second run. A sync interrupted by an `api` restart must not leave entries pending forever. The
      next Sync, or opening the playlist's page, resumes the entries still pending, as `125` NFR-3
      resumes a discography.
- [ ] **NFR-5 (One entry's failure is that entry's)**: A MusicBrainz error on one entry, after
      `125`'s retries, leaves that entry pending with `error.music.catalog_unavailable` and the sync
      continues with the next. The playlist reads failed only when every entry it tried in that run
      failed this way. An acquisition refused for one track (for example a source it cannot open)
      is recorded on that entry and stops nothing else.
- [ ] **NFR-6 (Migration)**: The new tables start empty and no existing row changes. No Setting is
      added. Reading the embed page needs no configuration.

## GraphQL Contract Delta

Additive only. Playlist ids are `Int` (Perceptor's own row id). Spotify ids are `String`. The
existing music types (`MusicAlbum`, `MusicTrack`) are reused unchanged, and `MusicTrack.status` is
the `126`/`128` acquisition status.

```graphql
enum MusicPlaylistSyncState {
  """Matching or acquiring is still running, or entries are pending after a restart."""
  SYNCING
  """The last sync finished; individual entries may still be unmatched."""
  READY
  """The last sync failed as a whole; lastError says why. Stored entries are unchanged."""
  FAILED
}

enum MusicPlaylistEntryMatch {
  PENDING
  MATCHED
  UNMATCHED
}

type MusicPlaylistEntry {
  """1-based, Spotify's order at the last successful read."""
  position: Int!
  spotifyTrackId: String!
  title: String!
  """Spotify's comma-joined artist line, verbatim."""
  artistLine: String!
  durationMs: Int
  match: MusicPlaylistEntryMatch!
  """Filled when match is MATCHED."""
  track: MusicTrack
  """Filled when match is MATCHED."""
  album: MusicAlbum
  """Filled when match is UNMATCHED, or PENDING after a catalog failure (NFR-5)."""
  lastError: DownloadError
}

type MusicPlaylist {
  id: Int!
  spotifyId: String!
  spotifyUrl: String!
  name: String!
  ownerName: String
  coverUrl: String
  syncState: MusicPlaylistSyncState!
  """True when the embed page listed exactly 100 entries (REQ-3)."""
  possiblyTruncated: Boolean!
  entryCount: Int!
  matchedCount: Int!
  """Matched entries whose track reads COMPLETED."""
  completedCount: Int!
  lastSyncedAt: DateTime
  lastError: DownloadError
  entries: [MusicPlaylistEntry!]!
}

type Query {
  """The caller's playlists, newest first. Entries are not resolved by the list view."""
  musicPlaylists: [MusicPlaylist!]!
  """Null for an id the caller does not hold."""
  musicPlaylist(id: Int!): MusicPlaylist
}

type Mutation {
  """Reads the playlist and returns at once; matching and acquisition run in the background (REQ-2)."""
  importMusicPlaylist(url: String!): MusicPlaylist!
  syncMusicPlaylist(id: Int!): MusicPlaylist!
  removeMusicPlaylist(id: Int!): Boolean!
  """REQ-8b. trackId is a MusicTrack of an album the caller holds. Replaces the shared match for every user."""
  setMusicPlaylistEntryTrack(playlistId: Int!, position: Int!, spotifyTrackId: String!, trackId: Int!): MusicPlaylistEntry!
  """REQ-10b. Clears the caller's removal mark for this entry's Spotify track and matches/acquires it at once."""
  restoreMusicPlaylistEntry(playlistId: Int!, position: Int!, spotifyTrackId: String!): MusicPlaylistEntry!
}
```

Since 0.2.0 the bar calls one more mutation, which accepts all three kinds of link.
`importMusicPlaylist` is unchanged and still accepts playlist links only.

```graphql
enum SpotifyLinkKind {
  PLAYLIST
  ALBUM
  TRACK
}

type SpotifyLinkImport {
  kind: SpotifyLinkKind!
  """Filled when kind is PLAYLIST: exactly what importMusicPlaylist returns."""
  playlist: MusicPlaylist
  """Filled when kind is ALBUM or TRACK: the album now in the caller's library."""
  album: MusicAlbum
  """Filled when kind is TRACK: the matched track, acquisition requested."""
  track: MusicTrack
}

type Mutation {
  """REQ-1, REQ-15, REQ-16. A playlist returns at once (REQ-2); an album or track answers once resolved (REQ-17)."""
  importSpotifyLink(url: String!): SpotifyLinkImport!
}
```

`MusicPlaylistEntry` also gains two fields:
- `matchChosenByUser: Boolean!`, true when the shared match was set by REQ-8b;
- `removedFromLibrary: Boolean!`, true while the caller's REQ-10b mark applies to the entry.

A marked entry keeps the `match` value it would otherwise have. Both entry mutations name the entry by `position` **and** `spotifyTrackId`. A Sync between page load and click can shift positions, and a mismatch must be refused, never applied to whatever entry now sits there, because REQ-8b's correction applies to every user. The correction dialog reuses `searchMusic`, `addMusicAlbum` and `musicAlbum`
unchanged.

`DownloadError` is the existing `{ stage, key, params, message }` type `065` introduced; `web` reads only `key`. `musicPlaylists` may
leave `entries` empty for cards, and `web` reads it only from `musicPlaylist`. An entry's `track`
and `album` resolve while the album row exists, even after the caller removed it from their library.
`removedFromLibrary` is then true (REQ-10b), and `web` shows the album without a link to its page.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` is `false`, `importSpotifyLink`/`importMusicPlaylist`/`syncMusicPlaylist`/`musicPlaylists`/`musicPlaylist` | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` |
| `url` is not a Spotify link of an accepted kind (REQ-1): for `importSpotifyLink` anything but a playlist, album or track link or URI; for `importMusicPlaylist` anything but a playlist | `BadRequestException`, `error.music.playlist_url_invalid` | `Pegá un link de Spotify de una playlist, un álbum o un tema (open.spotify.com/…).` |
| Spotify answers 404, or the playlist, album or track is private or unavailable | `NotFoundException`, `error.music.playlist_not_found` | `Spotify no muestra ese link. Tiene que ser público.` |
| Embed page unreachable, timeout, 5xx, or unparseable (NFR-1/NFR-2) | `ServiceUnavailableException`, `error.music.playlist_unavailable` | `No se pudo leer el link desde Spotify. Probá de nuevo más tarde.` |
| `importSpotifyLink`, album: no MusicBrainz release group qualifies (REQ-15) | `NotFoundException`, `error.music.spotify_album_no_match` | `No se encontró este álbum en MusicBrainz.` |
| `importSpotifyLink`, track: no qualifying recording (REQ-16) | `NotFoundException`, `error.music.playlist_no_match` | `No se encontró este tema en MusicBrainz.` |
| `importSpotifyLink`, track: album found, no track of its edition matches (REQ-16) | `NotFoundException`, `error.music.playlist_track_not_in_album` | `El álbum no tiene este tema en la edición elegida.` |
| `importSpotifyLink`, album or track: MusicBrainz failed after retries (REQ-17) | `ServiceUnavailableException`, `error.music.catalog_unavailable` | `No se pudo consultar MusicBrainz. Probá de nuevo en un rato.` |
| `syncMusicPlaylist`/`removeMusicPlaylist`/`musicPlaylist`/`setMusicPlaylistEntryTrack`/`restoreMusicPlaylistEntry` on a playlist id the caller does not hold, or `setMusicPlaylistEntryTrack` with a `trackId` whose album the caller does not hold | `NotFoundException`, `error.music.not_available` (query: `null`) | `Recurso no disponible para este usuario` |
| `setMusicPlaylistEntryTrack`/`restoreMusicPlaylistEntry` with a `position` the playlist has no entry at, or whose entry's Spotify track id is not `spotifyTrackId` (a Sync moved it) | `NotFoundException`, `error.music.playlist_entry_not_found` | `Ese tema ya no está en la playlist. Sincronizá y probá de nuevo.` |
| Entry: no qualifying MusicBrainz recording (REQ-7) | entry `lastError.key` `error.music.playlist_no_match` | `No se encontró este tema en MusicBrainz.` |
| Entry: album found but no track of its edition matches (REQ-5) | entry `lastError.key` `error.music.playlist_track_not_in_album` | `El álbum no tiene este tema en la edición elegida.` |
| Entry: MusicBrainz failed for this entry (NFR-5) | entry `lastError.key` `error.music.catalog_unavailable` | `No se pudo consultar MusicBrainz. Probá de nuevo en un rato.` |
| Playlist: a sync failed as a whole (stored on `MusicPlaylist.lastError`) | one of `playlist_not_found`, `playlist_unavailable`, `catalog_unavailable`, `error.media.type_disabled` | as above |

Consumers (`web` only):

- The paste bar calls `importSpotifyLink` (0.2.0). On success it opens the playlist's page for
  `PLAYLIST` and the album's page for `ALBUM`/`TRACK`. It shows `playlist_url_invalid`,
  `playlist_not_found`, `playlist_unavailable`, `catalog_unavailable`, `spotify_album_no_match`,
  `playlist_no_match` and `playlist_track_not_in_album` inline under the bar and keeps the pasted
  text; the two no-match keys add a `/search` link prefilled with the Spotify artist and name.
  `api` raises those two keys from `importSpotifyLink` with
  `extensions.i18n.params = { artist, name }`: the artist line and the album or track name it read
  from Spotify, verbatim. `web` builds the link from them, never from the pasted URL.
- `type_disabled` hides the bar and the playlists area.
- The Sync button shows the same three inline on the playlist page, and the stored entries stay
  on screen.
- `not_available` and a `null` `musicPlaylist` render the existing not-available page.
- Entry keys render on the entry row: `playlist_no_match` with REQ-7's search link, and the other
  two as plain text.
- The correction dialog shows `not_available` and `playlist_entry_not_found` inside the dialog and
  keeps it open. `playlist_entry_not_found` also offers Sync.

`worker` and `music` consume nothing here.

### 0.3.0 delta

```graphql
type Mutation {
  """
  Acquires every matched, not yet held track of one of the caller's playlists (REQ-18), either
  source. Idempotent.
  """
  downloadMusicPlaylist(id: Int!): MusicPlaylist!
}
```

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Not the caller's playlist, or unknown id | `NotFoundException`, `error.music.not_available` (existing) | its existing copy |
| Music disabled | `error.media.type_disabled` (existing) | its existing copy |

Button label (`es`): `Descargar`. No data model change.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `UserMusicPlaylist` | new: `userId`, `spotifyId` (22 chars), `name`, `ownerName`, `coverUrl`, `syncState` (enum, default `SYNCING`), `possiblyTruncated`, `lastSyncedAt`, `lastErrorKey`, `createdAt`; unique (`userId`, `spotifyId`) | `ownerName`/`coverUrl`/`lastSyncedAt`/`lastErrorKey` nullable | No |
| `UserMusicPlaylistEntry` | new: `playlistId` (cascade), `position`, `spotifyTrackId`, `title`, `artistLine`, `durationMs`, `errorKey`; id (`playlistId`, `position`) | `durationMs`/`errorKey` nullable | No |
| `SpotifyTrackMatch` | new, installation-wide (REQ-8): `spotifyTrackId` (unique), `trackId` (→ `MusicTrack`, `onDelete: Cascade` so a deleted album forgets the match), `chosenByUser` (REQ-8b), `matchedAt` | `chosenByUser` default `false` | No |
| `UserMusicPlaylistRemoval` | new (REQ-10b): (`userId`, `spotifyTrackId`) primary key, `createdAt`; written by `removeMusicAlbum`/`removeMusicArtist` for the caller's matched entries, deleted by `restoreMusicPlaylistEntry` or REQ-8b | — | No |
| `MusicPlaylistSyncState` | new enum `SYNCING`/`READY`/`FAILED` | — | No |

An entry's match state is derived rather than stored. An entry is `MATCHED` when a
`SpotifyTrackMatch` row exists for its `spotifyTrackId`. It is `UNMATCHED` when it has no row and
carries a match error key. It is `PENDING` otherwise. An unmatched outcome is not cached
installation-wide, so every Sync retries it (REQ-7). All new tables start empty (NFR-6).

## Acceptance Criteria

- [x] **AC-1**: With music on, pasting a public editorial playlist link
      (`https://open.spotify.com/playlist/37i9dQZF1DX4sWSpwq3LiO?si=abc`) on `/music` returns at
      once. `/music/playlists` shows its card with name, cover and `SYNCING`. The playlist page
      then fills, with entries turning `MATCHED` and showing their albums.
- [x] **AC-2**: After AC-1's sync finishes, each matched entry's album is in the caller's library
      (`UserMusicAlbum`, reachable from its artist page under **Todo**; since `125` 0.2.0 it shows
      under "Mi música" → Álbumes only once the whole album is `COMPLETED`). Only the playlist's tracks of that album have a download in
      `/downloads`, and the album's other tracks read `MISSING`.
- [x] **AC-3**: A playlist whose embed page lists 100 entries shows the "only the first 100 tracks"
      notice. One with 50 entries does not.
- [ ] **AC-4**: User B imports a playlist that shares a track with a playlist user A already imported.
      The `api` log shows no MusicBrainz recording search for the shared track. `bin/mysql` shows one
      `MusicTrack` row and at most one live download for it, and B now owns its album.
- [ ] **AC-4b**: User A corrects a wrongly matched entry by adding the right album from the dialog
      and picking its track. The new track is acquired for A, and the old track's download is
      untouched. User B, whose playlist holds the same Spotify track, presses Sync. B's entry now
      shows A's chosen track and its album joins B's library. Another Sync by either user does not
      revert the choice.
- [x] **AC-4c**: `setMusicPlaylistEntryTrack` with a `trackId` of an album the caller does not hold
      fails with `error.music.not_available`, and the shared match is unchanged.
- [x] **AC-5**: Pasting `https://open.spotify.com/artist/<id>` fails with
      `error.music.playlist_url_invalid`, and no row is written. (0.2.0: until 0.1.2 this criterion
      refused album links, and it held.)
- [x] **AC-6**: Pasting a link to a private or deleted playlist fails with
      `error.music.playlist_not_found`, and no row is written.
- [x] **AC-7**: With `open.spotify.com` blocked from the `api` container, an import fails with
      `error.music.playlist_unavailable` and no row is written. A Sync of an existing playlist fails
      the same way, its entries stay as they were, and its card reads `FAILED` with the message.
- [x] **AC-8**: With the embed reader pointed at a saved page whose `__NEXT_DATA__` blob has been
      removed, an import fails with `error.music.playlist_unavailable`. The `api` log names the
      missing field and contains no page body.
- [ ] **AC-9**: An entry with no MusicBrainz recording, for example a track only on Spotify, reads
      unmatched with `No se encontró este tema en MusicBrainz.` Its link opens `/search` prefilled
      with its artist and title. Choosing the right album and track in the entry's correction
      dialog turns the entry `MATCHED`, acquires that track, and a later Sync keeps it (0.1.2).
- [ ] **AC-10**: Removing a track from the playlist on Spotify and pressing Sync removes that entry
      from the playlist page. The track's album stays in the caller's library and its file stays in
      the library folder.
- [ ] **AC-10b**: A user removes from their library (the album page's Remove) an album an imported playlist brought in, then
      presses Sync. The album does not come back to their library, no new download appears, and the
      entry reads "Lo sacaste de tu biblioteca". The same holds when they were the last owner and the
      album row was deleted. Pressing **Volver a agregar** puts the album back in their library and
      acquires the track. Another user's playlist with the same track is unaffected throughout.
- [x] **AC-11**: `removeMusicPlaylist` drops the playlist and its entries. Every album it brought in
      stays in the caller's library, and every download it started is untouched.
- [x] **AC-12**: Importing the same playlist twice as one user leaves one `UserMusicPlaylist` row and
      runs one sync. Pressing Sync twice in quick succession starts one run (`api` log).
- [x] **AC-13**: Restarting `api` mid-sync and then opening the playlist page resumes the pending
      entries. The page ends `READY` with no entry duplicated and no track acquired twice.
- [ ] **AC-14**: User B opening `/music/playlists/<id>` of a playlist only user A imported sees
      `Recurso no disponible para este usuario`, and `syncMusicPlaylist(id)` fails with
      `error.music.not_available`.
- [ ] **AC-15**: With music turned off, `importMusicPlaylist` fails with `error.media.type_disabled`
      and `removeMusicPlaylist` still succeeds.
- [x] **AC-16**: During a 100-entry import with nothing cached, the `api` log shows MusicBrainz
      requests never closer than 1.1 s, and a music search issued meanwhile still answers.
- [x] **AC-17**: A captured request to `open.spotify.com` carries no cookie, no `Authorization`
      header, and no Perceptor name, URL or user detail.
- [x] **AC-18**: The first import in a fresh browser shows `126`'s terms-of-service notice before
      anything is read. After accepting, the next import in that browser does not show it.
- [x] **AC-19**: Pasting `https://open.spotify.com/album/1XsTzL5v2XMwF8eOZeZrZA?si=x`
      (*Follow the Cipher*, Follow The Cipher) on `/music` with the album not in the library opens
      the album's page. The album is in "Mi música", every track of its edition has a download in
      `/downloads`, `/music/playlists` is unchanged, and `bin/mysql` shows no new playlist row.
- [x] **AC-20**: Pasting the same album link again changes nothing: no second album row, no second
      live download per track, and the page opens again.
- [x] **AC-21**: Pasting a track link whose recording is on MusicBrainz, for an album not in the
      library, opens that album's page with only that track acquired and the rest `MISSING`. A
      `SpotifyTrackMatch` row now exists for the track, and a playlist holding the same track later
      matches it with no MusicBrainz recording search (`api` log).
- [x] **AC-22**: Pasting an album link for an album MusicBrainz does not have (for example one of
      Peaceful Piano's catalogue artists) fails with `No se encontró este álbum en MusicBrainz.`,
      shows the `/search` link, keeps the pasted text, and writes no row.
- [x] **AC-23**: After removing from "Mi música" an album a track link brought in, pasting that
      track link again puts the album back and acquires the track, and the caller's
      `UserMusicPlaylistRemoval` row for it is gone.
- [ ] **AC-24**: `spotify:album:<id>` and an `https://open.spotify.com/intl-es/track/<id>` link
      are accepted like their plain forms. With music turned off, `importSpotifyLink` fails with
      `error.media.type_disabled`.
- [ ] **AC-25**: Pasting `https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa` (Random Access
      Memories, 13 tracks, 2013) on an installation that does not hold the album registers a
      13-track 2013 edition, not the 2023 tenth-anniversary one.


- [ ] **AC-26 (Import and Sync download nothing, 0.3.0)**: Pasting a Spotify or YouTube playlist
      ends `READY` with matched entries' albums owned, their tracks `MISSING` and nothing new in
      `/downloads`; pressing Sincronizar changes that in nothing.
- [x] **AC-27 (Download button)**: Pressing Descargar on that page queues exactly the matched
      entries' tracks; the rest of each album stays `MISSING`, and pressing again queues nothing.
- [ ] **AC-28 (Refused album, failure path)**: With one entry's album holding an active torrent,
      Descargar queues the other entries and leaves that album's download as it was.

## Out of Scope

- **The Spotify Web API, OAuth and Spotify accounts.** These were rejected in Context & Goal. A
  development-mode app cannot read playlists the user does not own, and Extended Quota Mode is not
  open to individuals. If Spotify reopens either one, a later spec can add an official reader
  behind the same playlist model.
- **More than 100 tracks per playlist.** The embed page shows only the first 100 entries, and REQ-3
  makes that visible instead of working around it.
- **Spotify artist links.** The embed page of an artist lists only their top 10 tracks, not the
  discography; `125`'s search already finds and follows an artist. Refused by decision (0.2.0).
- **Remembering a Spotify album.** An album link stores nothing about the Spotify album: no row
  mapping it to a release group and no entry under Playlists. A later paste searches MusicBrainz
  again (one request).
- **A scheduled re-sync.** Sync is manual only, by decision. An opt-in task like `109`'s
  `import_lists` can be added later with the use case in hand.
- **An `.m3u` (or any playlist file) in the library.** It is a later spec. Rewriting a file under
  the destinations root on every Sync would also need an Article XII amendment.
- **Downloading the rest of an album.** Only the playlist's tracks are acquired (REQ-6). The album
  page's existing "download album" button covers the rest.
- **Torrent fallback for unmatched or unavailable tracks.** That is M6.
- **Phone sync of a playlist.** That is M7.

## Amendments

### 0.3.0 — a playlist waits for Download (user decision, 2026-12-21)

- Pasting a playlist started every download at once, leaving no moment to check what was matched
  (edition, MusicBrainz data), which an album link does give (`152`). REQ-18 makes every playlist
  wait. Where REQ-6, REQ-8b, REQ-10b or an AC above says a track is acquired on import, Sync,
  correction or restore, read "when Descargar is pressed". Approved `160` (not implemented) keeps
  its own rule for the linked account's kept playlists; its NFR-5 line "a non-kept `129` playlist
  stops acquiring" no longer holds and must be revised before `160` is planned.

### 0.2.4 (2026-12-10, superseded by `152`)

- **An album link no longer acquires.** REQ-15's "every track of its edition is acquired" is
  superseded by `152-spotify-album-link-register-only`: the link registers and owns the album, and
  the owner downloads it from the album page. REQ-14's terms notice is no longer shown before an
  album link. Playlist and track links are unchanged.

### 0.2.3 (2026-12-02, live pass)

- **Album link: first credited artist, then title closeness.** Metallica's *S&M* link registered
  the *S&M Sampler* EP. Two causes. The album's credit is `Metallica with Michael Kamen conducting
  the San Francisco Symphony`, which scored below 0.85 against `Metallica`, so the album never
  qualified; a release group's artist is now also compared through its first credited artist, as a
  recording's already was (REQ-4). And token Dice scores `S&M` against `S&M Sampler` at 0.857, so
  the EP qualifies, while REQ-4's type order ranks an EP above an album with a `Live` secondary
  type. An album link names one album, so among qualifying release groups the highest title score
  now decides first and REQ-4's type-and-date order only breaks ties. Recorded MusicBrainz answer
  added to the album corpus. No contract or data model change.

### 0.2.2 (2026-12-02, follows `125` 0.2.0)

- **"Mi música" shows downloaded albums only.** `125` 0.2.0 narrows `/music` to albums in the
  caller's library that are `COMPLETED`, so an album a playlist brought in for one track no longer
  appears there. AC-2, AC-10b and AC-11 said "Mi música" where they meant the caller's library; they
  now say the library. Nothing this spec does changes: the album is still registered and owned, and
  its entry still links to it from `/music/playlists`. No code, contract or data model change here.

### 0.2.1 (2026-12-02, user decision)

- **Album link edition.** A Random Access Memories link registered the 2023 super deluxe, because
  `125` REQ-8 picks the edition with the most tracks. The user decided an album link narrows by the
  Spotify year, then by the Spotify track count (REQ-15b). This adds one request per album link,
  to the public album page, since the embed page carries no date. New: REQ-15b, AC-25. No contract
  or data model change.

### 0.2.0 (2026-12-01, user decision)

- **Album and track links.** 0.1.x is implemented and its criteria stand except AC-5. The user
  decided the bar must take any Spotify link of a playlist, an album or a track, not playlists
  only. Artist links stay refused. An album link registers the whole album and acquires every track
  (REQ-15); a track link resolves like one playlist entry (REQ-16); both answer inside the request
  (REQ-17). New: REQ-15 to REQ-17, `importSpotifyLink` and its two types in the contract delta, one
  new key (`error.music.spotify_album_no_match`), AC-19 to AC-24. Changed: REQ-1, REQ-14, NFR-2,
  the copy of `playlist_url_invalid`/`playlist_not_found`/`playlist_unavailable` (now any link;
  the keys keep their names so nothing else moves), AC-5 (now an artist link) and Out of Scope.
  No data model change. The status goes back to Draft so the contract can freeze again through
  `/plan-feature`.

### 0.1.2 (2026-12-01, live pass, user decision)

- **AC-9 and REQ-7 reworded.** AC-9 said that adding an unmatched entry's album by hand and pressing
  Sync turns the entry `MATCHED`. The implementation never did that: a Sync repeats the same
  MusicBrainz recording search, which still finds nothing, and does not look at the caller's
  library. The user chose to change the criterion rather than the behaviour: the way to resolve an
  unmatched entry is the correction dialog (REQ-8b), whose choice is a shared, hand-picked match
  that no Sync overwrites. REQ-7 now says so. No code or contract changed.

### 0.1.1 (2026-11-30, `/implement`, T012/T013)

- **REQ-4, measured.** `api/src/music-playlists/recording-match.corpus.spec.ts` replays recorded
  MusicBrainz answers for 11 public playlists (174 entries: 146 with a hand-checked expected release
  group, 13 not in MusicBrainz, 15 ambiguous and not scored). Precision = correct / (correct + wrong
  + false positives); recall = correct / 146. Title and artist share the threshold; the duration
  tolerance is `max(3 s, 2 %)`.

  | Query | Threshold | Correct | Wrong | False pos. | Missed | Precision | Recall |
  | :-- | :-- | :-- | :-- | :-- | :-- | :-- | :-- |
  | raw Spotify title, limit 25 (0.1.0 as built) | 0.85 | 86 | 27 | 1 | 33 | 0.754 | 0.589 |
  | base title, limit 25 | 0.85 | 104 | 37 | 1 | 5 | 0.73 | 0.712 |
  | **base title, limit 100 (shipped)** | 0.75 / 0.80 / **0.85** | 126 | 20 | 1 | 0 | **0.857** | **0.863** |
  | base title, limit 100 | 0.90 | 125 | 21 | 1 | 0 | 0.850 | 0.856 |

  **Thresholds kept** at 0.85 / 0.85 and `max(3 s, 2 %)`: between 0.75 and 0.90 the result moves by
  at most one entry. **The query changed** (user decision): MusicBrainz's phrase query returns
  nothing for `"Dreams - 2004 Remaster"`, so the base title is sent; and popular originals fall
  outside the top 25 behind compilation duplicates, so the limit is 100 (still one request per
  entry). Separately, Spotify joins artists with `,` + U+00A0, not `", "`, so the artist line splits
  on a comma followed by any space.
- **Known wrong albums, not fixable by thresholds** (the 20 wrong + 1 false positive are pinned in
  the corpus spec):
  - MusicBrainz types many compilations as a plain `Album` with no secondary type, so step 2 of the
    choice order cannot tell them apart;
  - the search response carries no release-group first-release date, so "earliest" is the earliest
    release among the results (it chose a 2013 compilation over *At Last!*);
  - `EP`/`Single` rank by primary type whatever their secondary types (an `EP + Remix` outranks the
    original single);
  - `ver.` is not a version marker, so a `(Chinese ver.)` recording matched a Korean entry.

  These are left for a later change to the album choice; the hand correction (REQ-8b) covers them
  meanwhile.
- **Contract prose.** `DownloadError` is the existing `{ stage, key, params, message }` type; the
  0.1.0 prose said `{ key, retryable }`. The SDL was already right and is unchanged; `web` reads only
  `key`.
