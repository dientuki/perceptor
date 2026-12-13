---
title: Remove ISRC From Music — worker slice
service: worker
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Remove ISRC From Music — `worker` (`worker/plan.md`)

## Scope

`worker` stops asking for the `isrc` of `MusicFileTags` and stops writing an `ISRC` tag in every
container. This is the slice that changes what lands in a file. It does **not** change the
cover-only rework (`153`), which keeps every other tag of a file as it is, so a file reworked by
it keeps an `ISRC` it already had (spec Out of Scope). It ships before `api` removes the field
(`../plan.md`). Writes stay inside `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/worker/src/api/music-file-reports.ts` | Modified | Remove `isrc` from the `MusicFileTags` selection (line ~43). |
| `services/worker/src/api/music-retag-reports.ts` | Modified | Same, line ~43. |
| `services/worker/src/music/write-tags.ts` | Modified | Remove `isrc: string | null` from the `MusicFileTags` interface (line ~21). |
| `services/worker/python/music_tag.py` | Modified | Remove the three writers: `put("ISRC", …)` in `vorbis_entries` (line ~114), `put(TSRC, …)` in `write_mp3` (line ~205), `freeform("ISRC", …)` in `write_mp4` (line ~272), and the `TSRC` import if it becomes unused. |
| `services/worker/src/music/write-tags.spec.ts` | Modified | See Tests. |
| `services/worker/src/jobs/music-file.job.spec.ts` | Modified | Remove `isrc: null` from the fixture (line ~62). |

## Existing code to reuse

- `music_tag.py`'s clear-and-rewrite flow (`write_ogg`, `write_flac`, `write_mp3`, `write_mp4`):
  each already clears the file's tags and rewrites them from the payload, keeping only `PERCEPTOR_*`
  and the cover. Once the payload has no `isrc`, a retag drops a tag that was there before with no
  further code. Do not add a "remove ISRC" step.
- `write-tags.spec.ts`'s per-format round-trip helpers (`FULL`, the `ext === 'mp3' ? tags.tsrc :
  tags.isrc` pattern): reuse them for the absence assertions.

## Steps

1. Remove `isrc` from the two GraphQL selections and from the `MusicFileTags` TypeScript interface.
2. Remove the three `ISRC` writers from `music_tag.py`, and the `TSRC` import if unused.
3. Update `write-tags.spec.ts` and the `music-file.job.spec.ts` fixture.
4. Run the worker suite. A type error means something read `isrc`; report it.

## Contract obligations

Consumes `MusicFileTags` as `../spec.md` leaves it: no `isrc`. An `isrc` key in a payload from an
older `api` is ignored by the writer (it reads only the keys it knows); the worker adds no error
handling for it. No error condition is added or changed.

## Tests

Article IX: a tag that lingers is silent (the filing succeeds), so the absence must be asserted, per
container, on a real file.

- `write-tags.spec.ts` — the `FULL` fixture loses `isrc`. The existing assertions that the tag is
  written (lines ~354, 365, 369, 409) become assertions that `isrc` (Vorbis, MP4) and `tsrc` (ID3)
  are absent for every format. One new case: a file that already carries an `ISRC` (written
  directly with mutagen before the call) comes out with none after `writeMusicTags`, for Opus,
  FLAC, MP3 and M4A (REQ-1, AC-2). The two assertions at lines ~488 and ~583 that iterate
  `['date', 'genre', 'isrc', …]` keep the key in the list, since they assert absence of a tag a
  missing value must not write.
- `music-file.job.spec.ts` — only the fixture changes.

## Done when

```bash
bin/npm worker test
bin/cli worker npx --no -- tsc --noEmit -p tsconfig.build.json
bin/comments worker
grep -rni isrc services/worker/src services/worker/python
```

The `grep` finds only the tests that assert absence.
