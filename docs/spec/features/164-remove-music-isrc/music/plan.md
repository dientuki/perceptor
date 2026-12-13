---
title: Remove ISRC From Music — music slice
service: music
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Remove ISRC From Music — `music` (`music/plan.md`)

## Scope

`music` stops selecting `MusicTrackDownloadDetails.isrcs`. The YouTube match (`126`, `139`) never
used it, so its behaviour is unchanged. It does **not** touch the match scoring or the download.
It ships before `api` removes the field (`../plan.md`). Writes stay inside `services/music/` and
this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/music/src/api/music-reports.ts` | Modified | Remove `isrcs: string[]` from the `MusicTrackDownloadDetails` type (line ~13) and `isrcs` from the query (line ~64). |
| `services/music/src/jobs/music-track.job.spec.ts` | Modified | Remove `isrcs: []` from the fixture (line ~112). |

## Existing code to reuse

None added.

## Steps

1. Remove `isrcs` from the `MusicTrackDownloadDetails` type and from the `musicTrackDownloadDetails`
   selection in `src/api/music-reports.ts`.
2. Remove `isrcs: []` from the `music-track.job.spec.ts` fixture.
3. `bin/cli music npx --no -- tsc --noEmit -p tsconfig.build.json` and the test run. A type error
   means something read the field; report it.

## Contract obligations

Consumes `MusicTrackDownloadDetails` as `../spec.md` leaves it. No error condition is added or
changed.

## Tests

No test is owed: the type check fails loudly on a read of the removed field, and the match never
read it. The existing `music-track.job.spec.ts` keeps running unchanged apart from its fixture.

## Done when

```bash
bin/cli music npm test
bin/cli music npx --no -- tsc --noEmit -p tsconfig.build.json
bin/comments music
grep -rni isrc services/music/src
```

The `grep` finds nothing.
