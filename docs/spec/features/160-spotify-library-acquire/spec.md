---
title: Spotify library acquire
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-11
last_updated: 2026-12-12
status: Approved
services: [api, web]
---

# SPEC: Spotify library acquire (`spec.md`)

## Context & Goal

This is the last of three specs that turn a linked Spotify account into music on the user's phone.
Each is tested on a fresh database and all three ship together:

- `158` links the account;
- `159` brings the account's library into Perceptor, with nothing downloaded;
- this spec downloads what `159` brings in.

It closes the flow the user asked for. They save an album in Spotify on their phone during the day.
`159`'s `sync_spotify` brings it in within 30 minutes, this spec downloads it, and while they sleep
`156`'s phone sync puts it on the phone.

What gets downloaded, by user decision:

- **a saved album**, whole, in the edition Perceptor's default rule picks. This is unlike `152`'s
  pasted album link, which only registers so the edition can be checked first;
- **an unreleased saved album**: `155`'s "Descargar automáticamente" is ticked instead, and it
  downloads two days after release. When its date has no day yet, its artist is also followed, so
  `145`'s re-read learns the day;
- **every song of a kept playlist or of Liked Songs**: the song's **whole album**, not only the
  song. A 10-song playlist from 10 albums downloads those 10 albums. The user accepted that 2000
  likes may mean about 1500 albums. When that album is not released yet (a liked pre-release
  single), nothing is downloaded now: the album is ticked like an unreleased saved album and the
  song arrives with it.

Throughout, **Perceptor's album is the source of truth**. An album already held is never switched
or replaced, and only its missing tracks are fetched.

Downloading happens at the moment `159` brings an item in. Since all three specs ship together,
there is never a backlog of items `159` registered without downloading.

The work lives in `api`:

- `159`'s sync gains the acquisition step, through `126`'s `acquireMusicAlbum` path, unchanged,
  including `131`'s torrent fallback when that Setting is on;
- `129`'s playlist run gains a whole-album mode for kept playlists;
- `155`'s check is reused for unreleased albums, and `addMusicArtist` (`125`) for a partial date;
- a refused acquisition is one more kind of `159` REQ-11 row.

In `web` it is the YouTube terms notice before linking and the refused-acquisition row in
`/downloads`. `worker`, `music`, the queues and the
library are untouched. In the root `CLAUDE.md` pipeline table, "Find release" gains a scheduled
entry point for music.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Saved album → downloaded)**: Right after `159` REQ-5 registers and owns a new saved
      album, the album must be acquired for the user exactly as the album page's download button
      would. That is `126`'s `acquireMusicAlbum`, including `131`'s torrent fallback when that
      Setting is on. This deliberately differs from `152`: a saved album is a request to download,
      and the edition the default rule picks is accepted. The owner can switch it afterwards
      (`151`).
