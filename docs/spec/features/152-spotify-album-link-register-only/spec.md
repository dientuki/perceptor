---
title: Spotify Album Link Registers Without Acquiring
spec_version: 0.1.1
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-10
status: Implemented
services: [api, web]
---

# SPEC: Spotify Album Link Registers Without Acquiring (`spec.md`)

## Context & Goal

Since `129` 0.2.0, pasting a Spotify album link in the `/music` import bar registers the album and
immediately acquires every track of it (`129` REQ-15). Since `142` the album is registered as
`SPOTIFY` from the embed page, or a matching registered album is reused. `SpotifyLinkService.importAlbum`
(`services/api/src/music-playlists/spotify-link.service.ts`) calls `acquireAlbum` right after
registering, and `web`'s `PlaylistImportBar` then opens the album page. By then the downloads are
already queued.

The album page is where the owner learns which edition Perceptor chose and can switch it (`125`
REQ-8, `148`). A Spotify edition is often a remaster or a regional release, and `148` offers the
MusicBrainz releases of the matched group beside it. Because the acquisition has already started,
switching the edition throws away what was downloaded. Until `151` that also left the album mixed.
This is what happened with *Tribalistas* on `ptor` on 2026-12-09.

This feature makes an album link register only, the same way adding an album from `/search` does
(`addMusicAlbum`). The album lands in the caller's library and its page opens. The owner checks or
switches the edition, then downloads with the buttons the album page already has. It touches the
"Register title in DB" and "Find release" stages of the root `CLAUDE.md` pipeline table for the
album-link entry point only. Playlist and track links are unchanged.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Register, do not acquire)**: Pasting a Spotify album link must register the album and
      add it to the caller's library exactly as today (`129` REQ-15 as amended by `142`: registered as
      `SPOTIFY` from the embed page, or a matching registered album reused). It must **not** request
      any acquisition: no YouTube download, no torrent and no `matchOnly` match is started, and no
      track changes status. `web` then opens the album's page as today.
