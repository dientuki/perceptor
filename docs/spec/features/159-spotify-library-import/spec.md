---
title: Spotify library import
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-11
last_updated: 2026-12-12
status: Approved
services: [api, web]
---

# SPEC: Spotify library import (`spec.md`)

## Context & Goal

This is the second of three specs that turn a linked Spotify account into music on the user's
phone. Each is tested on a fresh database and all three ship together:

- `158` links the account;
- this spec brings the account's library into Perceptor;
- `160` downloads it.

With `158` in place, Perceptor holds a valid token for each linked user and does nothing with it.
This spec reads the user's library and makes Perceptor match it, in one direction only, from
Spotify to Perceptor:

- the albums they save on Spotify are registered and owned in Perceptor, exactly as pasting the
  album's link would (`152`);
- the artists they follow on Spotify are followed in Perceptor, exactly as pressing Seguir on
  `/search` would;
- the playlists they own on Spotify, and their Liked Songs as one more list, become `129`
  playlists that keep themselves in step.

**Nothing is downloaded here.** An album is registered and owned with every track reading
`MISSING`. A playlist entry is matched and its album owned, but no track is acquired. That is
deliberate, so this spec can be checked by looking at what arrived before anything is fetched.
`160` adds the downloading on top, at the moment an item is brought in.

Nothing is ever removed from Perceptor because it changed on Spotify. Nothing the user removed in
Perceptor comes back on its own.

The Web API facts this spec relies on are in `158`'s Context (checked 2026-12-11):

- `GET /me/albums` (saved albums, with `added_at`);
- `GET /me/following` (followed artists, by cursor);
- `GET /me/playlists` (with `snapshot_id` and the owner);
- `GET /playlists/{id}/items`, with no 100-entry cap and readable for any playlist the user can
  see;
- `GET /me/tracks` (Liked Songs, with `added_at`).

All are covered by the scopes `158` already asks for, so no user re-links.

The work lives in `api`:

- a new sync beside `158`'s link module;
- `src/music-playlists/` (`129`): a kept playlist is fed from the Web API instead of the embed page,
  and its matching, shared match, hand correction and removal marks are reused;
- `src/music/` (artist and album registration, the music search);
- `src/scheduler/` (one task).

In `web` it is the `/music/spotify` page (sync, kept playlists, unmatched items), the error group in
`/downloads`, and the playlist pages. `worker`, `music`, the queues and the library are untouched.
In the root `CLAUDE.md` pipeline table, "Register title in DB" gains a scheduled entry point for
music.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Scheduled task)**: A new scheduled task `sync_spotify` must exist in `035`'s
      registry. It is opt-in, off by default, `requiresMusic`, with a default cron of every 30
      minutes (`*/30 * * * *`) that the administrator can edit like any other task. Each run syncs
      every enabled user whose `158` link is `LINKED` or `FAILED` (REQ-2), one user after another.
      A run never overlaps another run, and it skips a user whose own sync is already running.
