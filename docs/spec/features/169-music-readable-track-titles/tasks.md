---
title: Readable music track titles and artist names — Tasks
last_updated: 2026-12-15
status: In Progress      # Draft | In Progress | Done
---

# TASKS: Readable music track titles and artist names (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`music` and `worker` are not touched (`plan.md` § Approach). Outside the dev stack, `api`'s
typecheck and tests run from a throwaway `node:24-alpine` container as uid 1000, with
`services/api` bind-mounted and `NODE_OPTIONS=--experimental-vm-modules`.

## Tasks

### Group 1 — `api`: schema, dependencies and pure units

- [x] **T001** `[api]` Add the migration `<ts>_music_readable_names`
      (`MusicTrack.titleOverride VarChar(1024)?`, `MusicArtist.nameOverride VarChar(512)?`), the
      production dependencies `kuromoji@0.1.2` and `wanakana@5.3.1` (exact versions), and
      `src/types/kuromoji.d.ts` (`api/plan.md` step 1).
      *Done when:* `prisma migrate status` reports no pending migration, `bin/audit api` passes,
      and `tsc --noEmit` passes.
- [x] **T002** `[api] [P]` Write `src/music/readable-names.ts` and its spec: `isJapanese`,
      `effectiveTrackTitle`, `effectiveArtistName`, `effectiveArtistCredit` (`api/plan.md` step 2;
      spec REQ-1, REQ-6) → T001.
      *Done when:* `readable-names.spec.ts` passes the cases `api/plan.md` § Tests lists for it,
      including Hangul and Cyrillic read as readable and `ー` alone not Japanese.
- [x] **T003** `[api] [P]` Write `src/music/japanese-tokenizer.ts` and `src/music/romaji.ts` with
      `romaji.spec.ts` over the real dictionary (`api/plan.md` steps 3–4; spec REQ-3) → T001.
      *Done when:* the spec pins all 41 Japanese titles of album 4392 plus `藤間仁` as an artist,
      with `ソウゲンノカゼ` → `Sougen no Kaze`, `敏感な風景 ~Short size~` →
      `Binkan na Fuukei ~Short size~` and `テヲトリアッテ` → `Te wo Toriatte`. Each row carries the
      video's spelling beside it, so the differences are visible. The suite passes.
- [x] **T004** `[api] [P]` Move `music-artist-merge.service.ts`'s private `owe()` to
      `src/music-acquisition/owed-retag.ts` as `oweRetag(tx, albumIds)`, and make `168`'s merge
      carry `nameOverride` to the survivor when it has none (`api/plan.md` steps 8.4 and 11;
      spec REQ-8) → T001.
      *Done when:* `music-artist-merge.service.spec.ts` passes unchanged for the albums it marks, plus
      a new case for the override rule.

### Group 2 — `api`: contract and effective values

- [x] **T005** `[api]` Add `catalogTitle`/`titleEdited` to `MusicTrack`, `catalogName`/`nameEdited`
      to `MusicArtist` and `hasJapaneseNames` to `MusicAlbum`. Make `rows.ts`'s `toMusicTrack`,
      `toMusicArtist` and `toMusicTrackArtists`, and the track's `artistCredit`, return effective
      values, with the override columns added to their selects (`api/plan.md` steps 5–6; spec
      REQ-2, REQ-6) → T002.
      *Done when:* `schema.gql` carries those five fields exactly as `spec.md`'s delta, and an album
      read with an override set returns it in `title`/`name` and the raw value in
      `catalogTitle`/`catalogName`.
- [x] **T006** `[api]` Write `music-readable-names.service.ts` and its resolver
      (`musicReadableNames`, `setMusicReadableNames`), their entity and input types, and the three
      error keys with English text (`api/plan.md` steps 7, 8 and 12; spec REQ-3, REQ-4, REQ-5,
      REQ-9, REQ-10) → T003, T004, T005.
      *Done when:* `schema.gql` matches `spec.md`'s delta in full, and
      `music-readable-names.service.spec.ts` passes the cases `api/plan.md` § Tests lists:
      - refusals that write nothing;
      - equal-to-catalog clears;
      - an artist rename marks exactly the albums with a filed track crediting it;
      - an adopted-only album is not marked;
      - the tokenizer is rebuilt on each call and never built when nothing is Japanese.
