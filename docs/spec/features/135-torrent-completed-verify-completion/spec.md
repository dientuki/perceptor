---
title: torrentCompleted is accepted only from the service and only for a finished torrent
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-03
last_updated: 2026-12-03
status: Implemented
services: [api]
source_finding: docs/security/29-torrent-completed-verify-completion.md
---

# SPEC: torrentCompleted is accepted only from the service and only for a finished torrent (`spec.md`)

## Context & Goal

`torrentCompleted` (`services/api/src/downloads/downloads.resolver.ts`) is the callback qBittorrent's
AutoRun hook (`services/torrent/commands/on-torrent-completed.sh`) sends with `SERVICE_TOKEN` when a
torrent finishes. It is the entry point of the "Detect completion, enqueue" pipeline stage. The
resolver carries `@AllowService()` and no principal check. `JwtAuthGuard` refuses a service
principal on an operation without that decorator, but it never refuses a user principal on one with
it, and the resolver does not call an `assertService` helper the way `subtitle-search.resolver.ts`
and `subtitle-embed.resolver.ts` do. Any signed-in user can call it.

`DownloadsService.handleTorrentCompleted` never asks qBittorrent whether the torrent finished. It
first hands a hash that matches a `MusicTorrent` to `MusicTorrentService.completedTorrent`. For a
video source it checks only stored state (`READY`/`SCANNED`, `ERROR`, missing `downloadPath`). Then
it runs `resolveRace`, which stops every in-flight sibling and moves it to `PAUSED`. It writes the
source `READY`, enqueues its scan and stops the torrent. The hash is not secret, because the global
`downloads` query returns `infoHash` for every source of every user (spec `064`). Security audit
run-3 reproduced the result with medium severity: a user who owns nothing takes the hash of another
user's `DOWNLOADING` source and marks it finished. Its siblings are paused, its partial files are
scanned and encoded, and the torrent is stopped. The music branch has the same exposure, since the
hook path into `completedTorrent` checks nothing either.

Once this ships, only the service principal can call `torrentCompleted`, and a completion reported
through it is believed only when qBittorrent reports that torrent as finished. The internal callers
that already read qBittorrent before calling in keep working with no second read:
`writeBackLiveStates` (an `ERROR` source whose torrent turned up finished),
`AttachSourceService` (re-adding a release qBittorrent already holds finished) and the music
torrent progress sync (which calls `completedTorrent` directly). The hook itself and the shape of the
mutation are unchanged.

This touches one service and no schema. It is written as a spec because it changes who may call a
contract operation and what a pipeline stage believes (constitution Article VII), and because
`docs/security/README.md` promotes every audit draft through `/specify`.

## Requirements

### Functional Requirements

- [x] **REQ-1 (Service principal only)**: `torrentCompleted` must refuse a user principal with
      `error.auth.unauthenticated` (`AUTH_UNAUTHENTICATED`) before any database read, client call or
      write. A service principal is accepted as today.
- [x] **REQ-2 (Client confirms completion)**: For a completion arriving through `torrentCompleted`,
      `api` must read that torrent's state from qBittorrent before any write and proceed only if
      qBittorrent reports it finished (its completion time is set, which the client already maps to
      `READY`). This applies to the video path and to the music path alike, so the check happens before
      the hash is dispatched to either.
- [x] **REQ-3 (Not finished or not held)**: If qBittorrent is readable and reports the torrent as not
      finished, or does not hold that hash at all, the mutation must return an "ignored" message, log
      one line naming the hash and the reason, and change nothing: no row written, no sibling paused,
      no scan enqueued, no torrent stopped. It is not a GraphQL error, so the hook still exits 0.
- [x] **REQ-4 (Client unreachable)**: If qBittorrent cannot be read (network failure, non-2xx,
      `401`/`403`), a service caller's completion proceeds exactly as today, and `api` logs one line
      saying the completion was accepted unverified and why. Rationale: REQ-1 already keeps users out,
      the hook never retries, and the only recovery for a lost completion today is the read-back that
      security draft 28 says is broken.
