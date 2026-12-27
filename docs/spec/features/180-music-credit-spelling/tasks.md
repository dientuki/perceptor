---
title: One spelling per artist in track credits — Tasks
last_updated: 2026-12-25
status: Done             # Draft | In Progress | Done
---

# TASKS: One spelling per artist in track credits (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | Owned by the `api` subagent. |
| `[docs]` | Documentation, the baseline, the live pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`web`, `worker`, `music` and `infra` are not touched. `105`'s work is uncommitted in the same tree
and already changes `schema.gql`, so that file is compared with T001's copy, not with `HEAD`.

## Tasks

### Group 1 — baseline

The dev stack reloads `api` on every save, so this comes before any code change.

- [x] **T001** `[docs]` Save, outside the music library, a copy of `services/api/src/schema.gql` and
      the `sha256sum` of every file of one complete album already filed in `Music-dev`, as
      `baseline-ac8.sha256` in this directory. Prefer an album with a credit REQ-3 changes, and note
      its current `ARTIST` values. Read-only on the library.
      *Done when:* the copy exists, the hash file lists at least one file, and the album is named in
      this task.
      Album: *Nightmare on Elm Street Theme (remix)* by Dance With the Dead (dev id 990032), printed
      `DANCE WITH THE DEAD`. The `schema.gql` copy is in the session scratchpad.

### Group 2 — `api`

One chain: each task builds on the one before it.

- [x] **T002** `[api]` Carry the optional `mainName` through `CatalogTrackArtist`, the MusicBrainz
      `trackCredit` mapper, `creditedArtistData`, `parseCreditedArtists` and `isArtist`
      (`api/plan.md` step 1) → T001.
      *Done when:* a test takes a credit printed `BLiSS` whose main name is `Bliss` from the mapper
      to `parseCreditedArtists` with both names intact, an edition switch target keeps `mainName`, a
      target without it is still accepted, and every existing fixture passes unedited.
- [x] **T003** `[api]` Create `src/music/credit-names.ts` (the directory loader and the function that
      names one credit) with `credit-names.spec.ts` (`api/plan.md` step 2) → T002.
      *Done when:* the spec covers every case `api/plan.md` § Tests lists for it, and the
      `Powerglove` / `Power Glove`, other-id namesake, two-namesakes, `Rhapsody` and Apple joint
      line cases each fail when the rule they cover is removed.
- [x] **T004** `[api]` Use that function for the shown names and for the written ones, in one change
      because both share `effectiveArtistCredit`: `rows.ts`, `track-credits.ts`,
      `readable-names.ts`, `music-file-tags.ts` and the four callers of `toMusicTrack`
      (`api/plan.md` steps 3 and 4) → T003.
      *Done when:* `tsc` reports 0 errors; a test shows the same credit on the page and in `ARTIST`
      for one track; the hand credit, `feat.`, compilation and empty `artists` cases pass; the
      directory is read once for a whole track list; and no matcher spec was edited.
- [x] **T005** `[api]` Mark for a retag the albums whose filed credits change when an artist's readable
      name is saved or removed (`api/plan.md` step 5) → T004.
      *Done when:* `music-readable-names.service.spec.ts` shows an album with no link rows marked
      after the rename, and an album whose credits stay the same, or whose files are adopted, not
      marked.
- [x] **T006** `[api]` Update `services/api/CLAUDE.md` and run the full checks (`api/plan.md` step 6 and
      § Done when) → T005.
      *Done when:* `tsc` reports 0 errors, every `api` suite passes, `bin/comments api` prints PASS,
      `schema.gql` equals T001's copy, and `git status` shows no new migration from this feature.

### Group 3 — live pass and docs

- [x] **T007** `[docs]` Live pass on the dev stack (`plan.md` § Verification, manual pass): AC-1, AC-2,
      AC-3, AC-4, AC-7 and AC-8 → T006.
      *Done when:* each of the six has the `opusinfo` output or the hash comparison that proves it,
      or a named reason why it could not be seen. AC-3 includes the artist count before and after.
- [x] **T008** `[docs] [P]` In `docs/spec/graphql-contract.md`, say in prose that `artistCredit` returns
      the resolved name on every album and that `catalogArtists` is unchanged → T006.
      *Done when:* the `169` and `173` sections agree with the new behaviour and no SDL changed.
- [x] **T009** `[docs] [P]` Update the root `CLAUDE.md` pipeline table (Register and Transcode rows, with
      `180` in their spec lists) and add an entry to `docs/spec/history.md` with T006's
      measurements → T006.
      *Done when:* `180` appears in both rows and the entry is the newest in `history.md`.
- [x] **T010** `[docs]` Walk the acceptance criteria in `spec.md`, tick each one seen, and set
      `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`. Then refresh
      `docs/spec/pending-acs.md` with `/pending-acs` → T007, T008, T009.
      *Done when:* every AC is ticked or names its blocker. AC-5 and AC-6 may be ticked on T003's and
      T004's tests, saying so.

## After the release

Correcting the existing library is not a task here: it runs on the production install, once this
feature is published there, and needs a database dump and the user's go-ahead first. The steps are in
`plan.md` § After the release.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
