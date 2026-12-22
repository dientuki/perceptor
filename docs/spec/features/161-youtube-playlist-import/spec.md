---
title: YouTube playlist import
spec_version: 0.9.0
author: Juan "Dientuki" Farias
created_at: 2026-12-12
last_updated: 2026-12-22
status: Implemented
services: [api, web, music]
---

# SPEC: YouTube playlist import (`spec.md`)

> Since 0.9.0 (REQ-19 to REQ-21) no playlist downloads on its own (`129` 0.3.0), and a `PL…` list
> can be declared to be a record.

## Context & Goal

The paste bar on `/music` (`web`'s `PlaylistImportBar`) takes a Spotify playlist, album or track
link (`129`, `129` 0.2.0, `152`). It does not take a YouTube link, yet YouTube is where the music
is actually downloaded from (`126`), and an artist's channel very often carries the official
playlist of each album: on YouTube Music that is an album playlist, whose id starts with
`OLAK5uy_`, holding exactly the album's songs in order. Today a user who found that playlist has
to search the album on `/search` and then trust the YouTube Music matcher to find, one by one,
the same videos they were already looking at.

This spec lets the same bar take a YouTube playlist link. An official album playlist registers and
owns the album, exactly as a Spotify album link does since `152` (nothing is downloaded, the album
page opens). Any other public playlist becomes a `129` playlist whose entries are matched,
registered and acquired as a Spotify playlist's are. In both cases the playlist already says which
video is which song, so each matched track takes the playlist's video as its YouTube source,
provided the durations agree, and the `126` search is skipped for it.

The album page gets the same input, for YouTube only. YouTube usually publishes one playlist per
disc, so an owner can paste a playlist under the track list (or under each `Disco N` heading of a
multi-disc album) and it **replaces that disc's tracks**, as `147` replaces an album: every track
of the disc takes the playlist's video at its position as a hand choice, with no duration check and
nothing skipped; whatever the disc held or had in flight is unwound and cleaned first, and the disc
is downloaded again from those videos.

Only `music` talks to YouTube (root `CLAUDE.md`, Topology; `services/music/CLAUDE.md`, Pacing), and
that stays true: `api` never reads YouTube. `api` queues a playlist read on the `music` queue,
`music` reads it with the client it already uses for searches and reports the entries back over
GraphQL, and `api` does the catalog matching it already does for Spotify
(`services/api/src/music-playlists/`). The read is therefore asynchronous, for an album link too.
Pipeline stages touched: **Register title in DB** (a new way to register and own an album, and a new
kind of playlist) and **Find release** (a track's YouTube video can now come from a playlist instead
of a search). This spec is written on top of `158`–`160`; a YouTube playlist is never one of `159`'s
account playlists.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Accepted links)**: The paste bar must accept, besides every Spotify link it accepts
      today, a YouTube link naming a playlist:
      - `youtube.com/playlist?list=<id>` and `music.youtube.com/playlist?list=<id>` (also `m.`);
      - a `watch` link (either host) that carries a `list=<id>`: the list is imported, the video
        ignored;
      - `music.youtube.com/browse/MPREb_<…>`, a YouTube Music album page, which names an album.
      A playlist id starting with `OLAK5uy_`, or an album page, is an **album link**; any other id
      is a **playlist link**. The kind is decided from the link alone, before anything is read.
- [ ] **REQ-2 (Refused links)**: Must refuse, with `error.music.playlist_url_invalid` and without
      queueing anything, a YouTube link that names no playlist (a single video, `youtu.be/<id>`, a
      channel, a search) and a list YouTube generates per viewer: a mix (`RD…`), Liked videos
      (`LL`), Watch later (`WL`). Any other host keeps today's behaviour.
- [ ] **REQ-3 (Read by `music`)**: Every read of a YouTube playlist (an import or a Sync) must be a
      job on the `music` queue, done by `music`, anonymously (stored YouTube cookies are never
      sent for a read), through the same YouTube pacer as searches and downloads. `music` reports
      the playlist's title, owner, cover and its entries in order, each with its video id, title,
      artist as YouTube Music lists it, and duration. For an album link it also reports the album
      title and album artist as YouTube Music lists them.
- [ ] **REQ-4 (A read does not queue behind downloads)**: A read must start once the job `music`
      is running at that moment ends, never behind every track download already queued.
- [ ] **REQ-5 (Entry cap)**: At most 100 entries are read, the same limit as a Spotify playlist
      (`129`); a longer playlist is stored with its first 100 and `possiblyTruncated` true.
- [ ] **REQ-6 (Album link)**: An album link must, once read, find the album in the catalogs in the
      order `142` uses (Apple Music, then MusicBrainz), requiring the album artist, the album title
      and the number of tracks to match, and then register and own it for the caller through the
      same path as a Spotify album link (`152`): an album already registered is reused (`150`),
      nothing is acquired, every track it registers reads `MISSING`. An album with no qualifying
      match registers nothing and fails with `error.music.youtube_album_no_match`.
