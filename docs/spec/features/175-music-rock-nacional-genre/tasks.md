---
title: Rock Nacional genre for Argentine rock artists — Tasks
last_updated: 2026-12-18
status: Done            # Draft | In Progress | Done
---

# TASKS: Rock Nacional genre for Argentine rock artists (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | The `api` subagent owns the task. It is the only service this feature touches. |
| `[docs]` | Documentation, the prerequisite commit check, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`web`, `worker`, `music` and `infra` are not touched (`plan.md` § Approach). Outside the dev stack,
`api`'s typecheck and tests run from a throwaway `node:24.18.0-alpine` container as uid 1000, with
`NODE_OPTIONS=--experimental-vm-modules` and `services/api` bind-mounted (`plan.md` § Verification).

## Tasks

### Group 0 — prerequisite

- [x] **T001** `[docs]` Confirm the country fix of 2026-12-18 is committed on `dev`:
      `artist-country.ts`, `MusicCatalogLinkService.copyCountry`, `countryOf` persistence and
      `music-artist-country-backfill.service.ts` (`plan.md` § Order of Work, step 0). Committing needs
      the user's OK. If it is not given, record it under Blocked and stop before T009.
      *Done when:* `git log --oneline -- services/api/src/music/artist-country.ts` shows a commit and
      `git status --short services/api` lists none of those four files.

### Group 1 — `api`: the rule and the read order

- [x] **T002** `[api]` Write the pure part of `services/api/src/music/rock-nacional.ts`:
      `ROCK_NACIONAL`, `isRockGenre`, `isArgentine` and `withRockNacionalFirst`, reusing the accent and
      case folding from `music/catalog/album-match.ts`. Cover them in `rock-nacional.spec.ts`
      (`api/plan.md` step 1, § Tests).
      *Done when:* the spec passes REQ-2's table. `Rock`, `Hard rock`, `Rock y Alternativo`,
      `Alternativa y rock en español`, `J-rock`, `Rock and roll`, `ROCK` and an accented `Rock` count.
      `Rockabilly`, `Krautrock`, `Rocksteady`, `Heavy metal` and `Rock Nacional` don't. Replacing the
      word split with a substring test makes `Rockabilly` fail.
- [x] **T003** `[api]` Add `applyRockNacional(prisma, artistId, albums | 'all')` to `rock-nacional.ts`.
      It is additive and idempotent, gets the genre id through `ensureGenres` only when it will write,
      never touches overrides and never sets a retag mark. Test it over
      `music-acquisition/testing/music-prisma.fake.ts` (`api/plan.md` step 2, § Tests) → T002.
      *Done when:* the spec covers each case:
      - `AR` plus a rock album genre adds to the album and the artist;
      - the artist's rock genre alone adds to the album;
      - one rock album among several adds to the artist;
      - `US`, or `AR` with only metal genres, adds nothing and creates no `music_genres` row;
      - a second call writes nothing;
      - existing genres and overrides are untouched;
      - an empty genre table ends with exactly one `Rock Nacional`, and an existing one is reused.
- [x] **T004** `[api] [P]` In `services/api/src/music/rows.ts`, make `genreNames` return
      `withRockNacionalFirst(<vote order>)` and leave the hand-override branch alone (`api/plan.md`
      step 6) → T002.
      *Done when:* `rows.spec.ts` shows `Rock Nacional` first with fewer votes than the others, and a
      hand list keeps its owner's order. Removing the call makes the first case fail.
- [x] **T005** `[api] [P]` In `services/api/src/music-acquisition/music-file-tags.ts`, make
      `effectiveFilingGenres` file `Rock Nacional` first and keep its place in the Apple, votes and
      artist-fallback branches, with the hand branch unchanged (`api/plan.md` step 7) → T002.
      *Done when:* `music-file-tags.spec.ts` passes at `music_genres_max` 1 (`['Rock Nacional']`), 2
      (Apple album: `['Rock Nacional', <apple>]`) and 3, in each branch. The hand branch neither adds
      nor reorders it.

### Group 2 — `api`: where the rule runs

Each call runs after its write has committed, through a wrapper that logs at `warn` and never throws
(`plan.md` § Risks).

