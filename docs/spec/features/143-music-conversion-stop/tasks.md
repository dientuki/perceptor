---
title: Stop and resume a music conversion from the album — Tasks
last_updated: 2026-12-07
status: Done
---

# TASKS: Stop and resume a music conversion from the album (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

No `[worker]`, `[music]` or `[infra]` task: the worker already abandons a cancelled conversion and a
`download_gone` report, and nothing about how the stack boots changes.

The SDL does not change, so the `web` tasks do not wait on a resolver; they may run beside the `api`
group. The `api` tasks all edit `music-acquisition.service.ts` and are chained.

## Tasks

### Group 1 — conversion pause and resume (`api`)

- [x] **T001** `[api]` In `services/api/src/music-acquisition/music-acquisition.service.ts`, extract
      the row reset and enqueue of `retryConversion` into a private helper, and add
      `pauseConversions(sourceId, albumId)` (select with `CONVERSION_SELECT` under `lockAlbum` the live
      rows `READY` + `convertedAt: null` + `relativePath != null`, guarded `updateMany` to `PAUSED` with
      `progress: 0`, `errorKey: null`, `convertStartedAt: null`, then `stopConversion` on each
      **pre-update** row) and `resumeConversions(sourceId, albumId)` (select `PAUSED` +
      `relativePath != null` + `convertedAt: null`, apply the shared reset guarded on `PAUSED`, enqueue
      on `music-convert`). Locators `// Spec 143, REQ-2 REQ-4 NFR-3` and `// Spec 143, REQ-5`.
      *Done when:* `bin/cli api npx --no tsc --noEmit` is clean and `bin/npm api test --
      music-acquisition` is green with `retryConversion`'s existing cases unchanged.
- [x] **T002** `[api]` Wire them into `stop()` and `start()` (see `api/plan.md` Steps 2, 4, 5): Stop
      pauses the pressed source's conversions after the download/torrent pause, for YouTube and
      torrent sources (shared torrent: the pressed album only); Start, after the `musicEnabled` gate,
      resumes them after `startTorrent` or the YouTube resume; the YouTube `paused` query and
      `startTorrent`'s track `updateMany` both gain `relativePath: null`. One
      `recomputeMusicAlbum` per call. → T001
      *Done when:* typecheck clean; `git diff services/api/src/schema.gql` and `git status --short
      services/api/prisma` are both empty.
- [x] **T003** `[api]` Add the Article IX cases listed in `api/plan.md` § Tests to
      `music-acquisition.service.spec.ts`, `music-conversion.service.spec.ts` and
      `music-torrent-controls.spec.ts`, each verified to fail when its rule is removed (the
      `relativePath: null` exclusion, the pre-update row passed to `stopConversion`, the `READY`
      filter of `backfill`/`reconcileOrphans`, the `music_enabled` gate, the shared-torrent album
      scope, `ACTIVE_ROW_WHERE` keeping the folder). → T002
      *Done when:* `bin/npm api test` is green, and the report names each case with the fault it was
      checked against.

### Group 2 — album page and row controls (`web`)

- [x] **T004** `[web] [P]` Keep the album-page panel already in the working tree
      (`services/web/src/app/(dashboard)/music/albums/[id]/page.tsx`: `albumDownloads` filtered by
      `musicAlbumId`, `DownloadsPanel` between header and track list when `album.inLibrary`) and add
      `Spec 143, REQ-1` to the page's locator line.
      *Done when:* `bin/npm web exec tsc -- --noEmit -p .` and `bin/comments web` are clean, and
      `/music/albums/<id>` shows the panel for an owned album and none for an album not in the library.
- [x] **T005** `[web] [P]` In `services/web/src/components/downloads/DownloadRow.tsx`, add
      `"ENCODING"` to `MUSIC_STOPPABLE` (`// Spec 143, REQ-3`), and open the shared-torrent modal on
      Stop only when a track reads `QUEUED`/`DOWNLOADING`, on Play only when `download.torrentState`
      is `stoppedDL` or `pausedDL`; otherwise act directly.
      *Done when:* typecheck, `bin/npm web run lint` and `bin/comments web` are clean, and a music row
      with a track `ENCODING` shows the Stop button.

### Group 3 — verification and docs

- [x] **T006** `[docs]` Add a `## 143 — Stop and resume a music conversion` section to
      `docs/spec/graphql-contract.md` (no SDL change; `downloadStop`/`downloadStart` reach the
      conversion of a music source; a report about a track paused during conversion answers
      `error.music.download_gone`) and add "Stop" to the `music-convert:cancel` row of `127`'s queue table.
      *Done when:* the section exists and `grep -n "143" docs/spec/graphql-contract.md` finds it.
- [x] **T007** `[docs]` Update the root `CLAUDE.md` pipeline table (Transcode row: since `143` the
      album's Stop/Play also stop and resume a music conversion, input kept; add `143` to its spec
      list) and `services/api/CLAUDE.md`'s `music-acquisition/` entry (a paused conversion is
      `PAUSED` + `relativePath` + no `convertedAt`; Play re-enqueues it, never re-downloads).
      → T003, T005
      *Done when:* `grep -n "143" CLAUDE.md services/api/CLAUDE.md` shows both entries.
- [x] **T008** `[docs]` Manual pass per `plan.md` § Verification, walking AC-1 to AC-8 in `spec.md`
      and ticking each box reached; append a `docs/spec/history.md` entry with the re-measured counts;
      set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md`, `web/plan.md`, and `Done` here.
      → T003, T004, T005, T006, T007
      *Done when:* every AC is ticked or listed under **Blocked** with its blocker, and
      `bin/pending-acs --check` exits 0 after `bin/pending-acs`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T008 | docs | AC-1 half seen (owned album only: the signed-in admin owns all 505 albums). AC-2 to AC-8 need a live conversion; `worker`, `music` and `torrent` were not running, and a dev run files into the production library. | A second user for AC-1's other half; a dev stack with `worker` and an album the user wants for AC-2 to AC-8 |
