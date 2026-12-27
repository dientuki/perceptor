---
title: Hybrid torrents are matched by their v1 infohash — api slice
service: api
last_updated: 2026-12-25
status: Implemented
---

# PLAN: Hybrid torrents are matched by their v1 infohash — `api` (`api/plan.md`)

## Scope

`QbittorrentClient` only. No consumer, resolver, schema or hook changes.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/clients/torrent/client.ts` | Modified | Row hash is the v1; calls translate to qBittorrent's id |
| `services/api/src/clients/torrent/hybrid-hash.spec.ts` | New | Reproduces the bug against a fake qBittorrent |
| `services/api/src/clients/torrent/client.spec.ts` | Modified | Existing expectations that count requests |

## Existing code to reuse

- `queryInfo()` in `client.ts`: the one torrent list request and its error handling.
- `DownloadsService.handleHookCompletion`: unchanged; the test drives it through the real client.

## Steps

1. Write `hybrid-hash.spec.ts`: a fake `fetch` that knows torrents by `hash` only, as measured.
2. Run it and see it fail.
3. Map rows to `infohash_v1`, falling back to `hash` when it is empty or absent.
4. Translate in `start`, `stop`, `remove`, `files` and `setFilePriority`.
5. `infoByHash`: keep the filtered read; when it finds nothing, search the full list.

## Tests

- `hybrid-hash.spec.ts`: without it, a control on a hybrid torrent answers 200 and does nothing, and a
  finished one is never scanned, with no error anywhere.

## Done when

`tsc` has 0 errors, the `api` suite is green and `schema.gql` is unchanged.
