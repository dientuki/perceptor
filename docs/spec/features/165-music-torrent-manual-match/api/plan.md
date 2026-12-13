---
title: Music Torrent Manual Match — api slice
service: api
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Music Torrent Manual Match — `api` (`api/plan.md`)

## Scope

`api` owns all of the feature's state and rules:
- the migration;
- storing each unmatched file's duration and image flag when a music torrent is scanned;
- the `assignMusicTorrentFiles` mutation, with every validation in the spec's error table;
- the three new GraphQL fields on `Download`/`MusicTrackDownload`.

An assigned row must leave `api` exactly as an automatic match does. The existing conversion
(`127`), filing (`128`) and cleanup then run untouched.

`api` does **not** render anything or decide what `web` shows beyond the fields. It does not touch
the `worker`: durations come from the scan report the worker already sends. It does not change
`torrent-match.ts`'s automatic rules.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MediaSource.unmatchedFileFacts Json?`, `MusicTrackDownload.matchedByHand Boolean @default(false)` |
| `prisma/migrations/<timestamp>_165_music_torrent_manual_match/migration.sql` | New | the two `ALTER TABLE`s, no backfill |
| `src/music-acquisition/music-torrent.service.ts` | Modified | `scanned` writes `unmatchedFileFacts`; shared row-data helper; new `assignFiles` |
| `src/music-acquisition/unmatched-facts.ts` | New | pure helpers: build facts from the scan, read them back tolerant of null/garbage, drop paths from a list + facts |
| `src/music-acquisition/music-torrent.resolver.ts` | Modified | `assignMusicTorrentFiles` mutation |
| `src/music-acquisition/dto/music-torrent-file-assignment.input.ts` | New | `MusicTorrentFileAssignmentInput` |
| `src/music-acquisition/entities/music-unmatched-file.entity.ts` | New | `MusicUnmatchedFile` |
| `src/downloads/entities/download.entity.ts` | Modified | `assignableFiles: MusicUnmatchedFile[]` |
| `src/music-acquisition/entities/music-track-download.entity.ts` | Modified | `trackDurationMs`, `matchedByHand` |
| `src/music-acquisition/music-download.projection.ts` | Modified | project the three fields; `assignableFiles` rules |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | the selects that build `MusicSourceView` also read `unmatchedFileFacts`, `matchedByHand`, `MusicTrack.durationMs` and the sharing sources' facts |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | the four `manual_match_*` keys and `torrent_file_gone` |
| `src/downloads/downloads.service.ts` | Modified | the non-music `Download` builders return `assignableFiles: []` (beside `unmatchedFiles: []` at ~line 568) |
| `src/music-clean/music-clean.service.ts` | Maybe | only if a typecheck forces it; it appends to `unmatchedFiles` and must **not** invent facts |

`src/schema.gql` regenerates on boot (Article IV); never edit it by hand.

## Existing code to reuse

- `MusicTorrentService.scanned` (`music-torrent.service.ts`, ~line 404): the per-row `updateMany`
  data (status `READY`, `progress: 1`, `relativePath` from `stored`, `audioContainer` from the
  extension, `audioCodec`, `durationMs`, `sourcePath` relative to `downloadPath`, `downloadedAt`,
  `errorKey: null`, `retryable: false`). Extract it into one private function taking the file's
  stored absolute path, relative path, codec, duration and optional cue. Both `scanned` and
  `assignFiles` call it. Do not copy it.
- The `facts` map and `expandImages` in `scanned`: a file is an image when its reported
  `cueTrackCount > 1` (`isImage` in `torrent-match.ts`; export it rather than duplicate it).
- `MusicFilesService.existsInSource(downloadPath, relativePath)` and
  `resolveInSource(downloadPath, relativePath)`: the on-disk check (REQ-8) and the stored path. Both
  are already confined to the downloads root.
- `MusicAcquisitionService.assertOwnedAlbum(albumId, userId)` for ownership (`notAvailable()` →
  `error.music.not_available`). **Do not use `ownedTorrentSource`**: it demands a live torrent,
  and an eligible source's torrent is normally retired.
- `MusicAcquisitionService.lockAlbum(tx, albumId)`, `assertNotRetagging(tx, albumId)` and
  `assertNotCleaning(tx, albumId)`, in that order inside the transaction, as `lockEdition` does
  (REQ-9, NFR-2).
