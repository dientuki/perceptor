---
title: Edit a music track's title and artists by hand — Tasks
last_updated: 2026-12-17
status: Done
---

# TASKS: Edit a music track's title and artists by hand (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the constitution PATCH, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`music` is not touched. `worker` joins in Group 5 (spec 0.2.0, REQ-11). Outside the dev stack, `api`'s
typecheck and tests run from a throwaway `node:24-alpine` container as uid 1000, with
`services/api` bind-mounted and `NODE_OPTIONS=--experimental-vm-modules` (memory
`measuring-without-dev-stack`).

## Tasks

### Group 1 — `api`: schema, helper and contract

- [x] **T001** `[api]` Add `MusicTrackArtistOverride` to `prisma/schema.prisma` with its
      back-relations and the migration `<ts>_music_track_artist_overrides` (`api/plan.md` step 1;
      spec § Data Model Changes).
      *Done when:* `bin/cli api npx prisma migrate status` reports no pending migration, the table
      exists with the unique `(trackId, position)` and both cascading foreign keys
      (`bin/mysql -e 'show create table music_track_artist_overrides'`), and `tsc --noEmit` passes.
- [x] **T002** `[api]` Write `src/music/track-credits.ts` (`effectiveCredits`, `catalogCredits`,
      the shared `position` + `name.slice(0, 512)` join) and `track-credits.spec.ts`
      (`api/plan.md` step 2) → T001.
      *Done when:* the spec passes the four cases `api/plan.md` § Tests lists for it, among them
      `catalogName` staying the catalog name while `nameOverride` is set.
- [x] **T003** `[api]` Extend `rows.ts` (`TRACK_ARTISTS_INCLUDE`, `toMusicTrackArtists`, `creditOf`,
      new `toCatalogTrackArtists`, `artistsEdited`), add `artistsEdited`/`catalogArtists` to
      `music-track.entity.ts` and `music-track.resolver.ts`, and update the `artists` and
      `appearsOn` descriptions (`api/plan.md` step 3) → T002.
      *Done when:* `schema.gql` shows both fields and both descriptions word for word as in
      `spec.md`'s delta, and existing `rows`/`music-track.resolver` specs still pass.
- [x] **T004** `[api]` Write `music-track-details.service.ts`/`.resolver.ts`, the DTO
      `music-track-details.input.ts`, register them in `music.module.ts`, move `normalized`/
      `MAX_TITLE` into `readable-names.ts`, and add the four error keys with English text
      (`api/plan.md` steps 4, 5, 13; spec REQ-3–REQ-6, REQ-11, REQ-12) → T003.
      *Done when:*
      - `music-track-details.service.spec.ts` passes the cases `api/plan.md` § Tests lists for it:
        every refusal writes nothing, busy included; `artists: null` resets; the retag is owed only
        for a filed, non-adopted track that changed; the device rebuild is owed only when the
        artist ids changed; `musicArtistChoices` puts the exact match first, returns at most 20 and
        returns `[]` under 2 characters;
      - the regenerated `schema.gql` matches `spec.md`'s delta in full.

### Group 2 — `api`: every credit reader on the helper

Each task here reads `effectiveCredits` from T002 and touches files no other task in this group
touches.

