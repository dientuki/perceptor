# M1 — Music catalog and registration (sketch)

Status: sketch, not a spec. Becomes `docs/spec/features/NNN-music-catalog/` through `/specify`.
Depends on: nothing. Every other music sketch depends on this one.
Services: api, web (+ infra only if a new env var is needed).

## Goal

A user can find an artist or an album from the global header search, see it next to films and
series, and register it. A registered artist is shaped like a series: its albums play the role of
seasons and its tracks the role of episodes, but the pages have their own design built around the
cover and the year. Registering is what makes "get more of this artist" and "watch for new
releases" possible later; this spec acquires nothing.

## In scope

- Two catalog clients in `api`: **Spotify Web API** (primary) and **MusicBrainz** (fallback, plus
  Cover Art Archive for covers). Spotify credentials (client id + secret) are entered by an admin
  in Settings, like the TMDB key; MusicBrainz needs none.
- Search: `searchMedia` (or a sibling) returns artists and albums mixed with films and series.
  Spotify first; MusicBrainz when Spotify returns nothing or the user asks for it (the
  "The Black Mages" case).
- One internal entity per artist/album/track carrying optional `spotifyId` and `mbid`; a title seen
  in both catalogs is matched (album by UPC/barcode, track by ISRC) and never registered twice.
- Registration: add an artist (whole discography fetched in the background, like a series' seasons)
  or a single album (registers its artist too, holding just that album).
- Per-user ownership (`UserArtist`), same scoping as `UserShow`.
- Pages: `/music` (library grid), artist detail (discography as cover cards with year and type),
  album detail (track list with number, title, duration, status).
- `music_enabled` installation setting, exposed through `mediaCapabilities` like
  `movies_enabled`/`shows_enabled` (`045`).
- Status per track/album/artist derived the same way as episodes/seasons/series (`089`), all
  `MISSING` until a later spec acquires something.

## Out of scope

Downloading (M2, M6), audio format (M3), tags and filing (M4), Spotify playlists (M5),
new-release watching (M8), phone sync (M7).

## Rough data model

`Artist`, `Album` (type: album/single/EP/compilation, year, cover URL, UPC), `Track` (disc number,
track number, title, duration, ISRC), `UserArtist`. Each with nullable `spotifyId`/`mbid`.

## Open questions

- Which album types are registered by default for an artist: only studio albums, or also singles,
  EPs, compilations and live albums? (Spotify and MusicBrainz classify differently.)
- An album that exists in several editions (deluxe, remaster, Japanese edition with bonus tracks):
  one album or one per edition?
- Does an artist registered from a single album show the rest of the discography as "available,
  not wanted", or only what was added?
- Spotify Web API development-mode limits: confirm search and album/artist reads still work with an
  admin's own credentials, and how many users a dev-mode app may serve.
- MusicBrainz rate limit (1 req/s) and the User-Agent contact it asks for: what contact does an
  installation send without leaking the admin's identity?
- Global search: one mixed list or grouped by type (films / series / artists / albums)?
