---
title: Hybrid torrents are matched by their v1 infohash — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-25
status: Implemented
---

# PLAN: Hybrid torrents are matched by their v1 infohash (`plan.md`)

## Approach

The v1 infohash stays the only hash Perceptor knows. The translation lives in
`services/api/src/clients/torrent/client.ts`, the one place that talks to qBittorrent:

- **Reading**: a row's `hash` becomes `infohash_v1`, or qBittorrent's `hash` when there is none. Every
  consumer that compares hashes (`downloads`, `acquisition`, `music-acquisition`) then matches unchanged.
- **Writing**: each call that names a torrent first lists the torrents and replaces a v1 infohash with
  qBittorrent's id. A hash it does not find is sent as is.

Alternatives rejected:

- **Storing qBittorrent's id**: needs a migration and a backfill, and the hook would still send the v1.
- **Changing the hook to `%K` (torrent id)**: fixes only the completion, and the stored hash would
  still not match.
- **Caching the translation**: saves a local call and can go stale (NFR-3).

## Order of Work

1. `api`: tests that reproduce the bug, run against the current code and seen failing.
2. `api`: the client.
3. Check against a real qBittorrent, then docs.

## Contract Freeze

No delta. `schema.gql` must not change.

## Migrations

None.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A client method skips the translation | 200 with no effect, silent | The test runs every method that takes a hash |
| The fake in the tests is kinder than qBittorrent | Green tests, broken in use | The fake follows the measured table; the real client also runs against qBittorrent v5.3.1 |
| The extra read fails and the v1 is sent anyway | Delete "succeeds" and the torrent stays | The failure propagates (NFR-4, AC-6) |

## Verification

```bash
bin/npm api test -- src/clients/torrent src/downloads
bin/npm api test
bin/cli api npx --no -- tsc --noEmit
bin/comments api
```

Then the real client against the reproduction's two qBittorrent instances (AC-1, AC-2, AC-3). AC-9 waits
for a published version on the affected installation.