- `capabilities.assertMusicEnabled()`, as every other music mutation calls first.
- `convertQueue.enqueue(rowId)` (log-and-continue on `false`, as `scanned` does),
  `titleStatus.recomputeMusicAlbum(albumId)` and `cleanup.finishIfDone(sourceId)` after the commit.
- `sharedTorrentFacts`/`unmatchedFilesOf` (`music-download.projection.ts`) and
  `sharingAlbums`/`scanAssignment` for which albums share the torrent. `assignableFiles` starts from
  `Download.unmatchedFiles` as `sharedTorrentFacts` already computes it.
- `scannedSharing` in the projection: the eligibility predicate for status (`SCANNED`, or `ERROR` +
  `MUSIC_TORRENT_NO_MATCH`).
- `i18nError.conflict` / `i18nError.badRequest` / `notAvailable()` for errors (envelope per
  `docs/spec/graphql-contract.md`).

## Steps

1. **Schema + migration.** Add both columns. Generate the migration with `bin/cli api npx prisma
   migrate dev --name 165_music_torrent_manual_match --create-only` and review the SQL.
2. **Shared row-data helper.** Extract the `READY` data block from `scanned`, then re-run
   `music-torrent-scan.spec.ts`. It must pass unchanged before going further.
3. **Facts at scan time (NFR-1).** In `scanned`, after `result.unmatchedFiles` is computed, write
   `unmatchedFileFacts` in the same `mediaSource.updateMany` that writes `unmatchedFiles`, on both
   branches (`SCANNED` and `torrent_no_match`): one entry per listed path, with `durationMs` from the
   reported file and `image` from `cueTrackCount > 1`. Pure builder in `unmatched-facts.ts`.
4. **Projection.** In `MusicSourceView` add the facts (own and sharing), `MusicTrack.durationMs` and
   `matchedByHand`. In `toMusicDownload`:
   - `trackDurationMs` per child, from the catalog track.
   - `matchedByHand` per child.
   - `assignableFiles` = the computed `unmatchedFiles` minus paths whose fact says `image`, each with
     the `durationMs` of the first sharing source whose facts list it, else null.
   - `assignableFiles` is `[]` when `owned` is false, when the source is not a music torrent
     (`musicTorrentId` null or kind not torrent), when it is retired, when it fails
     `scannedSharing`, or when no child reads `ERROR` with `error.music.not_in_torrent`.

   Non-music builders return `[]`.
5. **Mutation `assignFiles(sourceId, assignments, userId)`.**
   1. Pre-transaction checks:
      - `assertMusicEnabled`.
      - Load the source with `musicAlbumId`, `musicTorrentId`, `kind`, `status`, `errorKey`,
        `retiredAt`, `downloadPath` and `unmatchedFiles`.
      - Not found or no album → `notAvailable`.
      - `assertOwnedAlbum` → `notAvailable`.
      - Not a music torrent, retired, `downloadPath` null, or failing `scannedSharing` →
        `manual_match_unavailable`.
      - Empty list, a repeated path or a repeated `trackId` → `manual_match_invalid`
        (`badRequest`).
   2. Transaction:
      - `lockAlbum`, `assertNotRetagging`, `assertNotCleaning`.
      - Re-read the source's status inside the lock and refuse `manual_match_unavailable` if it
        changed.
      - Recompute the assignable paths with the same function step 4 uses: own list plus shared,
        minus images, minus any path held by a live (`discardedAt: null`) `MusicTrackDownload` on
        any source of the same `musicTorrentId`. Compare the path's `resolveInSource` result with
        the row's stored `relativePath`, which is the same resolved form `scanned` writes. Do not
        compare `sourcePath`: it is relative to the download folder, while `unmatchedFiles` is
        relative to `inputDir`, and the two can differ. A path not in that set
        → `manual_match_file_unavailable`.
      - For each track, require its row on this source with `discardedAt: null`, `status: ERROR`
        and `errorKey: not_in_torrent`, else `manual_match_track_unavailable`.
      - For each path, `existsInSource`, else `torrent_file_gone`; then `resolveInSource`.
   3. Write, still inside the transaction:
      - One `updateMany` per row, guarded on `{ id, status: 'ERROR', errorKey: not_in_torrent,
        discardedAt: null }`, with the step 2 helper's data plus `matchedByHand: true`. The codec
        and duration come from the facts when present, else null; conversion re-probes anyway. Any
        `count !== 1` throws `manual_match_track_unavailable`, which rolls back everything.
      - Remove the assigned paths from `unmatchedFiles` and from `unmatchedFileFacts` of **every**
        source on the same `musicTorrentId` (or just this one when it has no torrent row).
      - If this source reads `ERROR`/`torrent_no_match`, set it to `SCANNED` with `errorKey: null`.
   4. After the commit:
      - `convertQueue.enqueue` each row.
      - `titleStatus.recomputeMusicAlbum`.
      - `cleanup.finishIfDone(sourceId)`.
      - Return the refreshed `Download` through the same builder `setFiles` returns.
