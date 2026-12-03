---
title: Music torrents from the artist page, shared across albums — Implementation Plan
spec_version: 0.1.1
last_updated: 2026-12-02
status: Approved
---

# PLAN: Music torrents from the artist page, shared across albums (`plan.md`)

## Approach

`131` made a music torrent one `MediaSource` that holds its own `infoHash`. This feature splits
that source in two:

- **The torrent** becomes a `MusicTorrent` row: its hash, release, folder and file selection.
- **The album's part** stays a `MediaSource`, with its own track rows, status, scan and unmatched
  files.

Every `131` operation keeps its shape. What changes is the lookup: an operation that acted on "the
source's hash" now goes through `source.musicTorrent`. Operations that only exist because a torrent
is shared ask for the torrent's other sources: Stop, Play, the picker, completion, and deciding
whether Delete is the last one.

**Why a new model, and not dropping `MediaSource.infoHash @unique`.** That index is what makes a
second video add of the same hash fail inside the database. NFR-2 keeps it. Partial unique indexes
do not exist in MariaDB, so making the column non-unique only for music would move a video
guarantee out of the database and into code. `MusicTorrent.infoHash` is nullable and unique. A row
whose torrent `131`'s cleanup already removed from qBittorrent has its hash cleared (`retiredAt`
set). That is how AC-11's re-add creates a fresh row while the old album keeps its history. MariaDB
allows any number of NULLs under a unique index.

**What stays per album, against the spec's suggested shape.** `autoAdded` stays on `MediaSource`,
because it is a decision made for one album. When an album joins a torrent that the fallback added
for another album, the torrent needs the picker (REQ-5). Only the auto-added album falls back to
YouTube (REQ-11); the manual one keeps the picker.

**What is derived, never stored.** "Unassigned files no album matched" (REQ-8, REQ-10) is not
stored. It is computed from three things already there:

- the folder assignment, a pure function of the file paths and the sharing albums' titles;
- each scanned source's `unmatchedFiles`, as `131` writes it;
- the rule: an unassigned file is unmatched by all when it appears in every scanned sharing
  source's `unmatchedFiles`.

A stored copy would have to be rewritten on every scan and every Delete, and would drift.

**Code reused, not reinvented:**

- **Folder assignment (REQ-6).** It is a new pure `torrent-assign.ts` next to `torrent-files.ts`.
  It normalizes with `recording-match.ts`'s `normalizeTitle(...).everything`, and finds a whole-word
  run with the same rule as `music-ranking.ts`'s `containsRun`. That rule is exported, not copied.
