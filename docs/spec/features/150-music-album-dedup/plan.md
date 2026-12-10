---
title: Music album de-duplication and library normalization — Implementation Plan
spec_version: 0.2.1
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Music album de-duplication and library normalization (`plan.md`)

## Approach

Everything lives in `api`, in `src/music/`. Two existing seams carry the whole feature, so no
second registration path and no second lookup appear.

- **`MusicRegistrationService.createAlbum`** is the one funnel every registration path ends in:
  - the discography fetch and re-read (`syncGroup` and `syncAppleGroup` through `createFollowed`);
  - an add from search (`addAlbum`, `addExternalAlbum`, `registerAppleCollection`);
  - a Spotify album link (`addSpotifyAlbum`).

  REQ-4 is one check placed there, before the transaction. It compares the incoming album, whose
  tracks every caller has already read, with the artist's registered rows. A match links the owners
  to the existing row, records the incoming ids as aliases and returns that row's id, just as the
  existing `P2002` race branch already does.
- **`MusicRegistrationService.findAlbumId`** is the one lookup by `(source, sourceId)`, and
  `findCollectionAlbumId` builds on it. It also reads the new `MusicAlbumAlias` table (REQ-6), so
  `addAlbum`, `addExternalAlbum`, `registerAppleCollection`, `syncGroup` and REQ-7's early return
  all land on the survivor of a fold without any change of their own.

**The match rule.** It is a pure function in a new `src/music/catalog/tracklist-match.ts`. It uses
`withinDurationWindow` and `inPlayingOrder` from `catalog/musicbrainz-release-match.ts` and
`normalizeAlbumTitle` from `catalog/album-match.ts`. It does not live in `album-match.ts`, because
`musicbrainz-release-match.ts` already imports that file and the reverse import would be a cycle.
`sameAlbum` and its year rule stay exactly as they are (REQ-3): the tracklist rule is a second way
to be the same album, not a rewrite of the first.

**Discogs out of the discography (REQ-5).** The source loop in `syncDiscographyClaimed` skips
`DISCOGS`. That makes `syncSource`'s non-MusicBrainz branch and `syncSummary` dead code, since
iTunes has its own `syncApple`. Both are deleted (Article X), along with the `refreshReleaseDate`
callers that only they had. Discogs stays wired everywhere else: search, `catalogLinks.link`,
enrichment and `addExternalAlbum`.

**The boot pass (REQ-8 to REQ-12).** A new `MusicAlbumDedupService` follows the shape of
`MusicCatalogBackfillService`: `onApplicationBootstrap`, detached, and a single `running` promise.
It splits in two:

- A pure **planner** (`album-dedup-plan.ts`) takes one artist's rows, with their tracks and the
  facts that make a row touched or busy, and returns the groups to fold (survivor and folded), the
  Discogs rows to drop and the groups to skip with a reason. All the decisions live there, so they
  are testable without a database.
- The **service** loads the facts and holds the artist's discography claim (`claimDiscography`,
  already public). It then applies each fold in its own transaction: move the owners, move the
  playlist matches by playing-order index, delete the folded rows, write the aliases. After that it
  drops the Discogs rows and, for a survivor that folded a MusicBrainz row, runs REQ-14's match
  (`MusicEnrichmentService.adoptMusicBrainz`, below). At the end it writes `music_album_dedup_done_at` only when no
  artist failed or was skipped.

**The survivor's MusicBrainz match (REQ-14, 0.2.0).** The `MUSICBRAINZ` alias that REQ-6 records
is the known release group, so no new storage is needed. `MusicEnrichmentService.findMusicBrainz`
gets an optional known release group. With one, it reads that group's editions instead of
listing the artist's groups or searching, and the title comparison is skipped in both places it
runs today: the group filter (`titled`) and `chooseRelease`'s `sameReleaseTitle`. The track count
and `matchTracks` checks still apply. A new public `adoptMusicBrainz(albumId)` runs that match on
the enrichment queue for an iTunes or Spotify album with no `mbid` and a `MUSICBRAINZ` alias. The
pass calls it after a fold, `createAlbum`'s REQ-4 branch calls it detached, and `reenrich` (`148`)
passes the alias to `findMusicBrainz` when there is one. The alternative was to copy the folded
row's `mbid`, `editionMbid` and track ISRCs onto the survivor inside the fold transaction. It was
rejected for two reasons. The two rows' tracks are not the same rows, and `writeMusicBrainz`
already knows how to fill a survivor from a release (ids, ISRCs, credits, genres, `148`'s
editions), so a second writer would drift from it. Also, the folded row's chosen edition may not be
the release whose track count matches the survivor's.

