---
title: YouTube pacing, automatic block retry and age-only cookies
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-09
status: Implemented
services: [api, music]
---

# SPEC: YouTube pacing, automatic block retry and age-only cookies (`spec.md`)

## Context & Goal

Spec `126` gave the `music` service three rules for talking to YouTube, and all three need to change.
First, every yt-dlp download sends the administrator's stored `cookies.txt` when one exists
(`services/music/src/jobs/music-track.job.ts`, `withCookiesFile`). The cookies belong to a real
Google account, so every track a user acquires is fetched as that account. That exposes the account
to a suspension for traffic that never needed it: only an age-gated video
(`error.music.age_restricted`, `139`) actually requires a signed-in request.

Second, a YouTube refusal (bot check, HTTP 429, IP block) holds the whole queue (`126` REQ-13). In
`api`'s `MusicReportsService.blocked`, every waiting YouTube track goes to `PAUSED` and stays there
until someone presses Play or acquires something new. In practice these refusals are mostly
transient: pressing Play a little later usually works. So the queue sits idle for hours over a
problem that would have cleared on its own in a minute.

Third, the gap between two YouTube requests is 3 s (`services/music/src/pacing.ts`,
`YOUTUBE_REQUEST_GAP_MS`, `126` NFR-1, which called the number provisional).

Once this ships, a track is fetched anonymously first and with cookies only after YouTube asked to
confirm age. A block waits 1, 2 and then 4 minutes, retrying by itself, before it falls back to
today's manual `PAUSED`. Requests are 5 s apart. The touched stages are **Find release** (YouTube
search, which is paced and can be blocked) and **Download** (the yt-dlp download). No stage is
added or removed.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Anonymous first)**: Every YouTube download must first be attempted without cookies,
      whether or not cookies are stored. A YouTube search never sends cookies.
- [ ] **REQ-2 (Cookies only for age)**: When the anonymous attempt fails as age-restricted and
      cookies are stored, the `music` service must retry that same track once, with the cookies, in
      the same job. Any other failure of the anonymous attempt (blocked, unavailable, generic) is
      never retried with cookies.
      - No cookies stored: the track fails with `error.music.age_restricted` exactly as today.
      - Cookies stored and the retry still fails as age-restricted: the track reads
        `error.music.age_restricted_with_cookies`, as today.
      - Cookies stored and the retry succeeds: the track downloads normally, and nothing marks it
        differently from an anonymous download.
      - The retry with cookies is blocked: REQ-4 applies. The key is
        `error.music.youtube_blocked_with_cookies` because that request carried cookies.
- [ ] **REQ-3 (Block key follows the request)**: `error.music.youtube_blocked_with_cookies` must mean
      "the blocked request carried cookies". Under REQ-1 that is only a REQ-2 retry. A block on an
      anonymous request reads `error.music.youtube_blocked` even when cookies are stored. Today
      `api` picks the variant from whether cookies are configured, and that stops being true.
- [ ] **REQ-4 (Automatic wait after a block)**: When YouTube refuses a request, the queue must be
      held as today (`126` REQ-13: no further request goes to YouTube). Instead of waiting for a
      user, it is released by itself after a wait, and the refused track is tried again.
      - The waits are 1 minute after the first block, 2 minutes after the second consecutive block
        and 4 minutes after the third. A fourth consecutive block ends the automatic waits (REQ-6).
      - "Consecutive" means no YouTube request succeeded in between. Any successful YouTube request,
        search or download, resets the count to zero. A manual release (REQ-6) also resets it.
      - The wait is installation-wide, like the hold, not per track or per album.
- [ ] **REQ-5 (Waiting reads as queued)**: During an automatic wait, every held track must read
      `QUEUED`, not `PAUSED`. Its album row shows no block message, exactly as for a track waiting
      its turn. Nothing distinguishes an automatic wait from an ordinary queue in the UI.
      - A track acquired during a wait joins the queue as `QUEUED` and waits with the others. A new
        acquisition does not end the wait early.
      - Stop, Delete and Discard keep working on a waiting track as on any `QUEUED` track.
