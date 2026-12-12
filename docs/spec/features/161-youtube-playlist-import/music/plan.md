---
title: YouTube playlist import — music slice
service: music
last_updated: 2026-12-12
status: Implemented
---

# PLAN: YouTube playlist import — `music` (`music/plan.md`)

## Scope

`music` reads a public YouTube playlist (or a YouTube Music album) when `api` asks, and reports what
it found: header, album facts for an album reference, and up to `maxEntries` entries in order. It
does nothing else with them — no matching to the catalog, no pairing with tracks, no download, no
database. Pairing, pinning and replacing are `api`'s. Reads are always anonymous: the YouTube
cookies are never fetched for, attached to or logged by a read (REQ-3).

Writes are confined to `services/music/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | hand copy of `MUSIC_YOUTUBE_PLAYLIST_JOB` and `MusicYoutubePlaylistJob` from `services/api/src/queue/types.ts` |
| `src/index.ts` | Modified | the `Worker` processor dispatches `music-track` and `music-youtube-playlist` by `job.name` |
| `src/match/search.ts` | Modified | export the shared `innertube()` client (one client per process) |
| `src/read/playlist.ts` | New | reads a playlist id or an album reference through `youtubePacer`, follows continuations up to `maxEntries`, sets `truncated` |
| `src/read/to-report.ts` | New | pure: the read result → `YoutubePlaylistReadInput` (positions, `artistIsMusicArtist`, durations) |
| `src/read/classify-read-failure.ts` | New | pure: error → `blocked` / `not_found` / `unavailable` |
| `src/jobs/youtube-playlist.job.ts` | New | details → read → report, or the failure report |
| `src/api/music-reports.ts` | Modified | `youtubePlaylistReadDetails`, `youtubePlaylistRead`, `youtubePlaylistReadFailed` |

## Existing code to reuse

- `src/match/search.ts` `innertube()` — the same lazily created `Innertube` (`retrieve_player:
  false`) and its reset on a failed create. Do not create a second client.
- `src/pacing.ts` `youtubePacer` — every YouTube request of a read, including each continuation
  page, goes through `pacer.run`; the job waits on the pacer before returning, as
  `handleMusicTrack` does.
- `src/download/classify-failure.ts` `isBlockedRequestError` — the one test for a bot check, 429 or
  IP block; `classify-read-failure.ts` calls it first.
- `src/api/deliver-report.ts` `deliverReport` — retries network failures indefinitely; every report
  of a read goes through it.
- `src/jobs/music-track.job.ts` `isDownloadGone` — `error.music.download_gone` from any report means
  the read was cancelled: stop, report nothing else, end the job successfully (REQ-15).
- The `UnrecoverableError` handling of `handleMusicTrack` for any other `api` error.

## Steps

1. Copy the queue type; dispatch in `index.ts` (an unknown name still logs and returns).
2. `read/playlist.ts`:
   - a list id (`PL…`, `OLAK5uy_…`, …): `innertube().music.getPlaylist(id)` and its continuations;
   - an `MPREb_…` reference: `music.getAlbum(browseId)`;
   - for an album reference (`kind: ALBUM`, or `DISC` with an `OLAK5uy_`/`MPREb_` reference), also
     the album title and album artist as YouTube Music lists them; for an `OLAK5uy_` id resolve them
     from the playlist's own album (header, or the album browse id its items carry).
   Measure first against three real lists (an `OLAK5uy_` album, an `MPREb_` album page, a user `PL…`
   list with music videos) with a throwaway script inside the container, and record in
   `../spec.md`'s amendment what each call returns; `youtubei.js` 18.3.0 field names are not
   guessed.
   Every item the list shows is an entry, unavailable or deleted ones included (with whatever title
   YouTube gives), so positions never shift (`../plan.md` Risks, the off-by-one replace).
3. `read/to-report.ts`: positions 1..n in list order; `artistIsMusicArtist` true when the item is a
   YouTube Music song with artists, false when the only name is the uploading channel; `durationMs`
   from seconds; stop at `maxEntries` and set `truncated` when more exist.
4. `read/classify-read-failure.ts`: blocked first; a list YouTube says is private, nonexistent or
   deleted → `error.music.playlist_not_found` (not retryable); anything else →
   `error.music.playlist_unavailable` (retryable). A blocked read reports `error.music.youtube_blocked`,
   never the `_with_cookies` variant.
5. `jobs/youtube-playlist.job.ts`: `youtubePlaylistReadDetails(id)` → read → `youtubePlaylistRead`,
   or `youtubePlaylistReadFailed(id, key, retryable)`; logs the read id, the kind, the entry count
   and the outcome, never the cookies (there are none) and never the full report.
6. `bin/comments music`.

## Contract obligations

Consumes from `../spec.md`: `youtubePlaylistReadDetails(id): { id, youtubeReference, kind, maxEntries }`;
sends `youtubePlaylistRead(id, playlist: YoutubePlaylistReadInput!)` with exactly the input fields
of the delta (`albumTitle`/`albumArtist` only when known), and `youtubePlaylistReadFailed(id,
errorKey, retryable)` with one of the four keys listed in the delta's rules. Answers handled:

| Answer | Behaviour |
| :-- | :-- |
| `error.music.download_gone` (details or either report) | abandon, report nothing else, job ends successfully |
| network failure | `deliverReport` retries |
| any other error | logged, `UnrecoverableError` |

The delta is read-only; if `youtubei.js` cannot supply a field it requires, stop and report.

## Tests

- `read/to-report.spec.ts` — positions numbered from the list order with unavailable items kept,
  truncation at `maxEntries`: an off-by-one here makes `api` replace a disc's files with the wrong
  videos, with no error anywhere.
- `read/classify-read-failure.spec.ts` — a bot check read as `unavailable` leaves the queue unheld
  and keeps hitting YouTube; a private list read as `unavailable` invites useless retries.
- `jobs/youtube-playlist.job.spec.ts` — `download_gone` abandons with no further report (a report
  after cancel would recreate rows the user removed).
- Not owed: `read/playlist.ts` itself (network-bound; its failures are loud and the mapper above
  carries the logic).

## Done when

```bash
bin/cli music npx tsc --noEmit
bin/npm music test
bin/comments music
```

And `docker compose restart music` boots with `lease … taken` → `musicServiceStarted acknowledged`
→ `Worker started`, then reads a pasted list in the dev stack.
