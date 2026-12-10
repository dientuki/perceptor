# Music — spec sketches

Working sketches for adding music to Perceptor, one file per future spec, so each can be discussed
on its own. They live on the `music` branch, kept off `dev` so `dev` can keep shipping.

They are **not** specs yet and carry no `NNN` number: a number is taken only when a sketch goes
through `/specify`, at that moment, so this long-lived branch never collides with a number `dev`
assigns in the meantime. When a sketch becomes `docs/spec/features/NNN-slug/spec.md`, keep it
here and link it to the spec in the table below: the sketches are the reference the music tests
are written against later.

## The flow in one paragraph

A user finds an artist or album from the global search (Spotify first, MusicBrainz for what Spotify
lacks) or pastes a Spotify playlist on the music page. Either way the artist and album are
registered, shaped like a series (album ≈ season, track ≈ episode). Tracks are downloaded from
YouTube Music (main path) or by torrent (fallback), kept or converted downward to the chosen
format (FLAC/Opus/MP3), tagged (genre from MusicBrainz), given a resized embedded cover and filed
in the library.

## Sketches and order

| Sketch | What | Depends on |
| :-- | :-- | :-- |
| [M1](M1-music-catalog.md) → [`125-music-catalog`](../features/125-music-catalog/spec.md) | Catalog (MusicBrainz; Spotify moved to M5), global search, registration, pages, `music_enabled` | — |
| [M2](M2-youtube-music-acquisition.md) → [`126-youtube-music-acquisition`](../features/126-youtube-music-acquisition/spec.md) | Download from YouTube Music (ytmusicapi + yt-dlp, own container), matching, manual correction | M1 |
| [M3](M3-audio-format.md) → [`127-music-audio-format`](../features/127-music-audio-format/spec.md) | FLAC / Opus / MP3, max bitrate, downward-only conversion | M2 |
| [M4](M4-music-library-filing.md) → [`128-music-library-filing`](../features/128-music-library-filing/spec.md) | Tags, cover resize and embed, layout, media server | M2, M3 |
| [M5](M5-spotify-playlist-import.md) → [`129-spotify-playlist-import`](../features/129-spotify-playlist-import/spec.md) | Paste a Spotify playlist on the music page | M1, M2, M4 |
| [M6](M6-music-torrent-fallback.md) → [`131-music-torrent-acquisition`](../features/131-music-torrent-acquisition/spec.md) | Torrent fallback, album-level, the FLAC path | M1, M4 |
| [M8](M8-new-release-watch.md) → [`155-music-new-release-watch`](../features/155-music-new-release-watch/spec.md) (and `145-music-discography-refresh`) | Watch registered artists for new releases | M1, M2 |
| [M7](M7-phone-sync.md) → [`156-music-phone-sync`](../features/156-music-phone-sync/spec.md) | Send music to an Android phone through Syncthing (second stage) | M4, M5 |
| [M9](M9-new-release-polish.md) | Follow-ups of `155`: carousel layout, error message, sweep quota, tracklist re-read | M8 |

## Decided before the sketches

- MediaHuman YouTube to MP3 is not usable: no CLI (tested), no Linux arm64, its licence forbids
  redistribution, and it needs Qt5 WebEngine and a display.
- spotDL alone does not fit, since it only takes Spotify links; Perceptor does the YouTube Music
  matching itself so Spotify and MusicBrainz tracklists share one path.
- One internal artist/album/track entity with optional Spotify and MusicBrainz ids, matched by
  UPC (album) and ISRC (track).

## Blocking check before M1/M5

Confirm what the Spotify Web API allows today in development mode with an admin's own credentials
(search, album/artist reads, public playlist reads, user limit).
