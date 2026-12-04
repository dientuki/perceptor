---
title: Music torrents from the artist page, shared across albums — api slice
service: api
last_updated: 2026-12-03
status: Approved
---

# PLAN: Music torrents from the artist page, shared across albums — `api` (`api/plan.md`)

## Scope

`api` owns all of this feature's behaviour:

- the `MusicTorrent` model and its migration;
- the artist search;
- the several-album add and the join;
- the shared picker and the folder assignment;
- completion and the scan file set for each album;
- the shared Stop, Play and Delete and the cleanup;
- the projection's `sharedWithAlbums`;
- keeping videos and `131`'s single-album torrents unchanged (NFR-1, NFR-2).

`api` does **not** change the worker's `music-torrent-scan` job, its payload or the four
service-only operations' signatures. The worker keeps scanning one album at a time from the
`files` list `api` hands it. `api` does not touch `music`. All UI is `web`'s.

Read `../spec.md`, including § Amendments 0.1.1, and `../plan.md` first: the Approach, Migrations
and Risks sections there are binding. Writes are confined to `services/api/`.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | New `MusicTorrent` model. Adds `MediaSource.musicTorrentId` and its relation, drops `MediaSource.awaitingFileSelection` |
| `prisma/migrations/<ts>_music_torrent_shared/migration.sql` | New | Table, column, backfill, drop: see `../plan.md` § Migrations |
| `src/music-acquisition/torrent-assign.ts` (+ `.spec.ts`) | New | Pure REQ-6 assignment: `assignFiles(paths, albums) → Map<path, albumId \| null>` |
| `src/indexer/music-ranking.ts` (+ spec) | Modified | `MusicRankingContext.album` becomes `string \| null`; artist-only candidate rule; `containsRun` exported |
| `src/music-acquisition/torrent-files.ts` (+ spec) | Modified | `preselectShared(files, assignment, currentlySelected, unscannedAlbumIds)` beside `preselect` (Amendment 0.1.1) |
| `src/music-acquisition/music-torrent.service.ts` | Modified | Everything keyed by hash moves to `MusicTorrent`. Adds `searchArtist`, `addToAlbums`, join, shared `files`/`setFiles`, `completedTorrent`, the narrowed `scanDetails` and the cross-album check in `scanned` |
| `src/music-acquisition/music-torrent.resolver.ts` | Modified | `searchMusicArtistTorrents`, `addTorrentToMusicAlbums`, `addMagnetToMusicAlbums` |
| `src/music-acquisition/entities/music-torrent-file.entity.ts` | Modified | `albumId: Int` and `albumTitle: String`, both nullable |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `torrentOf`, `stopTorrent`/`startTorrent` act on every sharing source; `unwind` decides torrent and folder removal from the remaining sharing sources; `downloadsForMusic` reads the hash and selection from the torrent and fills `sharedWithAlbums` |
| `src/music-acquisition/music-torrent-cleanup.service.ts` | Modified | REQ-10: removes the torrent and folder only when every sharing source is settled; derives the unassigned-unmatched set; retires the row |
| `src/music-acquisition/music-fallback.service.ts` | Modified | REQ-11: a pick whose hash backs a live `MusicTorrent` falls back to YouTube without attaching |
| `src/music-acquisition/music-download.projection.ts` (+ spec) | Modified | `sharedWithAlbums`; the unmatched list (own assigned ∪ unassigned unmatched by all) |
| `src/downloads/entities/download.entity.ts` | Modified | `sharedWithAlbums: [String!]!`, `[]` on every video row |
| `src/downloads/downloads.service.ts` | Modified | `handleTorrentCompleted` and `writeBackLiveStates` look up `MusicTorrent` by hash before treating a hash as unknown |
| `src/acquisition/attach-source.service.ts` | Modified | The collision check also refuses a hash held by `MusicTorrent` (see `../plan.md` § Risks, first row) |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_ALBUMS_REQUIRED`, `MUSIC_ALBUMS_SOURCE_BUSY` (`{albums}`) |
| `src/music-acquisition/testing/music-prisma.fake.ts` | Modified | `musicTorrent` delegate. Cascades `MusicAlbum` → `MediaSource`, and `SET NULL` on `musicTorrentId` |
| `services/api/CLAUDE.md` | Modified | `music-acquisition/` torrent bullet: shared torrents, `MusicTorrent`, assignment |

## Existing code to reuse

- **`music-torrent.service.ts`'s `attach`.** Its body (covered tracks, superseded rows,
  `qbittorrent.add` with `stopCondition`, rollback on a failed add) becomes the per-album half of
  `addToAlbums`. Do not write a second copy. Make `attach(albumId, …)` a call to
  `addToAlbums([albumId], …)`, which keeps the singular error key on the singular path. The
  singular mutations still throw `album_source_busy`; only the plural ones throw
  `albums_source_busy`.
- **`makeRoom` and `alreadyAttached`.** Keep them for the video-hash refusal and the `force`
  unwind. Their holder lookup now checks two places: `MediaSource.infoHash` (video) and then
  `MusicTorrent.infoHash` (join).
- **`MusicAcquisitionService.lockAlbum` and `activeSource`.** These stay the busy test for each
  album. Lock the albums in ascending id, then the torrent row with `SELECT … FOR UPDATE` through
  `$queryRaw`, the `lockAlbum` precedent.
- **`applySelection`.** It is the only writer of file priorities. The consumed-file deselection
  (Amendment 0.1.1) feeds it a smaller `selected` set. It does not call `setFilePriority` itself.
- **`MusicFilesService`.** It answers whether a completed file still exists on disk, with
  `sourceDir` plus a stat inside `resolveFromRoot`. Add one method if none fits; never use a raw
  `fs` call outside it.
- **`torrent-match.ts`'s `matchFiles`.** Reuse it for REQ-6's last rule: run it on the candidate
  unassigned file against another album's tracks. No second matcher.
- **`recording-match.ts`'s `normalizeTitle`** and `music-ranking.ts`'s `containsRun` for the
  folder assignment.
- **`MusicTorrentCleanupService.finishIfDone`.** It stays the one entry point, now keyed by source.
  It resolves the torrent and decides for the whole torrent.
- **`resolveInfoHash`** and `parseMagnet` for the plural mutations, exactly as the singular ones
  use them.
- **The `P2002` re-read in `MoviesService.register()`.** Copy the pattern for two concurrent
  creates of one `MusicTorrent`.

## Steps

1. **Schema and migration** (`../plan.md` § Migrations).
   - Add the `musicTorrent` delegate to `music-prisma.fake.ts`.
   - Run `bin/npm api run prisma:generate`, then restart `api`. In `131` a stale client failed
     every tick until this was done.
2. **`torrent-assign.ts`, pure** (REQ-6).
   - Normalize each folder segment of a path (never the file name).
   - Find each album title as a whole-word run. A folder naming several albums goes to the longest
     title; a tie goes to `null`.
   - The deepest folder that names an album wins over its parents, so that `Artist - Discography/
     1997 - OK Computer/CD1/01.flac` is *OK Computer*.
   - A single album gets every file.
   - NFR-6 table: year-prefixed folders, `CD1`/`CD2`, deluxe beside the original, a live album
     containing a studio title, a folder naming nothing, a flat torrent.
3. **`music-ranking.ts`.** With `album: null`, `isMusicCandidate` requires a seeder and the artist
   run, and `nameRuns`/`isPack` read only the artist. The tests cover that a discography is a
   candidate and that the single-album rule is unchanged.
4. **Move `131` onto `MusicTorrent`, with no new behaviour** (NFR-1 gate). Each reader below gets
   the hash, URL, folder and selection state from `source.musicTorrent`:
   - `attach` creates the torrent row before `qbittorrent.add` and links the source.
   - `tick` and `checkMetadata` iterate torrents with a `PENDING` source.
   - Metadata arrival and the timeout are per torrent. The timeout clock is `MusicTorrent.createdAt`;
     the timeout fails every `PENDING` source of the torrent.
   - `syncProgress` reads the torrent's live progress once and writes it to every started source.
   - `completed` becomes `completedTorrent(torrentId)`. It runs `131`'s per-source body for every
     sharing source in a completable status, stops the torrent once and enqueues one scan per
     source.
   - The controls, `unwind`, cleanup and the projection.
   - `downloads/`' hash lookups and `AttachSourceService`'s collision check.
   - Every `131` spec must stay green, with only its fixtures adapted to the new rows.
5. **Join** (REQ-4).
   - `addToAlbums` looks up a live `MusicTorrent` (`infoHash` set). If one exists, check
     `qbittorrent.info(hash)`.
     - **qBittorrent still holds it.** Join: create the album's source on that torrent with no
       `add`.
       - If another sharing source is past `PENDING`, the metadata is known: set
         `awaitingFileSelection = true` at once.
       - Otherwise the tick decides, and with more than one source it always opens the picker.
     - **qBittorrent lost it.** Retire the row (`infoHash = null`, `retiredAt = now`) and create a
       new torrent for this add's albums.
   - An album already sharing the torrent with an active source is a no-op. With a finished or
     `ERROR` source, unwind that one source as a non-last Delete and give it a fresh one.
6. **Several albums** (REQ-2).
   - `addToAlbums(albumIds, input, userId)` first validates the ids: non-empty, no duplicates,
     owned. Any failure answers `albums_required` or `not_available`.
   - Then it collects the busy albums. Without `force` it throws `albums_source_busy`, with
     `albums` set to the busy titles joined with `, `, in `albumIds` order. With `force` it unwinds
     each busy album's active source first, as `makeRoom` does today.
   - Then one `add` (or a join) and one source per album.
   - It returns `Download`s in `albumIds` order through `acquisition.download`.
7. **Shared picker** (REQ-5, Amendment 0.1.1).
   - `files(sourceId)` resolves the torrent, lists files once and computes the assignment over
     every source on the torrent. Each file gets `albumId`/`albumTitle`.
   - The preselection is `preselect` for one source and `preselectShared` for more than one.
   - A completed file missing on disk reads `selected: false`.
   - `setFiles` drops consumed files from the wanted set, then validates:
     - every listed path is a file of the torrent;
     - every sharing source not yet scanned has at least one selected audio file that is assigned
       to it or unassigned;
     - otherwise it answers `torrent_no_audio_selected`.
   - It then applies the selection through `applySelection`, resuming the torrent unless held.
     `held` is true when any sharing source is `PAUSED` by the user.
   - Every sharing source in `PENDING` moves to `QUEUED` (or `PAUSED` when held), and
     `awaitingFileSelection` is cleared.
8. **Per-album scan** (REQ-6, REQ-7, NFR-4).
   - `scanDetails.files` keeps the selected audio and `.cue` files assigned to this source's album
     or unassigned.
   - In `scanned`, before writing, drop every match on an unassigned file that `matchFiles` would
     also match against the live rows of another sharing album. Such a file stays in this source's
     `unmatchedFiles`.
   - A `SCANNED` source is never re-enqueued (Amendment 0.1.1).
9. **Second completion.** In `syncProgress`, a torrent whose live progress is 1 while a sharing
   source is still `QUEUED` or `DOWNLOADING` calls `completedTorrent`. This covers AutoRun not
   firing again (`../plan.md` § Risks).
10. **Shared controls** (REQ-9).
    - Stop and Play act on the torrent once, then write `PAUSED`/`QUEUED` to every sharing source
      and its rows. Lock the albums in ascending id.
    - `unwind` of a source whose torrent other sources still reference:
      - does not remove the torrent or delete the folder;
      - withdraws only that source's scan and conversions;
      - never deletes a torrent payload file;
      - deletes only `.convert.part` scratch files.
    - The last source removes the torrent with its files, deletes the folder and deletes the
      `MusicTorrent` row.
    - `setEdition` and the last owner's removal already go through `unwind`.
11. **Cleanup** (REQ-10).
    - `finishIfDone(sourceId)` resolves the torrent and returns nothing unless every sharing source
      is settled with no active row.
    - It then removes the torrent (without files) and retires the row.
    - It deletes the folder only when there is no unmatched assigned file on any source, no
      unassigned file unmatched by every scanned source, and no `ERROR` row of any source still
      holding its input.
12. **Projection** (REQ-8).
    - `sharedWithAlbums` lists the titles of the other albums whose sources reference the same
      torrent row, ordered by title.
    - `unmatchedFiles` is the source's own assigned unmatched files plus the unassigned files every
      scanned sharing source left unmatched.
    - Every sharing row takes its progress and speed from the torrent's one live reading.
13. **Artist search and the plural mutations** (REQ-1, REQ-12).
    - `searchArtist(artistId, query, userId)` checks `assertMusicEnabled` and that the caller
      follows the artist (`not_available` otherwise).
    - The query defaults to the artist's name.
    - It uses `IndexerService.search(q, MUSIC_CATEGORIES)` and `rankMusicResults(rows,
      { artist, album: null })`.
14. **Fallback** (REQ-11). In `MusicFallbackService`, before `attach`, a pick whose lowercased hash
    matches a live `MusicTorrent` goes to `fallBackToYoutube` with a log line. On a shared torrent,
    `onMetadata` unwinds only the auto-added sources (as non-last Deletes) and falls them back.
15. **Docs.** Update the `music-acquisition/` torrent bullet in `services/api/CLAUDE.md`.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta, checked by `git diff src/schema.gql`. That
diff must show only the two `MusicTorrentFile` fields, `Download.sharedWithAlbums`,
`searchMusicArtistTorrents`, `addTorrentToMusicAlbums` and `addMagnetToMusicAlbums`.

Every error row in the delta's table must be thrown with its key and parameters through
`i18nError`. In particular:

- `albums_source_busy` with `albums` comma-separated;
- `albums_required` for an empty list and for a duplicated id;
- `already_attached`/`already_attached_season` for a video-held hash on both the singular and
  plural music mutations;
- the reverse of that: a video add of a music-held hash is refused with `already_attached`, naming
  the album title.

The service-only `musicTorrentScan*` operations keep their signatures. `Download.infoHash` on a
music row is the torrent's hash, or `null` once the torrent is retired.

## Tests

- **`torrent-assign.spec.ts`**: NFR-6's table. It defends against a file landing in the wrong
  album, which silently fills album B's tracks from A's folder (AC-4).
- **`music-ranking.spec.ts`**: the artist-only candidate. A wrong rule hides every discography or
  marks everything a candidate.
- **`torrent-files.spec.ts`**: `preselectShared`. It must not select an unticked album's folder,
  and must keep the earlier selection.
- **`music-torrent.service.spec.ts`**:
  - join versus re-add after retire;
  - the busy refusal naming titles;
  - `force` unwinding only the busy albums;
  - a concurrent create (`P2002`) joining;
  - a failed `add` rolling back only an unjoined torrent row;
  - the consumed-file deselection before resume.
- **`music-torrent-scan.spec.ts`**:
  - `scanDetails` narrowed per album;
  - the ambiguous unassigned file (AC-10) matched by neither;
  - a `SCANNED` source not rescanned on a second completion;
  - `completedTorrent` readying every unscanned sharing source and only those.
- **`music-torrent-controls.spec.ts`**: NFR-6's three. Fault-inject the "other sources remain"
  check and see the first Delete remove the torrent. Also Stop and Play reaching both albums.
- **`music-fallback.service.spec.ts`**: a pick backing a live shared torrent falls back without
  attaching. On a shared torrent's metadata, the auto-added source falls back and the manual one
  keeps the picker.
- **`attach-source.service.spec.ts`**: a film add of a music-held hash is refused (the silent
  collision in `../plan.md` § Risks).
- **`downloads.service.spec.ts`**: `torrentCompleted` with a music hash reaches
  `completedTorrent`, and an unknown hash is still ignored.
- **`music-download.projection.spec.ts`**: `sharedWithAlbums` and the unmatched union.
- **Not owed a test:**
  - The migration SQL. It is verified by the two count queries in `../plan.md` and by AC-12's
    live pass; a Jest test cannot run MariaDB here.
  - The resolver wiring. It is checked by the `schema.gql` diff.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit        # 0 errors
bin/npm api test                            # green; every 131 suite still passes
bin/npm api run lint                        # no new finding in touched production files
bin/comments api                            # PASS
bin/cli api npx prisma migrate status       # up to date
git diff services/api/src/schema.gql        # exactly the spec's delta
```

