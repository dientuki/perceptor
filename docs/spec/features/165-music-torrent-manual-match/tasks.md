---
title: Music Torrent Manual Match — Tasks
last_updated: 2026-12-13
status: In Progress
---

# TASKS: Music Torrent Manual Match (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`api` produces everything `web` consumes (`plan.md` § Order of Work), so Group 2 waits for the whole
of Group 1. Outside the dev stack, `api`'s typecheck and tests run from a throwaway
`node:24-alpine` container as uid 1000 with `services/api` bind-mounted (`plan.md` § Verification).

## Tasks

### Group 1 — `api`: schema, stored facts, contract

- [x] **T001** `[api]` Add `MediaSource.unmatchedFileFacts Json?` and
      `MusicTrackDownload.matchedByHand Boolean @default(false)` to `prisma/schema.prisma`, and create
      the migration `165_music_torrent_manual_match` with the two `ALTER TABLE`s and no backfill
      (`api/plan.md` step 1).
      *Done when:* the migration SQL contains exactly those two column additions, `npx prisma
      validate` passes, and `tsc --noEmit` passes.
- [x] **T002** `[api]` In `src/music-acquisition/music-torrent.service.ts`, extract `scanned`'s
      per-row `READY` data block into one private helper, with no behaviour change. Add
      `src/music-acquisition/unmatched-facts.ts` with its pure builders/readers. Make `scanned` write
      `unmatchedFileFacts` (path, reported `durationMs`, `image` from `cueTrackCount > 1`) in the same
      `mediaSource.updateMany` as `unmatchedFiles`, on both the `SCANNED` and the `torrent_no_match`
      branch (`api/plan.md` steps 2–3, NFR-1). Export `isImage` from `torrent-match.ts` rather than
      duplicate it. → T001
      *Done when:*
      - `music-torrent-scan.spec.ts` passes unchanged, plus one new case asserting
        `unmatchedFileFacts` after a scan;
      - `unmatched-facts.spec.ts` covers building, flagging images, tolerant reads (null, non-array,
        malformed entry) and removing paths from a list and its facts;
      - `tsc --noEmit` passes.
- [x] **T003** `[api]` Expose the read side of the contract:
      - `MusicUnmatchedFile` entity;
      - `Download.assignableFiles`, and `[]` in every non-music builder in
        `src/downloads/downloads.service.ts`;
      - `MusicTrackDownload.trackDurationMs` (from `MusicTrack.durationMs`) and `.matchedByHand`;
      - extend the `MusicSourceView` selects in `music-acquisition.service.ts` with the facts of this
        source and of every sharing source.

      In `music-download.projection.ts`, `assignableFiles` is the computed `unmatchedFiles` minus
      images, with durations from the facts. It is `[]` when:
      - the caller does not own the album;
      - the source is not a music torrent, or it is retired;
      - it fails `scannedSharing`;
      - no child reads `ERROR`/`error.music.not_in_torrent`.

      (`api/plan.md` step 4; spec REQ-2, REQ-3, REQ-11.) → T002
      *Done when:*
      - after boot, the regenerated `src/schema.gql` contains `MusicUnmatchedFile`,
        `Download.assignableFiles: [MusicUnmatchedFile!]!`, `MusicTrackDownload.trackDurationMs: Int`
        and `MusicTrackDownload.matchedByHand: Boolean!`, exactly as in `spec.md`;
      - `music-download.projection.spec.ts` covers each empty case, the image exclusion, `null`
        duration for a path with no fact, and `trackDurationMs` being the catalog value;
      - `tsc --noEmit` passes.
- [x] **T004** `[api]` Add the five error keys to `src/i18n/error-keys.ts` and `messages.en.ts`.
      Then add `assignFiles` to `MusicTorrentService` and the
      `assignMusicTorrentFiles(mediaSourceId, assignments)` mutation to
      `music-torrent.resolver.ts`, with `MusicTorrentFileAssignmentInput`.
      - Ownership through `assertOwnedAlbum`, never `ownedTorrentSource`.
      - `lockAlbum` + `assertNotRetagging` + `assertNotCleaning` inside the transaction.
      - Validation in the order of `api/plan.md` step 5. A file used by another row is detected by
        comparing the path's `resolveInSource` result with the rows' `relativePath`.
      - Guarded `updateMany` per row through the shared helper, plus `matchedByHand: true`.
      - Remove the assigned paths from every sharing source's list and facts.
      - `torrent_no_match` → `SCANNED`.
      - After the commit: enqueue the conversions, `recomputeMusicAlbum`, `finishIfDone`, then
        return the refreshed `Download`.

      (spec REQ-1, REQ-4–REQ-10, NFR-2, NFR-3.) → T003
      *Done when:*
      - the regenerated `src/schema.gql` contains `MusicTorrentFileAssignmentInput` and the mutation
        exactly as in `spec.md`;
      - `music-torrent-manual-match.spec.ts` passes, covering:
        - an assigned row equal to `scanned`'s output for the same file, plus `matchedByHand`;
        - every refusal in the spec's error table writing nothing;
        - all-or-nothing on a two-pair batch whose second pair fails;
        - the shared-torrent list removal;
        - `torrent_no_match` → `SCANNED`;
        - `finishIfDone` keeping the folder;
        - one enqueue per row;
      - `bin/npm api run test`, `bin/npm api run lint`, `bin/comments api` and `tsc --noEmit` pass.