- [x] **REQ-5 (Internal callers not re-checked)**: Callers inside `api` that decided "finished" from
      a qBittorrent read they have just made (`writeBackLiveStates`, `AttachSourceService`'s
      reactivation of a held finished torrent, the music torrent progress sync) must keep their current
      behaviour and must not cause a second qBittorrent read for the same completion.
- [x] **REQ-6 (Unknown hash unchanged)**: A hash that matches neither a `MusicTorrent` nor a
      `MediaSource` keeps today's "ignored, does not match" answer. Whether that answer comes before or
      after the REQ-2 read is a plan decision, but it must not stop or modify anything in qBittorrent.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Hook unchanged)**: No change in `services/torrent`. The hook keeps calling with
      `SERVICE_TOKEN` and the same single argument, and every response REQ-3 and REQ-4 produce is a
      success body, never `errors`.
- [x] **NFR-2 (One extra client call)**: REQ-2 adds at most one qBittorrent read per completion
      received through `torrentCompleted`, scoped to that hash where qBittorrent's API allows it.
- [x] **NFR-3 (Response body)**: The message strings of every existing branch stay byte-identical
      (they are the hook's logged output, spec `087`). REQ-3 adds one new "ignored" message and REQ-4
      adds none.
- [x] **NFR-4 (Tests)**: Article IX applies. A unit test must cover a user principal refused, a
      not-finished torrent ignored with nothing written (video and music), an unheld hash ignored, an
      unreachable client accepted with the log line, and a finished torrent behaving as today.

## GraphQL Contract Delta

No shape change. `schema.gql` keeps:

```graphql
type Mutation {
  torrentCompleted(infoHash: String!): String!
}
```

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Called with a user JWT | `UnauthorizedException`, `extensions.i18n.key = error.auth.unauthenticated` | `No autenticado` (never shown: `web` does not call this) |
| Torrent not finished or not held by qBittorrent | none, success body `ignorado: …` | — (the hook logs the body) |
| qBittorrent unreachable | none, proceeds as today | — |

Consumers: `web` never calls `torrentCompleted`, so it has nothing to handle. The hook already
treats any `errors` body as a failure and a success body as OK, which is what REQ-3 and REQ-4 need.
`docs/spec/graphql-contract.md` gains one note under the race arbiter section: `torrentCompleted` is
service-only and is believed only when qBittorrent agrees.

## Data Model Changes

None.

## Acceptance Criteria

- [x] **AC-1 (reproduces first, failure path)**: Replay the audit harness (real `DownloadsService`,
      fake Prisma, fake qBittorrent reporting the torrent unfinished): a `DOWNLOADING` source with a
      `DOWNLOADING` sibling. Before the fix `handleTorrentCompleted` returns `encolado: …`, the sibling
      is `PAUSED`, `addSourceReady` ran and `stop` was called. After the fix the call returns an
      `ignorado` message, both rows are unchanged, nothing was enqueued and no client write was made.
- [x] **AC-2 (failure path)**: `torrentCompleted` sent to `api` with a regular user's JWT answers
      `errors[0].extensions.i18n.key = "error.auth.unauthenticated"`, and the service method is never
      called (unit test on the resolver; on a live stack, a `curl` with a user token returns that error
      and `docker compose logs api` shows no `[torrentCompleted]` line).
- [x] **AC-3 (failure path, music)**: A music torrent whose qBittorrent state is unfinished, called
      through `torrentCompleted` with the service principal, leaves every sharing album's `MediaSource`
      and its track rows unchanged and enqueues no `music-torrent-scan`.
- [x] **AC-4**: A hash qBittorrent does not hold, matching a `DOWNLOADING` `MediaSource`, returns an
      `ignorado` message and changes nothing.
- [x] **AC-5**: With qBittorrent unreachable (fake client throwing), a service-principal completion
      behaves as today (scan enqueued once, siblings paused) and one log line says it was accepted
      unverified.
- [x] **AC-6**: With the service principal and qBittorrent reporting completion, behaviour is as
      today for a film, an episode, a season pack and a music torrent, and the response body is
      byte-identical to today's.
- [x] **AC-7**: `writeBackLiveStates` recovering an `ERROR`/`torrent_client_error` source whose
      torrent finished, and re-adding a release qBittorrent already holds finished, each make exactly
      the qBittorrent reads they make today (counted on the fake client).
- [x] **AC-8**: A full pipeline run on the dev stack (search, add, download, hook, scan, encode,
      library) still completes, and `docker compose logs torrent` shows the hook's `OK:` line.

### Verification status (2026-12-03)

The unit suites prove AC-1 and AC-3 to AC-7 (`downloads.service.spec.ts`,
`downloads.resolver.spec.ts`, `client.spec.ts`), each with its fault injection run once and seen
failing. On the dev stack, with a test user token for the non-admin `musicb` and `SERVICE_TOKEN`:

- **AC-2:** `torrentCompleted` with the user token answered `Not authenticated`,
  `extensions.i18n.key = "error.auth.unauthenticated"`, from `assertService`. The same token read
  `me` fine. The api log showed no `[torrentCompleted]` line for that call.
- **Unheld hash (AC-4, live):** the service token with a hash qBittorrent does not hold answered
  `ignorado: <hash> no figura terminado en el cliente de torrents`, logged
  `[torrentCompleted] ignored: <hash> torrent client does not hold it`.
- **AC-5, live:** with `torrent` stopped, the same call logged
  `[torrentCompleted] accepted unverified: … fetch failed` and then answered today's
  `ignorado: <hash> no corresponde a ningún MediaSource`. Since the hash matched nothing, nothing was
  enqueued. `torrent` was restarted and reads healthy.

**Still open:**

- **AC-1 live** (a `DOWNLOADING` hash answered `ignorado:` while it keeps downloading): never caught
  mid-download, since both test torrents finished in under a minute. The unit case proves it.

**AC-8, observed.** A first run with Big Buck Bunny (TMDB 10378) showed the hook answering
`OK: … encolado: mediaSource 111` with no `ignored` line, so `completion_on` is already set when
qBittorrent runs the AutoRun program. Its encode then failed on `original_audio_undetermined` (untagged,
nearly wordless audio, spec `122`, unrelated to this spec). The second run, Sintel (TMDB 45745, public
WebTorrent magnet, added through the UI), completed end to end: the hook logged
`[on-torrent-completed] OK: {"data":{"torrentCompleted":"encolado: mediaSource 112"}}`, `api` logged
`resolveRace: mediaSource 112 won`, the worker scanned and encoded it, and the film reads `COMPLETED`
at `/media/library/Shorts/Sintel (2010) [tmdbid=45745]/Sintel (2010).mkv`.

## Out of Scope

- **The read-back writing `READY` on its own.** Security draft 28: a `downloads` read promotes a
  finished torrent to `READY` and the hook then answers "already processed", so nothing is scanned.
  It shares this handler and is what REQ-4 leans on, but it is its own fix.
- **The other service-only operations a user can reach.** Security draft 01 covers the remaining
  `@AllowService()` operations without a principal check. This spec fixes `torrentCompleted` alone.
- **Validating the `infoHash` format.** Security draft 02.
- **Hiding `Download.infoHash` on rows the caller does not own.** Considered and declined: REQ-1 and
  REQ-2 remove the abuse, and hiding it would touch `web`'s `DownloadRow`, which reads the hash to
  pick its controls. It can be its own defence-in-depth change.
- **Retrying a completion the hook could not deliver.** The hook stays fire-once (NFR-1).