- [ ] **REQ-2 (What one user's sync does)**: A sync reads the user's followed artists, saved
      albums, own playlists and Liked Songs, and applies REQ-3 to REQ-8. It records
      `lastSyncedAt`, and any error on the `158` link. The sync stops for that user, and records
      the error, on any of these:
      - a refresh answered `invalid_grant`, which is `158` REQ-6;
      - `error.music.spotify_user_not_allowed`;
      - `QUOTA_EXCEEDED`, which also stops the whole run (`158` NFR-3).

      A failure reading one kind (for example `/me/following`) is recorded on the link, and the
      other kinds still sync. A failure of one item is that item's alone (NFR-2). A successful
      `158` link (REQ-3 there) starts the user's first sync at once in the background.
- [ ] **REQ-3 (Which items are new)**: For saved albums and followed artists, Perceptor remembers
      per user every Spotify id it has seen and whether that id was present at the last
      **complete** read. An id is *new* when it was never seen, or when it was absent at a complete
      read and is present again. In practice, unsaving an album or unfollowing an artist on
      Spotify and then saving or following it again counts as new: that is fresh consent.
      - Only new items are acted on, once.
      - A read that fails part-way, or is cut short by REQ-2's stops, changes no "present" flag
        and acts on nothing it did not finish reading.
      - Saved albums are read newest first, and the read may stop at the first page whose items
        are all already seen and present.
      - A disappearance can only be learned from a complete read, so a complete read of the saved
        albums runs at least once a day and on the first sync. The followed artists are always
        read completely.
      - Removing an album or artist in Perceptor never makes it new.
- [ ] **REQ-4 (First sync brings everything)**: By user decision, the first sync after an account
      is linked treats every saved album and followed artist as *new*. It applies REQ-5 and REQ-6
      to all of them, with no special case and no per-run cap. On a fresh installation with 5
      followed artists and 2 saved albums on Spotify, the user ends up following the 5 artists and
      owning the 2 albums. On an installation that already holds music:
      - an artist missing from Perceptor is followed;
      - an artist already followed is re-read (REQ-6);
      - an album already registered is reused as it is (REQ-5).

      Linking again after an unlink or an expiry is never a first sync: what was seen stays seen
      (REQ-10).
- [ ] **REQ-5 (Saved album → registered and owned)**: A new saved album must be registered and
      added to the user's library exactly as pasting its Spotify album link would. That is `129`
      REQ-15 as amended by `142` and `152`: a matching registered album is reused, and otherwise
      the album is registered from the Spotify data.
      - **Perceptor's album is the source of truth.** A reused album keeps its edition, its
        tracks, its files and its work in flight; only the ownership row is added.
      - Nothing is acquired, and an unreleased album gets no "Descargar automáticamente". Both
        are `160`.
      - When no album can be registered, the item reads unmatched with
        `error.music.spotify_album_no_match`.
- [ ] **REQ-6 (A Spotify follow is a manual follow)**: By user decision, following an artist on
      Spotify must work the same as the user searching the artist's name on `/search` and pressing
      Seguir on it. Perceptor runs the same music search `/search` runs (`searchMusic`: `140`/`142`'s
      merged catalogs, in their priority, with their caches), using the Spotify artist's name. It
      takes the artist results whose normalized name equals the Spotify name:
      - **exactly one**: that artist is followed;
      - **more than one**, for example two bands called "Low": the MusicBrainz artist whose URL
        relationship points at `open.spotify.com/artist/<id>` decides, in one MusicBrainz request
        through `125`'s gate. Without such a relationship among them, the item reads unmatched;
      - **none**: the item reads unmatched.

      Other rules:
      - An artist already registered and linked to that Spotify id is reused with no search.
      - The artist found is followed through `addMusicArtist`, unchanged, exactly as the Seguir
        button does: same registration, same cross-catalog linking (`140`), the whole discography
        in the background, and nothing downloaded.
      - An artist the user already follows has its discography re-read once, as
        `refreshMusicArtist` (`145`) would. This is skipped when that artist was re-read in the
        last 24 hours.
      - An unmatched artist reads `error.music.spotify_artist_no_match`.
- [ ] **REQ-7 (Own playlists, kept automatically)**: By user decision, every playlist the linked
      account **owns** (its owner is the linked Spotify user, per `/me/playlists`) is kept in step,
      new ones included. Playlists the user follows but does not own are not kept, and neither are
      collaborative playlists owned by someone else. There is nothing to tick.

      A kept playlist:
      - is read through the Web API, with no 100-entry cap (`129` REQ-3 does not apply);
      - is re-read only when its `snapshot_id` differs from the one stored at its last successful
        read;
      - runs `129`'s matching, shared match (REQ-8), hand correction (REQ-8b), album registration
        and ownership (REQ-5) and removal marks (REQ-10b) unchanged;
      - does **not** acquire its tracks. `129` REQ-6 does not apply to a kept playlist, and `160`
        defines what a kept playlist acquires;
      - has entries that disappear dropped exactly as `129` REQ-10 drops them.

      Other rules:
      - A playlist the user already imported by link (`129`, same Spotify id) is adopted as the
        same row and starts syncing on its own; no second copy is made.
      - When the user stops owning a playlist on Spotify, or the link is removed, the playlist
        stays in Perceptor as an ordinary `129` playlist with manual Sync. Nothing in it is
        removed.
      - A playlist deleted on Spotify is never deleted from Perceptor. It shows that Spotify no
        longer lists it.
- [ ] **REQ-8 (Liked Songs are a kept playlist)**: By user decision, the account's Liked Songs
      (`GET /me/tracks`) are kept as one more `129` playlist per user, under REQ-7's rules. It is
      named "Tus me gusta", links to `https://open.spotify.com/collection/tracks`, and is ordered
      as Spotify orders it, newest like first.

      Liked Songs have no `snapshot_id`, so they are read the way REQ-3 reads saved albums:
      - each sync reads newest first and stops at the first track already in the list;
      - a complete read runs at least once a day and on the first sync, and is the only read that
        drops entries;
      - an unliked track is dropped as `129` REQ-10 drops an entry, and nothing else changes.

      The list cannot be synced by hand, since it has no public page to read. After an unlink it
      stays as an ordinary playlist with no Sync.
- [ ] **REQ-9 (`/music/spotify`, synced)**: `158`'s page gains, while linked:
      - **Sincronizar ahora**, which starts the caller's sync (REQ-2) at once in the background and
        returns. While that user's sync runs, pressing it again starts nothing;
      - the last sync time, and a "sincronizando" notice while one runs. Refresh is manual, as on
        `129`'s playlist page;
      - the counts of saved albums and followed artists brought in;
      - the kept playlists (REQ-7, REQ-8), each linking to its `129` playlist page;
      - the unmatched items. Each shows its Spotify name, artist line and image, a link to
        `/search` prefilled with `<artist> <name>`, **Reintentar** (runs REQ-5 or REQ-6 for that
        item at once) and **Descartar** (hides it for good);
      - while the task is disabled, a hint that only Sincronizar ahora syncs.

      An unmatched item is retried automatically at most once every 7 days. Once the user has added
      the album or artist by hand from `/search`, the next retry finds it through REQ-5's or
      REQ-6's first step.
- [ ] **REQ-10 (Unlink and re-link)**: Unlinking (`158` REQ-5) removes nothing this spec brought
      in. Albums, artists and playlists stay, and kept playlists become manual `129` playlists. The
      per-user "seen" memory (REQ-3) and the unmatched items are kept, so linking again acts only
      on what is new. A re-link adopts the user's existing Liked Songs list rather than creating a
      second one.
- [ ] **REQ-11 (Unmatched items are errors in `/downloads`)**: By user decision, whatever a link
      could not find must show in `/downloads` (`064`) as an error, under its **Error** filter, for
      the user it belongs to only. That covers:
      - every unmatched saved album and followed artist;
      - every unmatched entry of a kept playlist.

      Each one is a row of its own with no source behind it, in a "Spotify" group above the
      download rows. The row shows:
      - the Spotify name, artist line and image;
      - what it is (album, artist, or a song of a named playlist);
      - the error message;
      - when it was last tried.

      Its actions are **Buscar** (`/search` prefilled), **Reintentar** and **Descartar**. For a
      playlist entry, the row offers **Corregir** instead, which opens `129` REQ-8b's correction on
      the playlist's page. A row disappears once the item is found or dismissed. These rows are per
      user, unlike `/downloads`' sources, which every user sees. They never count toward the
      sidebar's `activeDownloadCount`.
- [ ] **REQ-12 (Per user)**: Every item, kept playlist and failure answers only for the caller. A
      disabled user is not synced. Deleting a user deletes their items and their playlists.
- [ ] **REQ-13 (Music disabled, or no Client ID)**: While `music_enabled` is off, the task skips
      every user, and Sincronizar ahora and Reintentar are refused with
      `error.media.type_disabled`. While the Client ID is empty, the task does nothing. Nothing
      already brought in is touched in either case.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Budget)**: A steady-state run with nothing new costs, per linked user:
      - one token refresh at most once an hour;
      - one page of saved albums;
      - the followed artists (one request per 50);
      - the playlist list (one request per 50);
      - one `/me/tracks` page;
      - one items read per kept playlist whose `snapshot_id` changed;
      - one complete read each of saved albums and Liked Songs a day.

      Registering costs no more than `152`'s album link and `129`'s playlist matching already do.
      Every MusicBrainz request passes `125`'s 1.1 s gate.
