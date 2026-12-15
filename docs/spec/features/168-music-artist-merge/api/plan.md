---
title: Music artist de-duplication — api slice
service: api
last_updated: 2026-12-14
status: Approved
---

# PLAN: Music artist de-duplication — `api` (`api/plan.md`)

## Scope

`api` owns all of this feature. It merges two `MusicArtist` rows into one:

- automatically, when the catalog linker proves they are the same artist (REQ-1);
- once at boot, for the duplicates already registered (REQ-8, REQ-9);
- folding a same-album pair the two rows share (REQ-10);
- marking the moved albums for one retag (REQ-7).

This slice adds no GraphQL operation, type, field or error key, and no Prisma migration. It does
not touch `web`, `worker` or `music`. It writes no library file: the retag is the existing owed
retag, run by the existing sweep and `worker` job.

Read `../spec.md` and `../plan.md` first. **Do not start before the constitution amendment of
`../plan.md` step 0 is in `docs/constitution.md`.** If it is not there, stop and report.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/artist-merge-plan.ts` | New | Pure: the survivor rule (REQ-2), the guards that need no I/O (REQ-3: differing MBIDs, same-source links with different ids), and the per-relation move/drop decisions for keyed relations. |
| `src/music/album-dedup-plan.ts` | New (restored) | `150`'s pure fold planner, restored from `dd66ca27^` and cut down to what REQ-10 needs. |
| `src/music/music-artist-merge.service.ts` | New | `merge(aId, bId, reason)`: the transaction of `../plan.md` § Approach. `onApplicationBootstrap`: the detached repair pass. |
| `src/music/music-catalog-link.service.ts` | Modified | `linkByOverlap` remembers a candidate that passes the overlap test but is taken by another row. When it is the only passing candidate and the holder has the same normalized name, it calls `MusicArtistMergeService.merge`. |
| `src/music/music-registration.service.ts` | Modified | `createAlbum` retries once on `P2003` (artist gone), re-resolving the artist through the catalog link the caller resolved it by. |
| `src/music/music.module.ts` | Modified | Provides `MusicArtistMergeService`. |
| `src/music/artist-merge-plan.spec.ts`, `src/music/album-dedup-plan.spec.ts`, `src/music/music-artist-merge.service.spec.ts` | New | See § Tests. |

## Existing code to reuse

- `src/music/catalog/album-match.ts`: `normalizeArtistName` groups the boot pass and checks the
  same-name condition. `sameAlbum` drives the fold. Never compare names another way.
- `src/music/catalog/tracklist-match.ts`: `sameRelease`, the fold's shared-tracklist test (`150`
  REQ-1).
- `src/music/music-catalog-link.service.ts`: `isVariousArtistsArtist` decides REQ-9, `isTaken` and
  `overlap` are reused as they are, and `link(artistId)` is what the boot pass calls per pair.
- `src/music-acquisition/music-retag.service.ts`: `busyReason(tx, albumId)` is REQ-3's in-flight
  guard. Call it for every album of both rows inside the merge transaction; any non-null answer
  refuses the merge.
- `src/music-acquisition/music-owed-retag.service.ts`: the owed retag. The merge writes `retagOwedAt`
  / `retagOwedById` with an `updateMany` guarded on `retagOwedAt: null`, only for albums with a
  track whose `filePath` is not null. The owner is chosen by the same earliest-owner query as
  `promoteLateIdentity`. The existing one-minute sweep does the rest.
- `src/music/music-registration.service.ts`: `findArtistId(source, sourceId)` is the identity
  lookup REQ-5 relies on. The `music:discography:<id>` claim (`DISCOGRAPHY_CLAIM_PREFIX`) is read
  through the same Redis service to refuse a merge while a discography fetch runs on either row.
- `src/music-devices/music-device-rebuild.service.ts`: mark every device whose artist rule moved as
  owed a rebuild, through the existing owe path, after the transaction commits. Do not enqueue
  inside the transaction.
- `src/music/rows.ts`: `isUniqueViolation`. Use it and its sibling style for `P2003` detection;
  do not add a second error-code helper elsewhere.
- **Lock idiom:** `` tx.$queryRaw`SELECT id FROM music_artists WHERE id IN (…) ORDER BY id FOR UPDATE` ``,
  the same raw lock `music-album-genres.service.ts` takes on an album.
- **Fold:** `git show dd66ca27^:services/api/src/music/music-album-dedup.service.ts` for the deleted
  `fold` / `recordAliases` transaction, and `dd66ca27^:…/album-dedup-plan.ts` with its spec for the
  planner. Restore only what REQ-10 needs; do not restore the service, its boot pass or the
  `music_album_dedup_done_at` setting.

## Steps

1. **`artist-merge-plan.ts`** (pure). Write `pickSurvivor(a, b)` with REQ-2's order: MBID, then
   `source === MUSICBRAINZ`, then album count, then the lower id. Write `refusal(a, b)` returning
   `'mbid_conflict' | 'link_conflict' | null` for the two I/O-free guards of REQ-3. Write the
   per-relation decisions: which catalog links, follows, genres and device rules of the merged row
   are moved and which are dropped as already held by the survivor. For device rules, key on
   `(deviceId, kind)` with the artist as target.
2. **`album-dedup-plan.ts`** (pure, restored). Bring back `150`'s planner and its spec from
   `dd66ca27^`, keeping the survivor priority, the skip reasons (`in_flight`, `two_started`,
   `two_touched`, `match_unplaceable`, `same_catalog`) and the fold output. Drop the `drops` branch,
   which removed Discogs rows (`150` REQ-12) and is not part of REQ-10.
3. **`music-artist-merge.service.ts` → `merge(aId, bId, reason)`.** In one `$transaction`:
   1. lock both rows;
   2. re-read them with their links, albums and MBID;
   3. return a refusal from step 1's `refusal`, or `discography_running` when either
      `music:discography:<id>` claim is held, checked before the transaction opens, or `busy` when
      `busyReason` answers for any album;
   4. move the albums (`updateMany` on `artistId`);
   5. drop then move the catalog links, follows, genres, track-artist links and device rules
      (`artistId` and `targetKey` together);
   6. fill the survivor's empty descriptive fields (REQ-4);
   7. plan and apply the fold on the survivor's albums that came from both rows (REQ-10), recording
      `MusicAlbumAlias` rows. A skipped fold is logged and does not abort;
   8. mark owed retags (REQ-7);
   9. assert no album still points at the merged row, else throw to roll back;
   10. delete the merged row.

   After commit, owe the device rebuilds. Log one line per merge or refusal, with the counts of NFR-5.
   Return `{ merged: true, survivorId }` or `{ merged: false, reason }`. Never throw to a caller for
   a refusal.
4. **Linker hook.** In `linkByOverlap`, collect the `isTaken` candidates that also pass `overlap`.
   Their holder is read from the link row `isTaken` already finds, so return the `artistId` instead of
   a boolean. Merge only when `passing` is empty, exactly one taken candidate passes, and the holder's
   normalized name equals the row's. Otherwise keep today's log lines unchanged. A successful merge
   ends `link()` for the merged row: return without stamping `catalogLinksCheckedAt` on a row that
   no longer exists. `MusicCatalogLinkService` gains the merge service as a dependency. Both live in
   `music/`, so there is no module cycle.
5. **Boot pass.** `onApplicationBootstrap`: `void this.repair()`, detached, never awaited by the
   health check. Group every artist by `normalizeArtistName`. For each group of two or more, take the
   non-survivor and call `MusicCatalogLinkService.link(id)`, with failures caught and logged per row.
   *Various Artists* groups call `merge` directly, since `link` refuses them. Groups of three or more
   are reduced pair by pair, re-reading after each merge.
6. **Registration retry.** In `createAlbum`, catch a `P2003` on the album create and re-resolve the
   artist once through `findArtistId` for the catalog the caller resolved it by. A second failure
   rethrows. This is NFR-4's "never a foreign-key error". If `createAlbum`'s callers do not carry
   that catalog id, stop and report rather than threading a new parameter through every path.
7. **Module.** Provide `MusicArtistMergeService` in `music.module.ts`. It needs `PrismaService`
   (global), `RedisService`, `MusicRetagService` (already exported by `MusicAcquisitionModule`, which
   `music/` imports) and the device rebuild service. If importing `MusicDevicesModule` into `music/`
   would make a cycle, stop and report.

## Contract obligations

None. `../spec.md` § GraphQL Contract Delta is **None**. `musicArtist(id)` must keep returning `null`
for a merged id, never a different artist. `src/schema.gql` must show no diff after a boot.

## Tests

Every case is written by fault injection, per this service's `CLAUDE.md`: verify it fails when the
rule it covers is removed.

- `src/music/artist-merge-plan.spec.ts`. Defends against picking the wrong survivor and against
  merging two different artists, both silent:
  - each REQ-2 tie-break decides alone;
  - differing MBIDs refuse;
  - same-source links with different ids refuse;
  - same-source links with the same id do not refuse;
  - a follow, genre and device rule held by both rows is dropped, not moved.
- `src/music/album-dedup-plan.spec.ts`. The restored `150` cases that still apply, plus one pair
  whose two albums come from different artist rows.
- `src/music/music-artist-merge.service.spec.ts`, over `testing/music-prisma.fake.ts`, extended for
  `MusicArtist`, its relations and `$queryRaw` locks as needed:
  - AC-2's shape: two rows, one album each, the survivor ends with both albums and three links,
    and the merged row is gone;
  - AC-3: `libraryFolder` and `filePath` are unchanged;
  - AC-6: differing MBIDs leave both rows untouched;
  - AC-7: an album with an active download row refuses with `busy`, and nothing moves;
  - AC-8: a failure injected after the album move (a throwing device-rule update) leaves both rows,
    albums, links and follows as before, and no `retagOwedAt` is set;
  - REQ-7: an album with a filed track is marked owed, and one without a filed track is not;
  - REQ-9: two *Various Artists* rows merge with no overlap call;
  - a held `music:discography:<id>` claim refuses.
- `src/music/music-catalog-link.service.spec.ts` (existing, extended):
  - a taken, passing, same-name candidate merges;
  - a taken, passing, different-name candidate does not;
  - a taken candidate that fails the overlap does not;
  - two passing candidates still log "ambiguous".
- `src/music/music-registration.service.spec.ts` (existing, extended): a `P2003` on the album create
  re-resolves through the catalog link and lands on the survivor, and a second `P2003` rethrows.

The boot pass's grouping is a thin loop over the pieces above and owes no separate suite beyond one
case: a three-row group ends as one row.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit    # 0 errors
bin/npm api test                         # green, with the suites above
bin/comments api                         # no violations
git diff --stat services/api/src/schema.gql services/api/prisma   # empty
```