- [ ] **REQ-6 (Fallback to manual)**: When the automatic waits are exhausted (a block right after
      the 4-minute wait), the queue must be held exactly as today: tracks read `PAUSED` with
      `error.music.youtube_blocked` (or `_with_cookies` per REQ-3), and Play or the next acquisition
      releases the hold (`126` REQ-13, unchanged). A release from `PAUSED` starts a fresh count, so a
      block after it waits 1 minute again.
- [ ] **REQ-7 (Request gap)**: The minimum gap between the end of one YouTube request and the start
      of the next must be 5 s instead of 3 s. As today this covers every request, searches included
      (`126` NFR-1). It also covers REQ-2's retry with cookies, and the first request after an
      automatic wait.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Survives restarts)**: An automatic wait and its consecutive-block count must survive
      a restart of `api` and of `music`. After a restart in the middle of a wait, the queue is
      released no earlier than the wait's original end. It is released at most one minute late, and
      never forgotten, so the held tracks never stay `QUEUED` indefinitely.
- [ ] **NFR-2 (Cookie hygiene unchanged)**: `126` REQ-14 still applies: the cookies reach `music`
      only through the service-only job details, and the temporary file yt-dlp reads exists only
      for the duration of the REQ-2 retry and is deleted when it ends, success or failure. An
      anonymous attempt writes no cookie file at all.
- [ ] **NFR-3 (One request at a time)**: REQ-2's retry and REQ-4's release must not break `126`
      NFR-1's single-download rule. There is still at most one YouTube request in flight across the
      installation.
- [ ] **NFR-4 (Provisional numbers)**: The 5 s gap and the 1/2/4-minute waits are provisional, as
      `126` NFR-1's numbers were, and are tuned from use. They are constants, not Settings.

## GraphQL Contract Delta

No new type, field, operation or argument. The SDL is unchanged. What changes is the meaning of two
existing service-only operations and of one stored key, and `music` retypes those by hand:

```graphql
type Mutation {
  """Holds the whole queue (126 REQ-13). Since 149: starts or extends an automatic wait
  (REQ-4) and only falls back to a manual PAUSED hold once the waits are exhausted (REQ-6)."""
  musicServiceBlocked(id: Int!, errorKey: String!): Boolean!
  musicTrackDownloadFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
}
```

Cross-service rules the schema cannot express:

| Condition | Sent by `music` | Stored by `api` | What the user sees |
| :-- | :-- | :-- | :-- |
| Anonymous request blocked | `musicServiceBlocked(id, 'error.music.youtube_blocked')` | While waits remain: nothing on the tracks; they read `QUEUED`. Exhausted: `error.music.youtube_blocked` on every held track, `PAUSED` | Waiting: an ordinary queued row. Exhausted: today's `youtube_blocked` message |
| REQ-2 retry (with cookies) blocked | `musicServiceBlocked(id, 'error.music.youtube_blocked_with_cookies')`, **new**: `music` sends this variant itself | As above, with `error.music.youtube_blocked_with_cookies` once exhausted. `api` no longer rewrites `youtube_blocked` into `_with_cookies` from whether cookies are configured | Today's `youtube_blocked_with_cookies` message, only once exhausted |
| Anonymous attempt age-restricted, no cookies stored | `musicTrackDownloadFailed(id, 'error.music.age_restricted', true)` | Unchanged: `error.music.age_restricted` | Today's `age_restricted` message |
| REQ-2 retry still age-restricted | `musicTrackDownloadFailed(id, 'error.music.age_restricted', true)`, unchanged | Unchanged: `api` stores `error.music.age_restricted_with_cookies` because cookies are configured. Under REQ-2 that is now exactly "the retry carried cookies" | Today's `age_restricted_with_cookies` message |
| A row deleted while a wait was pending | none | The released track is not re-queued; the others are | Nothing |