- **Ambiguous unassigned files (REQ-6's last rule).** This needs no knowledge of the other album's
  scan. At album A's `scanned`, each unassigned file A matched is checked with the same pure
  `matchFiles` against the tracks of every other sharing album's live rows. If it would match there
  too, A drops it. The facts come from A's own scan report.
- **Artist search.** It is `rankMusicResults` with an artist-only context. A missing album name
  makes the candidate rule require only the artist and a seeder. `IndexerService.search` and its
  `indexer:search:music:<q>` cache are unchanged.
- **The several-album add.** It is `131`'s `attach` turned into a loop:
  - one `makeRoom` per busy album, behind one plural refusal;
  - one `qbittorrent.add` per new torrent;
  - one `MediaSource` per album, each covering its not-`COMPLETED` tracks, as `attach` already
    computes.
- **Unchanged pieces:**
  - **Scan job:** `MusicConvertQueueService.enqueueScan`, `scanStarted`, `scanned` and
    `scanFailed` keep their bodies. Only `scanDetails.files` is narrowed by assignment.
  - **Picker:** `web`'s `MusicTorrentFilesModal`/`MusicTorrentFileTree`, now grouped by
    `albumTitle`.
  - **Search modal:** `SearchMusicTorrentModal`, given an artist mode and an album checklist step.

`worker` and `music` are untouched. The scan already receives an explicit file list
(`musicTorrentScanDetails.files`), so handing it a subset is invisible to it.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `docs` | Copy the contract delta into `docs/spec/graphql-contract.md` (Article VIII) before anyone builds against it |
| 2 | `api` | Migration and backfill. Every other `api` step reads `MusicTorrent` |
| 3 | `api` | Pure `torrent-assign.ts` and the artist-only ranking, with their table tests (NFR-6). No dependency on step 4 |
| 4 | `api` | Move `131`'s torrent paths onto `MusicTorrent`: attach, the tick, completion, controls, cleanup, projection, and `downloads/`' hash lookups. NFR-1 holds at the end of this step, with no new operation yet |
| 5 | `api` | The new surface: `searchMusicArtistTorrents`, `add*ToMusicAlbums`, join, the shared picker, the per-album scan file set, `sharedWithAlbums` |
| 6 | `web` | Artist button and checklist, the picker grouped by album, `/downloads` shared label and Stop/Play warning |

- Steps 3 and 4 can run in parallel inside `api`; they touch different files.
- `web` (step 6) can start once step 1 freezes the contract. Its finish needs step 5 live, to
  verify against a real schema.
- Nothing in `worker`/`music` moves.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved` (`spec_version`
0.1.1). An implementer will be tempted to change these, and must not:

- **`Download.infoHash` for a music row.** It is the torrent's hash, read through `musicTorrent`.
  For a source whose torrent was retired (removed by cleanup), it is `null`. Do not add a second
  field.
- **`Download.awaitingFileSelection`.** It is per torrent now: every sharing row reads the same
  value. `web` opens the same picker from any of them. Do not make it per album.
- **`MusicTorrentFile.selected` for a consumed file (Amendment 0.1.1).** It reads `false`, and
  ticking it is ignored without an error. Adding a `consumed` field would be a contract change.
- **`addTorrentToMusicAlbums` with a single id.** It still answers the plural
  `albums_source_busy`, never `album_source_busy`. `web` handles exactly one key per operation.
- **`musicTorrentScanDetails.files`.** It is narrowed per album. The worker must see no other
  difference: no new field, no new job.
- **`MusicTorrentFile.albumId`/`albumTitle`.** They are computed for every torrent, single-album
  ones included: every file reads that album, as REQ-6 says. `web` shows no group header when
  there is one group.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, re-brief `api` and
`web`.

## Migrations

One Prisma migration, `music_torrent_shared`, in this order:

1. **Create `music_torrents`** with these columns:
   - `id`
   - `infoHash VARCHAR(40) NULL UNIQUE`
   - `downloadUrl TEXT NULL`
   - `releaseTitle TEXT NULL`
   - `downloadPath VARCHAR(500) NOT NULL`
   - `awaitingFileSelection BOOL NOT NULL DEFAULT false`
   - `retiredAt DATETIME NULL`
   - `createdAt`
   - `updatedAt`
2. **Add `media_sources.musicTorrentId INT NULL`**, with a foreign key to `music_torrents(id)` on
   delete `SET NULL`, and an index.
3. **Backfill, in SQL inside the migration:**
   - Insert one `music_torrents` row per `media_sources` row with `musicAlbumId IS NOT NULL`, a
     `kind` in (`TORRENT_SEARCH`, `TORRENT_FILE`) and `infoHash IS NOT NULL`. Copy `infoHash`
     (lowercased), `downloadUrl`, `releaseTitle`, `downloadPath` and `awaitingFileSelection`.
   - Set `musicTorrentId` by joining on the hash.
   - Then set those sources' `infoHash = NULL`.
   - Since 131 sources are one-per-hash, the join is 1:1.
   - A music torrent source with a NULL `infoHash` (none should exist) gets no row and is left as
     it is.
4. **Drop `media_sources.awaitingFileSelection`.** Its only readers were `131`'s music paths. Keep
   `autoAdded` (see Approach).

`MediaSource.downloadPath` keeps its copy of the torrent's folder for every music torrent source.
The scan, `resolveInSource`, conversion and filing all resolve against it. It is never again the
key for deleting the folder; only the torrent's last source does that, through the torrent row.

**Verification.** Run `bin/cli api npx prisma migrate status`, then check two queries against the
dev database, which holds `131` rows:

```sql
-- returns 0
SELECT COUNT(*) FROM media_sources
WHERE musicAlbumId IS NOT NULL AND kind LIKE 'TORRENT%' AND infoHash IS NOT NULL;

-- equals the pre-migration count of 131 torrent sources
SELECT COUNT(*) FROM media_sources WHERE musicTorrentId IS NOT NULL;
```

**Reversibility.** It is not reversible once two albums share one torrent. A down migration would
need one hash per source again, so it is not provided. A rollback before any join is mechanical:
copy the hash back and drop the table.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A video add of a hash a music torrent holds | `MediaSource.infoHash` no longer holds the music hash, so `AttachSourceService`'s `findUnique` finds nothing. qBittorrent gets the same hash twice (it ignores the second add), and the film waits forever on a torrent tagged for an album. No error anywhere | `AttachSourceService` also looks up `MusicTorrent.infoHash` and refuses with `already_attached` naming the album. Test with a fault injection that removes the lookup |
| `torrentCompleted` for a music hash | `handleTorrentCompleted` finds no `MediaSource` by hash, takes the "unknown hash" branch (ignored by design), and the albums never scan. Silent | Look up `MusicTorrent` first, then `MusicTorrentService.completedTorrent(torrentId)`. Test that a completed shared torrent moves every unscanned sharing source to `READY` |
| Resuming a torrent whose consumed inputs are gone (Amendment 0.1.1) | qBittorrent re-downloads deleted files or errors the torrent (NFR-3). No `api` error | Before any `start` after a join or `setFiles`, deselect every file with progress 1 that is missing on disk (`MusicFilesService` resolves inside the downloads root). Live pass in AC-5 |
| AutoRun not firing a second time, after a widened selection completes | The joined album sits in `DOWNLOADING` at 100% with no scan. Silent | The tick's progress sync calls `completedTorrent` for a torrent whose live progress is 1 while a sharing source is still `QUEUED`/`DOWNLOADING`. `completed` is already idempotent. Live pass in AC-5 |
| A non-last Delete removes the folder or the torrent | The other album loses its files mid-download | `unwind` takes the torrent decision from "other sources still reference this torrent", inside the album lock. NFR-6's three tests (join, Delete one, Delete last) inject the fault of dropping the check |
| Two adds of the same hash at once | Two `MusicTorrent` rows, or a `P2002` that orphans a qBittorrent add | Create the torrent row before `qbittorrent.add`. On `P2002`, re-read and join (the `register()` precedent). A failed add deletes the torrent row only when no other source joined it in the meantime |
| Lock order across several albums | A deadlock between an artist add of {A, B} and an album add on B joining A | Always lock albums in ascending id, then the torrent row |
| A shared torrent with sources in different albums whose `/downloads` progress disagrees | One album row reads 100% while another reads its own derived status | Progress comes from the torrent's single live reading for every sharing row. Status stays per album by design (REQ-3) |
| Backfill hash case | A `131` row stored an uppercase hash. The new lookup `WHERE infoHash = lower(?)` misses it, and the torrent never completes | Lowercase in the backfill. Every new write lowercases, as `053` established |
| Deriving "unmatched by every album" over a changing set | A Delete removes the source that had matched an unassigned file, so the file now reads unmatched on the remaining rows and can block the folder deletion | Accepted. That file really is unclaimed by every album still sharing. The folder is kept, like any other unmatched file in `131` |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/comments api
bin/cli api npx prisma migrate status
bin/cli web npx --no -- tsc --noEmit
bin/comments web
bin/npm web run lint
```

`git diff services/api/src/schema.gql` must show exactly the delta in `spec.md`: two
`MusicTorrentFile` fields, `Download.sharedWithAlbums`, one query and two mutations.

**Manual pass.** It needs a music indexer in Prowlarr, which is the same blocker as `131` T018, and
an admin session in the built-in browser.

1. **AC-12, first.** Before migrating, note one `131` torrent row in `/downloads`. After the
   migration, check that its progress, Stop/Play and completion still work.
2. **AC-1, AC-2, AC-3.** On an artist page, click "Buscar torrent", add a discography and tick
   three albums. Confirm one entry in qBittorrent (`torrent.<DOMAIN>`) and three rows in
   `/downloads` naming each other. Open the picker and check the album labels and "Unassigned".
3. **AC-4.** Let it complete and watch each album's tracks go to `ENCODING` and then `COMPLETED`.
   Spot-check one track's `filePath` against its folder.
4. **AC-5.** On a fourth album page, add the same release. The picker opens, and ticking its
   folder downloads only that folder. Confirm in qBittorrent that the earlier albums' consumed
   files are unticked and nothing is re-fetched.
5. **AC-6, AC-7.** Test Stop on a shared row, then Delete one album, then Delete the last one.
6. **AC-8, AC-9, AC-10.** The three refusals. AC-9 needs a film with a known magnet.
7. **AC-11.** Re-add a release `131`'s cleanup already removed.
8. **AC-13.** With `music_torrent_fallback_enabled` on.
