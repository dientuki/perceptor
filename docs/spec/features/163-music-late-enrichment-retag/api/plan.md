---
title: Music Late Enrichment Retag — api slice
service: api
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Music Late Enrichment Retag — `api` (`api/plan.md`)

## Scope

`api` adds one column on `MusicAlbum`, writes it when a music track's tags are built while the
album has no MusicBrainz release, promotes it to `154`'s owed retag once the album has a release,
and clears it when any full retag runs. It adds no GraphQL surface. `worker` and `music` are not
touched: the `music-file` and `music-retag` jobs stay exactly as they are. The constitution
amendment (Article XII, fourth exception) is a `[docs]` step done before this slice.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/prisma/schema.prisma` | Modified | `MusicAlbum.filedWithoutIdentityAt DateTime?` with a `// Spec 163, REQ-1` locator |
| `services/api/prisma/migrations/<ts>_music_late_enrichment_retag/migration.sql` | New | Adds the nullable column |
| `services/api/src/music-acquisition/music-filing.service.ts` | Modified | `details()` marks the album before building the tags (REQ-1) |
| `services/api/src/music-acquisition/music-owed-retag.service.ts` | Modified | The sweep promotes marked albums that now hold a release, then starts owed retags as today (REQ-2, REQ-3, REQ-5, REQ-7) |
| `services/api/src/music-acquisition/music-retag.service.ts` | Modified | `createItems()` clears the mark beside the existing `retagOwedAt` clear (REQ-4) |
| `services/api/src/music-acquisition/testing/music-prisma.fake.ts` | Modified | The fake knows the new column and the guarded writes the tests need |
| `services/api/src/music-acquisition/music-filing.service.spec.ts` | Modified | REQ-1 tests |
| `services/api/src/music-acquisition/music-owed-retag.service.spec.ts` | Modified | REQ-2/3/4/5 tests |
| `services/api/src/music-acquisition/music-retag.service.spec.ts` | Modified | REQ-4 clearing tests |

## Existing code to reuse

- `music-owed-retag.service.ts` — `154`'s one-minute sweep with its `ticking` guard and boot run.
  The promotion is a step inside `sweep()` before the existing `findMany` of owed albums, not a
  second cron. Its `start()` already calls `createRetag` and leaves a busy album owed (REQ-5).
- `music-retag.service.ts` `createRetag()` / `busyReason()` — the idle rules (`144`): a retag is
  refused while a retag or clean runs, while any track is busy and while any download row is
  active, which includes a filing in flight. Do not add a rule.
- `music-retag.service.ts` `createItems()` — already clears `retagOwedAt`/`retagOwedById` for a
  non-cover retag (`// Spec 154, REQ-6`); the mark is cleared in the same `updateMany`, with the
  condition below.
- `music-filing.service.ts` `details()` — reads the album with `findUniqueOrThrow`, then calls
  `buildMusicFileTags(prisma, track, album, …)` (`music-file-tags.ts`), which writes
  `releaseMbid: album.editionMbid`. That `editionMbid` is the identity the mark is about.
- `UserMusicAlbum` (`createdAt`, `userId`) — owners of an album; the earliest one by
  `createdAt`, then `userId`, is the retag's `requestedById` (REQ-3).
- `MusicRetagService` logging style — `this.logger.log` with the album id, as `157`'s
  `MusicFilingHoldService` logs a deadline release.

## Steps

1. **Migration.** Add `filedWithoutIdentityAt DateTime?` to `MusicAlbum` next to
   `retagOwedAt`/`retagOwedById`, with `// Spec 163, REQ-1`. Create the migration through
   `bin/cli api npx prisma migrate dev --name music_late_enrichment_retag --create-only`, check
   the SQL is a single nullable `ADD COLUMN`, apply it. No backfill (REQ-6).
2. **Mark at tag time (REQ-1).** In `details()`, after the album read and before
   `buildMusicFileTags`:
   - if `album.editionMbid === null`, run
     `musicAlbum.updateMany({ where: { id: album.id, editionMbid: null }, data: { filedWithoutIdentityAt: new Date() } })`;
   - if that matched no row, the release appeared meanwhile: re-read the album and build the tags
     from the fresh row;
   - an album that holds its release is not written at all.
   Keep it after the existing `awaitingFiling` and `hasOpenClean` checks, so a refused filing
   marks nothing.
3. **Promote (REQ-2, REQ-3, REQ-7).** In `MusicOwedRetagService.sweep()`, before the owed
   `findMany`: find albums with `filedWithoutIdentityAt` not null and `editionMbid` not null
   (select `id`, `retagOwedAt`). For each:
   - find the earliest owner (`userMusicAlbum.findFirst`, `orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }]`).
     None: skip, leave the mark, log nothing as an error (REQ-3, AC-7);
   - album not yet owed: one `updateMany` guarded on `{ id, filedWithoutIdentityAt: { not: null }, editionMbid: { not: null }, retagOwedAt: null }`
     setting `retagOwedAt: now`, `retagOwedById: owner`, `filedWithoutIdentityAt: null`;
   - album already owed (`154`): one `updateMany` that only clears the mark. Never write
     `retagOwedAt: null` here;
   - when a write matched a row, `logger.log` the album id and that the retag follows a file filed
     without the album's MusicBrainz identity (REQ-7).
   The existing loop then starts it in the same tick when the album is idle, and keeps it owed
   when busy (REQ-5).
4. **Clear on any full retag (REQ-4).** In `createItems()`, inside the existing `!origin.coverOnly`
   branch, clear `filedWithoutIdentityAt` only for an album whose `editionMbid` is not null. That
   means a second `updateMany` guarded on `editionMbid: { not: null }`, or the existing one made
   conditional; never clear it in a cover-only rework (`153`) or when the album still has no
   release.
5. **Fake and tests.** Extend `testing/music-prisma.fake.ts` for the column and the guarded writes;
   write the tests below.
6. **Gates.** Typecheck, tests, `bin/comments api`.

## Contract obligations

None. The GraphQL contract delta in `../spec.md` is "None"; `schema.gql` must not change. If
`bin/cli api` regenerates `schema.gql` with a difference, stop and report.

## Tests

Owed under Article IX, since every failure here leaves a file with stale tags and no error:

- `music-filing.service.spec.ts`
  - `details()` on an album with no `editionMbid` sets `filedWithoutIdentityAt`;
  - `details()` on an album with an `editionMbid` writes nothing;
  - when the guarded write matches nothing (release arrived between read and write), the tags it
    returns carry the release;
  - a refused `details()` (open clean, not awaiting filing) marks nothing.
- `music-owed-retag.service.spec.ts`
  - marked album with a release and an owner → `retagOwedAt`, `retagOwedById` set to the earliest
    owner and mark cleared in one write, then a retag created when idle;
  - marked album with no release → untouched, no retag (AC-2);
  - marked album with no owner → untouched, no retag, no warning (AC-7);
  - marked album already owed by `154` → mark cleared, `retagOwedAt`/`retagOwedById` unchanged;
  - marked album busy → owed and not started; started on a later tick once idle (AC-6);
  - a release written outside enrichment (simulated dedup fold: just `editionMbid` set on the row)
    is promoted the same way (AC-3).
- `music-retag.service.spec.ts`
  - a full retag of an album with a release clears the mark;
  - a cover-only retag does not;
  - a full retag of an album with no release does not.

Not owed: the migration (a nullable column, checked by `prisma migrate status`), and the log line
wording.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
bin/cli api npx prisma migrate status
```

All pass, `services/api/src/schema.gql` is unchanged, and the tests listed above exist and pass.
