---
title: Music Album Genre Edit and Retag — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-12
status: Implemented         # 0.1.1 and 0.2.0 Implemented 2026-12-12
---

# PLAN: Music Album Genre Edit and Retag (`plan.md`)

## Approach

Two independent pieces that meet at one function.

**Hand genres** live in their own table (`MusicAlbumGenreOverride`), never in `music_album_genres`.
That is what makes REQ-3 free: enrichment (`services/api/src/music/music-enrichment.service.ts`)
and the metadata backfill (`music-metadata-backfill.service.ts`) keep upserting catalog rows exactly
as they do now and never see the override, and REQ-4's reset is a delete with no catalog call. The
alternative, rewriting `music_album_genres` plus a "edited" flag, would have needed a guard in every
writer of that table, present and future, and loses the catalog list on reset. Two readers change:
the album row mapping (`services/api/src/music/rows.ts`, `genreNames`/`GENRE_INCLUDE`) and
`MusicFilingService.genres` (`music-filing.service.ts`), plus the `GENRES` view and genre filter of
`MusicLibraryService.page` (`music-library.service.ts`).

**Retag** reuses `128`'s filing end to end, minus the copy. `api` builds the tags with the same
code the filing uses: `MusicFilingService.tags()`/`genres()` are extracted into one tag builder that
takes provenance as an optional input, so a filing and a retag can never disagree on a tag (REQ-6).
The cover comes from the same `MusicCoverService.stage(album, size)`, and the media-server notify
from the same code `settleAlbum` runs, extracted so the retag calls it once (REQ-11). Run and item
rows copy `123`'s `LibraryTagMigration`/`LibraryTagMigrationItem` shape (claim → started →
finished, idempotent settle, requeue after worker boot from `ProcessJobsService`'s
`reconcileOrphanedEncodes`) but are per album and owner-triggered, not admin-only.

On the worker, a new `music-retag` job runs on the existing `music-convert` queue and worker
(`services/worker/src/index.ts`, concurrency 1, NFR-3). It reuses `writeMusicTags` and
`music_tag.py` with two new request flags: keep the file's own `PERCEPTOR_*` values (read before the
clear, written back verbatim, `PERCEPTOR_VERSION` included) and keep the embedded picture when no
cover is sent (REQ-7). The audio check is `128`'s `audioPacketMd5`, moved out of
`music-file.job.ts` into `src/music/` so both jobs use one function. The write is in place on the
library file, which is what the Article XII amendment authorises.

Acquisition refusal (REQ-12) is one `api` helper, `assertNotRetagging(tx, albumId)`, called right
after `lockAlbum` in the acquisition entry points only: not inside `lockAlbum` itself, which Stop,
Play, Discard and the torrent ticks also take, and which must keep working during a retag.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | Article XII exception 4 (NFR-1) lands first, through `/constitution`; no code may write a library music file before it. Also the `144` section of `docs/spec/graphql-contract.md`. |
| 1 | `api` | Owns the migration, the backfill and every operation in the contract; the worker's queries do not exist until it ships. |
| 2a | `worker` | Consumes `musicRetagItem`/`musicRetagItemStarted`/`musicRetagItemFinished` and the job name/payload. |
| 2b | `web` | Consumes `setMusicAlbumGenres`, `retagMusicAlbum`, `MusicAlbum.genresEdited`/`lastRetag`. |
| 3 | `[verify]` | Manual pass on a dev library, AC-1…AC-13. |

2a and 2b run in parallel once step 1's schema is generated; neither reads the other. The worker
can be built and unit-tested against the frozen contract before step 1 finishes, but not run.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`setMusicAlbumGenres(genres: null)` means reset.** It looks like a footgun next to an empty
  list; an empty list is a validation error (`genres_invalid`) on purpose, so "no genres" and "back
  to the catalog" cannot be confused.
- **`MusicRetagItemDetails.tags.provenance*` is always null.** The worker must not fall back to
  writing nothing for `PERCEPTOR_*`: null here means "keep the file's", which is a worker-side read.
  `api` must not try to recompute provenance from the download row (an adopted-at-filing or
  discarded row may not exist).
- **No cancel message for a retag.** Removing the album (REQ-13) only makes the next
  `musicRetagItem` answer `download_gone`; an item already writing is never aborted, because
  aborting an in-place mutagen save is the one way this feature can damage a file.
- **`retag_running` is a new key reused on acquisition entry points.** Do not invent a second
  `album_retagging` key for them.
- **`total` counts adopted tracks** (`skippedAdopted` is part of `processed` from the start).

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief every
service listed in `services:` (Article VIII).

## Migrations

