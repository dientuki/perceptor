---
title: Music album de-duplication and library normalization — Tasks
last_updated: 2026-12-09
status: Done
---

# TASKS: Music album de-duplication and library normalization (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

Only `[api]` and `[docs]` tasks exist. There is no SDL change, and `web` already navigates by the
`id` that `addMusicAlbum` returns (`plan.md` § Contract Freeze).

**Why most `api` tasks are chained.** T004, T006 and T007 all edit
`music-registration.service.ts` and its spec, so they run one after another. Only tasks touching
different files carry `[P]`:
- T002 / T003;
- T004 / T005 / T008.

**Commands.** When the dev stack is not up (the running stack on this host is `ptor`, a different
install), every typecheck and test runs in the throwaway container from `../148-*/plan.md`
§ Verification, as uid 1000:

```bash
docker run --rm --user 1000:1000 -v "$PWD/services/api":/app -w /app -e HOME=/tmp node:26.13.1-alpine sh -c 'npm test --silent -- src/music; ./node_modules/.bin/tsc --noEmit -p tsconfig.json'
docker run --rm --user 1000:1000 -v "$PWD":/repo -w /repo -e HOME=/tmp node:26.13.1-alpine node tools/comments/check.mjs
```

Never run anything against `ptor` itself: dev and `ptor` share the music library, and the pass
deletes rows.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 150 — Music album de-duplication` section to
      `docs/spec/graphql-contract.md`. It states that there is no SDL change and copies the
      `addMusicAlbum` error table from `spec.md` § GraphQL Contract Delta. It also states that the
      returned row's `source`/`sourceId` may differ from the reference sent, and that `web` must keep
      navigating by `id`.
      *Done when:* `grep -n "^## 150" docs/spec/graphql-contract.md` finds the section, and its table
      has the three rows of the spec's table.

### Group 1 — schema and the match rule

- [x] **T002** `[api] [P]` Add `model MusicAlbumAlias` and `MusicAlbum.aliases` to
      `prisma/schema.prisma`, and create the migration `<ts>_music_album_alias` (`api/plan.md`
      step 1; `plan.md` § Migrations). With the dev stack down, write the SQL with
      `prisma migrate diff` from the previous schema to the new one; do not touch `ptor`'s
      database.
      *Done when:*
      - `prisma validate` passes;
      - the migration SQL creates exactly `music_album_aliases` with `id`, `source`,
        `sourceId VARCHAR(191)` and `albumId`, a unique key on `(source, sourceId)`, an index on
        `albumId` and a foreign key to `music_albums` `ON DELETE CASCADE`;
      - the typecheck reports 0 errors.
- [x] **T003** `[api] [P]` Create `src/music/catalog/tracklist-match.ts` (`trackTitleKey`,
      `sameTracklist`, `sameSingle`, `sameRelease`) and its spec (`api/plan.md` step 2, REQ-1 to
      REQ-3). The cases come from `ptor`'s data:
      - the Dream Theater `Live at Wacken (2015)` pair matches;
      - the UB40 2009 Manchester / LG Arena pair does not (AC-4);
      - The Protomen's `Terminator the Second` pair matches at 20 of 21 tracks;
      - The Protomen's `Act III` / `Act III (DJ Mix)` pair does not, being two iTunes rows (AC-13);
      - a `null` duration never counts, and 90 % is inclusive;
      - two singles whose album titles differ do not match.

      *Done when:*
      - `npm test -- src/music/catalog/tracklist-match` is green;
      - each case fails when its rule is removed (fault injection, noted in the report);
      - `git diff src/music/catalog/album-match.ts` is empty.

### Group 2 — registration stops creating duplicates

- [x] **T004** `[api] [P]` In `music-registration.service.ts`:
      - make `findAlbumId` read `MusicAlbumAlias` after the direct row and the `mbid` fallback, and
        add `recordAliases` (`api/plan.md` step 3, REQ-6);
      - in `addAlbumByReference`, link a registered reference of any source before
        `assertSourceEnabled` (step 4, REQ-7).

      Add the REQ-7 spec cases:
      - a registered `SPOTIFY` reference links the caller and returns its row (AC-9);
      - an unregistered one still throws `error.music.catalog_source_disabled`;
      - an alias resolves to its album.

      *Done when:* those cases are green, and each fails with the alias read or the early return
      removed. → T002
- [x] **T005** `[api] [P]` REQ-14 in `catalog/musicbrainz-release-match.ts` and
      `music-enrichment.service.ts` (`api/plan.md` step 11): `chooseRelease`'s `titleKnown`
      option, `findMusicBrainz`'s known release group, `adoptMusicBrainz(albumId)`, and `reenrich`
      reading the alias. Add the spec cases from `api/plan.md` § Tests, built on The Protomen's
      `The Cover Up` (rows 1738 and 1760).
      *Done when:*
      - `npm test -- src/music/music-enrichment src/music/catalog` is green;
      - the Cover Up case fails with the title check put back;
      - a 14-track release, or a track outside the window, is still refused;
      - `adoptMusicBrainz` leaves an album that has an `mbid`, a Discogs album, or one with
        `editionSource = MUSICBRAINZ` untouched.

      → T002
- [x] **T006** `[api]` In `music-registration.service.ts` (`api/plan.md` steps 5 and 6):
      - in `createAlbum`, reuse a row of the same artist for which `sameRelease` holds, before
        creating: record the aliases, link the owners, call `adoptMusicBrainz` detached when the
        incoming album is MusicBrainz and the row has no `mbid`, and return `{ id, created }`;
      - adjust `createFollowed` and every other caller;
      - in `syncAppleGroup`, return early when any summary of the group has an `ITUNES` alias.

      Add the REQ-4 and REQ-6 cases:
      - an iTunes album whose tracklist equals a MusicBrainz row creates no row and records an
        alias (AC-10);
      - a second `syncDiscography` after a fold creates nothing.

      *Done when:* those cases are green and fail with the check removed; the module's existing
      suites still pass. → T003, T004, T005
- [x] **T007** `[api]` Drop Discogs from the discography (`api/plan.md` step 7, REQ-5):
      - skip `DISCOGS` in `syncDiscographyClaimed`;
      - narrow `syncSource` to MusicBrainz;
      - delete `syncSummary`, the external branch, and `mergeInto` if it is left with one caller;
      - keep `catalogLinks.link`.

      Add a case: a Discogs link with a token registers no Discogs album (AC-11).
      *Done when:*
      - that case is green;
      - `grep -n "syncSummary" src/music` finds nothing;
      - Discogs search, enrichment and `addExternalAlbum` specs still pass.

      → T006

### Group 3 — the boot pass

- [x] **T008** `[api] [P]` Create the pure planner `src/music/album-dedup-plan.ts` and its spec
      (`api/plan.md` step 8, REQ-9 to REQ-12): groups, survivor choice, skips with a reason, and
      the Discogs drops.
      *Done when:* the cases in `api/plan.md` § Tests for the planner are green, each fails with
      its rule removed, and in particular:
      - a touched row wins over a higher-priority one;
      - two started rows, or a busy row, skip the group (AC-7);
      - a Discogs row owned by a non-follower, or touched, is kept.

      → T003
- [x] **T009** `[api]` Create `src/music/music-album-dedup.service.ts` and its spec, and provide it
      in `music.module.ts` (`api/plan.md` steps 9 and 10, REQ-8, NFR-2 to NFR-4). Follow the
      `MusicCatalogBackfillService` boot shape:
      - hold the discography claim per artist;
      - run one transaction per fold;
      - write the aliases;
      - call `adoptMusicBrainz` after the commit;
      - write the `music_album_dedup_done_at` setting only when no artist failed or was skipped.

      *Done when:*
      - the service cases in `api/plan.md` § Tests are green: owners and matches moved, a group
        that throws left intact while the next folds, a held claim skipping and leaving the marker
        unwritten, a thrown `adoptMusicBrainz` keeping the fold (AC-8), and a run with the marker
        changing nothing (AC-6);
      - the whole `src/music` suite and the typecheck pass;
      - `tools/comments/check.mjs` passes;
      - `git diff services/api/src/schema.gql` is empty.

      → T005, T007, T008

### Group 4 — verification and docs

- [x] **T010** `[docs]` Manual pass on a copy of `ptor`'s database restored into the dev stack,
      following `plan.md` § Verification steps 1 to 9. Dump with `mariadb-dump` from `ptor-db-1`
      and restore into the dev `db`. Start nothing that acquires, since the music library is shared.
      Record each result next to its AC in `spec.md`:
      - AC-1, AC-2: UB40, Amaranthe;
      - AC-3, AC-4: the Discogs counts and the UB40 2009 concerts;
      - AC-5: "Actualizar discografía" on UB40;
      - AC-6: a second boot;
      - AC-9: Add on row 1428;
      - AC-10: Daft Punk's `Veridis Quo` from iTunes;
      - AC-11: following an artist with Discogs linked;
      - AC-12, AC-13: The Protomen.

      AC-7 and AC-8 are closed by T008's and T009's tests. An AC that cannot be reached is named
      with its blocker, never ticked.
      *Done when:* every AC is ticked or listed with a blocker. → T009
- [x] **T011** `[docs]` Update the affected docs:
      - **Root `CLAUDE.md`.** In the "Register title in DB" row, add a `Since 150` sentence and add
        `150` to the row's spec list. The sentence says: one album is one row whatever catalog or
        path registered it (same tracklist), Discogs no longer feeds a discography, a merged
        catalog id is remembered, and a one-time boot pass normalized existing rows.
      - **`services/api/CLAUDE.md`.** In `music/`, cover:
        - `MusicAlbumAlias` and the alias-aware `findAlbumId`;
        - `tracklist-match.ts` and the `createAlbum` reuse;
        - REQ-14's `adoptMusicBrainz`;
        - `MusicAlbumDedupService`, marked temporary (REQ-13).
      - **`docs/spec/history.md`.** Append an entry with the measured test, typecheck and migration
        counts.

      *Done when:* each file names `150`, and `tools/comments/check.mjs` passes. → T009
- [x] **T012** `[docs]` Walk the acceptance criteria in `spec.md` with T010's results and tick each
      verified box. Set `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`, and set
      this file to `status: Done`. Run `/pending-acs`.
      *Done when:* the statuses read as above, and `docs/spec/pending-acs.md` lists any AC left open
      with its blocker. → T010, T011

## Not in this feature

REQ-13's removal of the boot pass is its own change, made before the final `v0.9.0` is cut, after at
least one release candidate carrying it has run on `ptor`. It deletes `music-album-dedup.service.ts`,
`album-dedup-plan.ts` and their specs, and their docs lines. It keeps everything else: the alias
table, the tracklist rule, REQ-7 and REQ-14.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