- [ ] **NFR-2 (One item's failure is that item's)**: A registration, follow or match that fails for
      one item is recorded on that item, and the sync continues. A transient failure
      (`catalog_unavailable`, `playlist_unavailable`) leaves the item pending and is retried on the
      next run, not marked unmatched. No transient failure changes a "present" flag.
- [ ] **NFR-3 (Restart)**: A sync interrupted by an `api` restart leaves no item half-acted-on.
      Each item's registration and ownership finishes or is redone on the next run, idempotently
      (`129` NFR-4). No album is registered twice, and no artist is followed twice.
- [ ] **NFR-4 (Migration)**: The new tables start empty. `UserMusicPlaylist` gains nullable or
      defaulted columns only, and existing `129` playlists keep manual sync. The task is off after
      the migration.
- [ ] **NFR-5 (Tests)**: Tests must fail if any of these happens:
      - an item absent from a *partial* read is treated as removed;
      - removing an album or artist in Perceptor makes it new;
      - an unsave or unfollow on Spotify removes anything;
      - a playlist whose `snapshot_id` did not change is re-read;
      - a kept playlist entry acquires a track;
      - a re-link creates a second Liked Songs list;
      - a non-kept `129` playlist stops acquiring its tracks.

## GraphQL Contract Delta

Additive over `158`. `MusicAlbum`, `MusicArtist`, `MusicPlaylist` and `DownloadError` are the
existing types.