### Group 2 — `web`: the selector

Depends on Group 1: the fields and the mutation must exist in the schema `api` serves.

- [x] **T005** `[web]` Add the contract's consumer side:
      - `assignableFiles { path durationMs }` and `musicTracks { trackDurationMs matchedByHand }` in
        `src/lib/download-fields.ts`;
      - the matching types in `src/types/downloads.ts`;
      - `assignMusicTorrentFilesAction` in `src/actions/music-torrents.ts`, modelled on
        `setMusicTorrentFilesAction` (same `runRequest`/`toActionError`/`revalidateAlbums`).

      (`web/plan.md` steps 1–2.) → T004
      *Done when:*
      - `bin/cli web npx --no -- tsc --noEmit` and `bin/npm web run lint` pass;
      - `/downloads` and an album page still render with the new fields selected, with no GraphQL
        validation error in the `web` log.
- [x] **T006** `[web]` Add `src/components/downloads/MusicTorrentManualMatch.tsx`, and render it in
      `DownloadRow.tsx`'s unmatched-files spot when `assignableFiles` is non-empty. The plain list
      stays otherwise.
      - One select per file over the `not_in_torrent` children, showing `D-NN Título · m:ss`; a track
        already chosen on another line is disabled.
      - The file duration comes from `formatTrackDuration`, and `null` reads `—`.
      - A confirmation dialog with the length warning.
      - Inline errors for every key in `web/plan.md` § Contract obligations, each with its
        `router.refresh()` behaviour.
      - An "Asignado a mano" marker in `MusicTrackDownloadRow.tsx`.
      - The copy in `messages/en.json` and `messages/es.json`.

      (`web/plan.md` steps 3–6.) → T005
      *Done when:*
      - `tsc --noEmit`, `bin/npm web run lint`, `bin/cli web node scripts/check-messages.mjs` and
        `bin/comments web` pass;
      - on the dev stack, a music torrent row with assignable files shows the selector;
      - a row with none (YouTube, upload, non-owner) shows only the plain list or nothing.

### Group 3 — verification and docs

- [x] **T007** `[docs]` Update the documentation:
      - root `CLAUDE.md` pipeline table: "Detect completion, enqueue" and "Browse library" rows,
        spec ref `165`;
      - `services/api/CLAUDE.md`, `music-acquisition/` section: `assignFiles`, `unmatchedFileFacts`,
        `matchedByHand`, why `ownedTorrentSource` is not used;
      - `services/web/CLAUDE.md`, the downloads panel's `MusicTorrentManualMatch`;
      - `docs/spec/graphql-contract.md`, music torrent section: the new fields and mutation beside
        `unmatchedFiles`/`setMusicTorrentFiles`, with the error table.

      → T004, T006
      *Done when:* each of the four files names `165`, and `bin/comments` and
      `bin/pending-acs --check` report nothing stale for this feature.
- [ ] **T008** `[docs]` Manual pass on the dev stack (`plan.md` § Verification, items 1–3):
      - add a music torrent with a known gap;
      - check the real durations (AC-3);
      - assign and watch `ENCODING` → `COMPLETED` with "Asignado a mano" and the folder removed
        afterwards (AC-2, AC-9);
      - exercise AC-4 to AC-8 (repeated path, file deleted on disk, `READY` track, YouTube/upload
        source, non-owner, clean running).

      Record the outcome per AC in `spec.md`. AC-1 (ptor, *Somewhere Back In Time*) needs a release
      deployed to ptor: leave it unticked with that blocker named. → T006
      *Done when:* every AC from AC-2 to AC-9 is ticked or has its blocker named inline.
- [ ] **T009** `[docs]` Walk the acceptance criteria in `spec.md`. Tick AC-10 once the T004 test
      suite and `bin/npm api run test` are green, then refresh `docs/spec/pending-acs.md` with
      `bin/pending-acs`. Set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and
      `web/plan.md`, and `status: Done` here. Append the measurement entry to `docs/spec/history.md`.
      → T007, T008
      *Done when:* the five files carry their final status, and `bin/pending-acs --check` passes.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T008 | docs | The repo's own dev stack is not running (the host runs another install, `ptor`), so the manual pass AC-1..AC-9 could not be observed; AC-10's full suite had two Redis-dependent suites timing out in the throwaway container | A running dev stack with Redis, a music torrent with a known gap; a release deployed to ptor for AC-1 |
