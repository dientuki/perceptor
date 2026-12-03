# M6 — Torrent fallback for music (sketch)

Status: sketch, not a spec.
Depends on: M1, M4; M2 for the "not on YouTube Music" signal.
Services: api, worker, web.

## Goal

When what the user wants is not reachable through Spotify → YouTube Music (an album only found on
MusicBrainz, or one YouTube Music does not have), acquire it by torrent through the indexer and
torrent client already in the stack. This is also the only way to get FLAC.

## In scope

- Search Prowlarr's music categories (3000 and children) for an album: `Artist Album`.
- Album-level: a music torrent is normally a whole album (often FLAC), not a single track.
- Reuse the existing download pipeline (qBittorrent, completion hook, race between sources).
- Scan the downloaded folder and match files to the album's tracks (track number + title +
  duration), then hand them to M3/M4. Unmatched files are reported, not guessed.
- Manual trigger from the album page; automatic only when M2 reports "not found".

## Open questions

- Automatic fallback when YouTube Music fails, or always a manual action at first?
- Ranking music torrents: prefer FLAC over MP3, lossless log/cue, bitrate shown in the title?
  (Video has `candidateRank`, `073`.)
- A torrent that is a discography or a "best of" holding more than the album: take only the
  matching tracks?
- Album split across YouTube (some tracks) and torrent (the rest): allowed, or one source per album?
- `.cue` + single-file FLAC rips: split into tracks, or reject?