```graphql
enum SpotifyLibraryItemKind {
  SAVED_ALBUM
  FOLLOWED_ARTIST
}

enum SpotifyLibraryItemOutcome {
  """Seen, not acted on yet (a run in progress, or a transient failure to retry)."""
  PENDING
  """Album registered and owned, or artist followed."""
  DONE
  UNMATCHED
  """Hidden by the user (REQ-9). Never retried."""
  DISMISSED
}

type SpotifyLibraryItem {
  kind: SpotifyLibraryItemKind!
  spotifyId: String!
  name: String!
  """Albums: Spotify's artist line. Artists: null."""
  artistLine: String
  imageUrl: String
  outcome: SpotifyLibraryItemOutcome!
  """Filled when kind is SAVED_ALBUM and outcome is DONE, while the album row exists."""
  album: MusicAlbum
  """Filled when kind is FOLLOWED_ARTIST and outcome is DONE, while the artist row exists."""
  artist: MusicArtist
  lastError: DownloadError
}

type SpotifyAccountPlaylist {
  spotifyId: String!
  name: String!
  imageUrl: String
  """The 129 playlist, once it has been read at least once."""
  playlist: MusicPlaylist
}

type SpotifyAccountLink {
  lastSyncedAt: DateTime
  """True while a sync of this user runs (REQ-9)."""
  syncing: Boolean!
  savedAlbumCount: Int!
  followedArtistCount: Int!
  """Own playlists, then Liked Songs (REQ-7, REQ-8)."""
  playlists: [SpotifyAccountPlaylist!]!
  """Items whose outcome is UNMATCHED, newest first."""
  unmatched: [SpotifyLibraryItem!]!
}

type MediaCapabilities {
  """The sync_spotify task is enabled (REQ-1)."""
  spotifySyncEnabled: Boolean!
}

type MusicPlaylist {
  """True while a Spotify link keeps this playlist in step (REQ-7)."""
  autoSynced: Boolean!
  """True when Spotify's Web API no longer lists the playlist (REQ-7)."""
  goneFromSpotify: Boolean!
  """True for the caller's Liked Songs list (REQ-8). Its spotifyId is then "" and syncMusicPlaylist refuses it."""
  likedSongs: Boolean!
}

enum SpotifyMatchFailureKind {
  SAVED_ALBUM
  FOLLOWED_ARTIST
  PLAYLIST_ENTRY
}

"""REQ-11. One thing a Spotify link could not find, shown as an error row in /downloads."""
type SpotifyMatchFailure {
  kind: SpotifyMatchFailureKind!
  """The Spotify album, artist or track id."""
  spotifyId: String!
  name: String!
  artistLine: String
  imageUrl: String
  """PLAYLIST_ENTRY only: the 129 playlist and the entry's position, for Corregir."""
  playlistId: Int
  playlistName: String
  position: Int
  lastTriedAt: DateTime
  error: DownloadError!
}

type Query {
  """REQ-11. The caller's unmatched items and kept-playlist entries, newest first. [] with no link or music disabled."""
  spotifyMatchFailures: [SpotifyMatchFailure!]!
}

type Mutation {
  """REQ-9. Starts the caller's sync in the background and returns at once; never throws on a sync already running."""
  syncSpotifyAccount: SpotifyAccountLink!
  """REQ-9. Runs REQ-5 or REQ-6 for one item at once."""
  retrySpotifyItem(kind: SpotifyLibraryItemKind!, spotifyId: String!): SpotifyLibraryItem!
  """REQ-9."""
  dismissSpotifyItem(kind: SpotifyLibraryItemKind!, spotifyId: String!): SpotifyLibraryItem!
}
```

