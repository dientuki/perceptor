---
title: Music artist de-duplication — Tasks
last_updated: 2026-12-14
status: In Progress
---

# TASKS: Music artist de-duplication (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | Owned by the `api` subagent. The only service this feature touches. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no GraphQL contract delta and no migration (`spec.md`, `plan.md` § Migrations). The
constitution amendment `plan.md` step 0 asks for is already ratified: v1.21.0, Article XII,
exception 4, seventh case. Outside the dev stack, `api`'s typecheck and tests run from a throwaway
`node:24-alpine` container as uid 1000, with `services/api` bind-mounted.

## Tasks

### Group 1 — `api`: pure planners

- [x] **T001** `[api] [P]` Write `src/music/artist-merge-plan.ts` and
      `artist-merge-plan.spec.ts` (`api/plan.md` step 1; spec REQ-2, REQ-3, REQ-4):
      - `pickSurvivor`, with the order MBID, then `MUSICBRAINZ` source, then album count, then the
        lower id;
      - `refusal`, answering `mbid_conflict` or `link_conflict`;
      - the drop-or-move decision for catalog links, follows, genres and device rules.

      *Done when:* the suite passes with these cases:
      - each tie-break decides alone;
      - differing MBIDs refuse;
      - same-source links with different ids refuse, and with the same id do not;
      - a follow, genre and device rule held by both rows is dropped, not moved.

      Every case fails when its rule is removed, and `tsc --noEmit` passes.
- [x] **T002** `[api] [P]` Restore `150`'s pure fold planner as `src/music/album-dedup-plan.ts`
      with its spec, from `git show dd66ca27^:services/api/src/music/album-dedup-plan.ts` and
      `album-dedup-plan.spec.ts`. Keep the survivor priority and the five skip reasons. Drop the
      `drops` branch, which belonged to `150` REQ-12 (`api/plan.md` step 2; spec REQ-10).
      *Done when:* the restored suite passes without its `drops` cases and with one added case: a
      same-album pair whose two rows come from different artist ids folds. `tsc --noEmit` passes.

### Group 2 — `api`: the merge

- [x] **T003** `[api]` Write `src/music/music-artist-merge.service.ts`, with `merge(aId, bId,
      reason)` as one transaction, following `api/plan.md` step 3 in order. Provide it in
      `music.module.ts` (step 7). It reuses:
      - `MusicRetagService.busyReason` for the in-flight guard;
      - the `music:discography:<id>` claim, refused before the transaction;
      - the owed-retag mark for REQ-7, with the earliest owner and only albums with a filed track;
      - the device rebuild owe after commit.

      It returns `{ merged, survivorId | reason }` and never throws to a caller on a refusal. Write
      `music-artist-merge.service.spec.ts` over `testing/music-prisma.fake.ts`, extended as needed.
      → T001, T002
      *Done when:* the suite passes with these cases:
      - AC-2's shape: the survivor has both albums and all three links, and the merged row is gone;
      - AC-3: `libraryFolder` and `filePath` are unchanged;
      - AC-6: differing MBIDs leave both rows untouched;
      - AC-7: an active download row refuses with `busy` and nothing moves;
      - AC-8: a failure injected after the album move rolls everything back, with no `retagOwedAt`;
      - REQ-7: an album with a filed track is marked, and one without a filed track is not;
      - REQ-9: two *Various Artists* rows merge with no overlap call;
      - a held discography claim refuses;
      - a device rule moves `artistId` and `targetKey` together.

      Each case fails by fault injection. If importing the device rebuild service creates a module
      cycle, stop and report.
- [x] **T004** `[api]` Hook the merge into `MusicCatalogLinkService.linkByOverlap`
      (`api/plan.md` step 4; spec REQ-1). Have `isTaken` return the holder's `artistId`. Merge only
      when no free candidate passes, exactly one taken candidate passes, and the holder has the same
      normalized name. A merged row ends `link()` without stamping `catalogLinksCheckedAt`. Extend
      `music-catalog-link.service.spec.ts`. → T003
      *Done when:* these new cases pass:
      - taken, passing and same name merges;
      - taken, passing and a different name does not;
      - taken but failing the overlap does not;
      - two passing candidates still log "ambiguous".

      The existing suite stays green.