The alternative was a per-artist stamp column, which would let a failed boot resume where it
stopped. It was rejected: the pass works only from the database and is idempotent, re-running it
over normalized artists costs a few queries, and a column for a feature removed before `v0.9.0`
would need a second migration to undo.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` — migration | `MusicAlbumAlias` must exist before any code writes or reads it. |
| 2 | `api` — match rule (`tracklist-match.ts`) | Both the registration check and the pass's planner call it. |
| 3 | `api` — alias-aware lookup + REQ-7 + REQ-4 in `createAlbum` | Registration must stop creating duplicates before the pass cleans them, or a re-read during the pass recreates what it folds. |
| 4 | `api` — Discogs out of the discography (REQ-5) | Same reason, for Discogs rows: the pass deletes them and a re-read must not bring them back. |
| 5 | `api` — planner, then the boot pass | Last: it uses the rule (2), writes aliases the lookup (3) reads, and relies on (3) and (4) to keep its result stable. |

Steps 2 and the migration can run in parallel. Steps 3 and 4 touch the same file
(`music-registration.service.ts`), so they run one after the other. There is no second service,
so there is no cross-service parallelism to plan.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`: no SDL change at
all. Things an implementer will be tempted to change and must not:

- **`addMusicAlbum` returning a row whose `source`/`sourceId` differ from the reference sent.** It
  looks like a wrong answer from inside the resolver. It is REQ-4's whole point, and `web` already
  keys on the returned `id`.
- **Exposing the pass's report through GraphQL, or a "re-run" mutation.** Out of scope: the log is
  the report (NFR-4), and the pass is removed before `v0.9.0`.
- **`error.music.catalog_source_disabled` for an unregistered Spotify reference.** It stays. REQ-7
  only stops it firing for a registered row.
- **`MusicAlbum.enrichedFrom` as the place to remember a folded id.** It only lists catalogs and
  cannot answer "which row holds this `sourceId`". The alias table is the record.

## Migrations

1. `music_album_alias`: creates `music_album_aliases` with `id`, `source` (`MusicCatalogSource`),
   `sourceId` (`VARCHAR(191)`, as `MusicAlbum.sourceId`) and `albumId` (FK to `music_albums`,
   `ON DELETE CASCADE`), unique on `(source, sourceId)` and indexed on `albumId`. There are no
   existing rows and no backfill: the table is filled by REQ-4 at registration and by the pass at
   the first boot.
2. No migration for `music_album_dedup_done_at`. It is a `settings` row written by the pass with
   an upsert on `key`, absent from `settings.catalog.ts` (the `media_server_index_state` pattern)
   and absent from the seed, so an install that never runs the pass carries no trace of it.