- [x] **T007** `[api] [P]` Use effective values for filing and retag: `music-file-tags.ts`
      (`title`, `artist`, `albumArtist`, `artists`) and `music-library-paths.service.ts` (`trackStem`,
      and a new album folder's artist name) (`api/plan.md` step 9; spec REQ-6, REQ-9) → T005.
      *Done when:* the extended `music-file-tags.spec.ts` and `music-library-paths.service.spec.ts`
      pass. With overrides set, the tags, stem and new folder carry them, and an album with a
      `libraryFolder` gets it back unchanged.
- [x] **T008** `[api] [P]` Use effective values on the display sites: `/downloads`
      (`music-acquisition.service.ts`, `music-download.projection.ts`), `music-library.service.ts`,
      `calendar.service.ts`, and `artist-rows.ts` where it maps for display. Leave every matching
      site raw (`api/plan.md` step 10; spec REQ-6, REQ-7) → T005.
      *Done when:* the extended `music-reports.service.spec.ts` shows `MusicTrackDownloadDetails`
      keeping the catalog title and artist names with overrides set. `grep -n "nameOverride\|titleOverride"`
      finds no hit in the matching files `api/plan.md` step 10 lists. `bin/npm api run test`,
      `tsc --noEmit` and `bin/comments api` pass.

### Group 3 — `web`

Everything here consumes the SDL produced by T005 and T006.

- [x] **T009** `[web]` Add the new fields and types to `src/types/music.ts` and to the album and
      artist queries in `src/actions/music.ts`, plus `getMusicReadableNamesAction` and
      `setMusicReadableNamesAction` (`web/plan.md` steps 1–2) → T006.
      *Done when:* `tsc --noEmit` passes and the album page still renders.
- [x] **T010** `[web] [P]` Write `ReadableNamesButton.tsx` and `ReadableNamesModal.tsx`, place the
      button beside the "Temas" heading of the album page, and add every string to both catalogs
      (`web/plan.md` steps 3, 4, 7; spec REQ-2, REQ-3, REQ-4) → T009.
      *Done when:* `check-messages.mjs`, `tsc --noEmit` and `bin/comments web` pass, and on dev the
      button opens the table with the proposals and saving refreshes the page.
- [x] **T011** `[web] [P]` Show the catalog value small under an edited track title (`TrackList.tsx`)
      and an edited artist name (artist header), and send `catalogName` to both torrent searches
      (`web/plan.md` steps 5–6; spec REQ-6, REQ-7) → T009.
      *Done when:* `tsc --noEmit` passes. `grep -rn "artistName={" src/app src/components/music`
      shows only `catalogName` (or a non-artist value) feeding a search.

### Group 4 — docs, verification and close

- [x] **T012** `[docs] [P]` Add a `169` section to `docs/spec/graphql-contract.md` with the delta,
      the error table and the effective/catalog rule (`plan.md` § Contract Freeze) → T006.
      *Done when:* the section is there and matches `services/api/src/schema.gql`.
- [x] **T013** `[docs] [P]` Update the docs → T008, T011:
      - the root `CLAUDE.md` pipeline table, Register stage: "Since `169`…", with `169` in that row's
        specs list;
      - `services/api/CLAUDE.md`'s music section (the effective/catalog split for tracks and artists,
        the converter, the dependencies and why the dictionary is never cached);
      - `services/web/CLAUDE.md`, if it lists the music components.
      *Done when:* each file names `169` and says nothing the code contradicts.
- [ ] **T014** `[docs]` Manual pass (`plan.md` § Verification, steps 1–7) on the dev stack with
      album 4392's release group, including step 7 on the `prod` image → T010, T011, T007.
      *Done when:* AC-1 to AC-10 were each observed, with the command or screen noted per AC in
      `docs/spec/history.md`'s 169 entry. Any AC not reachable is moved to the Blocked table with
      its reason.
- [ ] **T015** `[docs]` Walk the acceptance criteria in `spec.md`, tick each box observed in T014,
      run `bin/pending-acs`, and set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md`
      and `web/plan.md` → T014, T012, T013.
      *Done when:* `bin/pending-acs --check` passes and every ticked AC has its observation in
      `history.md`.

## Acceptance criteria coverage

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1 (button shown only when Japanese) | T005, T010 | T014 step 1 |
| AC-2 (41 proposals + artist, no outside request) | T003, T006, T010 | T014 step 2 |
| AC-3 (readable shown, catalog small, button gone) | T005, T008, T011 | T014 step 3 |
| AC-4 (effective vs catalog fields, YouTube search keeps catalog) | T005, T008 | T014 step 3 |
| AC-5 (new filing uses readable names) | T007 | T014 step 4 |
| AC-6 (already filed: tags only, after owed retag) | T004, T006, T007 | T014 step 4 |
| AC-7 (emptying restores the catalog value) | T006, T010 | T014 step 5 |
| AC-8 (re-enrich and discography re-read keep it) | T006 (nothing writes overrides) | T014 step 5 |
| AC-9 (busy refusal) | T006, T010 | T014 step 6 |
| AC-10 (foreign track or artist refused) | T006 | T014 step 6 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T014 | docs | Only AC-1, AC-2 and AC-3 (mechanism) were seen, on test album 990082, not on 4392. AC-4 to AC-10 and the `prod` image run were not observed | A pass on album 4392 with a filed track, `music`'s log, a retag running, a GraphQL call with a foreign id and the `prod` image |
| T014 | docs | AC-7 as written is unreachable in the UI once every name is converted: REQ-1 stops counting a converted name, so the button is gone | A spec decision (keep the button while any override exists, or list converted rows) |
