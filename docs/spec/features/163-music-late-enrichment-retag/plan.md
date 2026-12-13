---
title: Music Late Enrichment Retag — Implementation Plan
spec_version: 0.1.1
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Music Late Enrichment Retag (`plan.md`)

## Approach

Everything happens inside `api`. The rewrite itself already exists: `144`'s album retag
(`services/api/src/music-acquisition/music-retag.service.ts`, `createRetag` → `createItems`,
the `music-retag` job on `music-convert`), and `154` already starts it with no user action through
`MusicAlbum.retagOwedAt`/`retagOwedById` and the one-minute `MusicOwedRetagService.sweep()`
(`music-owed-retag.service.ts`). This spec adds no second retag path. It adds one input to that
sweep: a mark, `MusicAlbum.filedWithoutIdentityAt`, written where a track's tags are built, and
promoted to `retagOwedAt` once the album holds a release.

The mark is written in `MusicFilingService.details()` (`music-filing.service.ts`), the one place
the `music-file` job's tags are built (`buildMusicFileTags`). It is a guarded `updateMany` on the
album with `editionMbid: null` in its `where`, so the read and the write agree. If the guarded write
matches no row, the release appeared after `details()` read the album, and `details()` re-reads it
before building the tags. Either way, no file is written without identity unless the album is
marked (REQ-1).

The promotion runs in the same sweep, before it starts owed retags: one guarded `updateMany` per
album with the mark set and `editionMbid` not null, attributed to the earliest
`UserMusicAlbum` owner (REQ-3). It needs no hook in the enrichment service, the re-match (`148`)
or the dedup fold (`150`): whichever path writes `editionMbid`, the next minute sees it (REQ-2).
Hooking each writer was the alternative. It was rejected because it misses any future path, and
`150`'s dedup fold, which caused two of the five broken albums on ptor, does not go through
enrichment at all.

Clearing on any other retag (REQ-4) goes in `MusicRetagService.createItems()`, which already
clears `retagOwedAt` for every non-cover retag (`154` REQ-6): the mark is cleared there too when
the album holds its release.

The constitution must be amended before any code: an automatic retag after a late enrichment is a
sixth case under Article XII's fourth exception, and the owed-retag sweep is today allowed to act
only on albums marked by a changed `music_compilations_album_artist` (Article XII, "The fourth
exception has two checks").

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `[docs]` constitution | Article XII's fourth exception and its checks must name this case before the code writes the library (NFR-2). Run `/constitution` to amend it to v1.20.0. |
| 2 | `api` | The only service touched: the migration, the mark, the promotion, the clearing and their tests. |
| 3 | `[docs]` | Root `CLAUDE.md` Transcode stage, `services/api/CLAUDE.md`, `docs/spec/history.md`. |

Nothing runs in parallel: one service, and step 2 depends on step 1's wording.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` (none) is frozen as of `status: Approved`.

- **Do not add a field to `MusicAlbum` or `MusicAlbumRetag`** to show "retag owed" or why a retag
  started. The retag is already visible through `144`'s fields, and `web` is not in `services:`.
- **Do not change `musicFileDetails`, `musicTrackFiled` or the `music-file` job.** The mark is
  written inside `details()`; the `worker` sees nothing new. Reporting "adopted" earlier, so that
  an adoption never marks the album, was considered and rejected: it is a contract change for a
  harmless case (spec REQ-1).
- **Do not make the 10-minute limit of `157` longer or configurable.** Out of scope.

## Migrations

1. `music_late_enrichment_retag`: `ALTER TABLE music_albums ADD COLUMN filedWithoutIdentityAt
   DATETIME(3) NULL`.
2. Backfill: none (REQ-6). Every existing row reads null, which means "no file known to be
   written without identity".

Reversibility: dropping the column loses only pending marks. Their albums keep their files as
they are, and "Actualizar etiquetas" still fixes them.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The mark is written after the tags are built, or from a different read | A file is written without identity and nothing marks the album: the same silent stale file this spec exists to fix | Guarded write with `editionMbid: null` before building tags; re-read the album when it matches nothing. Unit test for both branches (identity present, identity arriving between the read and the write). |
| The promotion clears the mark without making the retag owed (two separate writes) | The album is never retagged and nothing logs it | One `updateMany` sets `retagOwedAt`/`retagOwedById` and clears the mark together, guarded on both conditions. Test. |
| The promotion overwrites a `154` owed retag already pending | The compilation retag is attributed to another user, harmless; but a careless version could clear `retagOwedAt` | Promotion never writes `retagOwedAt: null`. When the album already owes a retag it only clears the mark. Test. |
| `createItems` clears the mark for a cover-only rework (`153`) | The identity is never written: a cover rework keeps every other tag | Clear only when `!coverOnly` and `editionMbid` is not null, beside the existing `154` clear. Test. |
| A retag of an album with no owner | `requestedById` empty, retag created for nobody | Promotion skips albums with no `UserMusicAlbum` row and leaves the mark (REQ-3). Test. |
| The sweep runs every minute over many albums | Load with nothing to do | With no marked album the promotion is one unindexed `findMany` over a nullable column that is almost always null; acceptable at ~5 users (NFR-3). No index is added. |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

Then the manual pass on the dev stack (dev music goes to `Music-dev`):

1. Block MusicBrainz from `api` (e.g. an `extra_hosts` entry pointing `musicbrainz.org` to
   `0.0.0.0`), add a Spotify album and press Descargar. After `157`'s 10 minutes the tracks are
   filed. `bin/mysql -e "select id,filedWithoutIdentityAt,editionMbid from music_albums where id=…"`
   shows the mark set and no release. `ffprobe` on a file shows no `MUSICBRAINZ_ALBUMID` (AC-2
   while still blocked).
2. Unblock MusicBrainz and press "Volver a buscar en MusicBrainz". Within 2 minutes a
   `music_album_retags` row appears for the album, the mark is null, every file carries the same
   `MUSICBRAINZ_ALBUMID`, a `MUSICBRAINZ_TRACKID`, its ISRC and the same `GENRE` list, and the
   `api` log names the album (AC-1).
3. Repeat 1, then press "Actualizar etiquetas" yourself once the release exists: the mark is
   cleared and no second retag appears in the next minutes (AC-5).
4. Repeat 1 and start a clean during step 2: no retag until the clean ends, then one within 2
   minutes; restart `api` in between once (AC-6).
5. AC-3 (dedup fold), AC-4, AC-7 and AC-8 are covered by unit tests; AC-9 by its `grep`.