`musicServiceBlocked` keeps answering as today: `true` when the reporting track was in flight or is
a repeat of the same hold, `error.music.download_gone` otherwise. `music` handles those answers the
same way it does now. The `music-track` queue payload and `musicTrackDownloadDetails` are unchanged.
`youtubeCookies` is still delivered whenever cookies are stored, and `music` decides when to use it.

`web` is not a consumer of this delta. It already renders a `QUEUED` row with no message and a
`PAUSED` row with its key, and both keys already have copy.

## Data Model Changes

None. No Prisma model, column or migration.

The installation-wide wait state (when the current wait ends, and the consecutive-block count) lives
in a Redis key owned by `api`. That is the same store as the BullMQ jobs it gates, so both survive a
restart of `api` and `music` together (NFR-1). A held track's own row keeps today's columns. During a
wait it reads `QUEUED` with no `errorKey`, and so does its `MediaSource` (REQ-5).

## Acceptance Criteria

- [ ] **AC-1**: Given cookies stored in Settings → Música, when a user acquires an album with no
      age-gated tracks, then every track downloads and the `music` logs show no yt-dlp invocation
      with `--cookies`.
- [ ] **AC-2**: Given cookies stored, when a user acquires an age-gated track, then the logs show
      one anonymous yt-dlp attempt failing as age-restricted, followed by one attempt with
      `--cookies`, and the track reaches `DOWNLOADED`.
- [x] **AC-3 (failure)**: Given no cookies stored, when a user acquires an age-gated track, then it
      reads `ERROR` with `error.music.age_restricted` after a single attempt, and no cookie file was
      ever written under `/tmp/perceptor-music`.
- [ ] **AC-4 (failure)**: Given cookies stored that YouTube rejects (an expired export), when a user
      acquires an age-gated track, then it reads `ERROR` with
      `error.music.age_restricted_with_cookies` after exactly two attempts.
- [ ] **AC-5**: Given cookies stored, when an anonymous request is blocked, then once the waits are
      exhausted the held tracks show the `youtube_blocked` message, not `youtube_blocked_with_cookies`.
- [x] **AC-6**: Given an album of several tracks downloading, when YouTube blocks a request (forced
      with a test harness or a real 429), then every remaining track of the album reads `QUEUED`
      with no message, no request reaches YouTube for one minute, and then the blocked track is
      tried again with no user action.
- [x] **AC-7 (failure)**: Given YouTube keeps blocking, then the waits between attempts are 1, 2 and
      4 minutes, and after the fourth consecutive block every held track reads `PAUSED` with the
      `youtube_blocked` message. Nothing more is sent to YouTube until a user presses Play.
- [x] **AC-8**: Given two blocks followed by a successful download, when YouTube blocks again, then
      the next wait is 1 minute, not 4.
- [x] **AC-9**: Given an automatic wait in progress, when `api` and `music` are restarted
      (`docker compose restart api music`), then the held tracks still read `QUEUED` and are
      released when the original wait ends, at most one minute later.
- [x] **AC-10**: Given an automatic wait in progress, when a user acquires another album, then its
      tracks read `QUEUED` and nothing is sent to YouTube before the wait ends.
- [x] **AC-11**: Given an album downloading, when its tracks are fetched one after another, then the
      `music` logs show at least 5 s between the end of one YouTube request and the start of the
      next, searches included.

## Out of Scope

- **Cookies to get past a bot check.** A block is never retried with cookies (REQ-2). The user's
  experience is that blocks clear by themselves, and sending the account into a rate-limited
  installation is the exposure this spec removes. If a block turns out to need cookies, that is a
  new spec.
- **A visible countdown or a "retrying" message.** The user chose that a waiting track reads plain
  `QUEUED` (REQ-5), so `web` changes nothing.
- **Settings for the gap or the waits.** These are provisional constants (NFR-4), not administrator
  choices.
- **Per-track or per-album waits.** A block is a statement about the installation's IP or traffic,
  not about one track, so the wait is installation-wide like `126`'s hold.
- **Torrent music acquisition.** It does not talk to YouTube and is untouched. `131`'s fallback runs
  its YouTube matching through the same queue and inherits this spec's behaviour with no extra rule.