- [x] **T006** `[api] [P]` Call the applier in `music-registration.service.ts`: after the album
      `create` transaction with `(ownerArtistId, [album.id])`, and in `ensureArtist` after
      `createArtistRow` with `(id, 'all')`. Do not call it from `track-artist-links.service.ts`
      (`api/plan.md` step 3) → T003.
      *Done when:* `music-registration.service.spec.ts` has a case where registering an album of an
      `AR` artist with a rock genre ends with `Rock Nacional` on the album (or the applier called with
      those ids after the create), and a `US` case where it does not.
- [x] **T007** `[api] [P]` Call the applier in `music-enrichment.service.ts` after each album genre
      write: `replaceMatch`, `inheritArtistGenres`, `writeMusicBrainz` (when `written`) and the
      `needsGenres` fill (when `written`), each with `(album.artistId, [album.id])` (`api/plan.md`
      step 3) → T003.
      *Done when:* `music-enrichment.service.spec.ts` has one case per path. In each, an `AR` rock
      album ends with `Rock Nacional` after the path's `deleteMany({ fromApple: false })` and
      `createMany`. Removing any one of the four calls fails its case.
- [x] **T008** `[api] [P]` Call the applier in `music-artist-merge.service.ts` after a successful
      merge, with `(survivorId, 'all')` (`api/plan.md` step 3) → T003.
      *Done when:* `music-artist-merge.service.spec.ts` shows an `AR` merge applying the rule to the
      survivor, and a refused merge applying nothing.
- [x] **T009** `[api] [P]` In `MusicCatalogLinkService.copyCountry`, call the applier with
      `(artist.id, 'all')` when the guarded update stored `AR`. Leave
      `music-artist-country-backfill.service.ts` untouched (`api/plan.md` step 4, step 5) → T003, T001.
      *Done when:*
      - `music-catalog-link.service.spec.ts`: storing `AR` applies the rule; storing `UY`, or a country
        already set, applies nothing.
      - `music-artist-country-backfill.service.spec.ts`: the pass filling `AR` writes no
        `MusicAlbumGenre`/`MusicArtistGenre` (the NFR-1 guard).
- [x] **T010** `[api]` Run the full verification for the slice (`api/plan.md` § Done when)
      → T004, T005, T006, T007, T008, T009.
      *Done when:*
      - `tsc --noEmit` exits 0;
      - the whole `api` jest suite passes, the two Redis-backed suites excepted when no Redis runs (as
        `ci.yml` documents);
      - `bin/comments api` prints `comments gate: PASS`;
      - the `services/api/src/schema.gql` diff is empty after a dev boot, or the generated schema is
        unchanged.

### Group 3 — verification and docs

- [x] **T011** `[docs]` Update the docs → T010.
      - `services/api/CLAUDE.md`: one paragraph under "Additional music catalogs" naming
        `rock-nacional.ts`, the call sites and the no-backfill rule.
      - Root `CLAUDE.md`: one sentence each in "Register title in DB" and the music-filing part of
        "Transcode", with `175` added to each Specs column.
      *Done when:* `grep -n "175" CLAUDE.md services/api/CLAUDE.md` shows both, and
      `bin/pending-acs --check` reports nothing stale after T013.
- [x] **T012** `[docs]` Manual pass on the dev stack with `music_enabled` on (`plan.md`
      § Verification): AC-1 (La Renga), AC-2/AC-3 (`GENRE` tag at max 3 and 1), AC-4 (Foo Fighters),
      AC-5 (Hermética), AC-6 (Spotify album link of an Argentine band), AC-8 (hand genres plus "Volver
      a buscar en MusicBrainz") and AC-9 (fresh `bin/dbreset`, one `Rock Nacional` row) → T010.
      AC-7 needs `ptor` on a release that includes this feature, so it is left unticked with that
      blocker unless such a release exists. Done 2026-12-18 on the dev stack: AC-1, 2, 3, 4, 5, 8 and 9 seen;
      AC-6 seen only with an iTunes artist (no Spotify link), left unticked; AC-7 blocked on a `ptor` release.
      *Done when:* each AC reached records its observed result in the AC walk, and any one not reached
      names its blocker.
- [x] **T013** `[docs]` Walk the acceptance criteria in `spec.md` and tick each box verified by T010
      (AC-10) or T012. Set `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md` and
      `status: Done` here, then run `/pending-acs` → T011, T012.
      *Done when:* every AC is either ticked or carries a named blocker in `docs/spec/pending-acs.md`,
      and the three files read `status: Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
