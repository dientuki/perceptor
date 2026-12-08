---
title: Split CUE disc images — api slice
service: api
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Split CUE disc images — `api`

## Scope

Schema, matching cue entries to album tracks, telling the conversion which range to cut, and keeping
the shared image alive. Cutting is `worker`'s. Read `../plan.md` first: its invariant and frozen
names bind this slice.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + migration `music_cue_segment` | Modified / New | three nullable columns |
| `src/music-acquisition/dto/music-cue-track.input.ts` | New | `MusicCueTrackInput`, validated |
| `src/music-acquisition/dto/music-scanned-file.input.ts` | Modified | `cueTracks`, nested validation |
| `src/music-acquisition/entities/music-convert-details.entity.ts` (+ `MusicSegment`) | Modified | `segment` |
| `src/music-acquisition/torrent-match.ts` | Modified | image classification, entry expansion, matching |
| `src/music-acquisition/music-torrent.service.ts` | Modified | `toScannedFile`, `scanned()`, `contestedFiles` |
| `src/music-acquisition/music-conversion.service.ts` | Modified | `details`, `converted`, orphan scratch |
| `src/music-acquisition/music-files.service.ts` | Modified | scratch path takes a track number |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | scratch callers, `deleteTrackFiles` |
| `src/music-acquisition/music-superseded-files.ts` | Modified | never delete a shared image |
| `src/music-acquisition/provenance.ts` + `music-filing.service.ts` | Modified | ` [track NN]` |
| `src/i18n/error-keys.ts` and catalog | Modified | `error.music.cue_invalid` |

## Existing code to reuse

- `matchFiles`/`strength` — cue entries go through the same rules; no second matcher.
- `cueImages` — grows into the classification: not `.flac`/codec `flac` → unsupported; FLAC with
  `cueTracks` null or empty → invalid. Both fail the source exactly as the current branch does.
- The existing ERROR branch of `scanned()` for both keys; `retryable: false`.

## Steps

1. Migration, DTOs, `MusicSegment`, error key. Regenerate `schema.gql`.
2. `torrent-match.ts`: expand a FLAC image into one entry per cue track (`durationMs`, `trackTag` =
   number, `titleTag` = cue title, `discTag` = cue disc, else the disc named by the folder or the
   file name). Entries never derive number or title from the file name.
3. `scanned()`: match entries; matched rows get the image path, `sourcePath`, the three segment
   columns and the cut's duration. `unmatchedFiles` holds real paths, an image once, whenever any of
   its entries matched nothing. `contestedFiles` works per entry.
4. `details()` returns `segment` when `cueStartFrame != null`. `converted()` skips `deleteInput`
   for a segment row, rejects a reported path equal to the image, and clears start/end.
5. Guards: `deleteTrackFiles` and `dropSupersededFiles` clear a segment row's columns without
   deleting its file; scratch deletion uses the per-track name.
6. Provenance suffix.

## Contract obligations

Exactly `../spec.md`'s delta. A rejected cue track input (negative start, end not after start) is a
bad request, not a silently dropped entry.

## Tests

- `torrent-match.spec.ts` — image name not read as number; unsupported vs invalid; bonus entry
  leaves the image unmatched; two-disc.
- `music-torrent-scan.spec.ts` — rows carry segment; shared torrent contested entry.
- `music-conversion.service.spec.ts` — image survives each `converted`; invariant; per-track scratch.
- `music-acquisition.service.spec.ts` — discard/adopt of a pending segment row keeps the image.
- `provenance.spec.ts` — suffix.

DTOs and the migration are not owed tests.

## Done when

```bash
bin/npm api run test
bin/cli api npx --no tsc --noEmit
bin/cli api npx prisma migrate status
bin/comments api
```
