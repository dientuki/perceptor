---
title: Music Torrent Manual Match — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Music Torrent Manual Match (`plan.md`)

## Approach

The feature has three parts: one new mutation in `MusicTorrentService`, one new piece of stored
data, and one new control in the existing download row. It reuses the automatic match's write path
rather than adding a second one.

**Reuse the match write.** `MusicTorrentService.scanned`
(`services/api/src/music-acquisition/music-torrent.service.ts`) already turns a matched track row
into `READY`: `relativePath` from `musicFiles.resolveInSource`, `audioContainer`, `sourcePath`
relative to the download folder (`136`), `durationMs`, `downloadedAt`. It then enqueues
`convertQueue.enqueue(rowId)`, calls `titleStatus.recomputeMusicAlbum` and calls
`cleanup.finishIfDone`. The plan extracts the per-row data block into one private helper that both
`scanned` and the new `assignFiles` call, so a hand match cannot drift from an automatic one. The
only extra field a hand match writes is `matchedByHand: true`. The cue fields stay automatic only,
because images are never offered.

**Store facts beside the list, do not change the list.** `MediaSource.unmatchedFiles` (a JSON
string array) is read by four places: `sharedTorrentFacts`/`unmatchedFilesOf`
(`music-download.projection.ts`), `unclaimedFiles` in `music-torrent-cleanup.service.ts`, the
cleanup's folder rule, and `music-clean.service.ts`, which appends a cleaned file back to it. Changing
its shape would touch all four and every pre-165 row. A parallel `unmatchedFileFacts` JSON
(`[{ path, durationMs, image }]`), written by `scanned` from the `facts` map it already builds, adds
the duration and the image flag without touching any reader. A path in `unmatchedFiles` with no
entry in the facts list reads as duration unknown, not an image (spec REQ-3, Out of Scope).

**Assignable files come from the list `web` already shows.** `Download.assignableFiles` is
`Download.unmatchedFiles` (including `132`'s shared-torrent merge in `sharedTorrentFacts`) minus
images. It is joined with the facts of every sharing source for the duration, and is empty unless
the source is eligible (spec REQ-1) and the caller owns the album (`Download.owned`). `web` then
needs no eligibility logic of its own: an empty list means no selector.

**Guards reuse the existing ones.** Ownership uses `MusicAcquisitionService.assertOwnedAlbum`. It
must not use `MusicTorrentService.ownedTorrentSource`, which demands a live torrent, and an eligible
source's torrent is normally already retired (ptor: every `MusicTorrent` row of both Iron Maiden
albums has `retiredAt` set). The busy check is `acquisition.lockAlbum`, then
`assertNotRetagging` and `assertNotCleaning` inside the transaction, exactly as `lockEdition` does.
These two guards also cover a folder rename, which runs as a retag, and an edition switch, which
runs a clean. The file check is `musicFiles.existsInSource` (already used by `sharedView`'s
`consumed` set), then `resolveInSource`.

**Direction is file → track.** That is the wording the user chose. The contract carries pairs, so
`web` may present it as one track selector per unmatched file, and the batch is all or nothing.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the stored facts, the mutation and the `Download` fields `web` reads. |
| 2 | `web` | Renders `assignableFiles`/`trackDurationMs`/`matchedByHand` and calls the mutation; cannot be exercised until `api` serves them. |
| 3 | `[docs]` | Root `CLAUDE.md` pipeline table (Detect completion and Browse library rows), `services/api/CLAUDE.md` and `services/web/CLAUDE.md` music sections, `docs/spec/graphql-contract.md` (its music torrent section lists `Download.unmatchedFiles` and `setMusicTorrentFiles`; the new fields and mutation go beside them). |

`web` may start once the contract is frozen (now), against the SDL in `spec.md`, in parallel with
`api`. It can only be verified after step 1 is deployed to the dev stack.

## Contract Freeze

`spec.md` § GraphQL Contract Delta is frozen as of `status: Approved`. Things an implementer will be
tempted to change and must not:

- **`Download.unmatchedFiles` stays a plain `[String!]!`.** It looks natural to turn it into
  `[MusicUnmatchedFile!]!`, but the existing list rendering and `/downloads` read it. The new data is
  `assignableFiles`, beside it.
