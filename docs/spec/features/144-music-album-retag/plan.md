---
title: Music Album Genre Edit and Retag — Implementation Plan
spec_version: 0.1.1
last_updated: 2026-12-08
status: Implemented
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