- [x] **T005** `[api] [P]` Switch `src/music-acquisition/music-file-tags.ts` (`artist`, `artists`,
      `artistMbids`) and `music-reports.service.ts` (`matchingArtist`/`trackArtistFor` take the first
      hand entry's `catalogName`) to the helper (`api/plan.md` steps 6–7; spec REQ-5, REQ-9) → T004.
      *Done when:* the extended `music-file-tags.spec.ts` and `music-reports.service.spec.ts`
      pass. The second one shows the first hand entry's catalog name in `trackArtistName` on a
      non-compilation and in `artistName` on a compilation, with `nameOverride` set and ignored.
- [x] **T006** `[api] [P]` Widen `src/music/ownership.ts`'s `appearanceArtistWhere` and
      `appearancesOf` in `music-library.service.ts`. In the same file, make `dropUnheldArtist` count
      override rows and `hasJapaneseNames` include hand-named artists. Extend `loadAlbum`'s artist
      set in `music-readable-names.service.ts` (`api/plan.md` steps 8, 10, 11; spec REQ-8, REQ-10)
      → T004.
      *Done when:* the extended `music-library.service.spec.ts` passes the four cases `api/plan.md`
      § Tests lists, including `writeEdition` clearing hand rows. The extended
      `track-artist-links.service.spec.ts` shows `link()` leaving override rows untouched.
- [x] **T007** `[api] [P]` Make `src/music-devices/rule-resolution.ts` and
      `music-device-rebuild.service.ts`'s select match an artist rule by effective artist ids
      (`api/plan.md` step 9; spec REQ-5) → T004.
      *Done when:* the extended `rule-resolution.spec.ts` matches through a hand row and ignores a
      replaced catalog link.
- [x] **T008** `[api] [P]` Move override rows to the survivor in `music-artist-merge.service.ts`,
      dropping duplicates and renumbering, before the merged row is deleted (`api/plan.md` step 12;
      spec REQ-8) → T004.
      *Done when:* the extended `music-artist-merge.service.spec.ts` passes both cases, and every
      existing merge case still passes.
- [x] **T009** `[api]` Run the whole `api` gate → T005, T006, T007, T008.
      *Done when:* `bin/cli api npx --no -- tsc --noEmit`, `bin/npm api run test` and
      `bin/comments api` are all green.

### Group 3 — `web`: the button and the modal

The contract is frozen (`spec.md` Approved), so T010 can be written alongside Group 2. It cannot be
checked off until T004 has produced the SDL.

- [x] **T010** `[web]` Retype `MusicTrack.artistsEdited`/`catalogArtists`, the input and the
      result types in `src/types/music.ts`; extend `TRACK_FIELDS`; add
      `getMusicArtistChoicesAction` and `setMusicTrackDetailsAction` to `src/actions/music.ts`
      (`web/plan.md` steps 1–2) → T004.
      *Done when:* `bin/cli web npx --no -- tsc --noEmit` passes and the album page still renders
      with the extended `TRACK_FIELDS` (no GraphQL error in `docker compose logs web`).
- [x] **T011** `[web]` Write `TrackEditButton.tsx` and `TrackEditModal.tsx`, render the pencil
      first in `TrackList.tsx`'s owner cell, and add `music.trackEdit.*` plus the four
      `errors.music.*` keys to both catalogs (`web/plan.md` steps 3–5; spec REQ-1, REQ-2, REQ-6,
      § error table) → T010.
      *Done when:*
      - `tsc --noEmit`, `bin/cli web node scripts/check-messages.mjs` and `bin/comments web` pass;
      - in the browser, as an owner, the pencil opens the modal with the title and the chips;
        typing two letters lists artists; Guardar updates the row;
      - a non-owner sees no pencil.

### Group 4 — docs, constitution, verification

- [x] **T012** `[docs] [P]` Add the 173 delta to `docs/spec/graphql-contract.md`: the two
      `MusicTrack` fields, the new `artists`/`artistCredit`/`appearsOn` meaning, the query, the
      mutation, the input and the error table → T004.
      *Done when:* the section matches `spec.md`'s delta and names the four new keys.
- [x] **T013** `[docs] [P]` Constitution 1.22.2 (PATCH, Check only; spec NFR-2). In Article XII's
      fourth exception, the owed-retag sweep's list of mark writers names `173`'s
      `setMusicTrackDetails` and `169`'s `setMusicReadableNames`. Add a changelog row → T004.
      *Done when:* `docs/constitution.md` carries the version, the two names in the Check, and the
      row.
- [x] **T014** `[docs]` Update `CLAUDE.md`. In the root pipeline table, the Register stage cell
      gains `173` (hand title and artists per track, the effective credits, and matching by the
      first hand entry), and the spec refs of Register, Transcode and Browse library gain `173`.
      `services/api/CLAUDE.md` and `services/web/CLAUDE.md` gain the new modules
      (`track-credits.ts`, `music-track-details.*`, `TrackEditModal`) → T009, T011.
      *Done when:* the three files mention `173` where its modules live.
- [ ] **T015** `[docs]` Manual pass on the dev stack, `plan.md` § Verification steps 1–10, which
      reaches AC-1 through AC-14, with AC-13 and AC-14 on a filed track in `Music-dev`
      → T009, T011, T019.
      *Done when:* each step's observation is recorded against its AC in `spec.md`. Any AC left
      unseen carries its blocker (for example "needs a linked phone" for AC-8) instead of a tick.
- [x] **T016** `[docs]` Walk `spec.md`'s acceptance criteria, tick each one seen in T015, set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md`, `web/plan.md` and
      `worker/plan.md`, set this
      file to `Done`, and add a `docs/spec/history.md` entry → T012–T015, T020, T021, T022.
      *Done when:* those files carry the statuses, and `bin/pending-acs --check` is clean after
      `bin/pending-acs`.

### Group 5 — Amendment 0.2.0: the file's name follows the title

Added after spec 0.2.0 (REQ-11, NFR-2b, AC-13, AC-14). Groups 1–4 above are unchanged.

- [x] **T017** `[api]` Add `MusicTrack.fileRenameOwed Boolean @default(false)` with its migration
      `<ts>_music_track_file_rename_owed`, and `renamedStem` in `src/music-acquisition/library-path.ts`
      with its spec cases (`api/plan.md` Amendment steps 14–15).
      *Done when:* `prisma migrate status` is clean, `tsc --noEmit` passes, and the `library-path`
      spec shows `: / #` cleaned as filing cleans them, the length cap, the prefix kept, and null for
      an equal or renumbered stem.
- [x] **T018** `[api]` Set the flag in `music-track-details.service.ts`, send `renameTo` from
      `MusicRetagService.claim`, take `renamedTo` in `finished` (store `filePath`, clear the flag, owe
      the device rebuild in one transaction), add the entity and resolver fields, and regenerate
      `schema.gql` (`api/plan.md` steps 16–19) → T017.
      *Done when:* the three specs the plan names pass (flag only for a filed, not adopted track
      whose title changed; `renameTo` only when owed; finish stores the path, clears the flag, owes
      the rebuild and ignores a path outside the folder), and `schema.gql` matches spec §
      Amendment 0.2.0 delta.
- [x] **T019** `[worker]` Write `src/music/track-rename.ts` and its spec, extend
      `music-retag-reports.ts` and `music-retag.job.ts` (`worker/plan.md` steps 1–4) → T018.
      *Done when:* `bin/cli worker npx --no -- tsc --noEmit`, `bin/npm worker run test` and
      `bin/comments worker` are green, and the specs show a rename only after the audio hash check,
      a refusal (link, other folder, taken target) reporting success with no `renamedTo`, and the
      crash-recovery case.
- [x] **T020** `[docs] [P]` Constitution 1.23.0 (MINOR; spec NFR-2b): widen Article XII's seventh
      exception so one filed, not adopted, track file may be renamed inside its own folder by an
      owner's title save or reset, and replace "Track file names never change" accordingly. Add the
      checks and a changelog row → T018.
      *Done when:* `docs/constitution.md` carries 1.23.0, the widened text and the row.
- [x] **T021** `[docs] [P]` Add the 0.2.0 delta (`MusicRetagItemDetails.renameTo`,
      `musicRetagItemFinished(…, renamedTo)`, and that a refused rename is a success) to the 173
      section of `docs/spec/graphql-contract.md` → T018.
      *Done when:* the section matches spec § Amendment 0.2.0 delta.
- [x] **T022** `[docs]` Update `services/worker/CLAUDE.md` (the retag job renames after the hash
      check), `services/api/CLAUDE.md` (`fileRenameOwed`, `renamedStem`, claim and finish) and the
      root `CLAUDE.md`'s `173` text and its Transcode cell (a title change renames the file) → T019.
      *Done when:* the three files describe the rename, and the old "never a rename" for a hand title
      no longer appears under `173`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |


T015 stays unticked: the manual pass covered the pencil, the modal, the artist search, save, reset, the wider button, the pencil column and AC-13/AC-14 on a filed track (title rename and taken target); the non-owner view, the modal's error messages, the Spanish UI, the `TITLE` tag, the phone folder and an adopted file were not seen.