1. `<timestamp>_music_album_retag` (api):
   - create `music_album_genre_overrides` (`albumId`, `genreId`, `position`; PK `(albumId, genreId)`,
     unique `(albumId, position)`, FKs cascade);
   - add `music_tracks.fileAdopted BOOLEAN NOT NULL DEFAULT false`;
   - create `music_album_retags` and `music_album_retag_items` (FKs to album/track cascade).
2. Backfill of `fileAdopted`, in the same migration's SQL (REQ-8 rule): set `true` for every
   `music_tracks` row with `filePath IS NOT NULL` and no `music_track_downloads` row with
   `filedAt IS NOT NULL` for that track. Verified with
   `bin/mysql -e "select fileAdopted, count(*) from music_tracks where filePath is not null group by 1"`
   before and after on a dev database with at least one adopted album.

Reversibility: dropping the three tables and the column loses hand lists and retag history only;
no library file depends on them. A rollback after a retag ran leaves the files with their new tags,
which is the point.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Enrichment or a later spec writes the hand list away | Silent: page reverts to catalog genres, next retag writes them | Override in its own table; `music-enrichment.service.spec.ts` asserts the override survives an enrichment pass (NFR-6). |
| Filing and retag build tags differently | Silent: a retag changes tags a filing would not, or vice versa | One extracted tag builder used by both; spec test asserts identical output for the same track with provenance stripped. |
| `PERCEPTOR_*` lost on rewrite | Silent: provenance gone from every retagged file | Python keep-provenance flag, tested per container (MP3 TXXX, Vorbis, FLAC, MP4 freeform). |
| Cover removed when staging fails | Silent: album art disappears in the player | Keep-picture flag when `coverPath` is null; tested per container (REQ-7, AC-12). |
| Crash mid in-place write | One file's header damaged, no copy | Accepted by Article XII exception 4; pre-check + post-check `audioPacketMd5`; mismatch reported as `retag_audio_changed`, never re-written. |
| Adopted file retagged | User's own file rewritten | `fileAdopted` set at both adoption points (`adoptHeld`, `filed(adopted: true)`); items never created for it; test in `music-retag.service.spec.ts`. Known accepted gap: pre-144 filing-time adoptions (REQ-8). |
| Genre view and filter disagree with the page | Album shows `Indie Rock` but filter by it is empty | One `effectiveGenre` where-builder used by the `GENRES` count and the `genre` filter; test both. |
| Retag left `RUNNING` forever | Button stays disabled with no error | Item orphan rule (NFR-4) from the worker-boot reconcile; run settles when every item has an outcome. |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments
bin/cli api npx prisma migrate status
```

Manual pass (dev stack, a dev-only music library: see the memory note that dev shares the
production library at `/mnt/perceptor`, so point `path_music` at a throwaway folder first):

1. File an album of 3 FLAC + 1 MP3 tracks; adopt a second album from a hand-copied folder.
2. AC-1: edit genres to `Indie Rock, Synth-pop` from the album page; check a second owner's page
   and "Mi música" → Géneros.
3. AC-2/AC-3: retag; `metaflac --list`, `ffprobe -show_format` on the MP3, `ffmpeg -i f -map 0:a
   -c copy -f md5 -` before/after; set `music_genres_max` = 1 and retag again.
4. AC-4: run the metadata backfill (`api` boot) and confirm the hand list stays; reset.
5. AC-5…AC-7: retag the adopted album (sha256 unchanged), delete one file by hand, `chmod 444`
   another.
6. AC-8/AC-9: start a download and press retag; during a retag, add a magnet; call
   `setMusicAlbumGenres` with 11 names and as a non-owner.
7. AC-10: watch `api` logs for one `notifying the media server` line.
8. AC-11: `docker compose kill worker` mid-retag twice.
9. AC-12: block `coverartarchive.org` (no network on `api`) and retag.
10. AC-13: `grep -rn "keepProvenance\|music-retag" services/*/src --include=*.ts`.

---

# 0.2.0 — hand album title and folder rename (REQ-16..REQ-22)

## Approach (0.2.0)

**The hand title is a column beside the catalog one, never a write to it.** `MusicAlbum.title`
stays the catalog title and every existing reader of it keeps reading it. That is what makes REQ-17
and REQ-18 hold without touching any matcher: enrichment, `findMusicBrainz`, `reenrich`, the
dedup pass, the catalog links, the discography re-read, `torrent-assign.ts`'s folder match,
`MusicTrackDownloadDetails.albumTitle` (sent to `music` for the YouTube match) and the fallback's
`names` all read `album.title` straight from Prisma today and must keep doing so. The new nullable
`titleOverride` is read through **one** helper, `effectiveAlbumTitle(row)`, and only by display and
by what is written into the library: `toMusicAlbum` (`rows.ts`, so GraphQL `MusicAlbum.title`),
the calendar, the new releases carousel, `/downloads` (`music-download.projection.ts`), the tag
builder's `ALBUM` (`music-file-tags.ts`) and the folder rule (`MusicLibraryPathsService`). The
alternative, overwriting `title` and keeping the catalog one aside, would have needed every catalog
writer and every matcher to switch columns, and a missed one fails silently by matching on the
user's title.

**The rename is a retag with a first step.** A title change on a filed album creates one
`MusicAlbumRetag` with the rename columns set and **no items**; `api` enqueues one
`music-album-rename` job on `music-convert` (keyed by the retag id). The worker claims it
(`musicAlbumRename`), checks, renames, and reports `musicAlbumRenamed`. Only that report creates
and enqueues the tag items, through the item-creation half of today's `createRetag`, extracted so
both paths share it. This reuses every existing guarantee for free: `isRetagging` already refuses
every acquisition entry point and `busyReason` already refuses the title change itself (REQ-21);
the album page already shows `lastRetag`; removal already makes the next claim answer
`download_gone`; `afterRun` already owes the device rebuild. The alternative, a separate
`MusicAlbumRename` run with its own busy checks and status, would have duplicated all of that and
needed a second guard in each of the eight acquisition entry points.

**The worker gets two relative paths and knows no layout**, as in `128`. `api` computes the
target: parent of `libraryFolder` + the last segment of `albumFolder()` for the new effective
title, the year and the layout in force. The worker's checks (NFR-8) follow `146`'s
`checkCleanTarget` shape (`realpath`, `lstat`, `isInsideRoot`) in a new `music/rename-target.ts`;
the rename is `fs.rename`, never a copy fallback, unlike `passthrough.ts`.

**One transaction makes the rename visible.** `musicAlbumRenamed(RENAMED)` updates
`libraryFolder`, every `MusicTrack.filePath` that starts with `<from>/` (prefix replaced, adopted
tracks included), `titleOverride` and the run's rename columns together, then creates the items.
`MusicTrack.filePath` and `MusicAlbum.libraryFolder` are the only stored library paths of an album
(checked against the schema: `MusicTrackDownload.relativePath`/`sourcePath` are downloads-side;
`MusicAlbumCleanItem.relativePath` belongs to a finished clean, and a clean in flight refuses the
title change).

## Order of Work (0.2.0)

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | Article XII exception 7 — **done**, constitution 1.19.0 (2026-12-12). Add the `144` 0.2.0 delta to `docs/spec/graphql-contract.md` § 144. |
| 1 | `api` | Migration, `effectiveAlbumTitle`, the title service, the rename claim/report, the extracted item creation, the notify change. |
| 2a | `worker` | Consumes `musicAlbumRename`/`musicAlbumRenamed` and the `music-album-rename` job name/payload. |
| 2b | `web` | Consumes `setMusicAlbumTitle`, `MusicAlbum.catalogTitle`/`titleEdited`, `MusicAlbumRetag.rename`. |
| 3 | `[docs]` | Root `CLAUDE.md` (Register and Transcode rows: "an album's folder never moves" now has this exception), `services/api/CLAUDE.md` (`folderFor`), `services/worker/CLAUDE.md` (new job). |
| 4 | `[verify]` | Manual pass, AC-14…AC-22. |

2a and 2b run in parallel once step 1's schema is generated.

## Contract Freeze (0.2.0)

- **`MusicAlbum.title` is the effective title.** Do not add an `effectiveTitle` field: every
  existing `web` reader (page heading, breadcrumb, carousel, calendar, downloads) is meant to show
  the hand title with no change. Only the torrent search prefill moves to `catalogTitle`.
- **`setMusicAlbumTitle` on a filed album returns the album with the old title.** The title only
  changes in `musicAlbumRenamed`'s transaction; `web` refreshes from `lastRetag`. Do not store the
  title first "optimistically": a failed rename would leave a title whose folder does not exist.
- **The tag items do not exist until the rename settled.** `total` is written when they are
  created; until then `lastRetag.total` reads 0 and `processed` 0.
- **No retry of a failed rename.** `FAILED` finishes the retag; the user saves again.
- **Same-name renames are `UNCHANGED`, decided by `api` before enqueueing**: when the recomputed
  segment equals the current one, `api` settles the rename as `UNCHANGED` itself and enqueues the
  tag items directly; no worker job is created.
- **`null` title means reset**, as for genres; an empty string is `title_invalid`.

## Migrations (0.2.0)

1. `<timestamp>_music_album_title_override` (api):
   - `music_albums.titleOverride VARCHAR(512) NULL`;
   - `music_album_retags`: `renameFromTitle`, `renameToTitle` (`VARCHAR(512) NULL`),
     `renameFromFolder`, `renameToFolder` (`VARCHAR(1000) NULL`), `renameOutcome` (new enum
     `MusicAlbumRenameOutcome`, `NULL`), `renameReasonKey` (`VARCHAR(100) NULL`).
2. No backfill: every existing row reads null, which is "no hand title" and "a plain retag".

Reversible by dropping the columns; a rollback after a rename leaves the folder renamed and
`libraryFolder` pointing at it, which stays correct, but loses the hand title, so the next filing
or retag would write the catalog title into `ALBUM` while the folder keeps the hand name.

## Risks (0.2.0)

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A matcher reads the hand title | Silent: MusicBrainz enrichment, dedup or the YouTube match fails or picks another release because the user's title differs | Hand title lives only in `titleOverride`, read only via `effectiveAlbumTitle`; `grep -rn "titleOverride\|effectiveAlbumTitle" services/api/src` must show no file under `music/catalog/`, `music-enrichment`, `music-album-dedup`, `music-catalog-link`, `torrent-assign`, `music-reports`, `music-fallback`. A test asserts `findMusicBrainz` and `MusicTrackDownloadDetails.albumTitle` get the catalog title with a hand one set (NFR-9). |
| A display reader keeps the catalog title | Silent: the page shows the new title but `/downloads` or the calendar the old | The readers list in the Approach is exhaustive (grep of `album.title` on 2026-12-12); each switches to the helper, each with a test. |
| `filePath` not rewritten for every track | Silent: a track keeps the old path, then reads missing at the next retag, clean or device rebuild, and `146`'s clean refuses it as outside the album folder | One `UPDATE … SET filePath = CONCAT(:to, SUBSTRING(filePath, :len+1)) WHERE albumId = :id AND filePath LIKE :from/%` inside the transaction, with `:from` escaped for `LIKE`; test asserts adopted and multi-disc (`Disc 2/`) paths move too and a sibling album sharing the prefix (`Album` vs `Album 2`) does not, which is why the match includes the trailing `/`. |
| The worker renamed but the report is lost | DB says the old folder, disk has the new: every later file operation reads missing | `sendOrStop` retries the report like every music job; on worker boot `reconcileOrphans` re-enqueues an open retag whose rename has no outcome, and the worker job is **idempotent**: source missing **and** target present as a directory reports `RENAMED` instead of `rename_refused`. |
| Case-only rename on a case-insensitive filesystem (SMB/NTFS library) | `lstat(target)` finds the source itself, so the change is refused as "target exists" | Both `api` and worker treat a target with the same `dev`+`ino` as the source as absent, and let `rename` change the case. |
| A media server keeps the old folder | Jellyfin/Plex lists the album twice or shows missing files | `afterRun` notifies the **parent** folder when the run renamed (REQ-22), whether or not any item retagged; a new `notifyFolder(relative)` beside `notifyAlbum`. |
| Device copies keep the old paths | Phone `.m3u8` points at nothing | `afterRun` already calls `oweDeviceRebuilds({ albumIds })`; the rebuild reads current `filePath`s. A `FAILED` rename skips it (nothing moved). |
| The layout changed since first filing | Renaming also adds or drops ` (YYYY)` | Accepted and documented in spec Amendments 0.2.0. |

## Verification (0.2.0)

Same commands as 0.1.x, plus:

```bash
grep -rn "titleOverride\|effectiveAlbumTitle" services/api/src --include=*.ts
grep -rn "rename(" services/worker/src --include=*.ts
```

Manual pass (dev stack, `path_music` pointed at a throwaway folder — dev shares the production
library):

1. AC-14: file an album of 3 tracks and adopt one; `ls -i` the folder; set a hand title; `ls -i`
   again, `metaflac --list`, `sha256sum` of the adopted file.
2. AC-15: "Volver a buscar en MusicBrainz" and an edition switch, then check the page and the
   `api` log of the match (catalog title).
3. AC-16: Restaurar.
4. AC-17/AC-19: `mkdir` the target before saving, then between saving and the worker run (stop
   the worker, save, `mkdir`, start it).
5. AC-18: start a download, try the title; during a queued rename, add a magnet.
6. AC-20: hand title on an unfiled album, then download one track.
7. AC-21: a linked device covering the album; `api` log shows one notify of the artist folder.
8. AC-22: the two greps above.
