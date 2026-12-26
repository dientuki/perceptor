---
title: Hybrid torrents are matched by their v1 infohash — Tasks
last_updated: 2026-12-25
status: Done
---

# TASKS: Hybrid torrents are matched by their v1 infohash (`tasks.md`)

### Group 1 — reproduce

- [x] **T001** `[api]` Write `src/clients/torrent/hybrid-hash.spec.ts` covering AC-1 to AC-7.
      *Done when:* it runs on the unchanged client and the hybrid cases fail.

### Group 2 — fix

- [x] **T002** `[api]` Translate hashes in `src/clients/torrent/client.ts` → T001
      *Done when:* T001's file, the whole `api` suite and `tsc` pass.

### Group 3 — verification and docs

- [x] **T003** `[api]` Run the real client against the reproduction's qBittorrent instances → T002
      *Done when:* AC-1, AC-2 and AC-3 are seen on v5.3.1.
- [x] **T004** `[docs]` Update the root `CLAUDE.md` Download row and `services/api/CLAUDE.md` → T003
- [x] **T005** `[docs]` Walk the acceptance criteria, append to `docs/spec/history.md`, refresh
      `docs/spec/pending-acs.md` → T004

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