`MusicPlaylist.spotifyId` stays `String!`. For Liked Songs it is `""`, stored as such, and `spotifyUrl` is
`https://open.spotify.com/collection/tracks`.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` off: `syncSpotifyAccount`, `retrySpotifyItem` | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` |
| `syncSpotifyAccount` with no link or an `EXPIRED` link; `retrySpotifyItem`/`dismissSpotifyItem` with no link | `NotFoundException`, `error.music.spotify_not_linked` (`158`) | `No tenés una cuenta de Spotify vinculada.` |
| `retrySpotifyItem`/`dismissSpotifyItem` with an id the caller's sync has not seen | `NotFoundException`, `error.music.not_available` | `Recurso no disponible para este usuario` |
| `syncMusicPlaylist` on a Liked Songs list (REQ-8) | `BadRequestException`, `error.music.playlist_liked_songs_no_sync` | `"Tus me gusta" se sincroniza solo con tu cuenta de Spotify vinculada.` |
| Stored on the link after a sync | `158`'s stored keys | as in `158` |
| Item: album not registered (REQ-5) | item `lastError.key` `error.music.spotify_album_no_match` (existing) | `No se encontró este álbum en MusicBrainz.` |
| Item: artist not found, or more than one (REQ-6) | item `lastError.key` `error.music.spotify_artist_no_match` | `No se encontró este artista en el catálogo.` |
| Item: transient failure (NFR-2) | item `lastError.key` `error.music.catalog_unavailable` or `error.music.playlist_unavailable` (existing) | as today |
| Playlist entry (REQ-11) | `129`'s `playlist_no_match`, `playlist_track_not_in_album` | as in `129` |

Consumers (`web` only):

- `/music/spotify` shows Sincronizar ahora's errors inline.
- Item keys render on the item row with the `/search` link.
- `spotifySyncEnabled` false shows REQ-9's hint.
- `/downloads` reads `spotifyMatchFailures` beside `downloads` and renders REQ-11's group. The
  query never throws `type_disabled`, so `/downloads` never breaks.
- A Liked Songs playlist page has no Sync button. An `autoSynced` playlist shows that it follows
  Spotify, and `goneFromSpotify` shows its notice.

`worker` and `music` consume nothing here.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `SpotifyAccountLink` (`158`) | + `lastSyncedAt`, + `lastFullAlbumReadAt`, + `lastFullLikedReadAt` | nullable | No |
| `SpotifyLibraryItem` | new: `userId` (cascade), `kind`, `spotifyId`, `name`, `artistLine`, `imageUrl`, `addedAt` (albums), `present` (REQ-3), `outcome`, `albumId`/`artistId` (`SetNull`), `errorKey`, `lastTriedAt`; unique (`userId`, `kind`, `spotifyId`) | all but keys/`kind`/`name`/`present`/`outcome` nullable | No |
| `SpotifyAccountPlaylist` | new: `userId` (cascade), `spotifyId`, `name`, `imageUrl`, `playlistId` (→ `UserMusicPlaylist`, `SetNull`); unique (`userId`, `spotifyId`) | `imageUrl`/`playlistId` nullable | No |
| `UserMusicPlaylist` | + `autoSynced` (default `false`), + `snapshotId` (nullable), + `goneFromSpotify` (default `false`), + `likedSongs` (default `false`); `spotifyId` stays non-null and is `""` for Liked Songs, so the existing unique (`userId`, `spotifyId`) allows one Liked Songs list per user (REQ-8, REQ-10) | as stated | No |
| `SpotifyLibraryItemKind`, `SpotifyLibraryItemOutcome` | new enums | — | No |
| Scheduled task `sync_spotify` | new registry entry, `*/30 * * * *`, off, `requiresMusic` | — | No |

## Acceptance Criteria

- [ ] **AC-1 (first sync, fresh installation)**: On an installation with no music, a Spotify
      account that follows 5 artists and has saved 2 albums by other artists is linked. After the
      first sync the user follows the 5 artists, whose discographies register, and owns both
      albums with every track `MISSING`. `/downloads` shows no download at all.
- [ ] **AC-2 (first sync, Perceptor wins)**: The user already follows one of those artists and
      owns one album fully downloaded in a different edition than Spotify's. The first sync
      re-reads that artist's discography once and follows the others. The held album's edition,
      files and tracks are untouched.
- [ ] **AC-3**: With `sync_spotify` enabled, saving an album on the phone makes it appear in the
      user's library within 30 minutes, with nothing downloaded.
