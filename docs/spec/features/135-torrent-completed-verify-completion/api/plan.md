---
title: torrentCompleted is accepted only from the service and only for a finished torrent — api slice
service: api
last_updated: 2026-12-03
status: Implemented
---

# PLAN: torrentCompleted verify completion — `api` (`api/plan.md`)

## Scope

`api` makes `torrentCompleted` refuse a user principal and believe a hook completion only when
qBittorrent reports that torrent finished. It accepts unverified, with a log line, when qBittorrent
cannot be read. `api` does not change `handleTorrentCompleted`'s body or signature, the internal callers
of it, `MusicTorrentService`, the AutoRun hook (`services/torrent`, infra's) or any `web` code. The
`docs/spec/graphql-contract.md` note is the orchestrator's.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/clients/torrent/client.ts` | Modified | A per-hash read of one torrent, using qBittorrent's `hashes` filter on the existing `info` request and the existing mapping |
| `services/api/src/clients/torrent/client.spec.ts` | Modified | Cases for the per-hash read |
| `services/api/src/downloads/downloads.service.ts` | Modified | A new public method for the hook path, which verifies then delegates to `handleTorrentCompleted` |
| `services/api/src/downloads/downloads.service.spec.ts` | Modified | Cases for the new method, plus an `info` call count on the recovery path |
| `services/api/src/downloads/downloads.resolver.ts` | Modified | `@CurrentUser()` principal, a local `assertService`, and a call to the new method |
| `services/api/src/downloads/downloads.resolver.spec.ts` | New | User refused before the service, service accepted |

## Existing code to reuse

- `services/api/src/clients/torrent/client.ts`:
  - `info()` and its `QbittorrentTorrent` → `TorrentClientInfo` mapping. The per-hash read must go
    through that mapping, never a copy of it: `state === 'READY'` is the single definition of
    "finished" (`mapTorrentState`, completion time set).
  - `normalizeHashes()` lowercases. Use it for the `hashes` value.
- `music-torrent-service.resolver.ts`. Its local `assertService` (throws
  `i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED)`) is the pattern. Copy it into
  `downloads.resolver.ts`, as the other service-only resolvers do. Do not extract a shared helper here.
- `music-torrent-service.resolver.spec.ts`. Use its structure for the new resolver spec: user and
  worker principals, and the synchronous refusal check.
- `downloads/torrent-client-failure.ts` → `describeTorrentClientFailure(err)` for the
  "accepted unverified" log line, matching `liveInfoByHash`'s existing line.
- `DownloadsService.handleTorrentCompleted`. Delegate to it unchanged. It already does the music
  dispatch, the unknown-hash answer and every stored-state branch.

## Steps

1. **Client.** Add a per-hash read to `QbittorrentClient`. It sends `torrents/info` with
   `hashes=<lowercased hash>` and returns the one mapped `TorrentClientInfo`, or none when qBittorrent
   holds no such torrent. A non-2xx response throws `TorrentClientError`, as `info()` does. The shape
   (a new method, or an options argument on `info()`) is your call, provided the four existing
   `info()` call sites keep compiling unchanged and there is one mapping.
2. **Service.** Add a public `DownloadsService` method for the hook path (for example
   `handleHookCompletion(infoHash)`):
   - Read the torrent with step 1, inside a try/catch that wraps **only** the read.
   - Read failed: log one `[torrentCompleted]` line saying the completion is accepted unverified,
     with `describeTorrentClientFailure(err)`, then return `handleTorrentCompleted(infoHash)`.
   - No torrent, or `state !== 'READY'`: log one line naming the hash and the reason (not held, or
     the mapped state), then return
     `ignorado: <infoHash> no figura terminado en el cliente de torrents`. Make no write, client call
     or enqueue.
   - Otherwise return `handleTorrentCompleted(infoHash)`.
   - Do not route `writeBackLiveStates`, `AttachSourceService` or the music sync through this method.
   - Add a `// Spec 135, REQ-2 REQ-3 REQ-4` locator.
3. **Resolver.** Add `@CurrentUser() principal: AuthPrincipal` to `torrentCompleted`, call the local
   `assertService(principal)` first, then call the step 2 method. Keep `@AllowService()`, the name, the
   argument and the description. Add a `// Spec 135, REQ-1` locator.
4. **Tests** (below). Run each fault injection named there once, to see it fail.
5. Run `bin/comments api` and the typecheck.

## Contract obligations

`torrentCompleted(infoHash: String!): String!` keeps its shape. A user principal gets
`error.auth.unauthenticated` before any service call. A service principal always gets a success
body, never `errors`: today's strings, byte-identical, plus the one new `ignorado:` body. See
`../spec.md` § GraphQL Contract Delta. It is read-only.

## Tests

Each case starts with a header saying which silent failure it defends against, per the house style.

- `src/downloads/downloads.resolver.spec.ts` (new). A user principal is refused with
  `error.auth.unauthenticated` and the service method is not called. A service principal reaches it.
  Fault injection: drop the `assertService` call.
- `src/downloads/downloads.service.spec.ts`, a new `describe` for the hook method:
  - **AC-1.** The client reports `DOWNLOADING` for a `DOWNLOADING` source with a `DOWNLOADING`
    sibling. The result starts `ignorado:`. There is no `mediaSource.update`/`updateMany`, no
    `addSourceReady`, no `qbittorrent.stop`/`start`, and `musicTorrent.findUnique` is not called.
    Fault injection: delegate unconditionally.
  - **AC-3.** A `musicTorrent` exists and the client reports it unfinished:
    `musicTorrents.completedTorrent` is not called.
  - **AC-4.** The client holds no such hash, so the result is `ignorado:` and nothing is written.
  - **AC-5.** The client read throws `TorrentClientError(…, 503)`. The call behaves as today
    (`addSourceReady` once, sibling paused) and the console error mentions "unverified". A second case
    has `handleTorrentCompleted`'s Prisma call throw: it propagates and is not logged as "unverified".
    Fault injection: widen the try/catch.
  - **AC-6.** The client reports `READY`. The result string is identical to calling
    `handleTorrentCompleted` directly with the same mocks.
  - **Uppercase hash input.** The client call receives the lowercase hash.
  - **AC-7.** On the `writeBackLiveStates` recovery path (an `ERROR`/`torrent_client_error` source
    whose torrent is `READY`), `qbittorrent.info` is called exactly as many times as before this spec,
    and the per-hash read is never called.
- `src/clients/torrent/client.spec.ts`. The per-hash read sends `hashes=<lowercase>` with the bearer
  header. It maps `completion_on` set to `READY`. An empty array returns none, and a non-2xx throws
  `TorrentClientError`.

The existing `handleTorrentCompleted` suites are unchanged, since that method is unchanged.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
```

The typecheck and `bin/comments api` are clean, and every suite passes, including the new cases.