## 0.2.0: automatic selection and folder choices

Read `../spec.md` § Amendments 0.2.0 (REQ-5's automatic selection and correction, REQ-6's "User's
choice first") and `../plan.md` § 0.2.0 first; its Approach and Risks are binding. Everything above
is already implemented and stays.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicTorrent.folderAlbums Json?` |
| `prisma/migrations/<ts>_music_torrent_folder_albums/migration.sql` | New | `ADD COLUMN folderAlbums JSON NULL`, no backfill |
| `src/music-acquisition/torrent-assign.ts` (+ spec) | Modified | `assignFiles(paths, albums, choices = [])`; `FolderChoice` type; `folderChoicesOf(json)` parser |
| `src/music-acquisition/torrent-files.ts` (+ spec) | Modified | `autoSelectShared(...)` beside `preselectShared` |
| `src/music-acquisition/music-torrent.service.ts` | Modified | `sharingAlbums` also returns the choices; `scanAssignment`, `sharedView` pass them; `onMetadata`'s automatic path; the join's awaiting block removed; `setFiles(…, folderAlbums)`; `musicTorrentAlbums`; the shared commit tail |
| `src/music-acquisition/music-torrent.resolver.ts` | Modified | `musicTorrentAlbums` query; `folderAlbums` argument |
| `src/music-acquisition/entities/music-torrent-album.entity.ts` | New | `MusicTorrentAlbum` object type |
| `src/music-acquisition/dto/music-torrent-folder-album.input.ts` | New | `MusicTorrentFolderAlbumInput` (put it where `131`'s inputs live, if not `dto/`) |
| `src/music-acquisition/music-torrent-cleanup.service.ts` | Modified | `unclaimedFiles(sources, albums, choices)`; `finish` loads the torrent's choices |
| `src/music-acquisition/music-download.projection.ts` (+ spec) | Modified | `sharedTorrentFacts` takes the torrent's choices |
| `src/music-acquisition/music-acquisition.service.ts` | Modified | `sharingByTorrent` selects `musicTorrent.folderAlbums` and hands it to `sharedTorrentFacts` |
| `src/music-acquisition/testing/music-prisma.fake.ts` | Modified | `folderAlbums: null` default on the torrent delegate |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_TORRENT_ALBUMS_WITHOUT_AUDIO` (`{albums}`), `MUSIC_TORRENT_FOLDER_ASSIGNMENT_INVALID` |
| `services/api/CLAUDE.md` | Modified | The "Shared torrents (`132`)" sub-bullet: automatic selection, folder choices |

### Existing code to reuse

- **`assignFiles`** stays the only assignment. Do not add a second function that "applies choices
  on top" of its result in some callers: the choices go *into* it.
- **`unmatchedFilesOf`/`unmatchedList`** are the precedent for parsing a JSON column defensively.
  `folderChoicesOf` drops any entry that is not `{ folder: string, albumId: number | null }`.
- **`preselectShared`** gives the automatic selection's set. `autoSelectShared` decides only
  *whether* it may be used, and returns that set when it may.
- **`setFiles`'s tail** (`applySelection`, the guarded `awaitingFileSelection` update,
  `releasePending`). Extract it once as a private `commitSelection(torrent, list, wanted, choices?)`
  and call it from `setFiles` and from `onMetadata`'s automatic path.