- [ ] **AC-4**: Unsaving that album on Spotify and syncing changes nothing. Removing it in
      Perceptor and syncing does not bring it back. Saving it again on Spotify, after a complete
      read saw it absent, brings it back.
- [ ] **AC-5**: Following on Spotify an artist whose name `/search` returns once ends with the user
      following the same artist row, with the same catalog links, that pressing Seguir on that
      result produces. No download appears.
- [ ] **AC-6**: A followed artist with no MusicBrainz Spotify relationship and two `/search` artist
      results of the same name reads unmatched with `No se encontró este artista en el catálogo.`
      and a `/search` link. After the user follows the right one from `/search`, Reintentar turns
      the item `DONE` with no second follow.
- [ ] **AC-7**: That unmatched artist shows in `/downloads` under **Error** as a "Spotify" row with
      its message, Buscar, Reintentar and Descartar. Another user's `/downloads` does not show it,
      and the sidebar badge does not count it. After the retry, the row is gone. Descartar on
      another item hides it from both pages.
- [ ] **AC-8**: A playlist the user owns on Spotify, with 10 songs from 10 albums, appears on
      `/music/spotify` and as an `autoSynced` playlist with 10 matched entries. Their 10 albums are
      in the user's library with nothing downloaded. A playlist the user only follows on Spotify
      does not appear.
- [ ] **AC-9**: Adding one song to and removing one song from that playlist on Spotify updates it
      on the next sync: the new entry is matched and its album owned, the removed entry is
      dropped, and its album stays. A kept playlist that did not change costs one `/me/playlists`
      read and no items read (`api` log).
- [ ] **AC-10**: A kept playlist with 250 songs shows all 250 entries and no truncation notice.
- [ ] **AC-11**: An unmatched entry of a kept playlist shows in `/downloads` → Spotify, and its
      Corregir opens the playlist's correction dialog.
- [ ] **AC-12 (Liked Songs)**: Liking a song on the phone adds it at the top of "Tus me gusta" on
      the next sync, matched, with its album owned and nothing downloaded. Unliking it drops the
      entry after the next complete read, and its album stays. A list of 120 likes with nothing new
      costs one `/me/tracks` page per sync (`api` log). Its page offers no Sync, and
      `syncMusicPlaylist` on it fails with `playlist_liked_songs_no_sync`.
- [ ] **AC-13**: A playlist the user had already imported by link (`129`) becomes the kept
      playlist: `bin/mysql` shows one `UserMusicPlaylist` row for that Spotify id, now
      `autoSynced`. A playlist imported by link that the account does not own still acquires its
      tracks on Sync, as `129` says.
- [ ] **AC-14**: With Spotify blocked from the `api` container, Sincronizar ahora leaves the link
      `FAILED` with `No se pudo hablar con Spotify…`. Nothing is marked absent, and nothing is
      registered or removed. After unblocking, the next sync reads `LINKED`.
- [ ] **AC-15**: A stubbed `QUOTA_EXCEEDED` stops the run for every user after one request. The
      task run reads failed, and each link shows `error.music.spotify_quota_exceeded`.
- [ ] **AC-16**: Unlinking keeps every album, artist and playlist. The kept playlists read as
      manual `129` playlists, and "Tus me gusta" stays with no Sync. Linking the same account again
      brings in only what is new and reuses the same "Tus me gusta" row.
- [ ] **AC-17**: Restarting `api` during a first sync and letting the next run finish leaves no
      album registered twice and no artist followed twice (`bin/mysql`).
- [ ] **AC-18**: User B calling `retrySpotifyItem` with an id only user A's sync has seen fails
      with `error.music.not_available`.
- [ ] **AC-19**: With `music_enabled` off, `syncSpotifyAccount` fails with
      `error.media.type_disabled`, the task contacts nothing, and `spotifyMatchFailures` answers
      `[]`.

## Out of Scope

- **Downloading anything.** That is `160`: saved albums, unreleased albums and kept playlists'
  albums.
- **Perceptor → Spotify.** Nothing is written to Spotify.
- **Followed and others' collaborative playlists.** Only the user's own playlists are kept, for
  now. A followed playlist can still be imported by link (`129`).
- **Removing from Perceptor what was removed on Spotify.** Removal stays a Perceptor action, by
  design (Article XII and the user's intent).
- **Per-kind switches.** The rules are fixed, by user decision.
- **Matching changes.** `129`'s and `142`'s matching rules are reused as they are. The ISRCs the
  Web API returns are not used to improve matching here.

## Amendments

None yet.
