# M5 — Spotify playlist import (sketch)

Status: sketch, not a spec.
Depends on: M1 (registration), M2 (acquisition), M4 (tags/filing) for the full flow.
Services: api, web.

## Goal

On the music page, a bar where the user pastes a Spotify playlist URL. Perceptor reads the
playlist, registers each track's artist and album, downloads each track from YouTube Music in the
chosen quality, and tags it with its cover. This is the main flow the user described.

## In scope

- Paste bar on `/music` accepting `open.spotify.com/playlist/<id>` (and maybe album/artist links,
  which reuse M1's registration).
- The playlist is stored as a list (like TMDB lists, `109`), pointing at tracks filed under their
  real artist and album. A track in three playlists is downloaded once.
- For each track: register artist + album (M1), mark that track wanted, acquire it (M2), file it
  (M4).
- Playlist page listing its tracks with their status.

## Out of scope

Writing an `.m3u` playlist file into the library (could be a later addition). Phone sync (M7).

## Open questions

- **Spotify API access to playlists.** Verify before anything else that a public playlist can be
  read with an admin's own dev-mode credentials. Spotify-curated ("editorial") playlists may be
  blocked; private ones need user OAuth.
- When a playlist track's album is registered, is the rest of that album wanted, or only the
  playlist's track?
- Re-sync: is the playlist re-read later (tracks added on Spotify get downloaded), on a schedule
  like `import_lists`, or once only?
- A track removed from the Spotify playlist: removed from Perceptor's list only, never from the
  library?
- Should Perceptor write an `.m3u` per playlist so VLC/Rhythmbox see it as a playlist?