- **`sharedView`** already returns `albums`, `titles`, `assignment`, `unscanned` and `consumed`.
  Extend it with the choices and each unscanned album's `trackCount` (the existing
  `trackCount(albumId)`), and use it in `onMetadata` too, so the decision and the picker read the
  same view.
- **`ownedTorrentSource`** for `musicTorrentAlbums`' ownership check, as `files` uses it.

### Steps

1. **Column.** Migration, `prisma:generate`, restart `api` (`131`'s lesson: a stale client fails
   every tick). Fake delegate default.
2. **`assignFiles` with choices** (REQ-6).
   - A choice applies to a path when the path starts with `choice.folder + "/"`. The deepest
     matching choice wins.
   - A choice whose `albumId` is not null and not among `albums` is ignored.
   - A single album still gets every file, before choices are read (NFR-1).
   - A path with an applicable choice takes it (album or null) and skips the naming rules; any
     other path keeps the existing rules.
3. **Every caller passes the choices.** `sharingAlbums(torrentId)` also returns
   `choices: FolderChoice[]` from `folderChoicesOf(torrent.folderAlbums)`. Then:
   - `scanAssignment` and `sharedView` pass them;
   - `MusicTorrentCleanupService.finish` reads the torrent's `folderAlbums` and passes them to
     `unclaimedFiles`;
   - `sharingByTorrent` selects `folderAlbums` and `sharedTorrentFacts` passes it to its own
     `assignFiles` and `unclaimedFiles` calls.
