---
title: Music album de-duplication and library normalization — Implementation Plan
spec_version: 0.4.0
last_updated: 2026-12-17
status: Implemented   # 0.4.0 implemented 2026-12-17; AC-13 and AC-16 not verified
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

---

## 0.4.0 — iTunes collections of one record (REQ-15 to REQ-18, NFR-6)

Everything above describes 0.1.0 to 0.3.0 as shipped. This section is the plan for 0.4.0 only. It
is still `api` alone, with no SDL change and no migration.

### Approach

Three pieces, each built on a seam that already exists. Nothing introduces a second way to do
something.

- **REQ-15 sits in `findSameAlbumId`, the check that `createAlbum` already runs.** `createAlbum`
  is still the one funnel every registration path ends in. Today `findSameAlbumId` drops every row
  holding the incoming catalog (`holdsCatalog`), so an iTunes row never meets an iTunes collection.
  0.4.0 adds a first branch for `content.source === ITUNES`:
  - among the artist's rows whose `source` is `ITUNES`, find one with the same track count where
    `sameTracklist(content.tracks, row.tracks)` holds;
  - the existing cross-catalog branch runs unchanged after it.

  On that kind of match, `createAlbum` must add the incoming collection group as **editions** of the
  row, not record it as aliases. The edition-append half of `joinAppleAlbum` (the `taken` set, the
  `editionRow` list, the own-edition fill-in, `createMany … skipDuplicates`) moves to one private
  helper. `joinAppleAlbum` and the new branch both call it. `findSameAlbumId` returns the kind of
  match (`EDITION` or `ALIAS`) beside the id, so `createAlbum` knows which writer to call.
- **REQ-16 is a change to `normalizeAlbumTitle` in `catalog/album-match.ts`, nowhere else.**
  - The four new rules go into `stripDecorations`, or a new step used only by
    `normalizeAlbumTitle`: unwrap a leading bracketed part, drop a trailing `-<edition marker>-`,
    remove the soundtrack phrase anywhere while keeping the rest of its bracket, and split on an
    apostrophe between letters.
  - **`fold` itself does not change.** `normalizeArtistName` uses it too, and the spec only covers
    album titles. Splitting `O'Connor` in artist names would move `140`'s artist linking and
    `168`'s merge, which no measurement covered.
  - `142`'s `editionKey` and `150`'s `trackTitleKey` both call `normalizeAlbumTitle`, so they pick
    the change up with no edit. Track titles therefore follow the same rules, on both sides of every
    comparison.
- **REQ-17 reuses `168`'s fold, not the deleted `0.1.0` pass.** `MusicArtistMergeService` already
  holds:
  - `planAlbumDedup` (pure, `album-dedup-plan.ts`);
  - `loadRows`, which reads the touched facts (REQ-11);
  - `fold`, which moves owners and playlist matches, deletes, and records aliases.

  0.4.0 does three things with that code:
  - It moves `loadRows` and `fold` out of the merge service into a shared provider
    (`MusicAlbumFoldService`), with no behaviour change for `168`. Its spec must stay green
    untouched.
  - It gives the planner and the fold an Apple mode:
    - links only between two `ITUNES` rows, by `sameTracklist` or an equal `editionKey`;
    - no same-catalog refusal;
    - its own survivor order;
    - `busy` read from `ACTIVE_ROW_WHERE` and the open retag or clean (the merge passes `false`);
    - folded collections become editions of the survivor;
    - folded MusicBrainz matches always become aliases, the same-tracklist one first.
  - It adds a boot service, `MusicAppleDedupService`. It takes the shape of the `0.1.0` pass from git
    (`dd66ca27^:services/api/src/music/music-album-dedup.service.ts`): detached
    `onApplicationBootstrap`, one `running` promise, the per-artist `claimDiscography`, one
    transaction per group, NFR-4's log lines and a done marker.

  The alternative was to bring back `MusicAlbumDedupService` and its own planner from git. It was
  rejected: `168` already rewrote that planner and fold as the live code, and a second copy would
  drift from it (Article X).

**MusicBrainz after a fold.** The 0.2.0 decision stands. The fold never copies `mbid`, ISRCs or
credits. It records the folded rows' MusicBrainz release groups as `MUSICBRAINZ` aliases (the
same-tracklist row's first, so `knownGroupOf`'s "lowest id" picks it). After the transaction commits,
it calls `MusicEnrichmentService.adoptMusicBrainz(survivorId)`, which matches inside that known group
(REQ-14).

**Survivor with nothing touched (REQ-17).** The pass orders each group by `editionsInOrder`
(`catalog/editions.ts`), the same function `142` REQ-16 uses. The candidates are built from each
row's own `MusicAlbumEdition` (storefront, date, track count). The artist country comes from
`MusicArtist.country` as stored: **never** `artistCountry()`, which may call MusicBrainz, and NFR-1
allows only REQ-14's call during a pass. Ties go to the oldest row.

### Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | — | **Commit `174` first.** Its uncommitted work touches `music-registration.service.ts`, `music.module.ts` and `music-artist-merge.service.spec.ts`, all of which 0.4.0 edits. Working on top of an uncommitted feature mixes two diffs that `/implement` verifies separately. |
| 1 | `api` — REQ-15 at registration | It stops new duplicates before anything cleans the old ones; otherwise a re-read during the pass recreates what it folds. It does not depend on REQ-16. |
| 2 | `api` — REQ-16 normalization + its tests | The pass groups by `editionKey`, so the key must be final first. |
| 3 | measurement (NFR-6) — **gate** | Run the old and new normalization over this installation's catalog and a `ptor` copy, and list every edition group and `sameAlbum` pair created or split. **The author reviews before step 2 merges.** An unwanted join means amending REQ-16, never an exception in code. |
| 4 | `api` — extract the fold, then the Apple mode, then `MusicAppleDedupService` | Last: it uses 1's rule, 2's key and 3's sign-off. |

