# M3 — Audio format and downward-only conversion (sketch)

Status: sketch, not a spec.
Depends on: M2 (something downloaded). M6 brings the FLAC case.
Services: api (settings), worker (FFmpeg), web (Settings UI).

## Goal

The library holds music in the format the administrator chose — FLAC, Opus or MP3 — always at the
highest bitrate available, with conversion only ever going down in quality, never up.

## Rules (as stated by the user)

- Target format: FLAC, Opus or MP3.
- Always the maximum bitrate the source allows.
- Conversion on/off. When on, only downward: FLAC → Opus or MP3, Opus → MP3. Never upward: an Opus
  source is never turned into FLAC, an MP3 is never turned into Opus or FLAC.
- When off, every file stays in the format it arrived in.

## In scope

- Installation-wide setting(s) in Settings (like `compression_enabled` for video).
- The decision is read from `ffprobe`, never the filename, like video (`011`).
- A source that cannot reach the target without going up is kept as is (e.g. target FLAC, source
  from YouTube is Opus → stays Opus).
- Output parameters per target: MP3 at the top LAME quality, Opus at a fixed high bitrate,
  FLAC at a fixed compression level.

## Open questions

- Opus → MP3 is lossy to lossy; allowed (the user said yes), but should the UI warn about it?
- What "maximum bitrate" means per target: MP3 320 CBR or V0 VBR? Opus 256 or 320 kbps when the
  source is FLAC?
- Is the setting installation-wide only, or can a user (or an album) override it?
- AAC sources (YouTube's fallback stream, some torrents): treated like Opus (lossy) for the
  "never up" rule, and what happens when the target is Opus?
- Does changing the setting re-convert what is already in the library? (Video's answer is no.)