- [x] **T005** `[api] [P]` In `MusicRegistrationService.createAlbum`, retry once on `P2003` by
      re-resolving the artist through `findArtistId` for the catalog the caller resolved it by
      (`api/plan.md` step 6; spec NFR-4). If the callers do not carry that catalog id, stop and
      report. Extend `music-registration.service.spec.ts`. → T003
      *Done when:* one `P2003` lands the album on the survivor, and a second `P2003` rethrows. Both
      cases fail when the retry is removed.
- [x] **T006** `[api]` Add the detached boot repair to `MusicArtistMergeService`
      (`api/plan.md` step 5; spec REQ-8, REQ-9):
      - group artists by `normalizeArtistName`;
      - call `link()` on each non-survivor;
      - merge *Various Artists* groups directly;
      - reduce a group of three or more pair by pair;
      - log and leave for the next boot a pair whose catalog is unreachable.

      → T004
      *Done when:* a three-row group ends as one row in the service spec. A group whose `link()`
      throws leaves its rows untouched and does not stop the other groups. Then
      `bin/cli api npx --no -- tsc --noEmit` reports 0 errors, `bin/npm api test` is green, and
      `bin/comments api` passes. `git diff --stat services/api/src/schema.gql services/api/prisma`
      is empty.

### Group 3 — verification and docs

- [ ] **T007** `[docs]` Manual pass on `ptor` after an upgrade, or on a copy of its data, following
      `plan.md` § Verification steps 1–8. Record the before and after output of the duplicate-names
      query and the log lines of each merge or refusal. → T006
      *Done when:* AC-1, AC-2, AC-3, AC-4, AC-5 and AC-9 are each observed and noted in `spec.md`.
      The old `/music/artists/109` URL shows the not-found page. Any pair that was refused has a
      logged reason that matches AC-6 or AC-7.
- [x] **T008** `[docs]` Update the docs that describe artist registration → T006:
      - the root `CLAUDE.md` pipeline table, row "Register title in DB": add "Since `168`, …" with
        spec ref `168`;
      - the `music/` section of `services/api/CLAUDE.md`: the merge service, the linker hook and
        the boot pass;
      - `docs/spec/history.md`: append a new entry with the re-measured typecheck and test counts.

      *Done when:* each file names `168`. `bin/comments api` still passes, and `grep -n "168"
      CLAUDE.md services/api/CLAUDE.md docs/spec/history.md` finds each one.
- [ ] **T009** `[docs]` Walk the acceptance criteria in `spec.md` and tick each box. AC-6, AC-7 and
      AC-8 are ticked from T003's suite, and the rest from T007. Tick NFR-3, ratified as constitution
      v1.21.0. Set `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`, and
      `status: Done` here. Run `/pending-acs`. → T007, T008
      *Done when:* every box is ticked or carries a named blocker, and `bin/pending-acs --check`
      exits 0.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T007 | docs | The manual pass needs ptor running this code, or a copy of its data. The installed stack is a different install and still runs the old image. | The user upgrading ptor or restoring a copy of its data into the dev stack. |
| T009 | docs | AC-1 to AC-5 and AC-9 are not observed, so `status: Implemented` and `Done` are not set. | T007. |
| T005 (resolved) | api | `createAlbum(artistId, content, owners, apple?)` does not carry the catalog `(source, sourceId)` the artist was resolved by. Its callers (`addAlbum`, `addExternalAlbum`, `addSpotifyAlbum`, the Apple add, `createFollowed`) pass only a row id, and the Spotify and followed paths have no catalog ref at all. `api/plan.md` step 6 says to stop rather than thread a new parameter. | A decision on the retry design. |
