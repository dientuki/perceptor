---
title: Music artist de-duplication — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-14
status: Approved
---

# PLAN: Music artist de-duplication (`plan.md`)

## Approach

The merge is one new `api` provider, `MusicArtistMergeService`, in `services/api/src/music/`. It
has two callers, and nothing else in the codebase merges artists.

- **The linker (REQ-1).** `MusicCatalogLinkService.linkByOverlap`
  (`src/music/music-catalog-link.service.ts`) already finds the one passing namesake and then
  drops any candidate `isTaken` reports. The only change in that loop is to remember the row that
  holds a taken candidate which *also* passes the overlap test. If the only passing candidate is
  taken by a same-name row, the linker hands the pair to the merge service instead of logging "no
  candidate". The overlap test itself, the candidate cap and the ambiguity rule stay as they are,
  so REQ-1 adds no catalog call (NFR-2).
- **The boot pass (REQ-8, REQ-9).** A detached `onApplicationBootstrap`, in the same shape as the
  six boot passes `music/` already runs (`music-catalog-backfill.service.ts`,
  `music-track-artists-backfill.service.ts`, …). It groups artist rows by `normalizeArtistName`
  (`src/music/catalog/album-match.ts`). For each group it calls `MusicCatalogLinkService.link` on the
  row the survivor rule would *not* pick, which is the path above, so a pair is merged only when the
  overlap test proves it. *Various Artists* pairs skip the linker (it refuses them since commit
  `2ec1f384`) and go straight to the merge service. A pair whose catalog is unreachable or disabled
  leaves the link incomplete. The pass logs it and the next boot retries.

The merge is one interactive Prisma transaction (NFR-1). It locks both artist rows
(`SELECT … FOR UPDATE`, lower id first, the same raw-query lock
`music-album-genres.service.ts` and `music-acquisition.service.ts` take on albums). It checks the
guards and moves every relation listed in REQ-4. Then it folds same-album pairs (REQ-10), marks
retags owed (REQ-7) and deletes the merged row. Each relation is moved with a plain
`updateMany` where its key allows. Where a unique key would collide, the merged row's copy is
deleted first: the catalog link per `(artistId, source)`, the follow per `(userId, artistId)`, the
genre per `(artistId, genreId)` and the device rule per `(deviceId, kind, targetKey)`.

**Reused rather than rewritten:**

- **The in-flight guard (REQ-3).** It is `MusicRetagService.busyReason`
  (`src/music-acquisition/music-retag.service.ts`), called for every album of both rows inside the
  transaction. It already covers retag, clean, busy tracks and active download rows, which is
  `154`'s idle check.
- **The retag (REQ-7).** It is the existing owed mark, `MusicAlbum.retagOwedAt` / `retagOwedById`.
  The merge writes it in its own transaction, in the name of the album's earliest owner (the same
  query `promoteLateIdentity` uses). `MusicOwedRetagService.sweep`
  (`src/music-acquisition/music-owed-retag.service.ts`) starts the retag once the album is idle,
  and `createItems` already skips tracks without a `filePath`. Nothing new runs a retag.
- **Later links (REQ-5).** They need no new table. Artist identity is already
  `MusicArtistCatalogLink`, and `MusicRegistrationService.findArtistId` reads it. Moving the merged
  row's SPOTIFY link onto the survivor is what makes the next Spotify link land there.
- **The fold (REQ-10).** It restores the pure fold planner `150` deleted in `dd66ca27`
  (`git show dd66ca27^:services/api/src/music/album-dedup-plan.ts`), scoped to the albums of one
  merging pair, with its survivor priority and skip reasons. It records `MusicAlbumAlias` rows the
  way `recordAliases` did there. `sameAlbum` and `sameRelease` still live in `src/music/catalog/`.
  The deleted `MusicAlbumDedupService` is **not** restored. Only its plan and fold transaction come
  back, called from the merge.

