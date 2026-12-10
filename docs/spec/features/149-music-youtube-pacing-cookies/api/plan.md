---
title: YouTube pacing, automatic block retry and age-only cookies — api slice
service: api
last_updated: 2026-12-09
status: Implemented
---

# PLAN: YouTube pacing, automatic block retry and age-only cookies — `api` (`api/plan.md`)

## Scope

`api` owns the automatic wait after a YouTube block (spec REQ-4, REQ-5, REQ-6, NFR-1) and the
meaning of the block key (REQ-3). It decides when held tracks run again, keeps them `QUEUED` while
they wait, and falls back to today's `PAUSED` hold after the third wait.

It does **not** pace requests, choose when to send cookies, or classify failures. Those are
`music`'s (`../music/plan.md`). It adds no GraphQL field, no Prisma column and no `web` copy.

Writes are confined to `services/api/`.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/music-youtube-hold.ts` | New | Pure: `WAITS_SECONDS = [60, 120, 240]`, `nextHold(state, now)` → `{ until, count }` or `exhausted`, `isActive(state, now)` |
| `src/queue/music-youtube-hold.service.ts` | New | Reads and writes the Redis key `music:youtube:hold` (`{ until, count }` JSON, no TTL: expiry would forget the consecutive count), `record(now)`, `reset()`, `active(now)` |
| `src/queue/music-queue.service.ts` | Modified | `enqueue` returns `true` without adding a job while `active()`; new `hasJob(id)` used by the sweep |
| `src/queue/queue.module.ts` | Modified | Provides and exports `MusicYoutubeHoldService` |
| `src/music-acquisition/music-hold-release.service.ts` | New | `@Cron(EVERY_MINUTE)` `sweep(now)` plus an in-process timer armed by `arm(until)`. When no wait is active, enqueues every live `QUEUED` YouTube row that `hasJob` says is missing |
| `src/music-acquisition/music-reports.service.ts` | Modified | `blocked()`: no `_with_cookies` rewrite; a wait or the fallback; `matched()`/`downloaded()` reset the count |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `releaseHold()` also resets the count |
| `src/music-acquisition/music-acquisition.module.ts` | Modified | Registers `MusicHoldReleaseService` |

## Existing code to reuse

- `music-reports.service.ts`'s `blocked()`: the collection of `held` rows (`WAITING_STATUSES`,
  `YOUTUBE_ROW`, the reporter when in flight), the withdraw loop, the per-track recompute and the
  `repeat` / `download_gone` answer all stay. Only the `data` written and the hold bookkeeping
  change.
- `music-acquisition.service.ts`'s `releaseHold()` and `HOLD_KEYS`: still the manual release from
  `PAUSED`, unchanged apart from the reset.
- `YOUTUBE_ROW`, `WAITING_STATUSES`, `NOT_MATCHED_ONLY` (`music-reports.service.ts` /
  `music-acquisition.service.ts`): the sweep's `where` is built from these. Do not write a new
  definition of "a YouTube row that may run".
- `MusicQueueService.enqueue`: still the only way a `music-track` job is added. The sweep calls it
  and does not touch BullMQ directly.
- `TitleStatusService.recomputeMusicTrack`: called exactly where `blocked()` calls it today.
- `@Cron(CronExpression.EVERY_MINUTE)` with an in-flight guard: copy `MusicTorrentService.tick`'s
  `ticking` flag pattern. Do **not** add the sweep to that tick, which is torrent-only and
  already long.
- `RedisService` (`src/redis/`): the hold key's get/set. Use its existing methods; no new client.
- `testing/music-prisma.fake.ts` and `testing/music-harness.ts`: the fakes the new tests run over.

## Steps

1. **`music-youtube-hold.ts` (pure).** `nextHold(count, now)`:
   - counts 0, 1 and 2 → `{ until: now + WAITS_SECONDS[count] s, count: count + 1 }`;
   - count 3 → `exhausted`.

   `isActive({ until }, now)` is `until > now`.
2. **`MusicYoutubeHoldService`.** It stores `{ until, count }` under `music:youtube:hold`:
   - `record(now)` reads the state, applies `nextHold`, writes the result and returns it;
   - `reset()` deletes the key;
   - `active(now)` reads it and applies `isActive`.

   A Redis read failure counts as **not active**, and is logged. Gating on an unreadable Redis would
   park every acquisition with no error, and BullMQ itself is down in that case anyway.
3. **Gate in `MusicQueueService.enqueue`.** When `hold.active(now)`, return `true` and add nothing.
   The row is already `QUEUED`, and the sweep picks it up. Add `hasJob(id)`
   (`queue.getJob(musicTrackJobId(id)) != null`).
4. **`MusicReportsService.blocked()`.**
   - Drop the `YOUTUBE_BLOCKED` → `_WITH_COOKIES` rewrite: store `errorKey.slice(0, 100)` as sent
     (REQ-3).
   - Call `hold.record(now)`.
   - **Not exhausted:** write `status: 'QUEUED', errorKey: null, progress: 0` on the held rows, and
     `errorKey: null` on their sources, in the same transaction shape as today. Then call
     `release.arm(until)`.
   - **Exhausted:** write today's `PAUSED` + key, byte for byte, and `hold.reset()`.
   - `repeat` detection (a second report for an already-held row) must recognise both shapes: a
     `PAUSED` row with the key, and a `QUEUED` row while a wait is active. It must answer `true` and
     must **not** call `record` again, or one block counts twice.
5. **Count reset on success.** In `matched()` and `downloaded()`, after the write succeeds, call
   `hold.reset()` only when the stored count is non-zero (avoid a Redis write per track).
6. **`releaseHold()`** calls `hold.reset()` only when it found `PAUSED` hold rows (REQ-6). Every
   acquisition trigger calls it, so an unconditional reset would end a running wait (REQ-5, AC-10).
7. **`MusicHoldReleaseService`.**
   - `arm(until)` replaces any pending timer with one firing at `until` that runs `sweep`.
   - `sweep(now)` returns at once while a wait is active. Otherwise it reads live (`discardedAt:
     null`) `QUEUED` YouTube rows with the existing filters, ordered by `id`, and calls
     `queue.enqueue` for each one that `hasJob` reports missing.
   - `onApplicationBootstrap` runs one sweep, which covers an `api` restart after `until`.
8. Run `bin/comments api` and a typecheck.

## Contract obligations

`api` exposes nothing new. From `../spec.md` § GraphQL Contract Delta:

- `musicServiceBlocked(id, errorKey)` stores the key **as sent**, both
  `error.music.youtube_blocked` and `error.music.youtube_blocked_with_cookies`. It keeps answering
  `true` for an in-flight reporter or a repeat of the same hold, and `error.music.download_gone`
  otherwise.
- `musicTrackDownloadFailed` keeps rewriting `error.music.age_restricted` →
  `error.music.age_restricted_with_cookies` when cookies are configured (spec `139` REQ-7,
  unchanged).
- `musicTrackDownloadDetails.youtubeCookies` is unchanged and delivered on every job.
- During a wait, held rows and their `MediaSource` carry no `errorKey`. `web` reads them as ordinary
  `QUEUED`.

The delta is read-only. If it is wrong, stop and report.

## Tests

Owed under Article IX, because every failure below is silent:

- `src/queue/music-youtube-hold.spec.ts`: the wait sequence 60/120/240 then `exhausted`. An expired
  `until` is not active. Fault-inject: an off-by-one on the index must fail.
- `src/queue/music-queue.service.spec.ts` (new or extended): `enqueue` adds no job while a wait is
  active, and adds one once `until` has passed (fake clock). A Redis read error enqueues normally.
- `src/music-acquisition/music-reports.service.spec.ts` (extend):
  - a first block leaves every held row `QUEUED` with `errorKey: null` and its source with no key;
  - the fourth consecutive block writes `PAUSED` + `error.music.youtube_blocked` and clears the
    count;
  - with cookies configured, `youtube_blocked` is stored unchanged (REQ-3, AC-5), and
    `youtube_blocked_with_cookies` is stored as sent;
  - a repeat report for the same hold does not advance the count;
  - two blocks, a `downloaded`, then a block → the next wait is 60 s (AC-8).
- `src/music-acquisition/music-hold-release.service.spec.ts`:
  - a sweep during a wait enqueues nothing;
  - after `until` it enqueues each `QUEUED` YouTube row without a job, and skips a row that has
    one;
  - a `QUEUED` row with **no hold state at all** (Redis flushed) is still enqueued — the silent
    stall this feature can create;
  - a matched `matchOnly` row and a discarded row are not enqueued.
- `src/music-acquisition/music-acquisition.service.spec.ts` (extend): `releaseHold` resets the count.

The timer in `arm` is not owed a test of its own: the cron sweep is the guarantee, and the timer only
makes it earlier.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
git status --short services/api/prisma   # empty
git diff services/api/src/schema.gql      # empty
```