4. **`autoSelectShared`** (REQ-5), pure, in `torrent-files.ts`:
   - Input: files, assignment, `unscanned: Map<albumId, trackCount>`, current selection, consumed.
   - Count each unscanned album's assigned audio files (all of the torrent's audio, not only
     selected ones).
   - Answer `null` when any unscanned album has 0, or more than its track count.
   - Answer `null` when an audio file is unassigned and some unscanned album has fewer than its
     track count.
   - Otherwise answer `preselectShared(...)`'s set minus the consumed files.
5. **`onMetadata`.** For `sharing > 1`, before the existing fallback-and-await block, build the
   `sharedView` and call `autoSelectShared`. On a set, `commitSelection` it and return. Keep the
   existing path for `sharing === 1` (NFR-1) and for `null` (auto-added sources fall back, then
   await).
6. **The join.** Remove `attachAll`'s `metadataKnown` block that sets `awaitingFileSelection`. The
   joined source stays `PENDING`, and the tick's existing `PENDING` scan runs `onMetadata` for its
   torrent. Check that a torrent with sources past `PENDING` and one new `PENDING` source is picked
   up (`liveTorrent` and the `awaitingFileSelection` skip are the only filters today).
7. **`setFiles(sourceId, paths, userId, folderAlbums?)`** (REQ-5):
   - Validate `folderAlbums` before anything else; any failure is
     `torrent_folder_assignment_invalid`:
     - the torrent backs more than one album (a non-empty list on a single-album torrent is
       refused);
     - `folder` (trailing slash stripped) is a proper prefix folder of at least one listed path;
     - `albumId` is null or a sharing album not yet scanned;
     - no audio file under the folder is currently assigned to a scanned album.
   - Merge: stored choices, each replaced by an entry for the same folder.
   - Recompute the assignment with the merged choices, then validate the selection: no audio at
     all is `torrent_no_audio_selected`; unscanned albums with no audio assigned to them and no
     unassigned audio is `torrent_albums_without_audio`, `albums` their titles sorted and joined
     with `, `.
   - `commitSelection`, which writes `folderAlbums` (the merged list) in the same guarded update
     that clears `awaitingFileSelection`.