**Alternative rejected:** changing `spotify-album-registrar.ts` to look for a same-name artist
before creating a SPOTIFY row. A name alone cannot tell two bands apart, and the registrar has no
discography to compare with. The linker is the one place with the evidence, the same place `150`
chose for albums.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[orch]` constitution | NFR-3: REQ-7 is a new case of Article XII, exception 4. `/constitution` must ratify it before any code that marks a retag is written. |
| 1 | `api` | The only service. The pure planner and its tests come first, then the merge service, then the linker hook, then the boot pass. |

Nothing runs in parallel. One service, and the linker hook depends on the merge service.

## Contract Freeze

`spec.md` § GraphQL Contract Delta is **None**, frozen as of `status: Approved`. No operation, type,
field or error key is added. Things an implementer will be tempted to change and must not:

- **Exposing the merge as a mutation.** A "merge these two artists" admin button looks cheap. It is
  out of scope: the merge is automatic, and a button would add a contract `web` must retype.
- **Answering a merged id with a redirect.** `musicArtist(id)` keeps answering `null`. `web`'s artist
  page already calls `notFound()` on it (`services/web/src/app/(dashboard)/music/artists/[id]/page.tsx`).
- **Reusing an error key for a refused merge.** A refusal is a log line, never a thrown error. The
  linker runs in background contexts with no caller to answer.

## Migrations

None. Every write moves rows between existing relations. The fold reuses `MusicAlbumAlias`, and the
retag reuses `retagOwedAt` / `retagOwedById`. The boot pass is idempotent, so it needs no "done"
setting. Reversibility: a merge cannot be undone, by design (spec § Out of Scope). It deletes no
library file and no album, follow or ownership.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A registration creates an album under the merged row while the merge commits | The album insert waits on the artist row lock, then fails with a foreign-key error (`P2003`), or the album lands on a row about to be deleted. Silent from the user's side: the Add button errors once. | The merge locks both artist rows and refuses while either holds a `music:discography:<id>` claim. The registration paths that write `artistId` from a looked-up id retry once on `P2003` by looking the artist up again through its catalog link, which now points at the survivor. Tested. |
| The linker merges two different bands of the same name | Albums of one band show under the other; the retag writes the wrong MusicBrainz artist id into files. **Silent.** | A merge needs the overlap test to pass (REQ-1). Differing MBIDs refuse it (REQ-3). Name-only merging is limited to *Various Artists* (REQ-9). Fault-injection test: drop the overlap condition and a test must fail. |
| A unique key collides mid-move | The transaction aborts. The pair is retried every boot and never merged. Only a warning line shows it. | Delete-then-move for each of the four keyed relations, each covered by a test with the collision present. |
| A device rule moves without its `targetKey` | The rule still names the merged id. The phone loses the artist's albums on the next rebuild with no error. **Silent.** | The move updates `artistId` and `targetKey` together. The affected devices are marked owed a rebuild through `MusicDeviceRebuildService` (`src/music-devices/music-device-rebuild.service.ts`). Tested. |
| A retag is marked for an album with no filed track | A retag run with no items. Harmless, but noise. | The merge marks only albums with at least one `filePath`. `createItems` would skip them anyway. |
| The boot pass runs while a discography fetch is registering into one row | That album is created on the merged row after the move and is lost when the row is deleted. The cascade deletes it with no error. **Silent.** | Covered by the `music:discography:<id>` refusal and the row lock above. The merge's final delete happens only after a count check confirms no album still points at the merged row. Otherwise it aborts and logs. |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

Then the manual pass, on a copy of `ptor`'s data or on `ptor` after an upgrade:

1. Before booting, run
   `select name, count(*) c from music_artists group by name having c > 1;`. It lists the five pairs.
2. Boot `api`. Read the log: one merge line per pair, or a refusal line with its reason. Run the
   query again: no rows (AC-1). If it was refused, confirm the reason matches AC-6 or AC-7.
3. Open "Mi música → Artistas": one Metallica, with *Garage Inc.* and *S&M* (AC-2). Check its three
   catalog links in `music_artist_catalog_links`.
4. Compare *S&M*'s `libraryFolder` and track `filePath`s with the values captured in step 1, and
   `ls` the folder (AC-3).
5. Wait for the owed retag to finish, then read one *S&M* file's tags (AC-4).
6. Paste a Spotify link of another Metallica album that does not match MusicBrainz, and check that
   `music_artists` gains no row (AC-5).
7. Open the old `/music/artists/109` URL. It shows the not-found page.
8. Check that the two *Various Artists* rows are now one, and that each compilation keeps its flag
   and folder (AC-9).

AC-6, AC-7 and AC-8 are proven by unit tests (`api/plan.md` § Tests). `ptor` has no such pairs.
