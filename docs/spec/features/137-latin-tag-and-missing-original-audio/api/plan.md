---
title: Latin-tagged Spanish tracks and encoding without the original audio — api slice
service: api
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Latin-tagged Spanish tracks and encoding without the original audio — `api` (`api/plan.md`)

## Scope

`api` stores each owner's "allow encoding without the original audio" switch per title, exposes the
caller's own value and its setters, and resolves the effective value (an OR over current owners)
onto `EncodeJobDetails`.

`api` does **not** know about `lat`, `LAS` or any track tag. That half (REQ-1 to REQ-4) is entirely
the worker's, and `allowedAudioLanguagesIso3` is not widened. `api` does not throw or render
`no_allowed_audio`: the worker raises it and `web` translates it. `api` just stores
`ProcessJob.errorMessage`/key as for any other `encodeFailed`.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/prisma/schema.prisma` | Modified | `UserMovie.allowMissingOriginalAudio`, `UserShow.allowMissingOriginalAudio`, `Boolean @default(false)` |
| `services/api/prisma/migrations/<ts>_user_title_allow_missing_original_audio/` | New | the two `ALTER TABLE … ADD COLUMN … NOT NULL DEFAULT false` |
| `services/api/src/movies/movies.service.ts` | Modified | `findAllowMissingOriginalAudioFor`, `setAllowMissingOriginalAudioFor` |
| `services/api/src/movies/movies.resolver.ts` | Modified | `@ResolveField allowMissingOriginalAudio`, `setMovieAllowMissingOriginalAudio` |
| `services/api/src/movies/entities/movies.entity.ts` | Modified | the field |
| `services/api/src/shows/shows.service.ts` | Modified | the twin pair |
| `services/api/src/shows/shows.resolver.ts` | Modified | the twin field and mutation, ownership gate in the resolver |
| `services/api/src/shows/entities/show.entity.ts` | Modified | the field |
| `services/api/src/process-jobs/process-jobs.service.ts` | Modified | OR the column in `mergeMovieAllowedLanguages`/`mergeShowAllowedLanguages`, return it, put it on both arms |
| `services/api/src/process-jobs/entities/encode-job-details.entity.ts` | Modified | `allowMissingOriginalAudio: Boolean!` with the spec's description |

## Existing code to reuse

- `movies.service.ts`'s `findAudioMandatoryFor`/`setAudioMandatoryFor`, and the `shows.service.ts`
  twins: copy their shape exactly. `update` (never `upsert`) on the full primary key, after the
  resolver's ownership check.
- `movies.resolver.ts`'s `audioMandatory` field resolver and `setMovieAudioMandatory` (lines ~55,
  ~196): the same guards, in the same order (user principal, `assertEnabled('movie')`,
  `findOneFromDb` → `error.movie.not_found`).
- `shows.resolver.ts`'s `setShowAudioMandatory` (~142): the ownership gate in the resolver,
  `error.show.not_available`. Keep the film/series asymmetry; do not unify it.
- `process-jobs.service.ts`'s `mergeMovieAllowedLanguages`/`mergeShowAllowedLanguages` (~249/~279)
  already read every owner row through `userMovie.findMany`/`userShow.findMany`. Add the column to
  that `select`. No new query.
- `110`'s `audioVariantDetection` is the precedent for a boolean computed over the owner rows inside
  the merge and returned beside the language lists.

## Steps

1. Schema and migration: the two columns, then `bin/npm api run prisma:migrate` named
   `user_title_allow_missing_original_audio`.
2. Service pair on `MoviesService` and `ShowsService` (`findAllowMissingOriginalAudioFor`,
   `setAllowMissingOriginalAudioFor`).
3. Field resolvers and mutations on both resolvers, plus the entity fields.
4. `process-jobs/`: select the column in both merges, compute `owners.some(o =>
   o.allowMissingOriginalAudio)`, return it, and set `allowMissingOriginalAudio` on the film and
   episode arms of `getEncodeJobDetails` (an episode reads its series' owners, already the case for
   the languages).
5. Boot, check that `src/schema.gql` grew exactly the delta in `../spec.md`, and run the tests.

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta:
- `Movie.allowMissingOriginalAudio: Boolean!` and `Show.allowMissingOriginalAudio: Boolean!` are the
  **caller's own** value, `false` when the row is absent.
- `setMovieAllowMissingOriginalAudio(movieId: Int!, allow: Boolean!): Boolean!` and
  `setShowAllowMissingOriginalAudio(showId: Int!, allow: Boolean!): Boolean!` return the stored value.
- `EncodeJobDetails.allowMissingOriginalAudio: Boolean!` is resolved fresh on every details query,
  never snapshotted.
- Errors: `error.movie.not_found` (unowned film), `error.show.not_available` (unowned series),
  `045`'s `assertEnabled` key for a disabled type. No new `api` key.

## Tests

- `process-jobs/process-jobs.service.spec.ts`. It defends against the effective value being wrong
  with no error anywhere. Cases:
  - two owners, one on → `true`;
  - none on → `false`;
  - an episode whose series has one owner on → `true`.
  Each must fail when the OR becomes AND, or when the column is dropped from the `select` (it then
  reads `undefined` → `false`).
- `movies/movies.resolver.spec.ts`. It defends against a non-owner writing the switch: the setter on
  an unowned film throws `error.movie.not_found` and `update` is never called (AC-8).
- `shows/shows.resolver.spec.ts`. The same for a series, `error.show.not_available`.
- The service read/write pair has no test of its own: it is a single-column update whose ownership
  is tested at the resolver, the same as `audioMandatory`.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
git diff services/api/src/schema.gql
```

The typecheck reports 0 errors, the tests are green, and the migration is applied. The `schema.gql`
diff holds the two fields, the two mutations and the `EncodeJobDetails` field, and nothing else.
