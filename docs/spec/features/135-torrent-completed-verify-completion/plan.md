---
title: torrentCompleted is accepted only from the service and only for a finished torrent — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-03
status: Implemented
---

# PLAN: torrentCompleted is accepted only from the service and only for a finished torrent (`plan.md`)

## Approach

The fix sits at the entry point, not inside the shared handler. `DownloadsService.handleTorrentCompleted`
is called from four places. Three are internal, and each has just read qBittorrent and decided "finished":
`writeBackLiveStates`, `AttachSourceService`'s reactivation of a held finished torrent, and, for music,
the progress sync that calls `MusicTorrentService.completedTorrent` directly. The fourth is the
`torrentCompleted` resolver, which has read nothing. So the check belongs on the resolver's path alone.

1. **REQ-1.** The resolver refuses a non-service principal with the same local `assertService` the
   other service-only resolvers use (`music-torrent-service.resolver.ts`, `subtitle-search.resolver.ts`,
   eight copies in all). The plan follows that pattern and adds no shared helper. Extracting one would
   touch eight unrelated resolvers.
2. **REQ-2 to REQ-4.** A new public `DownloadsService` method for the hook path reads that one torrent
   from qBittorrent and decides:
   - finished (`state === 'READY'`, which `mapTorrentState` derives from `completion_on`): delegate to
     the unchanged `handleTorrentCompleted`.
   - readable but not finished, or not held: return the new "ignored" message and write nothing.
   - unreadable (any throw): log it with the existing `describeTorrentClientFailure`, then delegate.
3. **REQ-5.** `handleTorrentCompleted` keeps its signature and body, and the internal callers keep
   calling it. They never reach the new method, so they cannot pay for a second read. No flag parameter
   is threaded through.

The per-hash read reuses `QbittorrentClient`'s existing `info` request and its `TorrentClientInfo`
mapping, and adds only qBittorrent's `hashes` filter (NFR-2). A second mapping of the raw torrent shape
would be a second definition of "finished".

**Alternative rejected:** putting the read inside `handleTorrentCompleted` behind a "verified" flag. It
re-reads for every internal caller unless each one passes the flag. It also makes the music progress
sync, which never enters `handleTorrentCompleted`, an inconsistent exception.

**Decisions the spec left to the plan:**

- **REQ-6 ordering.** The client read comes first, before any database lookup. The hook fires only for
  a torrent qBittorrent holds and has finished, and REQ-1 removes every other caller. So an unknown hash
  from the hook is always "finished" and still reaches today's "no corresponde" answer. An unknown hash
  qBittorrent does not hold gets the new "ignored" message, and nothing is written either way.
- **Message language.** The new body uses the `ignorado: …` prefix of the video branch it sits beside,
  since AC-1 asserts on it and the hook logs it verbatim. It is a log string, not UI copy.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | The only service touched. The client filter comes first, then the service method, then the resolver guard, which can be written in either order. |
| 2 | `docs` (orchestrator) | Add the note to `docs/spec/graphql-contract.md` under the race arbiter: `torrentCompleted` is service-only and is believed only when qBittorrent agrees. Add a `history.md` entry and an api `CLAUDE.md` line under `downloads/`. |

Nothing runs in parallel. There is one slice.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`.

- **Not a GraphQL error for "not finished".** An implementer may want to throw. It must not: the hook
  treats any `errors` body as failure and exits 1, and qBittorrent would log a false alarm for every
  forged or early call (REQ-3, NFR-1).
- **Not a GraphQL error for "client unreachable".** This is the deliberate REQ-4 trade-off. The hook
  never retries, so refusing would lose the completion.
- **Existing message strings.** These are byte-identical (NFR-3). Only the one new `ignorado:` body is
  added.
- **`handleTorrentCompleted`'s signature.** It stays unchanged. Changing it ripples into
  `AttachSourceService` and `writeBackLiveStates` for no gain.

## Migrations

None.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| qBittorrent runs the AutoRun program before `completion_on` reads as set | Every real completion is answered `ignorado`, the hook logs `OK`, and nothing is ever scanned. This is silent: the title sits in `DOWNLOADING` | AC-8 live pipeline run, and a check that `docker compose logs api` shows `encolado` and not `ignorado` for that hash |
| Hash case | The hook sends the hash as `%I` (lowercase). A stored uppercase hash or a case-sensitive filter finds nothing, so a real completion is "not held" and ignored silently | Lowercase the hash in the `hashes` filter, as `normalizeHashes` already does. Add a unit case with an uppercase input |
| An internal caller is rerouted through the new method | One extra qBittorrent read per completion, or a re-read that races the state just read | REQ-5/AC-7 test counting `info` calls on the `writeBackLiveStates` recovery path |
| The music progress sync uses `progress >= 1`, the hook uses `READY` | The two disagree for a torrent at 100 % with `completion_on` unset. The hook path ignores it and the sync completes it within a minute | Accepted. The sync is the backstop and needs no change. Noted so it is not "fixed" |
| Unreachable-client branch catches too much | A bug thrown inside `handleTorrentCompleted` (for example a Prisma error) gets logged as "client unreachable" and retried as a delegation | Wrap only the client read in the try/catch, never the delegation |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- downloads clients/torrent
bin/npm api test
bin/comments api
```

Then the manual pass on the dev stack (`bin/dev -d`):

1. **AC-2.** Sign in as a regular user. With that user's token, `curl` `api` with
   `mutation { torrentCompleted(infoHash: "<a live DOWNLOADING hash>") }`. The response carries
   `extensions.i18n.key = "error.auth.unauthenticated"`, `docker compose logs api` shows no
   `[torrentCompleted]` line, and the source is still `DOWNLOADING` in `/downloads`.
2. **AC-1, live.** Send the same call with `SERVICE_TOKEN`
   (`bin/npm api run token:service --silent`). The body starts `ignorado:` and the torrent keeps
   downloading in qBittorrent's UI.
3. **AC-8.** Add a small torrent for a film and let it finish. `docker compose logs torrent` shows the
   hook's `OK: … encolado`. The scan and encode run and the film reaches `COMPLETED`.
4. **AC-5.** `docker compose stop torrent`, then call with `SERVICE_TOKEN` and a hash already
   `DOWNLOADING`. The api log shows the "accepted unverified" line. Restart `torrent` afterwards, and
   use a throwaway title, since this really enqueues a scan.

AC-3, AC-4, AC-6 and AC-7 are proven by the unit suites.
