---
title: Music album de-duplication and library normalization — Tasks
last_updated: 2026-12-17
status: Done            # T001-T022 closed; T020 and AC-16 skipped by the author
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

### Group 5 — 0.4.0: registration and normalization

Precondition (checked 2026-12-17): `174`'s work is committed, so no file this group touches carries
another feature's uncommitted diff.

- [x] **T013** `[api] [P]` REQ-15 at registration (`api/plan.md` § 0.4.0 step 1), in
      `music-registration.service.ts`:
      - extract `appendAppleEditions` from `joinAppleAlbum`;
      - `findSameAlbumId` returns `{ id, kind }` with the iTunes `sameTracklist` branch first;
      - `createAlbum` appends editions for `kind: 'EDITION'`.

      Add the four REQ-15 cases to `music-registration.service.spec.ts`.
      *Done when:* `bin/npm api test -- music-registration` is green with the four new cases, each
      verified to fail with its rule removed, and the existing `joinAppleAlbum` cases pass unchanged.
- [x] **T014** `[api] [P]` REQ-16 in `catalog/album-match.ts` (`api/plan.md` step 2): the four
      rules in the album-title path only, `fold()` untouched, plus the cases in `album-match.spec.ts`
      and `editions.spec.ts`.
      *Done when:* `bin/npm api test -- album-match editions` is green. The three `Knockin'` titles
      share one `editionKey`, the contraction cases and `normalizeArtistName("Sinéad O'Connor")` are
      unchanged, and each case fails with its rule removed. **Not committed until T015 is signed
      off.**
- [x] **T015** `[docs]` NFR-6 measurement (`api/plan.md` step 3), run by the orchestrator:
      - export both catalogs: this installation through `bin/mysql -B`, and `ptor` through a
        read-only `select` via `docker exec` on its `db` container;
      - run a scratchpad script comparing `git show HEAD:…/album-match.ts` with T014's version;
      - write the changed `editionKey` groups and the `sameAlbum` pairs that appear or disappear,
        per artist, to `nfr-6-measurement.md`.

      **Then stop and ask the author.**
      *Done when:* `nfr-6-measurement.md` exists, lists both installations' changes, and records the
      author's OK (AC-19). An unwanted join sends REQ-16 back to an amendment, not to T014. → T014
- [x] **T016** `[api] [P]` Move `loadRows`/`fold` from `music-artist-merge.service.ts` into a new
      `music-album-fold.service.ts` (`MusicAlbumFoldService`), with `loadRows(…, { busy })` and
      `fold(…, mode)` where `'aliases'`/`busy: false` is today's behaviour. Provide it in
      `music.module.ts` (`api/plan.md` step 4).
      *Done when:* `bin/npm api test -- music-artist-merge` passes with
      `music-artist-merge.service.spec.ts` unchanged (`git diff` on it is empty), and the
      typecheck is clean.

### Group 6 — 0.4.0: the Apple boot pass

- [x] **T017** `[api]` Apple mode (`api/plan.md` steps 5 and 6):
      - `planAlbumDedup(rows, { mode: 'apple', country })`, with `secondaryTypes` added to
        `DedupRow`;
      - `fold(…, 'editions')`: re-point the editions before the delete, add the folded row's own
        edition, and record folded `mbid`s as aliases with the same-tracklist one first.

      Add the Apple-mode cases to `album-dedup-plan.spec.ts`.
      *Done when:* `bin/npm api test -- album-dedup-plan music-artist-merge` is green; the default
      mode's existing cases and the merge spec are unchanged. → T015, T016
- [x] **T018** `[api]` Create `music-apple-dedup.service.ts` (`MusicAppleDedupService`, REQ-17,
      `// Spec 150, REQ-17 REQ-18`) and its spec, and provide it in `music.module.ts`
      (`api/plan.md` steps 7 and 8). The marker is `music_album_apple_dedup_done_at`;
      `adoptMusicBrainz` is called after the commit.
      *Done when:* `bin/cli api npx --no tsc --noEmit` reports 0 errors, `bin/npm api test` is
      green with the new suite (fold to editions plus alias, no new row on re-sync, held claim
      writes no marker, second run is a no-op, two started rows skipped: AC-18's failure case),
      `bin/comments api` is clean, and `git diff services/api/src/schema.gql` is empty.
      → T013, T017

### Group 7 — 0.4.0: verification and docs

- [x] **T019** `[docs]` Manual pass on this installation's dev stack (`plan.md` § 0.4.0
      Verification, steps 1 to 6). Acquire nothing.
      *Done when:* the results are recorded for AC-14 (one Tank row, two editions, `ea45e38c-…`
      alias then `mbid`), AC-15 (one Knockin' row, three editions), AC-16 (unfollow and re-follow
      registers each once), AC-17 (a search add of `1522249883` returns the existing id) and
      AC-18 (a second boot logs that the pass already ran). → T018
      **AC-16 skipped by the author (2026-12-17); results in `verification-0.4.0.md`.**
- [x] **T020** `[docs] [P]` On a `ptor` copy in an isolated MariaDB, Redis and `api`, boot with
      0.4.0 and check AC-13.
      *Done when:* rows 1743 and 1746 are both present after the Apple pass's log line for The
      Protomen, and the log's fold count is recorded. → T018
      **Skipped by the author (2026-12-17): no `ptor` copy was made; AC-13 stays unticked.**
- [x] **T021** `[docs] [P]` Update the affected docs:
      - **Root `CLAUDE.md`**, "Register title in DB" row: a `Since 150 0.4.0` sentence (two Apple
        collections of one artist with one tracklist are one album with editions; a wider album-title
        normalization; a temporary boot pass folds existing Apple duplicates).
      - **`services/api/CLAUDE.md`**, `music/`: `MusicAlbumFoldService` shared with `168`,
        `MusicAppleDedupService` marked temporary (REQ-18), and the REQ-16 rules, noting that
        `normalizeArtistName` is untouched.
      - **`docs/spec/history.md`**: an entry with the measured test and typecheck counts.

      *Done when:* each file names `150` 0.4.0 and `bin/comments api` passes. → T018
- [x] **T022** `[docs]` Walk AC-13 to AC-19 with T015, T019 and T020's results and tick each
      verified box. Set `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`, and set
      this file to `status: Done`. Run `/pending-acs`.
      *Done when:* the statuses read as above, and `docs/spec/pending-acs.md` lists any AC left
      open with its blocker. → T019, T020, T021

## Not in this feature

REQ-13's removal of the boot pass is its own change, made before the final `v0.9.0` is cut, after at
least one release candidate carrying it has run on `ptor`. It deletes `music-album-dedup.service.ts`,
`album-dedup-plan.ts` and their specs, and their docs lines. It keeps everything else: the alias
table, the tracklist rule, REQ-7 and REQ-14.

REQ-18's removal of the Apple pass works the same way: its own change, before the next final release
is cut. It deletes `music-apple-dedup.service.ts` and its spec, the Apple mode's `busy: true` path if
nothing else uses it, and their docs lines. It keeps REQ-15, REQ-16 and `MusicAlbumFoldService`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
