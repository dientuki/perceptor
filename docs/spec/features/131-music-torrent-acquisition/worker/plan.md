---
title: Music acquisition by torrent — worker slice
service: worker
last_updated: 2026-12-02
status: Approved
---

# PLAN: Music acquisition by torrent — `worker` (`worker/plan.md`)

## Scope

The worker runs one new **read-only** job, `music-torrent-scan`, on the existing `music-convert`
queue. For a completed music torrent it:
1. reads the job details from `api`;
2. probes every listed audio file with `ffprobe`;
3. reads every listed `.cue` file;
4. reports one fact record per audio file through `musicTorrentScanned`.

It decides nothing:
- the file-to-track matching, the CUE refusal and every status belong to `api`;
- it writes, moves and deletes nothing, in the downloads root or anywhere else.

Conversion and filing of the matched files are `127`/`128`'s existing jobs, unchanged. Writes are
confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | Hand copy of `api`'s `MUSIC_TORRENT_SCAN_JOB = 'music-torrent-scan'` and `MusicTorrentScanJob = { mediaSourceId: number }` (Article VIII) |
| `src/index.ts` | Modified | Dispatch `job.name === MUSIC_TORRENT_SCAN_JOB` on the `music-convert` `Worker`, beside `music-convert`/`music-file` |
| `src/api/music-torrent-scan-reports.ts` | New | `musicTorrentScanDetails`, `musicTorrentScanStarted`, `musicTorrentScanned`, `musicTorrentScanFailed`, each through `deliverReport` |
| `src/jobs/music-torrent-scan.job.ts` (+ `.spec.ts`) | New | The job |
| `src/music/audio-facts.ts` (+ `.spec.ts`) | New | Pure: a probe → `{ durationMs, codec, discTag, trackTag, titleTag }` |
| `src/music/cue-sheet.ts` (+ `.spec.ts`) | New | Pure: a `.cue` text → `Map<audio file name, track count>` |
| `src/i18n/error-keys.ts` | Modified | `error.music.scan_failed` (the only key this job sends) |
| `CLAUDE.md` | Modified | Queue table row and a short "Music torrent scan" section |

## Existing code to reuse

- `src/jobs/music-convert.job.ts`: the template for the order (details → started → work → report),
  `reportOrGone`, `GoneError`, and abandoning silently on `error.music.download_gone`.
- `src/api/deliver-report.ts`: retries a report on a network error or a 5xx; any other error fails
  the job without retrying.
- `src/ffmpeg/metadata.ts`'s `getMetadata`: the `ffprobe` call (it already runs `-show_format`, so
  format tags come back). No second probe helper.
- `src/music/decide-conversion.ts`'s codec reading: the same field, so the codec reported here
  matches what `127` will decide on.

## Steps

1. Copy the queue constants and payload type from `api` (`../spec.md` § Queue payload).
2. Write `audio-facts.ts` and its test.
   - **Duration:** the format duration, falling back to the first audio stream's, as integer ms.
   - **Codec:** the first audio stream's `codec_name`.
   - **Disc and track:** from the tags, matched case-insensitively across containers:
     - Vorbis/FLAC `TRACKNUMBER`/`DISCNUMBER`;
     - ID3 and MP4 `track`/`disc`, including the `3/12` form, where only the part before `/`
       counts;
     - APE `Track`.
   - **Title:** from `TITLE`/`title`.
   - A value that does not parse becomes `null`, never `0`.
   - No audio stream at all means `readable: false`.
3. Write `cue-sheet.ts` and its test.
   - Read the text as UTF-8 and fall back to latin1 on invalid bytes; old rips are often
     Windows-1252.
   - For each `FILE "<name>" <type>`, count the `TRACK nn AUDIO` lines until the next `FILE`.
   - Match names to the listed audio files by basename, case-insensitively, within the `.cue`'s
     own folder. A name the listing does not hold is ignored.
4. Write `music-torrent-scan.job.ts`:
   1. `musicTorrentScanDetails(mediaSourceId)`.
   2. `musicTorrentScanStarted`.
   3. Read each listed `.cue`.
   4. For each listed audio file, in listing order: check it resolves inside `inputDir` (never
      follow a path out of it), probe it with `getMetadata`, and build its facts. A probe failure
      makes that file `readable: false`, never fails the job. Set `cueTrackCount` from the cue map,
      `null` when no `.cue` names the file.
   5. Send `musicTorrentScanned(mediaSourceId, files)`, with every `relativePath` relative to
      `inputDir`, exactly as listed.
   6. On an unexpected error (details unreadable, the `inputDir` missing), send
      `musicTorrentScanFailed(mediaSourceId, 'error.music.scan_failed')`.
   7. On `download_gone` from any call, end silently.
5. Wire the dispatch in `src/index.ts`. Boot order is unchanged: the `music-convert` `Worker` is
   still constructed after `encodeWorkerStarted`, which is what lets `api` requeue an orphaned scan
   (`../spec.md` NFR-3).
6. Update `CLAUDE.md`.

## Contract obligations

Consumed from `../spec.md`:

- **Job.** `music-torrent-scan` on `music-convert`, payload `{ mediaSourceId: number }`.
- **Query.** `musicTorrentScanDetails(mediaSourceId: Int!): MusicTorrentScanDetails!` returns
  `{ mediaSourceId, inputDir, files }`. `inputDir` is a resolved container directory, and `files`
  are relative to it: the selected audio files and the `.cue` files. Treat `.cue` by extension,
  case-insensitively.
- **Mutations.**
  - `musicTorrentScanStarted(mediaSourceId: Int!): Boolean!`
  - `musicTorrentScanned(mediaSourceId: Int!, files: [MusicScannedFileInput!]!): Boolean!`, where
    each input is
    `{ relativePath: String!, readable: Boolean!, durationMs: Int, codec: String, discTag: Int, trackTag: Int, titleTag: String, cueTrackCount: Int }`.
    Send `null`, never omit a field and never send `0` for "unknown".
  - `musicTorrentScanFailed(mediaSourceId: Int!, errorKey: String!): Boolean!`
- **Errors.**
  - `error.music.download_gone`: abandon silently, report nothing else, and end the job
    successfully.
  - `error.auth.unauthenticated` means a token problem: log, then fail the job without retrying.
  - A network error or 5xx: `deliverReport` retries.
  - Anything else: log, then fail the job as an `UnrecoverableError`.

The delta is read-only. If it is wrong, stop and report.

## Tests

- `src/music/audio-facts.spec.ts` defends against a track number read wrong, which silently makes
  `api` match the wrong file or none. It covers:
  - `TRACKNUMBER=03`, `track=3/12`, `disc=2/2`;
  - an MP4 `track` atom;
  - a garbage value (→ `null`);
  - a missing duration;
  - a file with no audio stream (→ `readable: false`).
- `src/music/cue-sheet.spec.ts` defends against a disc image reported as a single track, which would
  let a 45-minute file through. It covers:
  - a single-`FILE` sheet with 12 tracks;
  - a per-track sheet (one `FILE` per track, count 1 each);
  - a latin1 sheet;
  - a `FILE` naming a file not in the listing.
- `src/jobs/music-torrent-scan.job.spec.ts` defends against a scan that stops reporting:
  - an unreadable file still reported;
  - `download_gone` ending silently;
  - a path escaping `inputDir` refused;
  - the job never writing to disk (assert no fs write calls).

Nothing else in this slice can fail silently.

## Done when

```bash
bin/cli worker npx --no tsc --noEmit   # no errors
bin/npm worker test                    # green, three new suites included
bin/comments worker                    # clean
```