- [ ] **REQ-7 (Album import is visible while it reads)**: While an album link is read and matched,
      the caller must see it under the paste bar as reading, with a manual refresh (nothing is
      pushed, as with `129`'s `SYNCING`). Once done, refreshing opens the album page. A failed one
      stays under the bar with its error until the caller dismisses it. Dismissing one still
      reading cancels it: `music` abandons the read and nothing is registered.
- [ ] **REQ-8 (Playlist link, acquisition superseded by 0.9.0)**: A playlist link must create a `129` playlist for the caller at once,
      reading `SYNCING`, and open its page; when `music` reports the entries, each one is matched,
      its album registered and owned and its track acquired exactly as a Spotify playlist entry is
      (`129` REQ-4 to REQ-8, `142` REQ-12), including its error keys, its removal marks and Sync.
      Importing the same playlist twice opens the existing one, as with Spotify.
- [ ] **REQ-9 (Shared match per video)**: A YouTube entry's match to a track is shared
      installation-wide per video id, as `SpotifyTrackMatch` is per Spotify track: any user may
      correct it by hand, a hand correction is never overwritten by an automatic match, and a
      second playlist holding the same video reuses it without asking the catalogs again.
- [ ] **REQ-10 (Entry title cleanup)**: Before matching, an entry whose artist is a channel rather
      than a YouTube Music artist must be cleaned the way the uploads of an official channel are
      written: a `VEVO` or ` - Topic` suffix dropped from the channel, an `Artist - ` prefix in the
      title used as the artist when it names the channel, and a bracketed `Official Video`/
      `Official Audio`/`Lyric Video`/`Visualizer`-style suffix dropped. These rules are provisional
      and are measured against real playlists before the spec closes, as `126` and `139` measured
      the scorer; the measurement is recorded as an amendment.
- [ ] **REQ-11 (The playlist's video becomes the track's source)**: When an entry of either kind is
      matched to a track, the entry's video becomes that track's YouTube video, so its download
      goes straight to yt-dlp with no `126` search, when all of these hold:
      - the video's duration is within the matched track's duration by `max(8 s, 8 %)` for an album
        link (`139`'s window for a song filed under its own album) and `max(3 s, 2 %)` for a playlist
        link (`126`'s window for a video);
      - the track's video was not chosen by hand (`setMusicTrackYoutubeVideo`), which always wins;
      - the track holds no file and has no download in flight.
      Otherwise the track is left as it is and is matched by search as today. The video set this way
      counts as an automatic choice: a later hand choice replaces it. Unlike a search result it
      survives an acquisition (today every acquisition clears an automatic video and searches
      again); a Retry of the track drops it and searches, so a playlist video that fails is never
      tried twice.
- [ ] **REQ-12 (Sync)**: Sync on a YouTube playlist must queue a new read and then behave as `129`'s
      Sync does: new entries are matched, an album the caller removed is not re-added, nothing is
      removed from the library.
- [ ] **REQ-13 (Source on the playlist)**: A playlist must say which service it came from, and its
      page link to that service's page; Spotify playlists read `SPOTIFY` and are unchanged. A
      YouTube playlist works everywhere a playlist works today, including a `156` device rule.
- [ ] **REQ-14 (Read failures)**: A playlist YouTube reports as private, deleted or nonexistent
      must fail with `error.music.playlist_not_found`; any other read failure with
      `error.music.playlist_unavailable`, retryable by Sync (playlist) or by importing again
      (album). A bot check, 429 or IP block during a read must hold the whole `music` queue exactly
      as a blocked download does (`149`), and the read runs again once the queue is released.
- [ ] **REQ-16 (Disc playlist on the album page)**: An owner of a registered album, whatever
      catalog it came from, must be able to paste a YouTube playlist link on the album page to give
      that album's tracks their YouTube videos. YouTube usually publishes one playlist per disc, so
      the input sits under the track list's heading for a single-disc album and under each
      `Disco N` heading for a multi-disc one, and applies to that disc only. It takes YouTube links
      only, as REQ-1 and REQ-2 classify them (an album link or a playlist link alike); a Spotify or
      any other link is refused with `playlist_url_invalid`. It is shown only to an owner.
- [ ] **REQ-17 (Disc playlist is a replacement)**: A disc playlist replaces the disc's tracks, the
      way `147` replaces an album, scoped to one disc:
      - **Warning first.** When any track of the disc holds a library file (filed or adopted) or has
        a download or conversion in flight, the paste is refused with `147`'s
        `error.music.album_replace_required` until the user accepts the replacement warning
        (`force`, `087`). With nothing to replace it is accepted at once.
      - **Pairing.** The playlist is read by `music` like any other (REQ-3, REQ-4, REQ-5, REQ-14) and
        paired with the disc's tracks by position: entry 1 with the track at position 1 of that
        disc, and so on. Pairing needs exactly as many entries as the disc has tracks, or (0.7.0)
        exactly as many as the whole album has: then the disc takes its own run of entries, after
        the tracks of every earlier disc in disc and position order, and the rest of the list is
        ignored (a hidden video outside that run does not fail the disc). With any other count
        (0.8.0), the list is searched for a contiguous run of entries whose durations each fit
        their track within REQ-11's playlist window, `max(3 s, 2 %)`: first a run as long as the
        whole album (the disc then takes its part of it), else a run as long as the disc. Exactly
        one such run is taken; none, or more than one, is refused as before, and an entry with no
        duration fits nothing. Otherwise the read fails with `error.music.youtube_disc_track_count_mismatch` and **nothing** is replaced,
        cancelled or cleaned. There is no duration check and no track is skipped: REQ-11's guard
        does not apply to a disc playlist.
      - **Replace, only after a good read.** Once the read succeeded and the counts match, every
        download and conversion in flight for the disc's tracks is unwound, and every library file
        of the disc, adopted ones included, goes through `146`'s clean (constitution Article XII,
        exception 5), as `147`/`151` do. Only a clean with no refused or failed item goes on;
        otherwise nothing is written and the read fails with the clean's outcome.
      - **New videos.** Every track of the disc then takes its entry's video as a **hand choice**
        (`youtubeChosenByUser` true, as `setMusicTrackYoutubeVideo`), replacing an automatic or an
        earlier hand choice, and the disc's tracks are acquired from those videos, in the caller's
        name, through the same per-track YouTube acquisition as the album's Descargar.
      - **Other discs and the album** are untouched. A torrent or uploaded-files source active on the
        album (`131`, `147`) covers every disc, so the paste is refused with the existing
        `error.music.album_torrent_active` while one is active; the existing refusals of an
        acquisition while a clean, retag, edition switch or rename runs apply unchanged. The same
        checks run again when the read is reported; a refusal then fails the read with that key.
      - Nothing is registered.
- [ ] **REQ-18 (Disc playlist outcome)**: While a disc playlist is read or replaces, its disc shows
      it with a manual refresh; once done, it shows how many tracks were replaced (the disc's
      track rows show their own download status from then on); a failure shows its error. Only the
      latest disc playlist per album and disc is kept: pasting another one while one is still reading
      cancels the earlier read (REQ-15's path). The outcome is visible to every owner of the album.
- [ ] **REQ-15 (Removal mid-read)**: Removing a YouTube playlist, or dismissing an album import,
      while `music` is reading it must make `music` abandon the read when it reports, writing
      nothing, through the existing `error.music.download_gone` answer. The same applies to a disc
      playlist read replaced by a newer one (REQ-18), and to one whose album was removed by its
      last owner.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (`api` never talks to YouTube)**: No request from `api` reaches any YouTube host. The
      only YouTube traffic this spec adds is `music`'s reads, one per import or Sync, under the
      existing pacer (`services/music/CLAUDE.md`, Pacing).
- [ ] **NFR-2 (Spotify unchanged)**: Every Spotify link, `importSpotifyLink`, `importMusicPlaylist`
      and the existing playlist operations behave and answer exactly as before for a Spotify
      playlist; the new fields read `SPOTIFY`/`null` for it.
- [ ] **NFR-3 (Migration)**: Existing playlists, entries, matches and removal marks are Spotify ones
      and stay valid with no backfill beyond the defaults in Data Model Changes.
- [ ] **NFR-4 (Queue payload frozen)**: The new `music` job and its payload are added to
      `services/api/src/queue/types.ts` and copied by hand into `services/music/src/queue/types.ts`
      (Article VIII).
- [ ] **NFR-5 (Tests where failure is silent)**: The link classifier (REQ-1/REQ-2: an `OLAK5uy_` id
      read as a playlist would acquire a whole album the user only wanted registered) and the
      REQ-11 guard (a playlist video pinned over a hand choice, or onto a track already downloaded,
      replaces the user's source with no error) carry Article IX tests, and so does REQ-17's order
      (a disc cleaned before a read that then fails or does not pair deletes library files for
      nothing, with no error anywhere).

- [ ] **REQ-19 (Record or playlist, 0.9.0)**: Pasting a YouTube link that REQ-1 classifies as a
      **playlist link** (any list that is not `OLAK5uy_`/`MPREb_`) must ask, before anything is
      sent, whether it is a record or a playlist, and offer to cancel. YouTube says nothing that
      tells the two apart, and many compilations and soundtracks are published as `PL…` lists.
      An album link and every Spotify link ask nothing.
- [ ] **REQ-20 (A list declared as a record, 0.9.0)**: Answering "record" imports the list as
      REQ-6 and REQ-7 do an album link: it shows as an import under the bar, registers and owns one
      album, stores no playlist and acquires nothing. Since a `PL…` list carries no album title or
      album artist:
      - the catalogs are searched with the list's title without its bracketed parts, preceded by the
        entries' artist when they all share one that YouTube names as an official artist; the
        uploading channel is never taken for the artist;
      - the album is chosen by its **tracks**, not by its title: Apple Music first (at most six
        candidates per search), then MusicBrainz (same track count only). A track matches an entry
        whose title contains the track's title (brackets, accents and punctuation ignored). The
        candidate must cover at least 80 % of the longer of the two lists, and at least half of the
        matched entries must name the track's artist, in the entry or in the list's title. The best
        coverage wins, then artist, then durations (within 3 s);
      - a list may therefore miss, add or reorder a few videos. An `OLAK5uy_` album link keeps its
        title, artist, count and duration check.
      A *Various Artists* album registers as a compilation through `154`'s existing rule. Each video
      is pinned to the track its **title** matched, never by position, and only when it fits REQ-11's
      album window. With no qualifying album it fails with `error.music.youtube_album_no_match`,
      naming the artist and title used, and the user can paste the link again as a playlist.
- [ ] **REQ-21 (A playlist waits for Download, 0.9.0)**: Answering "playlist" follows REQ-8 as
      amended by `129` 0.3.0: entries are matched and their albums registered and owned, and
      nothing is downloaded until the owner presses Descargar on the playlist page.

## GraphQL Contract Delta

Additive. `web` consumes the user-facing part; `music` consumes the service-only part (the same
principal check as `musicTrackDownloadDetails`; a user principal gets the existing refusal).

```graphql
enum MusicPlaylistSource {
  SPOTIFY
  YOUTUBE
}

enum YoutubeLinkKind {
  PLAYLIST
  ALBUM
}

enum YoutubePlaylistReadKind {
  PLAYLIST
  ALBUM
  DISC
}

enum YoutubeAlbumImportState {
  READING
  DONE
  FAILED
}

type MusicPlaylist {
  # existing fields unchanged; for a YOUTUBE playlist spotifyId and spotifyUrl read "".
  """Which service the playlist was read from (161 REQ-13)."""
  source: MusicPlaylistSource!
  """The YouTube playlist id, null for a SPOTIFY playlist."""
  youtubePlaylistId: String
  """The playlist's page on its own service, Spotify or YouTube."""
  sourceUrl: String!
}

type MusicPlaylistEntry {
  # existing fields unchanged; for a YOUTUBE entry spotifyTrackId reads "".
  """The entry's video, null for a Spotify entry (161 REQ-9)."""
  youtubeVideoId: String
}

type YoutubeAlbumImport {
  id: Int!
  youtubePlaylistId: String!
  youtubeUrl: String!
  state: YoutubeAlbumImportState!
  """Set once DONE."""
  album: MusicAlbum
  """Set when FAILED."""
  lastError: DownloadError
  createdAt: DateTime!
}

"""The latest disc playlist of one disc of an album (161 REQ-16 to REQ-18)."""
type MusicAlbumDiscYoutubePlaylist {
  discNumber: Int!
  youtubePlaylistId: String!
  youtubeUrl: String!
  """Same three states as an album import."""
  state: YoutubeAlbumImportState!
  """Set once DONE: the disc's tracks that took a playlist video and were queued (REQ-17)."""
  replacedCount: Int
  """Set when FAILED."""
  lastError: DownloadError
  createdAt: DateTime!
}

type MusicAlbum {
  # existing fields unchanged.
  """The latest disc playlist per disc, ascending by disc; [] when none (REQ-18). Any owner."""
  discYoutubePlaylists: [MusicAlbumDiscYoutubePlaylist!]!
}

type YoutubeLinkImport {
  kind: YoutubeLinkKind!
  """Filled for PLAYLIST, reading SYNCING."""
  playlist: MusicPlaylist
  """Filled for ALBUM, reading READING."""
  albumImport: YoutubeAlbumImport
}

type YoutubePlaylistReadDetails {
  id: Int!
  """The id as pasted: a playlist id, or an MPREb_ album browse id music resolves itself."""
  youtubeReference: String!
  kind: YoutubePlaylistReadKind!
  maxEntries: Int!
}

input YoutubePlaylistEntryInput {
  position: Int!
  videoId: String!
  title: String!
  artistLine: String!
  """True when artistLine is a YouTube Music artist, false when it is the uploading channel (REQ-10)."""
  artistIsMusicArtist: Boolean!
  durationMs: Int
}

input YoutubePlaylistReadInput {
  youtubePlaylistId: String!
  title: String!
  ownerName: String
  coverUrl: String
  """Album links only (REQ-3)."""
  albumTitle: String
  albumArtist: String
  entries: [YoutubePlaylistEntryInput!]!
  truncated: Boolean!
}

type Query {
  """The caller's album imports still READING or FAILED, newest first (REQ-7)."""
  youtubeAlbumImports: [YoutubeAlbumImport!]!
  """One of the caller's album imports; null for another user's or an unknown id."""
  youtubeAlbumImport(id: Int!): YoutubeAlbumImport
  """Service only."""
  youtubePlaylistReadDetails(id: Int!): YoutubePlaylistReadDetails!
}

type Mutation {
  """
  A YouTube playlist or album link (REQ-1). Spotify links keep importSpotifyLink. asAlbum (0.9.0,
  REQ-20): a playlist link is imported as a record, answering kind ALBUM; ignored for an album link.
  """
  importYoutubeLink(url: String!, asAlbum: Boolean = false): YoutubeLinkImport!
  """
  A YouTube playlist link that replaces one disc of an album (REQ-16, REQ-17). Any owner. Queues the
  read and returns at once, READING. force: the user accepted the replacement warning (087); without
  it a disc holding files or work in flight is refused with error.music.album_replace_required.
  """
  setMusicAlbumDiscYoutubePlaylist(albumId: Int!, discNumber: Int!, url: String!, force: Boolean = false): MusicAlbumDiscYoutubePlaylist!
  """Removes a READING or FAILED album import; a READING one is cancelled (REQ-7, REQ-15)."""
  dismissYoutubeAlbumImport(id: Int!): Boolean!

  # Existing mutations, widened. Exactly one of spotifyTrackId / youtubeVideoId must be given,
  # matching the playlist's source; spotifyTrackId becomes optional (web keeps sending it for Spotify).
  setMusicPlaylistEntryTrack(playlistId: Int!, position: Int!, spotifyTrackId: String, youtubeVideoId: String, trackId: Int!): MusicPlaylistEntry!
  restoreMusicPlaylistEntry(playlistId: Int!, position: Int!, spotifyTrackId: String, youtubeVideoId: String): MusicPlaylistEntry!

  """Service only. Idempotent; answered error.music.download_gone once the read was cancelled."""
  youtubePlaylistRead(id: Int!, playlist: YoutubePlaylistReadInput!): Boolean!
  """Service only. Same idempotency and download_gone answer."""
  youtubePlaylistReadFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
}
```

Queue: a new job on the `music` queue, `music-youtube-playlist`, payload `{ youtubePlaylistReadId:
number }`, `jobId` `music-youtube-playlist-<id>`, one attempt, removed on complete/fail, ahead of
queued track downloads (REQ-4).

Rules the SDL cannot express:

- **A list declared as a record (0.9.0).** Its read has `kind` `ALBUM` and a `PL…` reference.
  `music` reads it as a playlist and reports no `albumTitle`/`albumArtist`; `api` derives both
  (REQ-20). `web` tells album and playlist links apart with `isYoutubeAlbumLink`, as today.
- **`web` routes by host.** A link on `youtube.com`, `m.youtube.com`, `music.youtube.com` or
  `youtu.be` goes to `importYoutubeLink`; anything else to `importSpotifyLink` as today. `api`
  still classifies the link itself and refuses what REQ-2 refuses. The bar's placeholder names both
  services.
- **`kind` drives navigation.** `PLAYLIST` opens `/music/playlists/<id>`; `ALBUM` stays on `/music`
  and shows the import under the bar.
- **`kind` for `music`.** `youtubePlaylistReadDetails.kind` is `DISC` for a disc playlist; `music`
  reads it exactly as a `PLAYLIST` (or, for an `OLAK5uy_`/`MPREb_` reference, an `ALBUM`) and
  reports `albumTitle`/`albumArtist` only when YouTube gives them. `api` alone does the pairing.
- **The disc input** lives in `web`'s track list on the album page, owners only, and calls
  `setMusicAlbumDiscYoutubePlaylist`. On `album_replace_required` it opens a confirmation naming the
  disc (its tracks' files are deleted and downloaded again from the playlist) and calls again with
  `force: true` on accept. The disc's existing "files" figures come from the tracks the album page
  already lists, so no new field is needed for the warning; `web` re-reads the album on `Actualizar` and never routes a
  non-YouTube host there (it shows the `playlist_url_invalid` copy itself only after `api` answers).
- **A repeated album link** while the caller already has a `READING` import for the same id returns
  that import rather than queueing a second read.
- **`music`'s failure keys.** `youtubePlaylistReadFailed` takes `error.music.playlist_not_found`
  (not retryable), `error.music.playlist_unavailable` (retryable) or `error.music.youtube_blocked`
  / `error.music.youtube_blocked_with_cookies` (the queue is held exactly as `musicServiceBlocked`
  holds it, and the read is requeued on release, REQ-14). Any other key is stored as
  `playlist_unavailable`.
- **Entry naming.** An entry of a YouTube playlist is named by `position` and `youtubeVideoId`
  together, with the same refusal as `129` when the pair no longer agrees.
- **No-match params.** `error.music.youtube_album_no_match` carries `extensions.i18n.params =
  { artist, name }` from YouTube's album artist and album title; `web` builds the `/search` link
  from them, never from the pasted URL.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Link names no playlist, or a per-viewer list (REQ-2) | `BadRequestException`, `error.music.playlist_url_invalid` (existing) | its existing copy, inline under the bar, text kept |
| Music disabled | `error.media.type_disabled` (existing, `type: "music"`) | its existing copy |
| Playlist private, deleted or nonexistent (REQ-14) | stored as `MusicPlaylist.lastError` / `YoutubeAlbumImport.lastError`: `error.music.playlist_not_found` (existing) | its existing copy, on the playlist page or the import row |
| Any other read failure | stored, `error.music.playlist_unavailable` (existing) | its existing copy; Sync / import again |
| Album link with no qualifying catalog album (REQ-6) | stored as `YoutubeAlbumImport.lastError`: `error.music.youtube_album_no_match` (**new**) | `No encontramos «{name}» de {artist} en los catálogos. Probá buscarlo a mano.` with a `/search` link |
| `setMusicAlbumDiscYoutubePlaylist` with a non-YouTube link or one REQ-2 refuses | `BadRequestException`, `error.music.playlist_url_invalid` (existing) | its existing copy, inline under the disc input, text kept |
| `setMusicAlbumDiscYoutubePlaylist` on an album the caller does not own | `NotFoundException`, `error.music.not_available` (existing) | its existing copy |
| `setMusicAlbumDiscYoutubePlaylist` with a disc number the album does not have | `BadRequestException`, `error.music.album_disc_not_found` (**new**) | `Este álbum no tiene ese disco.` |
| `setMusicAlbumDiscYoutubePlaylist` without `force` on a disc holding files or work in flight | `ConflictException`, `error.music.album_replace_required` (existing, `147`) | the replacement confirmation, then a retry with `force` |
| `setMusicAlbumDiscYoutubePlaylist` while a torrent or upload source is active on the album | `ConflictException`, `error.music.album_torrent_active` (existing) | its existing copy, inline under the disc input |
| `setMusicAlbumDiscYoutubePlaylist` while a clean, retag, edition switch or rename runs | the existing refusal key of each (unchanged) | its existing copy, inline under the disc input |
| The disc's clean refuses or fails an item when the read is reported (REQ-17) | stored as `MusicAlbumDiscYoutubePlaylist.lastError`: `error.music.youtube_disc_replace_clean_failed` (**new**) | `No se pudieron borrar todos los archivos del disco; no se reemplazó nada. Revisá la limpieza del álbum.` |
| Disc playlist whose entry count differs from the disc's track count (REQ-17) | stored as `MusicAlbumDiscYoutubePlaylist.lastError`: `error.music.youtube_disc_track_count_mismatch` (**new**), `params = { entries, tracks }` | `La playlist tiene {entries} temas y este disco tiene {tracks}. No se cambió ningún video.` |
| `dismissYoutubeAlbumImport` / `youtubeAlbumImport` on an id the caller does not hold | `NotFoundException`, `error.music.not_available` (existing); the query answers `null` | its existing copy |
| Entry mutation with both or neither of `spotifyTrackId`/`youtubeVideoId`, the one not matching the playlist's source, or a pair that no longer agrees | `NotFoundException`, `error.music.playlist_entry_not_found` (existing) | its existing copy, inside the correction dialog, which offers Sync |
| `music` reports on a read that was cancelled (REQ-15) | `error.music.download_gone` (existing) | none — `music` abandons silently |
| A service-only operation called by a user | the existing service-principal refusal | none |

`web` does with each: `playlist_url_invalid` and `type_disabled` inline under the bar; a stored
`lastError` on the import row (with Descartar) or the playlist page (with Sincronizar);
`youtube_album_no_match` with its `/search` link; `playlist_entry_not_found` in the dialog.

Strings for the disc input (`es`): placeholder `Pegá la playlist de YouTube de este disco`;
reading — `Leyendo la playlist de YouTube…`, with `Actualizar`; replacing — `Reemplazando el disco…`; done —
`{replaced} temas reemplazados con la playlist`. Confirmation: `Reemplazar el disco {number}` /
`Se borran los archivos de este disco que ya están en la biblioteca, se cancela lo que esté en
curso y se vuelve a bajar cada tema desde la playlist.` / `Reemplazar`.

Strings for REQ-19's question (`es`): title `¿Es un disco o una playlist?`; `Es un disco` —
`Se registra el álbum completo.`; `Es una playlist` — `Cada tema va a su álbum.`; `Cancelar`.

Strings for the import row (`web` catalogs, `es`): reading — `Leyendo el álbum de YouTube…`, with
`Actualizar`; failed — the error, with `Descartar`. The playlist page shows `YouTube` or `Spotify`
beside the title, linking to `sourceUrl`.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `UserMusicPlaylist` | + `source` (`MusicPlaylistSource`), + `youtubePlaylistId` (`VarChar(64)`); `spotifyId` becomes nullable (null for a YouTube list); + unique (`userId`, `youtubePlaylistId`) | `source` default `SPOTIFY`; `youtubePlaylistId` null | No |
| `UserMusicPlaylistEntry` | + `youtubeVideoId` (`VarChar(16)`, indexed); `spotifyTrackId` becomes nullable | null | No |
| `MusicTrack` | + `youtubeFromPlaylist` (REQ-11): the video came from a playlist and is kept by an acquisition; cleared by a hand choice, a search result or a Retry | default `false` | No |
| `MusicAlbumClean` | + `discReplaceReadId` (→ `YoutubePlaylistRead`, `SetNull`): a clean started by REQ-17, whose disc write and acquisition run only once it completes with no refused or failed item, as `151`'s `switchAfter` | null | No |
| `YoutubeVideoMatch` | new, `129`'s `SpotifyTrackMatch` per video: `youtubeVideoId` unique, `trackId` (cascade), `chosenByUser`, `matchedAt` | `chosenByUser` default `false` | No |
| `UserMusicPlaylistYoutubeRemoval` | new, `129` REQ-10b's removal mark per video: (`userId` cascade, `youtubeVideoId`) primary key, `createdAt` | — | No |
| `YoutubePlaylistRead` | new, one per queued read: `id`, `userId` (cascade), `youtubeReference`, `kind` (`YoutubePlaylistReadKind`), `playlistId` (→ `UserMusicPlaylist`, cascade; set for a playlist read), `state` (`YoutubeAlbumImportState`), `errorKey`, `errorParams` (JSON), `albumId` (→ `MusicAlbum`; `SetNull` for an album read, cascade for a disc read), `discNumber`, `replacedCount`, `createdAt`. An album read is what `YoutubeAlbumImport` exposes; the latest disc read per (`albumId`, `discNumber`) is what `MusicAlbumDiscYoutubePlaylist` exposes, older ones are deleted when replaced | all but keys/`kind`/`state`/`youtubeReference` null | No |

## Acceptance Criteria

- [ ] **AC-1 (Album link)**: Given music enabled, pasting the `music.youtube.com/playlist?list=OLAK5uy_…`
      link of an album not in the library shows `Leyendo el álbum de YouTube…` under the bar;
      after `Actualizar` once `music` logs the read, the album page opens, the caller owns it,
      every track reads `MISSING` and `/downloads` shows nothing new.
- [ ] **AC-2 (Album videos pinned)**: After AC-1, `bin/mysql -e 'select position, youtubeVideoId,
      youtubeChosenByUser from music_tracks where albumId = <id>'` shows each track with the video
      id of the playlist entry at its position and `youtubeChosenByUser = 0`; pressing Descargar
      on the album downloads them and `music`'s log shows no YouTube Music search for those tracks.
- [ ] **AC-3 (Playlist link, "acquiring" superseded by AC-24)**: Pasting a public `youtube.com/playlist?list=PL…` link opens a new
      playlist page reading `SYNCING` with a `YouTube` badge linking to the playlist; after
      refreshing once the read is done, its entries are listed, matched entries have their album
      owned and their track acquiring, and the playlist appears on `/music/playlists`.
- [ ] **AC-4 (Duration guard)**: A playlist entry whose video is more than `max(3 s, 2 %)` longer
      than its matched track (a music video with an intro) leaves the track's `youtubeVideoId` as
      the search sets it, and `music`'s log shows a search for that track.
- [ ] **AC-5 (Hand choice wins)**: Given a track whose video was set with
      `setMusicTrackYoutubeVideo`, importing a playlist holding that track with another video
      leaves `youtubeVideoId` and `youtubeChosenByUser = 1` unchanged.
- [ ] **AC-6 (Refused links)**: Pasting `youtu.be/<id>`, a `watch?v=<id>` link with no `list`, a
      `watch?v=<id>&list=RD<id>` mix or `playlist?list=LL` shows the `playlist_url_invalid` copy
      under the bar with the text kept, and `bin/cli redis redis-cli keys 'bull:music:*youtube*'`
      lists no new job.
- [ ] **AC-7 (Private playlist, failure path)**: Pasting a private playlist link opens a playlist
      that, once read, shows the `playlist_not_found` copy beside Sincronizar and holds no entries;
      the same as an album link leaves a failed row under the bar with `Descartar`, and no album is
      registered.
- [ ] **AC-8 (No catalog match, failure path)**: An album link whose album is in no catalog leaves
      a failed row reading the `youtube_album_no_match` copy, with a `/search` link prefilled from
      the album artist and title YouTube reported, and `bin/mysql` shows no new `music_albums` row.
- [ ] **AC-9 (Read does not wait behind downloads)**: With an album of 10+ tracks queued for
      download, pasting a playlist link gets its entries read as soon as the running track download
      finishes, before the rest of that album.
- [ ] **AC-10 (Sync and removal marks)**: After AC-3, removing one entry's album from the library
      and pressing Sincronizar re-reads the playlist (one more read in `music`'s log) and that album
      is not re-added; a video added to the playlist on YouTube meanwhile appears as a new entry.
- [ ] **AC-11 (Cancel mid-read)**: Removing a YouTube playlist (or dismissing an album import)
      while `music` is reading it logs the read as abandoned on `download_gone`, and `bin/mysql`
      shows no entry, match or album created by it.
- [ ] **AC-12 (Spotify unchanged)**: A Spotify playlist, album and track link pasted in the same bar
      behave exactly as before, and an existing Spotify playlist reads `source = SPOTIFY` with its
      entries, matches and corrections intact.
- [ ] **AC-13 (Device rule)**: A `156` device rule on a YouTube playlist rebuilds the phone folder
      with that playlist's `.m3u8`.
- [ ] **AC-14 (No YouTube from api)**: During AC-1 to AC-10, `api`'s outgoing requests (its logs,
      or `docker compose exec api` network inspection) include no YouTube host.

- [ ] **AC-15 (Disc playlist, single disc)**: On the page of an owned single-disc album with every
      track `MISSING`, pasting the album's YouTube playlist under the track list heading asks for no
      confirmation and shows `Leyendo la playlist de YouTube…`; after `Actualizar` once the read is
      done it shows `N temas reemplazados con la playlist`, `bin/mysql` shows each track with the
      video of the entry at its position and `youtubeChosenByUser = 1`, the tracks are downloading,
      and `music`'s log shows no search for them.
- [x] **AC-16 (Disc playlist, multi-disc)**: On a two-disc album, pasting disc 2's playlist under
      `Disco 2` changes only disc 2's tracks; disc 1's `youtubeVideoId` are unchanged.
      Seen 2026-12-12 on a three-disc album (Ghostlights), with disc 1's playlist: disc 1 reads 13 of
      13 tracks with a video and `youtubeChosenByUser = 1`, discs 2 and 3 have no `youtubeVideoId`
      and stay `MISSING`.
- [ ] **AC-17 (Count mismatch, failure path)**: Pasting under a 10-track disc a playlist of 12
      entries shows the `youtube_disc_track_count_mismatch` copy naming 12 and 10, and no track's
      `youtubeVideoId` changes.
- [ ] **AC-22 (Whole-album playlist under each disc)**: On a two-disc album of 12 + 7 tracks, pasting
      the album's 19-entry `OLAK5uy_` playlist under `Disco 1` pins entries 1–12 on disc 1 and the
      same link under `Disco 2` pins entries 13–19 on disc 2; neither paste changes the other disc.
- [ ] **AC-23 (Extra videos around the album run)**: On *Vivo acá* (13 + 9 tracks), pasting
      `PLQjqJ7yoMDJ7TA-IzlRT_jUKJ05NfXqBC` (23 entries, the first a 5 s "Vivo Aca (CD 1 & 2)"
      video) under `Disco 1` pins entries 2–14 on disc 1 and under `Disco 2` pins entries 15–23 on
      disc 2; a list where two runs fit equally still shows the `youtube_disc_track_count_mismatch`
      copy and changes nothing.
- [ ] **AC-18 (Disc replacement)**: On a disc with some tracks `COMPLETED` (one of them adopted)
      and one downloading, pasting a playlist opens the replacement confirmation; cancelling it
      changes nothing. Accepting it, once the read is done, the running download is cancelled,
      the disc's library files are gone (`ls` of the album folder), other discs' files are
      untouched, every track of the disc carries the playlist's video with `youtubeChosenByUser = 1`
      — including one whose video is far longer than the track — and all of them download again.
- [ ] **AC-20 (Failed read replaces nothing, failure path)**: Accepting the replacement for a disc
      with filed tracks and pasting a private playlist leaves the `playlist_not_found` error on the
      disc, and every file, video and track status of the disc as it was.
- [ ] **AC-21 (Torrent active)**: With a torrent source active on the album, pasting a disc playlist
      shows the `album_torrent_active` copy and queues no read.
- [ ] **AC-19 (Disc input refuses non-YouTube)**: Pasting a Spotify album link in the disc input
      shows the `playlist_url_invalid` copy with the text kept and queues no job; a non-owner
      viewing the album sees no disc input.

- [x] **AC-24 (Playlist waits)**: Pasting a `PL…` link and answering "playlist" leaves its matched
      entries' albums owned and tracks `MISSING`; `/downloads` shows nothing new until Descargar is
      pressed on the playlist page (`129` AC-26).
- [x] **AC-25 (List as a record)**: Pasting a `PL…` list holding a compilation's tracks and
      answering "record" shows the import under the bar; once read, the compilation's page opens,
      one album is owned, every track reads `MISSING`, no playlist is stored and no other album is
      registered for the individual songs.
- [x] **AC-26 (No match, failure path)**: The same with a list matching no catalog album leaves a
      failed row with the `youtube_album_no_match` copy and registers nothing.
- [ ] **AC-27 (Question only where needed)**: An `OLAK5uy_` link and a Spotify link are imported
      with no question; cancelling the question on a `PL…` link sends nothing.

## Out of Scope

- **A YouTube single video or `youtu.be` link as a track import.** Spotify track links acquire one
  track, but a lone YouTube video says nothing reliable about its album; the user can paste it on
  a track with `setMusicTrackYoutubeVideo`, which already exists.
- **Registering an album from the YouTube playlist itself when no catalog has it**, as `142` does
  with a `SPOTIFY` album from Spotify's embed page. It would make YouTube a catalog, with its own
  editions and tags; it fails with `youtube_album_no_match` instead.
- **Private playlists, Liked videos, Watch later and a linked YouTube account.** Every read is
  anonymous (REQ-3); an account link is `158`'s territory for Spotify and has no YouTube twin.
- **Downloading an album link's tracks.** `152` decided that an album link only registers; the
  owner presses Descargar on the album page.
- **Pinning a playlist video onto a track already downloaded or in flight from a pasted playlist or
  album link.** It would mean a silent re-download or a race with the running one; REQ-11 leaves
  those tracks alone. Only the disc playlist (REQ-17), behind its warning, replaces.
- **Automatic Sync of YouTube playlists.** Sync stays manual, as it is for pasted Spotify
  playlists; `159`'s automatic sync is for the linked account's playlists only.
- **Pairing a disc playlist by title instead of position, or across discs.** One playlist per
  disc paired by position is what YouTube publishes; a list whose length matches neither the disc
  nor the whole album, and holds no single run that fits by duration, is refused (REQ-17) rather
  than guessed.
- **Replacing several discs, or the whole album, from one playlist.** One paste replaces one disc;
  a whole-album replacement is `147`'s torrent, magnet or upload.
- **A generic `importMusicLink` replacing `importSpotifyLink`.** `web` routes by host so the
  existing Spotify mutation stays untouched (NFR-2).

## Amendments

### 0.9.0 — nothing downloads on its own; a list can be a record (user decision, 2026-12-21)

- A compilation pasted as a 15-entry list was imported as a playlist (`music` log, read 116,
  2026-12-20): every song started downloading at once and was filed under its own artist's album.
  An `OLAK5uy_` link already registers only; a `PL…` list could not be told apart from a playlist.
  REQ-19 and REQ-20 let the user say so, and REQ-21 (with `129` 0.3.0) makes a playlist wait for
  Download. REQ-8's "and its track acquired" and AC-3's "acquiring" are superseded. The disc input
  (REQ-16, REQ-17) is unchanged: it replaces a disc and downloads at once, behind its warning.
  REQ-20 first asked for the list's title, artist and exact track count. Measured on 2026-12-22, that
  found none of three real lists: *Guardians of the Galaxy, Vol. 2* (14 videos; two of the record's
  songs missing, one bonus added, numbered titles, the uploader as channel), *Vol. 3* (17, reordered)
  and *Vivo acá* (23 for 22 tracks). Matching by track coverage finds all three and still refuses two
  mixed rock lists. The 80 % and 50 % thresholds come from those five lists.
  Approved `160` (not implemented) is not changed: the linked account's saved albums and kept
  playlists keep downloading on their own, by that spec's own decision.

### 0.8.0 — a run found by duration among extra videos (user decision, 2026-12-16)

- A user playlist for *Vivo acá* (13 + 9 tracks, `PLQjqJ7yoMDJ7TA-IzlRT_jUKJ05NfXqBC`) holds 23
  entries: a 5 s cover video first, then the 22 tracks in order, each within 1 s of the catalog.
  Neither count of 0.7.0 matched, so both discs failed with `youtube_disc_track_count_mismatch`.
  REQ-17 now, when the count matches neither, looks for one contiguous run that fits by duration
  (REQ-11's playlist window), album-long first, then disc-long, and takes it only when it is the
  only one. An exact count keeps 0.7.0's rule with no duration check. `api` only, no contract
  change; `music` already reports each entry's `durationMs` (AC-23).

### 0.7.0 — a whole-album playlist under each disc (user decision, 2026-12-15)

- YouTube publishes one `OLAK5uy_` playlist for a multi-disc album, holding every disc (measured on
  *The Matrix Reloaded: The Album*, 12 + 7 tracks, 19 entries), so a disc paste read
  `youtube_disc_track_count_mismatch` and the user had no per-disc list to paste. REQ-17 now also
  accepts a list with exactly the album's track count: each disc takes its own run of entries, so
  the same link is pasted under every disc and no new input exists. A truncated read or any other
  count still fails as before; one paste still replaces one disc. `api` only, no contract change
  (AC-22).

### 0.6.0 — ids missing from YouTube Music (user decision, 2026-12-15)

- `youtubei.js` returns some playable videos of a playlist with a title and **no id** (measured on
  `PLOspBXT5KCedw57gIRgToOvi0X41UAIld`, 1 of 13, and `OLAK5uy_laSBKeKKE5XVDyh3P3Cc3SlIarhhkHWOg`, 2 of 9),
  which `api` then reads as `error.music.playlist_unavailable` for a whole disc. `music` now completes
  such entries from `yt-dlp --flat-playlist` of the same list (`read/fill-missing-ids.ts`), through the
  YouTube pacer, taking the id only from the one unused flat entry with the same title (trimmed,
  case-folded). A failed or ambiguous lookup leaves the entry without id, as before. No contract change.

### 0.5.0 — measured `youtubei.js` 18.3.0 behaviour (T004, 2026-12-12)

Measured from inside the `music` container with real calls, one list of each kind:

- **`OLAK5uy_` playlist** (`getPlaylist`): no header node is parsed, so no title or artist comes from
  a header. Items are `song` with `artists`, `album {id, name}` and a duration. `music` takes the
  album title from the first item's `album.name` and does one more paced `getAlbum(album.id)` for
  the header title, the strapline artist and a 544 px cover; the strapline artist wins when the item
  artists differ.
- **`MPREb_` album page** (`getAlbum`): the header carries the title, the artist (strapline) and
  `12 songs • 53 minutes`; `album.url` carries the `OLAK5uy_` id. Its items have no artist and a
  video id can differ from the same position of the `OLAK5uy_` playlist, so `music` reads the
  `OLAK5uy_` playlist when it has one. An unknown id throws `No contents found`.
- **User `PL…` list**: the header has the title and `N tracks`, never an owner (`ownerName` is
  always null). A music video is `item_type` `video` with `authors` (the channel) and no `artists`,
  which is how `artistIsMusicArtist` is decided. A list of 80 tracks returned 76 items: YouTube omits
  some items outright, so the entry count can be lower than the header count.
- **Unavailable items** come back as `item_type` `unknown` with no id and no duration; `music` keeps
  them as entries with `videoId ""`, so later positions do not shift. `api` stores them with no key,
  never matches or pins them, and counts them.
- **Continuation**: 100 items per page, `getContinuation()` returns the next page only, the header
  exists only on the first page, and a one-page list has no continuation.
- **Unknown `PL…`/`OLAK…` id**: no throw, zero items and no header; `music` reports
  `playlist_not_found`. A real private list was not tested.

`api` stores a disc replacement's video pairs in the existing `MusicAlbumClean.switchTarget` JSON
(`{discReplace: {discNumber, pairs}}`, `switchAfter` false) instead of a new column. A disc entry with
an empty `videoId`, or a truncated read, fails the read with `playlist_unavailable` and changes
nothing.

REQ-10's cleanup rules are implemented (`youtube-entry-cleanup.ts`, unit-tested on synthetic
titles) but have **not** yet been measured against real playlists, because the manual pass has not
run; they stay provisional until it does.
