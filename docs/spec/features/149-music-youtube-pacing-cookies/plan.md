---
title: YouTube pacing, automatic block retry and age-only cookies — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-09
status: Implemented
---

# PLAN: YouTube pacing, automatic block retry and age-only cookies (`plan.md`)

## Approach

There are two independent slices, joined by one contract rule (spec REQ-3: `music` names the
`_with_cookies` block variant itself).

**`music`** keeps all three YouTube decisions it already owns:

- The gap constant moves from 3 s to 5 s (`services/music/src/pacing.ts`).
- The download step stops wrapping every yt-dlp run in `withCookiesFile`. It runs anonymously
  first. Only when `classifyFailure` says `age_restricted` and `details.youtubeCookies` is non-empty
  does it run once more, inside the existing `withCookiesFile` (reused unchanged), through the same
  `deps.pacer`.
- A blocked retry reports `error.music.youtube_blocked_with_cookies` itself.

Nothing about how `music` reports a block changes otherwise: it still calls `musicServiceBlocked`,
ends the job and takes the next one.

**`api`** turns its existing hold into a timed one. `MusicReportsService.blocked()` keeps its shape
(collect the waiting YouTube rows plus the reporter, withdraw them from BullMQ, recompute). What
changes is what it writes:

- **While waits remain**, it writes `QUEUED` with `errorKey: null` on the rows and their
  `MediaSource`, not `PAUSED` with the key. It also records a wait in a new
  `MusicYoutubeHoldService`: a Redis key with `until` and `count`, waits `[60, 120, 240]` s indexed
  by the count.
- **Once the count is spent**, it runs today's `PAUSED` write, byte for byte, and clears the count.

Two mechanisms make a wait actually hold and actually end:

1. **The gate is in `MusicQueueService.enqueue`.** Every producer goes through it: the eight
   `queue.enqueue` call sites in `music-acquisition/` and `music-playlists/`, `serviceStarted`'s
   requeue and the fallback. While a wait is active, `enqueue` leaves the row `QUEUED` and adds no
   BullMQ job. This is how REQ-5's "a new acquisition waits too" holds without touching any trigger.
2. **The release is a `@Cron(EVERY_MINUTE)` on `MusicYoutubeHoldService`**, plus an in-process
   `setTimeout` armed at `until` for punctuality. When the wait is over, it enqueues every live
   `QUEUED` YouTube row that has no BullMQ job. The cron alone guarantees NFR-1's "at most one
   minute late" across restarts. The timer only makes the common case exact.

`releaseHold()` (manual Play / next trigger) stays as it is. It also resets the count (REQ-6). A
successful `matched` or `downloaded` report resets the count too (REQ-4: any successful YouTube
request).

**Alternative rejected: re-enqueueing the held rows as BullMQ delayed jobs.** It would need no cron.
But the reporting row's own job is still active when `musicServiceBlocked` arrives, and
`MusicQueueService.enqueue` reuses the fixed id `music-track-<id>`. The remove fails on a locked
job and the add is a silent BullMQ no-op, so the blocked track would never come back. The sweep
runs at least a minute later, when that job has long finished, so the problem disappears.

**Alternative rejected: storing the state in `Setting` rows.** That would make
`MusicQueueService` (`queue/`, Redis-only today) depend on Prisma for a hot-path read. The state
gates BullMQ jobs, so it lives where they live. The spec's Data Model section was amended to match
before approval.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Stops rewriting `youtube_blocked` → `_with_cookies` and accepts the variant from `music`. It must land first, or a `music` that sends `_with_cookies` directly would be rewritten anyway (harmless), and a `music` that no longer sends cookies would still be blamed by `api` with `_with_cookies` on every anonymous block |
| 2 | `music` | Consumes the REQ-3 rule. Independent of the wait logic, which is invisible to `music` |

The contract is frozen as of this plan, so the two slices can run **in parallel**. Neither reads
code the other writes. Step 1 first is only the safer deployment order. Both ship in the same
release, since every image shares one `PERCEPTOR_TAG`.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will be tempted to change and must not:

- **`musicServiceBlocked`'s return value and `download_gone` answer.** `api` is tempted to return
  something that tells `music` "wait N seconds". `music` must stay ignorant of the wait: it ends the
  job, and `api` decides when anything runs again. A `music`-side sleep would block the one job
  slot and survive no restart.