- **`assignableFiles` is empty for a non-owner and for an ineligible source.** It is not "the
  unmatched files minus images" in every case. `web` relies on its emptiness to hide the selector and
  must not re-derive eligibility from `status`/`lastError`.
- **The mutation returns `Download!`, the whole refreshed row.** It returns neither a boolean nor the
  assigned rows, so `web` can replace the row in place, as `setMusicTorrentFiles` does.
- **`trackDurationMs` is the catalog track's duration** (`MusicTrack.durationMs`), never the
  downloaded file's (`MusicTrackDownload.durationMs`). The two differ in exactly the case this
  feature exists for.
- **The offered tracks are the children whose `lastError.key` is `error.music.not_in_torrent`.**
  The contract adds no separate "assignable tracks" list. `web` filters `musicTracks`.

If any of this has to change: stop, amend `spec.md`, re-approve, re-brief both services
(Article VIII).

## Migrations

1. `165_music_torrent_manual_match`, owned by `api`:
   - `ALTER TABLE media_sources ADD unmatchedFileFacts JSON NULL`
   - `ALTER TABLE music_track_downloads ADD matchedByHand BOOLEAN NOT NULL DEFAULT false`
2. Backfill: none. Null facts are the documented pre-165 state (spec REQ-3, NFR-1). The default
   `false` is correct for every existing row, since no row was ever matched by hand.

Reversibility: dropping both columns loses only the hand-match marker and the stored durations.
Nothing else reads them, so a rollback breaks no other feature.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A hand match written differently from an automatic one (missing `sourcePath`, wrong `relativePath`) | Silent: conversion or filing reads the wrong file, or `136`'s `PERCEPTOR_SOURCE` is empty; the track still reads `COMPLETED` | One shared row-data helper for `scanned` and `assignFiles` (api plan step 2); a test asserts the assigned row's fields equal an automatic match's for the same file |
| The file stays in another sharing album's list after assignment | Silent: the other album's owner assigns the same file again, and two tracks are filed from one file | Remove the path from **every** sharing source's `unmatchedFiles` and facts in the same transaction; a test for a two-album torrent; the consumed check refuses a path any row on the torrent already holds |
| The download folder is deleted between the assignment and the conversion | Conversion fails `convert_interrupted`/file missing, far from the action that caused it | The row is `READY` (active) before the transaction commits, and `finishIfDone` already keeps the folder while any row is active; a test runs `finishIfDone` right after an assignment and expects the folder kept |
| Two owners assign at once | Two tracks share one file, or one track gets two files | `lockAlbum` row lock plus `updateMany` guarded on `status: ERROR, errorKey: not_in_torrent`; a count other than 1 aborts the whole transaction |
| Reusing `ownedTorrentSource` | Every real case answers `selection_closed`, because the torrent is retired | Called out in the api plan; `assertOwnedAlbum` instead; AC-1 runs on a retired-torrent source |
| `web` drops an error into a generic toast | The user sees "Error" and stale data | `web` plan maps every key in the spec's table and refreshes the row on each conflict |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/npm api run lint
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments api
bin/comments web
```

The dev stack is not running on this host; ptor is a separate install. Where `bin/` cannot reach a
running container, run `api`'s typecheck and tests from a throwaway `node:24-alpine` container as uid
1000 with `services/api` bind-mounted. Node 24 is needed for the ESM suites.

Manual pass, on the dev stack against a music torrent with a known gap (AC-1 to AC-9):

1. Add a release of an album whose tracklist differs from the files (a Japanese edition, or a
   compilation edit). After the scan, the album page's download panel lists the unmatched files with
   real durations (AC-3) and a selector per file offering only the `not_in_torrent` tracks.
2. Assign, confirm. Watch the rows go `ENCODING` → `COMPLETED` with "Asignado a mano". The unmatched
   list empties and the download folder is removed afterwards (AC-2, AC-9).
3. Failure paths: call the mutation with a repeated path (AC-4); delete a listed file on disk and
   assign it (AC-5); assign to a `READY` track (AC-6); call as a non-owner (AC-7); start Limpiar and
   assign while it runs (AC-8).
4. On ptor, once the release is deployed there: *Somewhere Back In Time* shows `—` durations and the
   two tracks (AC-1).
