---
title: Encode Safety — api slice
service: api
last_updated: 2026-12-22
status: Approved
---

# PLAN: Encode Safety — `api` (`api/plan.md`)

## Scope

Store the per-title mark, expose it, let an owner change it, and fold it into the two existing
`compressionEnabled` fields (REQ-11 to REQ-15). `api` does **not** check files and needs nothing for
`error.encode.output_invalid`: `encodeFailed` stores any key the worker sends, and `stageOf` already
reads a job's error as `ENCODE`, which is retryable. Keeping the source after a failure (REQ-6, REQ-8)
is also today's behaviour of `encodeFailed` and `cleanupDecision`; do not touch either.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + migration | Modified / New | `skipEncode Boolean @default(false)` on `Movie` and `Show` |
| `src/movies/entities/movies.entity.ts` | Modified | `skipEncode` field |
| `src/shows/entities/show.entity.ts` | Modified | `skipEncode` field |
| `src/movies/movies.service.ts`, `movies.resolver.ts` | Modified | `setSkipEncode`, `setMovieSkipEncode` |
| `src/shows/shows.service.ts`, `shows.resolver.ts` | Modified | `setSkipEncode`, `setShowSkipEncode` |
| `src/process-jobs/process-jobs.service.ts` | Modified | combined `compressionEnabled` |
| `src/downloads/downloads.service.ts` | Modified | combined `compressionEnabled` |
| `src/schema.gql` | Generated | never edited by hand (Article IV) |

## Existing code to reuse

- `setMovieGrainMode` / `setShowGrainMode` and both `setGrainMode` methods: same guard order
  (`assertEnabled`, then ownership), same return shape, and the same asymmetry (the film checks
  ownership in the service, the series in the resolver).
- `getEncodeJobDetails`: already loads `movie` and `episode.season.show`, so no new query.
- `projectTarget` and `targetInclude` in `downloads.service.ts`: already load the title for film,
  episode and season sources.

## Steps

1. Add the two columns and generate the migration with `bin/npm api run prisma:migrate`.
2. Add the entity fields.
3. Add the two service methods and the two mutations.
4. In `getEncodeJobDetails`, `compressionEnabled` is true only when the setting is on (`032` REQ-7: a
   missing row still means on) and the film, or the episode's series, is not marked.
5. Add `skipEncode` to `OwnedTitle` and `Target`, fill it in all three branches of `projectTarget`
   (`false` in the fallback), and combine it once inside `toDownload`. Its seven callers do not change.
   Music rows are built elsewhere and stay as they are.
6. Check that `schema.gql` regenerated with only the frozen delta.

## Contract obligations

Exactly the SDL and errors in `../spec.md`. `skipEncode` is non-null on both types.

## Tests

- `src/process-jobs/process-jobs.service.spec.ts`: the setting and the mark in their four combinations,
  for a film and for an episode through its series. A mark that is ignored encodes a title the user
  asked to keep, irreversibly and with no error.
- `src/downloads/downloads.service.spec.ts`: the combined value for a film, an episode and a season
  source, and a marked title next to an unmarked one in the same list.
- `src/movies/movies.resolver.spec.ts` and the shows equivalent: a caller who does not own the title is
  refused and nothing is written.

The plain column update itself is owed no test: it fails loudly.

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api test
bin/comments api
```
