# M4 — Tags, cover and library filing (sketch)

Status: sketch, not a spec.
Depends on: M2 (files to file), M3 (final format known).
Services: api (destination, settings), worker (tagging, moving), web (Settings: music path).

## Goal

Every track that reaches the library is named, tagged and filed the same way whatever its source,
with its cover embedded, and the media server is told about it. This is the "normalized output"
part for music.

## In scope

- Destination: a `path_music` setting under the destinations root, like `path_movies`/`path_shows`.
- Layout: something like `Artist/Album (Year)/NN - Title.ext` (disc folders or a `D-NN` prefix for
  multi-disc albums). Final rules taken from the user's old organising script.
- Tags: artist, album artist, album, title, track and disc number/total, year, **genre from
  MusicBrainz**, ISRC, MusicBrainz ids. Further tags decided later for **VLC and Rhythmbox**
  compatibility.
- Cover: fetched from Spotify or Cover Art Archive, **resized** (size to be decided) and embedded.
- Cleaning YouTube-isms from titles is not needed when tags come from the catalog, never from the
  YouTube title.
- Notify the media server (Jellyfin/Plex already supported, `072`) and reconcile
  `COMPLETED`/`MISSING` like films and episodes (`069`).
- Library writes follow constitution Article XII (no deletes outside the rules).

## Out of scope

Format choice (M3). Phone sync (M7).

## Open questions

- The user's old organising script: folder and file naming rules, characters it replaced, how it
  handled compilations and "Various Artists".
- Cover size (e.g. 600×600, 1000×1000) and whether a `cover.jpg` is also written in the album folder.
- Genre: MusicBrainz genres are per release group / artist and often several — take the top one,
  all of them, or a mapped short list?
- Which tags VLC and Rhythmbox actually read for Opus (Vorbis comments) vs. MP3 (ID3v2.3 vs. 2.4)?
- Add Navidrome as a media-server option, or stay with Jellyfin/Plex?
- Is ReplayGain (loudness tags, no re-encode) part of normalization?
