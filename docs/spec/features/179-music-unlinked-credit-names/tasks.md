---
title: Latin names for Japanese guests in track credits — Tasks
last_updated: 2026-12-26
status: Done             # Draft | In Progress | Done
---

# TASKS: Latin names for Japanese guests in track credits (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` | Owned by the `api` subagent. |
| `[docs]` | Documentation, the baseline, the live pass and the AC walk. Owned by the orchestrator. |
| `→ Tnnn` | Blocked by that task. |

`web`, `worker`, `music` and `infra` are not touched. `181` was committed before the work started.

Guests of a compilation are out of scope (`plan.md` § Risks, known limit).

## Tasks

### Group 1 — baseline

The dev stack reloads `api` on every save, so this comes before any code change.

- [x] **T001** `[docs]` On the dev stack, register an Apple album that is not a compilation and has a
      Japanese guest with no artist row (*FINAL FANTASY VII ADVENT CHILDREN*), let its MusicBrainz
      enrichment finish, and file one track by that guest in `Music-dev`. Save its path, `sha256`,
      `ARTIST` and `ARTISTS` as `baseline-ac3.txt` in this directory.
      *Done when:* the file holds the four values and `ARTIST` is in Japanese.
      Album: *"Real Folk Blues" for These Days* by The Seatbelts (Apple, dev id 990133), already
      registered on the dev stack before `180`, with four Japanese guests. *ADVENT CHILDREN* is not
      in Apple's catalog.

### Group 2 — `api`

- [x] **T002** `[api]` In `src/clients/musicbrainz/`, type a credit's artist as `MbRawArtist`, put a
      trailing `, The` first in `latinArtistName`, and use that function for `mainName` in
      `trackCredit` (`api/plan.md` steps 1 to 4), with the tests of `api/plan.md` § Tests in
      `mappers.spec.ts` and `src/music/credit-names.spec.ts` → T001.
      *Done when:* every listed case passes; the person, `, The` and `trackCredit` cases fail when
      their rule is removed; the existing cases pass unedited; and `credit-names.ts` and every
      matcher spec are unchanged.
- [x] **T003** `[api]` Update the `180` paragraph of `services/api/CLAUDE.md` and run the full checks
      (`api/plan.md` step 5 and § Done when) → T002.
      *Done when:* `tsc` reports 0 errors, every `api` suite passes, `bin/comments api` prints PASS,
      `schema.gql` has no diff, and there is no new migration.

### Group 3 — live pass and docs

- [x] **T004** `[docs]` Live pass on the dev stack (`plan.md` § Verification, manual pass), in this
      order: AC-3 against T001's hash, AC-2, AC-1, AC-4 → T003.
      *Done when:* each has the hash comparison or `opusinfo` output that proves it, or a named
      reason why it could not be seen. AC-2 includes the path, and AC-1 the artist count of "Mi
      música → Artistas" before and after.
- [x] **T005** `[docs]` Update the root `CLAUDE.md` (the `180` sentence of the Register row, with `179`
      in that row's spec list) and add an entry to `docs/spec/history.md` with T003's
      measurements → T003.
      *Done when:* `179` appears in the row, its entry is the newest in `history.md`, and `181`'s
      changes to both files are still there.
- [x] **T006** `[docs]` Walk the acceptance criteria in `spec.md`, tick each one seen, and set
      `status: Implemented` on `spec.md`, `plan.md` and `api/plan.md`. Then refresh
      `docs/spec/pending-acs.md` with `/pending-acs` → T004, T005.
      *Done when:* every AC is ticked or names its blocker. AC-5 may be ticked on T002's tests,
      saying so.

## After the release

The three albums of the real library are not a task here. Their owner corrects them on the
production install with "Volver a buscar en MusicBrainz" and "Actualizar etiquetas", or with `173`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
