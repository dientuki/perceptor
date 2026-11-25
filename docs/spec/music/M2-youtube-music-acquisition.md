# M2 — Acquisition from YouTube Music (sketch)

Status: sketch, not a spec.
Depends on: M1 (something registered to acquire).
Services: api, worker or a new container, infra, web.

## Goal

The main acquisition path: a registered track (or every track of an album) is searched on YouTube
Music and downloaded from there, the way MediaHuman did it from a Spotify list, but headless and
inside the stack. The tracklist can come from Spotify or MusicBrainz; the path is the same.

## In scope

- A new container (working name `music`) with **ytmusicapi** (search) and **yt-dlp** (download),
  published for amd64 and arm64 like the other images. Its own container because yt-dlp breaks
  whenever YouTube changes and must be updatable without touching `worker`.
- Matcher: for each track, query YouTube Music with artist + title, score candidates by title,
  artist, duration (and album when known), pick the best. Prefer the official "song" result over a
  music video.
- Download the best audio stream YouTube serves (usually Opus ~130–160 kbps) without re-encoding.
- Reuse the pipeline shape: a source per track (or per album) with the `QUEUED` → `DOWNLOADING` →
  `DOWNLOADED` states, shown in `/downloads`, deletable with the same unwind rules (`047`).
- Manual correction: "this is not the right one" on a track shows the other candidates and lets the
  user pick one, or paste a YouTube URL.
- Triggers: "download album", "download track", "download everything missing for this artist".

## Out of scope

Format conversion (M3), tags/cover/filing (M4), torrent fallback (M6).

## Open questions

- New container vs. adding Python + yt-dlp to `worker`: the plan leans to a new container; confirm.
- How the container talks to `api`: a BullMQ queue like `worker` (needs a Node or Python consumer)
  or a small HTTP service `api` calls?
- What counts as "not found on YouTube Music" (no candidate above a score threshold?), since that
  is what hands off to the torrent fallback (M6).
- Throttling: how many downloads in parallel, and a pause between them, to avoid YouTube blocking
  the installation's IP.
- Does the user see the chosen YouTube candidate before downloading, or only after (correct later)?
- Legal note: downloading from YouTube is against YouTube's terms; how the spec and the UI state it.