- **`music` never sends `error.music.age_restricted_with_cookies`.** The rewrite for age stays in
  `api` (spec `139`'s REQ-7 is unchanged). Only the block variant moves to `music`.
- **`api` still delivers `youtubeCookies` in `musicTrackDownloadDetails` on every job.** Making it
  conditional ("only send cookies on a retry") would need a second details call mid-job, and would
  change a service-only query for no gain.
- **A waiting row reads `QUEUED`, not a new status.** No `SourceStatus` value, no `Download` field
  and no error key are added. `web` is not in `services:`.

## Migrations

None.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Rows left `QUEUED` with no BullMQ job | Silent: the album reads "en cola" forever and nothing downloads. Causes: Redis flushed mid-wait, `api` dying between the write and the hold record, a sweep bug | The cron sweep re-enqueues **every** live `QUEUED` YouTube row without a BullMQ job whenever no wait is active, not only rows it remembers holding. `api` test: a `QUEUED` row with no job and no hold state is enqueued by one sweep |
| The gate swallows an enqueue after the wait ended | Silent: same symptom | `enqueue` reads the hold state on every call. An expired `until` counts as no wait. Test with a fake clock |
| Sweep enqueues a row that is `QUEUED` but must not run | A `matchOnly` row already matched (spec `131` REQ-10) would be searched again | The sweep reuses the existing `YOUTUBE_ROW` / `NOT_MATCHED_ONLY` filters from `music-reports.service.ts` instead of a new `where` |
| Count never resets | Every block after the first three jumps straight to manual `PAUSED` | Reset on `matched`, `downloaded`, `releaseHold` and on the fallback to `PAUSED`. Test: two blocks, a success, a block → 60 s |
| Cookie file left on disk | Silent secret leak in `/tmp/perceptor-music` | Only the age retry runs inside `withCookiesFile`, whose `finally` already deletes it. `music` test: an anonymous attempt writes no file under the cookies dir |
| An anonymous block blamed on the cookies | The user replaces working cookies for nothing | `api` test: `blocked(id, 'error.music.youtube_blocked')` with cookies configured stores `youtube_blocked` once exhausted |
| Two `api` processes arming two timers | A double release, harmless: `enqueue` is idempotent per job id | Exactly one `api` runs (same assumption as the MusicBrainz gate) |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- music-acquisition queue
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/comments api
bin/comments music
```

The manual pass covers AC-1 to AC-11. It needs a dev stack with `music_enabled` on, and dev files
into the production library (see the memory note), so use a throwaway album.

1. **AC-11.** Acquire a 3-track album with no cookies stored. `docker compose logs -f music` shows
   ≥ 5 s between one yt-dlp/search end and the next start.
2. **AC-1.** Store cookies, acquire a non-age-gated album. No `--cookies` appears in the yt-dlp
   arguments the job logs.
3. **AC-2, AC-3 and AC-4.** Pick a known age-gated video:
   - with no cookies stored: `age_restricted` after one attempt;
   - with valid cookies: two attempts, `DOWNLOADED`;
   - with an expired export: `age_restricted_with_cookies` after two.
4. **AC-6, AC-7, AC-8 and AC-10.** These need a block on demand. Either force it with the existing
   test harness, or make yt-dlp fail with a 429. Then:
   - watch the rows stay `QUEUED` with no message;
   - check `redis-cli GET` on the hold key for `until`/`count`;
   - watch the 60/120/240 s releases and the fall to `PAUSED`;
   - acquire an album mid-wait and see nothing sent to YouTube.
5. **AC-9.** Mid-wait, `docker compose restart api music`. The rows release when the original wait
   ends, at most one minute late.
6. **AC-5.** With cookies stored, exhaust the waits on an anonymous block. The row shows the plain
   `youtube_blocked` message.

### Results (2026-12-09, dev stack, `path_music` = `Music-dev`)

Blocks were forced with `MUSIC_YOUTUBE_STUB=bot-check`; rows were queued by hand in the database and
restored afterwards.

- **AC-3** holds: `aQ2rEQARH8Q`, no cookies stored, one anonymous attempt, `ERROR` /
  `error.music.age_restricted`, no `/tmp/perceptor-music`.
- **AC-6** holds: all six rows `QUEUED` with no key (`/downloads` read "Queued, 0 of 6"), nothing
  sent for 60 s, then the blocked row ran again. Hold key `{"until":…,"count":1}`.
- **AC-7** holds: attempts at 23:44:00, 23:45:00, 23:48:00, 23:52:00 (waits stored as 60, 120,
  240 s; the second ran a minute long because of AC-9's restart, and measured exactly 120 s in the
  AC-8 run). After the fourth, all rows `PAUSED` with `youtube_blocked`, hold key gone, silence.
- **AC-8** holds: Resume, two blocks (`count` 1, then 2), a real download succeeded, key gone, the
  next block stored `count` 1.
- **AC-9** holds: `docker compose restart api music` mid-wait kept the key and the `QUEUED` rows;
  released 59.8 s after `until` by the cron (the timer is not re-armed at boot).
- **AC-10** holds: "Download album" mid-wait gave a `QUEUED` row and no request.
- **AC-11** holds, indirectly: consecutive search-only jobs ended 11.1 to 11.4 s apart (two searches
  each, 5 s before each); individual search requests are not logged.
- **AC-1** holds, with real cookies uploaded to dev: "Download album" on a single, one anonymous
  attempt, downloaded, no `--cookies` line.
- **AC-2** holds: `aQ2rEQARH8Q`, anonymous attempt age-restricted, 5 s later one attempt with
  `--cookies`, downloaded, no cookie file left.
- **AC-5** holds: cookies stored, four anonymous blocks, rows `PAUSED` with
  `error.music.youtube_blocked`.
- **AC-4** not run: it needs cookies YouTube rejects.
