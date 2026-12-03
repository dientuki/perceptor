---
title: torrentCompleted is accepted only from the service and only for a finished torrent — Tasks
last_updated: 2026-12-03
status: Done
---

# TASKS: torrentCompleted is accepted only from the service and only for a finished torrent (`tasks.md`)

This file is derived from `spec.md` (0.1.0), `plan.md` and `api/plan.md`. Only `api` has work. `web`,
`worker`, `music` and `infra` have no task. The AutoRun hook (`services/torrent`) must stay **unchanged**
(spec NFR-1).

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | Owned by the `api` subagent. Exactly one tag per task. |
| `[docs]` | Documentation and verification only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

## Tasks

### Group 1 — torrent client per-hash read

- [x] **T001** `[api]` In `services/api/src/clients/torrent/client.ts`, add a per-hash read of one
      torrent. It uses the `torrents/info` request with qBittorrent's `hashes` filter, the value
      lowercased through `normalizeHashes`. It goes through the existing `QbittorrentTorrent` →
      `TorrentClientInfo` mapping, with no second copy, and returns none when the torrent is not held.
      A non-2xx response throws `TorrentClientError`. The four existing `info()` call sites stay
      unchanged. Add cases to `client.spec.ts`: lowercase `hashes` with the bearer header,
      `completion_on` set maps to `READY`, an empty array returns none, a non-2xx throws
      (`api/plan.md` step 1).
      *Done when:* `bin/npm api test -- clients/torrent` passes, and
      `bin/cli api npx --no tsc --noEmit` exits 0.

### Group 2 — hook path and guard

- [x] **T002** `[api]` In `services/api/src/downloads/downloads.service.ts`, add the public hook-path
      method from `api/plan.md` step 2:
      - read via T001 inside a try/catch that wraps only that read;
      - not held or `state !== 'READY'`: return
        `ignorado: <infoHash> no figura terminado en el cliente de torrents` with one log line and no
        write;
      - read failed: one "accepted unverified" log line with `describeTorrentClientFailure`, then
        delegate;
      - `READY`: delegate to the unchanged `handleTorrentCompleted`.

      Add the new `describe` cases to `downloads.service.spec.ts`: AC-1, AC-3 (music), AC-4, AC-5 plus
      the narrow-catch case, AC-6 byte-identical body, uppercase-hash input and AC-7's `info` call
      count on the `writeBackLiveStates` recovery path. Each case gets the fault injection named in
      `api/plan.md` § Tests, run once. → T001
      *Done when:* `bin/npm api test -- downloads` passes. Making the method delegate unconditionally
      fails the AC-1 case, and widening the try/catch fails the narrow-catch case.
- [x] **T003** `[api]` In `services/api/src/downloads/downloads.resolver.ts`, add
      `@CurrentUser() principal`, a local `assertService` copied from
      `music-torrent-service.resolver.ts` and called first, and a call to T002's method. Keep
      `@AllowService()`, the name, the argument and the description. Create
      `downloads.resolver.spec.ts` with an Article IX header, modelled on
      `music-torrent-service.resolver.spec.ts`: a user principal is refused with
      `error.auth.unauthenticated` and the service is not called, and a service principal reaches it
      (AC-2). → T002
      *Done when:* `bin/npm api test -- downloads.resolver` passes, removing the `assertService` call
      fails it, and `grep -n "torrentCompleted" services/api/src/schema.gql` still shows
      `torrentCompleted(infoHash: String!): String!`.
- [x] **T004** `[api]` Run the slice's gates and update `services/api/CLAUDE.md`'s `downloads/`
      entry: `torrentCompleted` is service-only, and a hook completion is believed only when
      qBittorrent reports it finished, accepted unverified when qBittorrent is unreachable (spec
      `135`). The internal callers still call `handleTorrentCompleted` directly. → T003
      *Done when:* `bin/cli api npx --no tsc --noEmit`, `bin/npm api test` and `bin/comments api` all
      exit 0, and the `downloads/` paragraph names spec `135`.

### Group 3 — verification and docs

- [x] **T005** `[docs]` Add the note to `docs/spec/graphql-contract.md` under the race arbiter
      paragraph: `torrentCompleted` is service-only, is believed only when qBittorrent agrees, answers
      `ignorado:` otherwise, and is accepted unverified when qBittorrent is unreachable. Add `135` to
      the root `CLAUDE.md`'s "Detect completion, enqueue" row with one sentence, and update its spec
      list. Mark draft 29 implemented in `docs/security/README.md`. → T004
      *Done when:* `grep -n "135" CLAUDE.md docs/spec/graphql-contract.md docs/security/README.md`
      shows one hit in each file.
- [x] **T006** `[docs]` Run the manual pass from `plan.md` § Verification on the dev stack:
      - AC-2: a user-token `curl` is refused;
      - AC-1 live: a `SERVICE_TOKEN` call on a downloading hash answers `ignorado:` and the torrent
        keeps downloading;
      - AC-8: a full film run, with the hook's `OK: … encolado` line in the torrent logs;
      - AC-5: `torrent` stopped, so the log shows the "unverified" line, then restart `torrent`.

      Use throwaway titles. → T004
      *Done when:* each step's observed output is recorded under a "Verification status" section in
      `spec.md`. Anything not reached is named there as still open.
- [x] **T007** `[docs]` Append a `docs/spec/history.md` entry (test counts from T004). Walk the spec's
      acceptance criteria and tick the ones proven by T002/T003 (AC-1, AC-3 to AC-7) and by T006
      (AC-2, AC-8). Set `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`, and
      `status: Done` here. Run `bin/pending-acs`. → T005, T006
      *Done when:* `bin/pending-acs --check` exits 0, and every spec file reads `status: Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
