---
title: Split CUE disc images — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Split CUE disc images (`plan.md`)

## Approach

No split stage and no intermediate files. The scan (`music-torrent-scan`) already reads every
`.cue`; it now also reports each FLAC image's tracks. `api` treats each cue entry as a candidate
"file" for `matchFiles` (`api/src/music-acquisition/torrent-match.ts`) and writes, on each matched
`MusicTrackDownload`, the image as `relativePath` plus the segment. The existing `music-convert` job
cuts and converts that range in one pass; from `musicTrackConverted` on, the row looks like any
other and `128`'s filing is untouched.

A separate split job writing one FLAC per track was rejected: it adds a queue state, doubles the
disk write and gives lossy targets nothing.

The hazard is that `relativePath` was always one row's own file, and several code paths delete it.
One invariant covers them:

> **`cueStartFrame != null` ⇔ `relativePath` is a shared image.** `converted()` clears
> `cueStartFrame`/`cueEndFrame` in the same write that points `relativePath` at the track's own file.
> `cueTrackNumber` stays, for provenance.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | migration, schema fields, matching, guards |
| 2 | `worker` | queries `segment` and sends `cueTracks`, which must exist |
| 2 | `web` | two catalog strings, independent |

`worker` and `web` can run in parallel with `api` since the contract is frozen; the live pass needs
all three.

## Contract Freeze

The delta in `spec.md` is frozen. Also frozen, because both services build them independently:

- **Output name**: `<image stem>.track-<NN><ext>` beside the image. Never `<stem><ext>`: for a FLAC
  target that is the image itself.
- **Scratch name**: `<image path>.track-<NN>.convert.part`. `api` deletes it on stop, removal and
  orphan recovery, so it must be per track.
- `NN` is the cue's track number, zero-padded to 2.
- `startFrame`/`endFrame` are CD frames, not milliseconds. Do not "simplify" them to ms: the cut
  stops being sample exact.
- `cueTracks == null` with `cueTrackCount > 1` is meaningful (refuse the source), not missing data.

## Migrations

One, `music_cue_segment`: nullable `cueTrackNumber`, `cueStartFrame`, `cueEndFrame` on
`music_track_downloads`. No backfill (NFR-5). Rolling back strands only in-flight segment rows.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A cleanup path deletes the image as "this row's file" | the other tracks fail as unreadable | invariant above; specs for `converted`, `deleteTrackFiles`, `dropSupersededFiles` |
| FLAC output named like the image | ffmpeg's rename overwrites the source with one track | frozen output name; worker spec |
| `worker` does not query `segment` or does not map `cueTracks` | every track converts as the whole disc, filed with no error; or `cue_invalid` on good cues | worker specs assert the GraphQL document and variables |
| Matching reads the image's file name | `01 - Album.flac` makes every entry "track 1" | entries skip name-derived number and title; api spec |
| 24-bit FLAC written as another depth | silent quality change | AC-2 live on a 16-bit and a 24-bit image |

## Verification

```bash
bin/npm api run test
bin/cli api npx --no tsc --noEmit
bin/npm worker run test
bin/cli worker npx --no tsc --noEmit
bin/cli web npx --no tsc --noEmit
bin/comments
```

Manual pass (AC-1 to AC-9) with synthetic releases built with `ffmpeg` (tones of an album's real
durations, plus hand-written `.cue`), AC-2 by comparing `ffmpeg -f md5` of the image against the
concatenated tracks. **The dev stack files into the production library**: point dev's
`path_music` at a scratch folder before any live run.
