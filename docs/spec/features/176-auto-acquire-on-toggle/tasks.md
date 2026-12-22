---
title: Search Soon After Turning On Automatic Download — Tasks
last_updated: 2026-12-22
status: Done
---

# TASKS: Search Soon After Turning On Automatic Download (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | Owned by the `api` subagent. |
| `[docs]` | Documentation only. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

Starts only once `073` T014 and `035` T022 are done: it uses `Episode.lastAutoSearchAt`,
`waitForIndexer` and `SchedulerService.isActive`.

### Group 1 — the pieces

- [x] **T001** `[api] [P]` Write `src/auto-acquire/auto-acquire-queue.service.ts`, its leaf module and
      its spec. See `api/plan.md` step 1.
      *Done when:* the spec shows the id `movie-<n>` / `show-<n>`, the 5-minute delay, both remove
      options, and no BullMQ `Worker` before `setHandler`.
- [x] **T002** `[api] [P]` Write `src/scheduler/tasks/serial-queue.ts` with its spec, and split both
      acquisition tasks into `run()` plus `runForMovie(id)` / `runForShow(id)`. Steps 3 and 4.
      *Done when:* the specs show no overlap between a sweep and a single-title run, that a failure
      does not block the next one, and that the single-title run keeps the window, the floor and the
      limit of 20. The existing sweep tests still pass.

### Group 2 — wiring

- [x] **T003** `[api]` Schedule and cancel from `setAutoAcquireFor` in `movies.service.ts` and
      `shows.service.ts`, importing the leaf module. Step 2. → T001
      *Done when:* the specs show: off to on schedules, on to on does not, off cancels only with no
      other opted-in owner, and a queue that never settles still returns the saved value.
- [x] **T004** `[api]` Write `src/scheduler/auto-acquire.driver.ts` with its spec and register it.
      Step 5. → T001, T002
      *Done when:* the spec passes with every case the plan lists, no `ScheduledTaskRun` is written,
      and typecheck, `bin/npm api test` and `bin/comments api` pass with T003 in; `schema.gql` has
      no diff from this feature.

T003 and T004 touch different files, but both are `api`: run them in order.

### Group 3 — verification and docs

- [x] **T005** `[docs]` Update `services/api/CLAUDE.md` (the new queue, the driver, the serial queue),
      the root `CLAUDE.md` (Find release) and `history.md`. → T003, T004
      *Done when:* each names the five-minute search, and the queue is listed as `api`-internal.
- [x] **T006** `[docs]` Walk AC-1 to AC-8, set `status: Implemented` on `spec.md`, `plan.md` and
      `api/plan.md`, `Done` here, and refresh `pending-acs.md`. → T005
      *Done when:* each criterion is ticked with what was observed or carries a named blocker.
      AC-2, AC-3 and AC-5 download nothing; the rest only with the owner's go-ahead.

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1, AC-3, AC-4, AC-5 | T002, T003, T004 | T006 |
| AC-2 | T001, T003 | T006 |
| AC-6 | T001, T004 | T006 |
| AC-7, AC-8 | T004 | T006 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