6. **Resolver.** `assignMusicTorrentFiles(mediaSourceId: Int!, assignments:
   [MusicTorrentFileAssignmentInput!]!): Download!`, using the default user guard like
   `setMusicTorrentFiles`. Owner only, enforced in the service.
7. **i18n.** Add the five keys to `error-keys.ts` and English messages to `messages.en.ts`. The
   Spanish copy lives in `web`.
8. **CLAUDE.md** (`services/api/CLAUDE.md`, `music-acquisition/` section): one paragraph, written
   by the orchestrator's `[docs]` task, not by this slice.

## Contract obligations

Expose exactly the SDL in `../spec.md` § GraphQL Contract Delta. The type and field names, the
nullability of `durationMs`/`trackDurationMs`, the non-null `matchedByHand`, and a mutation that
returns `Download!`. Raise exactly the keys in the spec's error table under the stated exception
classes. Every other condition is a bug, not a new key. `assignableFiles` is `[]` in every
ineligible case listed in step 4, because `web` hides the selector on emptiness alone.

## Tests

Owed under Article IX, because a wrong acceptance files the wrong song as `COMPLETED` with no error.
All tests go in `src/music-acquisition/music-torrent-manual-match.spec.ts`, with Prisma mocked the
way `music-torrent.service.spec.ts` does it:

- **Same state as an automatic match.** The assigned row's `relativePath`, `sourcePath`,
  `audioContainer`, `durationMs`, status and `progress` equal what `scanned` writes for the same
  file, plus `matchedByHand: true`. Defends against the two write paths drifting apart.
- **Refusals write nothing.** Each refusal leaves every row and both lists untouched:
  - repeated path, repeated track, empty list;
  - path not listed, image path, path held by a row of a sharing album;
  - track not `not_in_torrent`, track of another source;
  - file missing on disk;
  - non-owner;
  - YouTube source, retired source, source still `READY`;
  - retag running, clean running.
- **All or nothing.** A batch where the second pair fails leaves the first pair unapplied.
- **Shared torrent.** On a two-album torrent, an assigned path leaves both sources' lists and facts.
- **Status transition.** `torrent_no_match` → `SCANNED` after one assignment.
- **Folder kept.** `finishIfDone` right after an assignment keeps the folder.
- **Enqueued.** One conversion enqueue per assigned row.

Pure tests in `src/music-acquisition/unmatched-facts.spec.ts`:
- facts built from a scan report, and images flagged;
- reading null, a non-array or a malformed entry yields "no facts" and never throws;
- removing paths from a list and its facts together.

In `music-download.projection.spec.ts` (create it if absent):
- `assignableFiles` is empty for a non-owner, an ineligible status, a YouTube source and a source
  with no `not_in_torrent` child;
- otherwise it excludes images, and carries `null` duration for a path with no fact;
- `trackDurationMs` is the catalog value, not the download's.

`music-torrent-scan.spec.ts` gains one case: after a scan, `unmatchedFileFacts` lists each unmatched
path with its reported duration.

The resolver itself is not owed a test: it only forwards arguments and the user id.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/npm api run lint
bin/comments api
bin/cli api npx prisma migrate status
```

All green, with the new spec files above present and passing. Outside the dev stack, the first two
run from a throwaway `node:24-alpine` container as uid 1000 (see `../plan.md` § Verification).
