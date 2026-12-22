---
title: Search Soon After Turning On Automatic Download — Implementation Plan
spec_version: 0.1.1
last_updated: 2026-12-22
status: Implemented
---

# PLAN: Search Soon After Turning On Automatic Download (`plan.md`)

## Approach

Turning the switch on adds a delayed BullMQ job to a new queue that only `api` produces and
consumes, the pattern `subtitle-search` already uses
(`services/api/src/subtitle-search/subtitle-search-queue.service.ts`). Redis keeps its data in a
volume, so the wait survives a restart. An in-memory timer would not, and a database column would
need its own polling.

The job id is the title (`movie-36`, `show-36`), which gives "at most one pending search" for free:
BullMQ ignores an add whose id already exists. Turning the switch off removes the job when no other
owner has it on.

The search is the sweep itself limited to one title: `AcquireMoviesTask` and `AcquireEpisodesTask`
gain a method that runs the same code with an id filter. Window, quality floor, ranking, order,
grace and limit are therefore the same by construction (REQ-4, REQ-5).

Each task gets a small in-process queue, so a sweep and a single-title search of the same type wait
for each other. The scheduler's own guard cannot be used: it **skips** the second one, and a
five-minute search would cancel that night's sweep.

## Order of Work

| Step | Service | Why |
| :-- | :-- | :-- |
| 0 | — | `073` 0.2.0 (order, `lastAutoSearchAt`) and `035` 0.2.0 (`waitForIndexer`, `isActive`) must be in |
| 1 | `api` | The whole feature |
| 2 | docs | `services/api/CLAUDE.md`, root `CLAUDE.md` |

Nothing runs in parallel.

## Contract Freeze

No SDL change. `setMovieAutoAcquire` and `setShowAutoAcquire` still return the saved Boolean and
never fail because of the search (NFR-4). `worker` and `music` do not learn about the new queue, so
their copies of `queue/types.ts` stay as they are.

## Migrations

**None.**

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The consumer starts before its handler is registered | An overdue job is taken and dropped at boot, no search | The BullMQ `Worker` is created when the handler is set, not in `onModuleInit` |
| A finished job stays in Redis | Its id blocks every later search of that title | `removeOnComplete` and `removeOnFail`; test |
| Redis is down when the switch is saved | `queue.add` never settles and the switch hangs | The call is not awaited; errors are logged |
| The search is recorded as a task run | `035` believes the nightly sweep happened | Never goes through `runTask`; test |
| The search overlaps a sweep | One title downloaded twice, or the sweep skipped | The per-task queue; state is read inside it |
| Power is cut within a minute of the click | Redis may lose the pending search | Accepted: the nightly sweep covers it |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

Manual pass: AC-2, AC-3 and AC-5 download nothing and can be watched in the `api` log. AC-1, AC-4,
AC-6 and AC-8 are real acquisitions in a stack that shares the production library, so they are the
owner's call. AC-7: stop `indexer` after the wait has started and read the log.