- [ ] **REQ-2 (Perceptor's album is the source of truth)**: When the album was already registered,
      its edition is never switched. No track that holds a file or has work in flight is acquired
      again or replaced. Only tracks reading `MISSING` or `ERROR` are acquired, which is `126`'s
      idempotence. An album fully downloaded costs nothing.
- [ ] **REQ-3 (Unreleased album)**: When a saved album's release day is still in the future
      (a full day after today, UTC; a year-only or month-only future date counts as future), it is
      not acquired. `155`'s "Descargar automáticamente" is ticked for the user instead, through
      `155`'s own operation, and `acquire_music` downloads it two days after release as `155` says.
      - **Partial date, by user decision**: `155` REQ-6 never makes an album with a year-only or
        month-only date due, and only `145`'s re-read of a followed artist turns it into a day. So
        when the future date is partial, the album's artist is also followed for the user through
        `addMusicArtist`, unchanged (registration, `140` linking, the discography in the background,
        nothing downloaded). An artist the user already follows is left as is.
      - A compilation (`154`) has no single artist to follow. It is ticked and waits until a re-read
        learns its day.
      - The day is learned only while `refresh_artists` (`145`) is enabled. With it off, the album
        stays ticked and waits, as `155` REQ-4 already accepts for a disabled task.
- [ ] **REQ-4 (Kept playlists download whole albums)**: For every matched entry of a kept playlist
      or of Liked Songs (`159` REQ-7, REQ-8), the entry's **whole album** must be acquired for the
      user, under REQ-2's rule. `129` REQ-6's track-only acquisition still applies to every playlist
      that is not kept.
      - The album is the one `129` REQ-4 already chooses: an official album first, then the
        earliest. That is normally the song's original album, not a compilation that also carries
        it.
      - Each entry triggers its album's acquisition once. A later sync of the same list does not
        request it again, even after Spotify reorders the list.
      - An entry carrying the user's `129` REQ-10b removal mark acquires nothing, as in `129`.
      - A hand correction (`129` REQ-8b) or a "Volver a agregar" (`129` REQ-10b) on a kept playlist
        acquires the chosen track's whole album.
      - **Unreleased album, by user decision**: when that album's release day is still in the
        future (REQ-3's test), nothing is acquired, not even the entry's own track. The album is
        ticked for the user and, for a partial date, its artist followed, exactly as REQ-3 says. The
        entry counts as handled for REQ-4's "once", and the song arrives with the album.
- [ ] **REQ-5 (Busy is not an error)**: An acquisition refused because the album is busy must
      leave the item or entry pending, with no error shown, and be tried again on the next sync.
      "Busy" means:
      - an active torrent or another source (`album_source_busy`, `album_torrent_active`);
      - a retag (`retag_running`);
      - a clean (`clean_running`).

      Any other refusal (music disabled excepted, which is REQ-9) is treated,
      by user decision, like the same refusal when the user presses Descargar on the album page:
      - it is not retried automatically on later syncs;
      - the item reads the new outcome `REFUSED`; a kept entry stores the key in its existing
        `errorKey`, which, on a matched entry, means a refused acquisition rather than no match;
      - it shows in `/downloads` as one more `159` REQ-11 error row, carrying the album. Its actions
        are **Reintentar**, which requests the acquisition again, and **Ver álbum**. Buscar and
        Corregir are not offered, since the album was found;
      - the row disappears once an acquisition of that album is accepted for that user by any path,
        the album page's Descargar included, or when the album is removed or dismissed.

      A track that fails *after* the acquisition was accepted (`no_match`, a download error) is not
      a refusal: it is an ordinary `/downloads` download error, as for any album.
- [ ] **REQ-6 (Re-saving after a removal)**: An album the user removed in Perceptor and saved
      again on Spotify, which `159` REQ-3 treats as new, is acquired again under REQ-1 and REQ-2.
- [ ] **REQ-7 (Terms notice)**: Since a link now leads to YouTube downloads, `126` REQ-15's
      terms-of-service notice must be shown before **Vincular Spotify** (`158` REQ-2) in a browser
      that has not accepted it, with the same cookie.
- [ ] **REQ-8 (Phone flow, unchanged)**: Nothing here changes `156`. An album REQ-1 or REQ-4
      acquires is owned by the user. It reaches a linked phone whenever one of that device's rules
      covers it, for example an ALL rule or an ARTIST rule for its artist. A kept playlist reaches
      it through a PLAYLIST rule, whose `.m3u8` is rebuilt when the playlist syncs (`156` REQ-7).
- [ ] **REQ-9 (Music disabled)**: An acquisition refused with `error.media.type_disabled` stops the
      user's sync, as `159` REQ-13 says. The item stays pending.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No double acquisition)**: A sync interrupted by an `api` restart, or two runs, never
      request the same album twice for the same item or entry. `126`'s idempotence covers a repeat
      call, and REQ-4's "once" holds across entry replacement.
- [ ] **NFR-2 (Queue pacing)**: A first sync that brings in hundreds of albums enqueues them all.
      `126`'s queue (concurrency 1, `149`'s pacing and block handling) paces the downloads. No cap
      per run is added.
- [ ] **NFR-3 (Migration)**: New nullable columns only.
- [ ] **NFR-4 (Tests)**: Tests must fail if any of these happens:
      - a held album gets a new `MusicTrackDownload` for a track that holds a file;
      - an unreleased album is acquired;
      - a kept entry requests its album twice across two syncs;
      - a busy refusal becomes a visible error;
      - a non-kept `129` playlist acquires whole albums;
      - a kept entry whose album is unreleased acquires anything;
      - a saved album with a partial future date does not follow its artist, or follows a
        compilation's;
      - a non-busy refusal is retried by the next sync.

## GraphQL Contract Delta

One enum value, two fields and one mutation. `159` is not implemented yet, so these land with it.

```graphql
enum SpotifyLibraryItemOutcome {
  """Seen, not finished yet: a run in progress, a transient failure, or a busy album (160 REQ-5)."""
  PENDING
  """Album registered, owned and its acquisition requested, or ticked for release (160 REQ-3); or artist followed."""
  DONE
  UNMATCHED
  """160 REQ-5. Album found and owned, its acquisition refused for a reason other than busy. Never retried by a sync."""
  REFUSED
  DISMISSED
}

type SpotifyMatchFailure {
  # ...159's fields, unchanged...
  """160 REQ-5. Set when the album was found and its acquisition refused: the row offers Reintentar and Ver álbum instead of Buscar/Corregir."""
  albumId: Int
  albumTitle: String
}

type Mutation {
  """160 REQ-5. For a REFUSED item, now requests the acquisition again (or ticks it, REQ-3) instead of re-running the match."""
  retrySpotifyItem(kind: SpotifyLibraryItemKind!, spotifyId: String!): SpotifyLibraryItem!
  """160 REQ-5. Requests the whole-album acquisition of one refused kept-playlist entry again."""
  retrySpotifyPlaylistEntry(playlistId: Int!, position: Int!): MusicPlaylist!
}
```

`SpotifyMatchFailure.error` with `albumId` set carries the refusal key exactly as `126`/`131`
throw it. `web` renders it through the existing `DownloadError` handling, with no new key.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Acquisition refused for one item or entry, other than busy (REQ-5) | stored: item `lastError` / entry `errorKey`, outcome `REFUSED`, key as `126`/`131` throw it | as today for that key |
| `retrySpotifyItem` / `retrySpotifyPlaylistEntry` refused again | thrown as `acquireMusicAlbum` throws it (`126`/`131` keys), and stored again | as today for that key |
| `retrySpotifyItem` / `retrySpotifyPlaylistEntry` on an album that is busy (REQ-5) | thrown as `acquireMusicAlbum` throws it (`album_source_busy`, `album_torrent_active`, `retag_running`, `clean_running`); nothing stored, the row stays | as today for that key |
| `retrySpotifyPlaylistEntry` on a playlist that is not the caller's, or a position with no refused entry | `NotFoundException`, `error.music.not_available` | `Recurso no disponible para este usuario` |
| either retry with music disabled | `ForbiddenException`, `error.media.type_disabled` | `La música está deshabilitada en esta instalación.` |

Consumers (`web` only):
- the terms notice before Vincular Spotify (REQ-7);
- `/downloads`' Spotify group renders a row with `albumId` as a refused acquisition (Reintentar,
  Ver álbum);