8. **`musicTorrentAlbums(sourceId, userId)`.** `ownedTorrentSource`, then each sharing album with
   `id`, `title`, `trackCount` and `scanned` (its source on this torrent is not in `PRE_SCAN`),
   ordered by title. A single-album torrent returns its one album.
9. **Resolver and keys.** The query, the argument, the two keys with their English messages.
   Regenerate `schema.gql`.
10. **Docs.** Update `services/api/CLAUDE.md`'s shared-torrent sub-bullet.

### Contract obligations

`git diff src/schema.gql` against the state before this section shows only `MusicTorrentAlbum`,
`MusicTorrentFolderAlbumInput`, `musicTorrentAlbums(mediaSourceId: Int!)` and the optional
`folderAlbums` argument. `musicTorrentAlbums` throws only `not_available`.
`torrent_albums_without_audio` carries `albums`; `torrent_folder_assignment_invalid` carries no
parameter.

### Tests

- **`torrent-assign.spec.ts`**: a choice overriding a folder name; a nested choice beating its
  parent's; a choice to null; a choice naming a departed album ignored; the single-album rule
  unaffected by choices. These defend AC-15 and the first risk in `../plan.md` § 0.2.0.
- **`torrent-files.spec.ts`**: `autoSelectShared` against the *Black Mages* layout (three albums:
  `null`; albums I and III only: `null` because I holds 21 for 10), a clean two-of-nine discography
  (the set, unticked folders off), an album short by one with a `Bonus/` folder (`null`), a
  consumed file left out.
- **`music-torrent.service.spec.ts`**:
  - `onMetadata` with a complete assignment applies the selection and moves every `PENDING` source
    to `QUEUED` without setting `awaitingFileSelection`;
  - a join with metadata known leaves the torrent not awaiting and the new source `PENDING`;
  - `setFiles` refusing each invalid `folderAlbums` case and leaving choices and priorities
    untouched (AC-17);
  - `setFiles` naming the starved album (AC-16) and accepting after the choice (AC-15), with the
    stored choices then visible in `files`;
  - `musicTorrentAlbums`' `scanned` flag.
- **`music-torrent-scan.spec.ts`**: `scanDetails` honours a stored choice.
- **`music-download.projection.spec.ts`** and the cleanup's `unclaimedFiles`: a choice that
  contradicts a folder name moves the file between rows' unmatched lists.
- **Not owed a test:** the migration (one nullable column) and the resolver wiring (the
  `schema.gql` diff).

### Done when

The same commands as § Done when above, with `schema.gql` showing only the 0.2.0 additions over
the 0.1.x surface.