- [ ] **REQ-2 (Downloading is the album page's job)**: Once on the album page, the owner acquires the
      album with the controls it already has (`126`'s download, `147`'s torrent, magnet and upload).
      Nothing in this feature adds or changes those controls.
- [ ] **REQ-3 (Re-pasting)**: Pasting the link of an album the caller already holds must change
      nothing: no acquisition, no ownership row, no edition change. `web` opens the album's page.
      Pasting it when another user holds the album adds it to the caller's library only.
- [ ] **REQ-4 (Playlists and tracks unchanged)**: A playlist link (`129` REQ-1 to REQ-13) and a track
      link (`129` REQ-16) must keep acquiring as they do today.
- [ ] **REQ-5 (Terms notice)**: The terms-of-service notice (`129` REQ-14, `126` REQ-15) must no
      longer be shown before an album link, since it acquires nothing from YouTube. It is still
      shown before a playlist or track link. Downloading from the album page shows the notice
      wherever `126` already shows it.
- [ ] **REQ-6 (Removed album)**: Pasting the link of an album the caller removed before re-adds it to
      the library as today, still without acquiring. The caller's `129` REQ-10b removal marks, which
      are per Spotify track, are left as they are. An album link never cleared them; only a track
      link does (`129` REQ-16).

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No external cost)**: The album link must make no request beyond what registration
      already makes (the embed page, the public page for the year, `142`'s catalog matching). Not
      acquiring removes the YouTube searches, which is the point for a ~5-user install that conserves
      external calls.
- [ ] **NFR-2 (Tests)**: Tests must fail if an album link creates a `MusicTrackDownload` or a music
      `MediaSource`, if a track link stops acquiring its track, or if a playlist entry stops
      acquiring.

## GraphQL Contract Delta

No SDL change. The meaning of one field changes, and its description changes with it:

```graphql
type SpotifyLinkImport {
  kind: SpotifyLinkKind!
  playlist: MusicPlaylist
  """
  Filled when kind is ALBUM or TRACK: the album now in the caller's library. Since 152, an ALBUM
  link requests no acquisition; a TRACK link still acquires its track.
  """
  album: MusicAlbum
  track: MusicTrack
}

type Mutation {
  """
  REQ-1, REQ-15, REQ-16. A playlist returns at once (REQ-2); an album or track answers once resolved
  (REQ-17). Since 152, an album link registers and owns the album without acquiring it.
  """
  importSpotifyLink(url: String!): SpotifyLinkImport!
}
```

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Spotify does not show the album | existing `error.music.playlist_not_found` | as today |
| A catalog is unreachable during registration | existing `error.music.catalog_unavailable` | as today |
| Music is disabled | existing `error.media.type_disabled` `{ type: music }` | `La música está deshabilitada en esta instalación.` |

No error is added or removed. The errors `acquireAlbum` could raise for an album link (YouTube
blocked, a torrent active on the album) can no longer reach the import bar. `web` keeps handling
them for track and playlist links.

What each consumer does:

- `web`: `PlaylistImportBar` skips the terms notice for an album link (REQ-5). It can tell an album
  link apart from the URL before calling (`web` has no Spotify URL parser today; it needs only the
  `/album/` path segment). On success it opens the album page as today. No existing copy says an
  album link downloads anything (`music.playlists.import.hint` only says what can be pasted), so no
  key changes; the hint may gain one sentence saying an album is added without downloading.
  Downloading from the album page keeps `AcquireAlbumButton`'s own terms notice.
- `worker`, `music`: nothing changes.

## Data Model Changes

None.

## Acceptance Criteria

- [x] **AC-1**: Pasting `https://open.spotify.com/album/1kNwLPweR4ieuoGvbm1kP1` (*Tribalistas*) on a
      fresh install opens the album page with every track `MISSING`. `/downloads` shows nothing for
      it, and `music_track_downloads` has no row for its tracks.
- [x] **AC-2**: On that page, switching to a MusicBrainz edition happens with no replacement warning
      (`151` REQ-2: no file, nothing in flight). Pressing download then acquires the chosen
      edition's tracks.
- [x] **AC-3**: Pasting an album link with no terms cookie in the browser shows no terms notice.
      Pasting a track link with no cookie still shows it.
- [x] **AC-4**: Pasting a track link still acquires that one track, and its album opens with that
      track `QUEUED` or further.
- [x] **AC-5**: Pasting the same album link twice leaves the album's status and ownership unchanged
      and opens its page both times.
- [x] **AC-6 (failure path)**: Pasting an album link Spotify does not show (a well-formed id that
      does not exist) shows the existing message under the import bar. Nothing is registered and
      nothing is acquired.
- [ ] **AC-7 (failure path)**: With YouTube blocked (the music queue `PAUSED`), pasting an album link
      still succeeds and opens the album page, since nothing is acquired.

## Out of Scope

- **Playlist and track links.** A playlist acquires each matched track and a track link acquires its
  track, because there is one recording to get and the edition choice does not change it. Applying
  register-only to them would be a separate decision.
- **Choosing the edition inside the import bar.** The album page already has the edition dialog. A
  picker in the bar would duplicate it.
- **Waiting for `148`'s MusicBrainz match before opening the page.** Enrichment still runs in the
  background after registration. The MusicBrainz editions appear in the dialog once it finishes,
  as they do for an album added from `/search`.
- **The edition switch deleting downloaded files.** That is `151-music-edition-switch-replace`.
- **Rewriting `129`'s text.** `129` REQ-15's "every track … is acquired" is superseded by this spec;
  `129` gets an Amendments entry pointing here when this ships.

## Amendments

### 0.1.1 (2026-12-10, live pass)

- **AC-6 and one error-table row described an error that cannot happen.** Since `142` REQ-11 an
  album link no longer raises `error.music.spotify_album_no_match`: an album with no catalog match
  is registered from the embed page. AC-6 now uses a failure that does happen, a link Spotify does
  not show. No code or SDL change.

### Live pass (2026-12-10, dev stack, music filed into `Music-dev`)

AC-1 to AC-6 held. AC-7 was not run live, since it needs a real YouTube block; the unit suite covers
it with a held `PAUSED` download.