Steps 1 and 2 touch different files and can run in parallel. Step 4 waits for the gate in step 3.

### Contract Freeze

No SDL change (`spec.md` § GraphQL Contract Delta, unchanged by 0.4.0). Things an implementer will
be tempted to change and must not:

- **REQ-3's same-catalog refusal for MusicBrainz and Discogs.** The Apple mode is a separate mode.
  The cross-catalog mode (`168`'s merge) still refuses two rows of one catalog, and so does
  `sameRelease`. Do not drop `a.source !== b.source` from `sameRelease`. Call `sameTracklist`
  directly in the Apple branch.
- **`fold` in `album-match.ts`.** It stays as it is (see Approach). The apostrophe rule lives only
  in the album-title path.
- **Switching the survivor's edition.** REQ-15 and REQ-17 add editions and never touch `tracks`,
  `editionSourceId` or `editionSource`. Switching is `151`'s replace, and it deletes files.
- **Writing a folded iTunes collection as an alias.** It becomes an edition. An alias would hide it
  from the edition picker and from `findCollectionAlbumId`'s edition lookup.

### Migrations

None. `music_album_apple_dedup_done_at` is a `settings` row written by the pass with an upsert,
outside `settings.catalog.ts` and outside the seed, like `music_album_dedup_done_at`.

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| REQ-16 joins two different albums anywhere in the library | Unwrapping brackets or dropping the soundtrack phrase gives two distinct records one `editionKey`. They become editions of one album, or `sameAlbum` folds them across catalogs, with no error | NFR-6's list is reviewed before step 2 merges (AC-19). Tests use real shapes: `X (Original Motion Picture Soundtrack)` against `X`, and `X (Original Soundtrack Vol. 2)` must keep its volume. |
| The apostrophe rule breaks a contraction | `Don't` against `Dont` stops matching, so a pair `142` grouped before splits silently | The contraction list (`s t d m ll re ve`) is the spec's. A test asserts `Heaven's`, `Don't`, `I'll`, `You're` and `We've` normalize as before. The NFR-6 list also shows every group that splits. |
| REQ-15 joins a DJ mix or a live record to its studio album | One edition too many; the user can switch editions and lose the other record from the artist page | `sameTracklist` needs title **and** duration within `max(3 s, 2 %)` on 90 % of tracks. AC-13's pair (rows 1743/1746 on `ptor`) is a test fixture and a checked row on the `ptor` copy. |
| A folded collection's edition is lost | Deleting the folded row cascades its `MusicAlbumEdition` rows, so the survivor never lists that collection, and the next re-read registers it as a new row | Inside the fold transaction, the folded rows' edition rows are re-pointed (`updateMany albumId`) before the delete. Its own `(ITUNES, sourceId)` becomes an edition when no row holds it. A test re-runs the discography sync after a fold and asserts no new row. |
| `168`'s merge changes behaviour after the extraction | An artist merge folds differently, with no error | The extraction is a pure move with the mode defaulting to cross-catalog. `music-artist-merge.service.spec.ts` runs unchanged and green. |
| A MusicBrainz match is lost | Folded 990135 holds `ea45e38c…` and survivor 990131 holds none. Deleting 990135 frees the `mbid` with nowhere to go | The `mbid` is recorded as an alias in the same transaction; `adoptMusicBrainz` runs after the commit (AC-14). A test asserts the alias exists after the fold. |
| The pass calls MusicBrainz for the survivor choice | NFR-1 is broken and the 1.1 s gate slows the whole boot pass | The stored `MusicArtist.country` is used, never `artistCountry()`. |
| A search add of the Yoko Kanno collection creates a second artist | `registerAppleCollection` resolves the album's Apple artist (`272956503`), not SEATBELTS, so REQ-15 (per artist row) never sees the SEATBELTS row | Accepted: REQ-15 is scoped to one artist row. AC-17 holds once the collection is already an edition (after a discography fetch or the pass), because `findCollectionAlbumId` reads editions first. Joining across artist rows is `168`'s job, not this spec's. |

### Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
bin/cli api npx prisma migrate status
```

Manual pass on this installation's dev stack. It acquires nothing. Dev music goes to `Music-dev`,
but the pass never touches files anyway.

1. Before: `bin/mysql -e "select id,source,sourceId,title from music_albums where artistId=990010 and (title like '%Knockin%' or title like '%Tank%the%')"` lists 990126, 990130, 990131, 990135 and 990139.
2. `docker compose restart api`, then `docker compose logs -f api` until the Apple pass logs its fold lines and the done marker.
3. The same query now lists one `Tank! the! Best!` row and one `Knockin' … Future Blues` row. `select albumId,sourceId from music_album_editions where albumId in (<survivors>)` lists the two and the three collections (AC-14, AC-15). `select * from music_album_aliases where albumId=<Tank survivor>` holds `ea45e38c-…`, and the survivor's `mbid` is set once enrichment ran.
4. `docker compose restart api` again: the log says the Apple pass already ran (AC-18).
5. Remove The Seatbelts as the only follower and follow it again. Each album is registered once (AC-16).
6. From search, add `Cowboy Bebop Tank! The! Best!` (`1522249883`). It returns the existing row (AC-17).

On a `ptor` copy in an isolated MariaDB, Redis and `api` (as in 0.1.0's verification), check that
rows 1743 and 1746 are both still present (AC-13). Keep NFR-6's list beside the spec (AC-19). AC-18's
failure case (two started rows) is a unit test.
