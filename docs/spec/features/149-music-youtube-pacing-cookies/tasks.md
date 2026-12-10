---
title: YouTube pacing, automatic block retry and age-only cookies — Tasks
last_updated: 2026-12-09
status: Done
---

# TASKS: YouTube pacing, automatic block retry and age-only cookies (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[music]` | The subagent that owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

The GraphQL delta in `spec.md` is frozen (no SDL change, only the meaning of
`musicServiceBlocked`'s key). So the `api` and `music` groups do not read each other's code and run
in parallel. Within `api`, T002 and T003 both build on T001's hold service.

## Tasks

### Group 1 — `api`: the automatic wait (REQ-3, REQ-4, REQ-5, REQ-6, NFR-1)

- [x] **T001** `[api] [P]` Add the hold state and the enqueue gate in `src/queue/`:
      - `music-youtube-hold.ts`: pure; `WAITS_SECONDS = [60, 120, 240]`, `nextHold`, `isActive`;
      - `music-youtube-hold.service.ts`: Redis key `music:youtube:hold` with `{ until, count }`,
        `record`, `reset`, `active`; a Redis read failure counts as not active and is logged;
      - `MusicQueueService.enqueue` adds no job while a wait is active; add `hasJob(id)`;
      - provide and export the service from `queue.module.ts`.

      Tests: `music-youtube-hold.spec.ts` (60/120/240 then `exhausted`, expired `until` inactive,
      fault-injected off-by-one) and `music-queue.service.spec.ts` (no job while active, a job once
      `until` passed, a Redis error enqueues normally). See `api/plan.md` steps 1–3.
      *Done when:* `bin/npm api test -- queue` is green, with the new cases listed, and
      `bin/cli api npx --no tsc --noEmit` reports 0 errors.
- [x] **T002** `[api]` Rework the block report and the count resets → T001
      - `MusicReportsService.blocked()`:
        - store the key as sent (drop the `youtube_blocked` → `_with_cookies` rewrite);
        - `hold.record(now)`;
        - while not exhausted: `QUEUED` + `errorKey: null` on the held rows and their sources;
        - when exhausted: today's `PAUSED` write, then `reset()`;
        - a repeat report for the same hold, `PAUSED` or `QUEUED`-during-wait, answers `true`
          without advancing the count.
      - `matched()`/`downloaded()` reset a non-zero count.
      - `MusicAcquisitionService.releaseHold()` resets it.

      Extend `music-reports.service.spec.ts` (first block → `QUEUED` with no key; fourth → `PAUSED`
      + key; `youtube_blocked` stored unchanged with cookies configured; `_with_cookies` stored as
      sent; a repeat does not count; two blocks + `downloaded` + a block → 60 s) and
      `music-acquisition.service.spec.ts` (`releaseHold` resets). See `api/plan.md` steps 4–6.
      *Done when:* `bin/npm api test -- music-acquisition` is green with those cases, and each one
      fails when its rule is removed (fault injection, Article IX).
- [x] **T003** `[api]` Add `src/music-acquisition/music-hold-release.service.ts` → T001
      - `@Cron(EVERY_MINUTE)` `sweep`, with the `ticking`-flag guard copied from
        `MusicTorrentService.tick`;
      - `arm(until)` sets a timer, and `onApplicationBootstrap` runs one sweep;
      - outside a wait, it enqueues every live `QUEUED` YouTube row with no BullMQ job, using the
        existing `YOUTUBE_ROW`/`NOT_MATCHED_ONLY` filters;
      - register it in `music-acquisition.module.ts`;
      - `blocked()` calls `arm(until)`. If T002 already landed, wire it here; otherwise T002 wires
        it.

      Tests in `music-hold-release.service.spec.ts`: nothing during a wait; after `until`, each
      job-less row and not a row that has a job; a `QUEUED` row with no hold state at all is still
      enqueued; matched `matchOnly` and discarded rows are skipped. See `api/plan.md` step 7.
      *Done when:* `bin/npm api test` is green in full, `bin/comments api` passes, and
      `git status --short services/api/prisma` and `git diff services/api/src/schema.gql` are both
      empty.

### Group 2 — `music`: pacing and age-only cookies (REQ-1, REQ-2, REQ-3, REQ-7, NFR-2)

These run in parallel with Group 1. They consume only the frozen contract.

- [x] **T004** `[music] [P]` Set `YOUTUBE_REQUEST_GAP_MS = 5_000` in `src/pacing.ts`, keeping the
      `Spec 126, NFR-1` locator and adding `Spec 149, REQ-7`. Update a gap expectation in any
      existing spec that asserts 3 s.
      *Done when:* `grep -n "YOUTUBE_REQUEST_GAP_MS" services/music/src/pacing.ts` shows `5_000`
      and `bin/npm music test` is green.
- [x] **T005** `[music] [P]` Rework the yt-dlp step in `src/jobs/music-track.job.ts`:
      - the first run is anonymous (`cookiesPath: null`, through `deps.pacer.run`);
      - on `age_restricted` with non-blank `details.youtubeCookies`, run once more inside
        `withCookiesFile`, paced, with a `checkpoint()` before the retry;
      - a block on that retry reports `ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES`, new in
        `src/i18n/error-keys.ts`;
      - search is untouched.

      Extend `music-track.job.spec.ts` with the seven cases in `music/plan.md` § Tests:
      - no `--cookies` and no file on a normal download, fault-injected;
      - age + cookies → two runs, then downloaded, then the file is gone;
      - age without cookies → one run;
      - age twice → `age_restricted`;
      - blocked with cookies → no retry, plain key;
      - age then blocked → `_with_cookies`;
      - generic failure → no retry.

      *Done when:* `bin/npm music test` is green with those cases,
      `bin/cli music npx --no tsc --noEmit` reports 0 errors, and `bin/comments music` passes.

### Group 3 — verification and docs

- [x] **T006** `[docs]` Live pass over AC-1 to AC-11 on the dev stack with `music_enabled` on,
      following `plan.md` § Verification. Use a throwaway album, because dev files into the
      production library. Record what was seen per AC, and the hold key's contents during AC-6,
      AC-7 and AC-9. → T003, T004, T005
      *Done when:* each AC has an observed result written under `plan.md` § Verification, or is
      named in `## Blocked` with what prevented it (for example, no way to force a YouTube block on
      demand).
- [x] **T007** `[docs]` Update the docs → T003, T005
      - Root `CLAUDE.md`, Download row: since `149`, `music` sends cookies only on an
        age-restricted retry, a block waits 1/2/4 minutes with the tracks `QUEUED` before
        falling back to `PAUSED`, and there are 5 s between requests. Add `149` to the row's spec
        list.
      - `services/api/CLAUDE.md` `music-acquisition/`: the hold service, the gate in
        `MusicQueueService.enqueue`, the sweep, and `blocked()` no longer rewriting the key.
      - `services/music/CLAUDE.md`: the gap and the cookie retry.
      - `docs/spec/graphql-contract.md`: a `149` section with the key-meaning table from
        `spec.md` § GraphQL Contract Delta.

      *Done when:* `grep -n "149" CLAUDE.md services/api/CLAUDE.md services/music/CLAUDE.md
      docs/spec/graphql-contract.md` finds each file, and `bin/comments` passes.
- [x] **T008** `[docs]` Walk the acceptance criteria in `spec.md` against T006's results. Tick
      every AC that was observed, leave unticked the ones T006 could not reach, with the blocker
      named. Set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `music/plan.md`,
      and `status: Done` here. Then run `/pending-acs`. → T006, T007
      *Done when:* `grep -n "^status" docs/spec/features/149-*/{spec,plan,tasks}.md
      docs/spec/features/149-*/*/plan.md` shows `Implemented` / `Done`, and `bin/pending-acs
      --check` exits 0.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T006 | docs | AC-1, AC-2, AC-4 and AC-5 need YouTube cookies stored | The user uploads a `cookies.txt` in Settings → Música |
