---
title: Search Soon After Turning On Automatic Download — api slice
service: api
last_updated: 2026-12-22
status: Implemented
---

# PLAN: Search Soon After Turning On Automatic Download — `api` (`api/plan.md`)

## Scope

The whole feature. Read `../spec.md` and `../plan.md` first. `web` changes nothing. Music's own
switch (`MusicNewReleasesService.setAutoAcquire`) is out of scope.

Stop and report if `Episode.lastAutoSearchAt`, `waitForIndexer` or `SchedulerService.isActive` do
not exist yet: they come from `073` 0.2.0 and `035` 0.2.0.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/auto-acquire/auto-acquire-queue.service.ts` | New | Delayed job: `schedule`, `cancel`, `setHandler` |
| `src/auto-acquire/auto-acquire-queue.module.ts` | New | Leaf module, imports nothing |
| `src/scheduler/auto-acquire.driver.ts` | New | Consumes the job and runs the search |
| `src/scheduler/tasks/serial-queue.ts` | New | Runs functions one after another |
| `src/scheduler/tasks/acquire-movies.task.ts` | Modified | `runForMovie(id)`, serial queue |
| `src/scheduler/tasks/acquire-episodes.task.ts` | Modified | `runForShow(id)`, serial queue |
| `src/movies/movies.service.ts`, `src/shows/shows.service.ts` | Modified | `setAutoAcquireFor` schedules or cancels |
| `src/movies/movies.module.ts`, `src/shows/shows.module.ts`, `src/scheduler/scheduler.module.ts` | Modified | Import the leaf module |
| Specs, see Tests | New / Modified | |

## Existing code to reuse

- `src/subtitle-search/subtitle-search-queue.service.ts` and its module: the shape of an
  `api`-internal queue. One difference is required, see step 1.
- `SchedulerService.isActive(id)` for REQ-6, `waitForIndexer` for NFR-1.
- The tasks' existing `run()` body. Do not write a second search or attach path.

## Steps

1. `AutoAcquireQueueService`, queue `auto-acquire`. `schedule(kind, id)` adds with
   `jobId: '<kind>-<id>'` (BullMQ refuses `:` in an id), a `delay` of 5 minutes, `attempts: 1`,
   `removeOnComplete` and `removeOnFail` true. `cancel(kind, id)` removes that id and ignores a job
   that is absent or already running. `setHandler` creates the `Worker` (concurrency 1).
2. `setAutoAcquireFor` writes with `updateMany` filtered on `autoAcquire: !value`. A count of 0 means
   nothing changed: do nothing more (REQ-2). Turned on: schedule. Turned off: cancel only if no other
   owner has it on (REQ-3). Neither call is awaited; a rejection is logged (NFR-4).
3. `SerialQueue.run(fn)` starts `fn` after the previous one settled, whether it failed or not, and
   returns its result. One instance per task.
4. Split each task's `run()` into a private `sweep(titleId?)` called inside the serial queue. `run()`
   passes nothing; `runForMovie` / `runForShow` pass the id, which only narrows the `where`. Every
   read stays inside `sweep`.
5. `AutoAcquireDriver.onApplicationBootstrap` registers the handler. The handler: stop unless
   `isActive` for the matching task; `waitForIndexer`, and if it gives up, log and drop; check
   `isActive` again; run the title; log the kind, the id and how many sources were attached, or the
   error. It never throws and never calls `runTask` (NFR-3).

The "still on" check of REQ-2 needs no code in the driver: the sweep's `where` already requires an
owner with the switch on, and a removed title matches nothing.

## Contract obligations

None: no SDL, no error key. `schema.gql` has no diff.

## Tests

- `src/scheduler/auto-acquire.driver.spec.ts` — defends against a search that silently never happens
  or breaks the nightly one: a disabled task or media type runs nothing; an unreachable indexer drops
  it; a search that throws is logged and swallowed; no `ScheduledTaskRun` is ever written.
- `src/auto-acquire/auto-acquire-queue.service.spec.ts` — with BullMQ mocked: the id, the delay and
  both remove options; no `Worker` before `setHandler`.
- `src/scheduler/tasks/serial-queue.spec.ts` — a rejection does not block the next one; no overlap.
- `movies.service.spec.ts` / `shows.service.spec.ts` — off to on schedules; on to on does not; off
  cancels only with no other opted-in owner; a queue that rejects or never settles still returns the
  saved value.
- `acquire-movies.task.spec.ts` / `acquire-episodes.task.spec.ts` — the single-title run touches only
  that title and still honours the window, the floor and the limit of 20.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```