Reversibility: dropping the table loses the aliases, and a later discography re-read would then
re-register every folded catalog id as a new row. Rolling this feature back therefore brings the
duplicates back, but corrupts nothing. The pass's deletions cannot be reverted, which is why it
only deletes rows nobody touched (REQ-10, REQ-11).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The tracklist rule folds two concerts of one tour | Two distinct live albums become one row with no error; the user loses one from the artist page | REQ-1 needs title **and** duration within the window on 90 % of tracks, and a track with no duration never matches. The planner's test uses the real UB40 2009 Manchester / LG Arena pair from `ptor`, which must stay apart. |
| A folded catalog id is re-registered by the next re-read | Duplicates return a day later through `refresh_artists`; the pass already marked itself done, so nothing ever fixes them again | Every lookup goes through the alias-aware `findAlbumId`. `syncAppleGroup` checks aliases for the whole edition group before calling `joinAppleAlbum`, which queries rows directly. A test runs the discography sync after a fold and asserts no new row. |
| Deleting a row cascades away user state | `MusicAlbum` deletion cascades to `UserMusicAlbum`, tracks, `SpotifyTrackMatch`, sources, retags, cleans, overrides; an owner or a playlist match vanishes silently | Owners and matches move inside the same transaction before the delete. Any row with a source, retag, clean or override is touched and is never deleted unless it is the survivor. The planner's test asserts every folded row is untouched. |
| Two touched rows in one group | Folding would have to pick which downloaded copy survives, and the loser's files would be orphaned in the library | REQ-12: the group is skipped and logged. None exists in `ptor` today (measured 2026-12-09), so this branch is for other installs. |
| The pass races a discography re-read | The re-read creates a row from a stale `registered` list while the pass deletes its sibling, or the reverse | The pass holds `music:discography:<artistId>` per artist and skips an artist whose claim is held; the next boot retries. |
| A user's add from search during the pass | A row created mid-pass is not in the pass's snapshot | It goes through the new `createAlbum` check and lands on the existing row, so nothing new duplicates. |
| `addMusicAlbum` now answers with another catalog's row | `web` would show the wrong page if it navigated by the reference | `web` navigates by the returned `id` (checked: `ArtistAlbumAction.tsx`, `MusicSearchSections.tsx`). |
| A survivor keeps no MusicBrainz match after a fold | 0.1.0's plan only retried enrichment, which matches by title and fails again for the same reason; Cover Up and Terminator (`ptor`, The Protomen) would end with no ISRCs, credits or editions, and no error | REQ-14: the alias names the release group and the title checks are skipped inside it. A test builds the Cover Up pair and asserts the survivor gets the `mbid`; another asserts a release with a different track count is still refused. |
| `writeMusicBrainz` hits the unique `mbid` | The survivor takes the release group's `mbid` while the folded MusicBrainz row still holds it, so the write fails with `P2002` | The match runs after the fold transaction committed the delete, never inside it. `reenrich` already handles a `P2002` by logging; `adoptMusicBrainz` does the same. |
| The Discogs drop removes an album the user added on purpose | An explicit add from a Discogs search result looks like a discography row | Only rows whose every owner follows the artist are dropped. An explicit add by a non-follower stays. An add by a follower who never started it is the accepted loss: it cannot be told apart, and it can be added again. |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
bin/cli api npx prisma migrate status
```

Manual pass, on a copy of the `ptor` database restored into the dev stack (never against `ptor`
itself; see the memory note that dev and `ptor` share the music library, so do not acquire
anything during this pass):

1. Count before: `bin/mysql -e "select ar.name, count(*) from music_albums a join music_artists ar on ar.id=a.artistId group by ar.id order by 2 desc limit 8"` (UB40 283, Dream Theater 252, ZZ Top 247).
2. `bin/dev -d`, then `docker compose logs -f api` until the pass logs its per-artist summaries and the done marker (AC-1, AC-2, AC-3, NFR-4).
3. Count again; check `CCCP` and `The Best of UB40, Vol. I` once on UB40's page, `The Nexus` once (row 852) on Amaranthe's (AC-1, AC-2).
4. `bin/mysql -e "select count(*) from music_albums where source='DISCOGS'"`, and that each Discogs row left is touched or owned by a non-follower (AC-3, AC-4).
5. Press "Actualizar discografía" on UB40 and compare the count after the re-read (AC-5).
6. `docker compose restart api`: the log says the pass already ran (AC-6).
7. On UB40's page, Add on `The Very Best Of` opens its album page (AC-9). From search, add Daft Punk's `Veridis Quo` from its iTunes row and check the returned page is the existing one (AC-10).
8. Follow an artist with Discogs linked and a token set: `select count(*) from music_albums where artistId=<id> and source='DISCOGS'` is 0 (AC-11).
9. The Protomen (artist 43): `select id,source,mbid,title from music_albums where artistId=43 and (title like '%Cover Up%' or title like '%Terminator%' or title like 'Act III%')`. Expect 1745 with an `mbid` and 1750 gone; 1738/1760 folded with an `mbid` on 1738 once its download settled (else both present and a skip line in the log); 1743 and 1746 both present (AC-12, AC-13).

AC-7 and AC-8 are covered by unit tests (two touched rows, an in-flight row, a MusicBrainz client
that throws during REQ-14's match) rather than by staging those states by hand.