- an item with outcome `REFUSED` shows its error on `/music/spotify` like `UNMATCHED`.

`worker` and `music` consume nothing here.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `SpotifyLibraryItem` (`159`) | + `acquiredAt` (acquisition requested or release check ticked) | nullable | No |
| `UserMusicPlaylistEntry` (`129`) | + `acquiredAt` (REQ-4's "once", also set when REQ-4 only ticks an unreleased album), carried across entry replacement like `errorKey`; a refusal (REQ-5) reuses `errorKey` | nullable | No |
| `SpotifyLibraryItemOutcome` (`159`) | + `REFUSED` | — | No |

## Acceptance Criteria

- [ ] **AC-1 (the target flow)**: With `sync_spotify` enabled, the user saves an already released
      album on Spotify from their phone. Within 30 minutes the album is in their library and every
      track has a download in `/downloads`. With a phone linked under an ALL rule (`156`), the
      filed tracks later appear in the device folder.
- [ ] **AC-2 (first sync, fresh installation)**: On an installation with no music, a Spotify
      account that follows 5 artists and has saved 2 albums is linked. After the first sync both
      albums are downloading, and the 5 artists are followed with nothing downloaded.
- [ ] **AC-3 (Perceptor wins)**: The user holds one saved album fully downloaded in a different
      edition than Spotify's, and another partly. The first sync leaves the first untouched, with
      no new download, and downloads only the `MISSING` tracks of the second. Neither edition
      changes.
- [ ] **AC-4**: Saving an album whose release day is next week registers and owns it, with no
      download, and its "Descargar automáticamente" is ticked for the user. Its artist is not
      followed by this.
- [ ] **AC-4b (partial date)**: Saving an album announced only as "2027", by an artist the user
      does not follow, ticks it and makes the user follow that artist with nothing downloaded. With
      `refresh_artists` enabled, once the catalog gives a day, `acquire_music` downloads it two days
      after that day.
- [ ] **AC-5**: Removing a downloaded saved album in Perceptor and syncing does not bring it back.
      Unsaving and saving it again on Spotify brings it back and downloads it.
- [ ] **AC-6 (whole albums)**: A playlist the user owns on Spotify, with 10 songs by 10 artists
      from 10 albums, leads to all 10 albums downloading, and the playlist page lists the 10 songs.
      A playlist imported by link that the account does not own still acquires only its songs.
- [ ] **AC-7 (Liked Songs)**: Liking a song on the phone downloads its whole album after the next
      sync.
- [ ] **AC-7b (pre-release single)**: Liking a single whose album comes out next month downloads
      nothing, not even the single. The album is owned and ticked; two days after release the whole
      album, single included, is downloading. A later sync requests nothing for that entry.
- [ ] **AC-8 (once)**: Reordering a kept playlist on Spotify and syncing requests no new download
      for its entries (`api` log, `/downloads`).
- [ ] **AC-9 (busy)**: A kept entry whose album has an active torrent shows no error anywhere. Once
      the torrent finishes, the next sync requests that album's remaining tracks.
- [ ] **AC-10**: Correcting a kept playlist entry by hand downloads the chosen track's whole album.
- [ ] **AC-11**: Restarting `api` during a first sync and letting the next run finish leaves no
      album with two live downloads per track (`bin/mysql`, `/downloads`).
- [ ] **AC-12**: The first Vincular Spotify in a fresh browser shows `126`'s terms notice first.
- [ ] **AC-13 (refused, failure path)**: With an acquisition refused for a non-busy reason (for
      example by stubbing `acquireMusicAlbum` to throw `error.music.youtube_blocked`), the saved
      album shows in `/downloads`' Spotify group as an error row with Reintentar and Ver álbum, and
      the item reads `REFUSED`. Two more syncs request nothing for it (`api` log). Pressing
      Descargar on the album page, once it succeeds, makes the row disappear; so does Reintentar.

## Out of Scope

- **Edition review before downloading.** That is `152`'s pasted album link. A saved album
  downloads the default edition.
- **Downloading for followed artists.** Following stays register-only, as Seguir is, including the
  follow REQ-3 adds for a partial date.
- **Following the artist of an album with a full future date.** `155` fires on that date alone.
- **Unfollowing the artist REQ-3 followed** once the album is released. It stays a normal follow.
- **A per-run cap or a size warning.** The queue paces downloads, and the user accepted the volume.
- **Downloading followed (not owned) playlists.** `159` does not keep them.

## Amendments

None yet.
