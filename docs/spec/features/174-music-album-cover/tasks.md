---
title: Music album covers at a uniform large size, and a hand-uploaded cover — Tasks
last_updated: 2026-12-17
status: In Progress            # Draft | In Progress | Done
---

# TASKS: Music album covers at a uniform large size, and a hand-uploaded cover (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the constitution amendment, the manual pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`worker`, `music` and `infra` are not touched (`plan.md` § Approach). Outside the dev stack, `api`'s
typecheck and tests run from a throwaway `node:24-alpine` container as uid 1000, with
`services/api` bind-mounted (memory `measuring-without-dev-stack`).

## Tasks

### Group 0 — constitution

- [x] **T001** `[docs]` Amend `docs/constitution.md` Article XII, fourth exception, and its Check:
      `setMusicAlbumCover` marks an album owed a retag, refusing a caller who does not own the album
      and marking only an album holding a filed, non-adopted track (spec NFR-1). Bump to the MINOR
      after `173`'s 1.23.0 (1.24.0 if `173`'s is in, else coordinate) and add the changelog row.
      *Done when:* `grep -n "setMusicAlbumCover" docs/constitution.md` shows the case and the Check
      line, and the frontmatter `version` matches the newest changelog row.

### Group 1 — `api`: schema, image handling and pure rules

- [x] **T002** `[api] [P]` Add `sharp` to `services/api/package.json` and write
      `src/music/cover-image.ts` (`measure`, `validateUpload` with REQ-8's order and the 1–5 px
      centred crop, `thumbnail`) with `cover-image.spec.ts` on generated images (`api/plan.md` steps
      1 and 3, § Tests).
      *Done when:* the spec passes 500 × 499 → 499 × 499, 600 × 400 refused `{ width: 600, height: 400 }`,
      149 px refused `{ side: 149 }`, a text file refused, a PNG kept PNG; `bin/audit api` exits 0.
- [x] **T003** `[api] [P]` Migration `<ts>_music_album_cover` and schema: `MusicAlbum.appleCoverUrl`,
      `appleCoverCheckedAt`, relation `coverUpload`; model `MusicAlbumCoverUpload`
      (`api/plan.md` step 2; spec § Data Model Changes).
      *Done when:* `bin/cli api npx prisma migrate status` reports nothing pending and
      `bin/mysql -e 'show create table music_album_cover_uploads'` shows the unique `albumId`, the
      `MEDIUMBLOB` and the cascading foreign key.
- [x] **T004** `[api] [P]` Export an artwork-side helper from `clients/itunes/mappers.ts` (any
      `/<w>x<h>bb.<ext>` → given side), export `storefrontOf` from `music-registration.service.ts`,
      and write the pure `src/music/catalog/apple-cover-match.ts` with `apple-cover-match.spec.ts`
      (`api/plan.md` step 5, § Tests).
      *Done when:* the spec passes its four cases (different artist, different track count, two
      passing with different artwork → none; one passing → match), each verified to fail when its
      comparison is removed.

### Group 2 — `api`: cover source chain, upload and contract

- [x] **T005** `[api]` Write `src/music/catalog/apple-cover.service.ts` (REQ-2–REQ-4: own URL for
      `ITUNES`, held Apple edition/alias, UPC, strict search; storefronts; Apple switch; 30-day
      "none found"; transport failure writes nothing) and register it (`api/plan.md` step 6)
      → T003, T004.
      *Done when:* `tsc --noEmit` passes and a unit check (or a dev-stack call on a Spotify album with
      a barcode) writes `appleCoverUrl` and `appleCoverCheckedAt` once.
- [x] **T006** `[api]` Rewrite `MusicCoverService.stage()` with `src/music-acquisition/cover-pick.ts`:
      REQ-1's order (upload, Apple at N, Cover Art Archive, own Spotify/Discogs), REQ-5's
      first-≥-N-else-largest, staged files named by measured side, upload staged under its
      `uploadedAt`, `drop()` deleting every `<albumId>-*`; `cover-pick.spec.ts` (`api/plan.md` step 4,
      § Tests) → T002, T005.
      *Done when:* `cover-pick.spec.ts` passes (small-then-large picks large; a candidate ≥ N stops
      fetching; reuse picks the smallest staged side ≥ N) and `142` REQ-10's `ownFirst` branch is gone
      (`grep -n ownFirst services/api/src` is empty).
- [x] **T007** `[api] [P]` Extend `music-acquisition/owed-retag.ts` with an optional `requestedById`
      and the non-adopted guard inside it, keeping `169`/`168`/`173`'s callers' behaviour
      (`api/plan.md` § Existing code to reuse) → T003.
      *Done when:* `owed-retag.spec.ts` shows the given requester stored and an album with only
      adopted filed tracks not marked; the `169`/`173`/`168` specs still pass.
- [x] **T008** `[api]` `setMusicAlbumCover`, `musicAlbumUploadedCover`, `MusicAlbumCoverInput`,
      `MusicAlbum.coverUploaded`, `coverUrl`'s upload form in `rows.ts`' shared include, the four
      `error.music.cover_*` keys and English messages (`api/plan.md` steps 7–9) → T001, T002, T006,
      T007.
      *Done when:* `grep -n "setMusicAlbumCover\|musicAlbumUploadedCover\|coverUploaded" services/api/src/schema.gql`
      shows all three exactly as `spec.md` § GraphQL Contract Delta; a non-owner call answers
      `error.music.not_available`.
- [x] **T009** `[api]` REQ-9 audit: confirm enrichment, `145`'s re-read, `148`/`151`'s edition write
      and `150`'s fold keep the upload row; move a merged-away album's upload onto a survivor that has
      none, or report under § Blocked if the fold makes that non-trivial (`api/plan.md` step 10)
      → T008.
      *Done when:* the report names each path checked and the `150` fold behaviour, and any change
      has a case in the fold's spec.
- [x] **T010** `[api]` Slice gate → T009.
      *Done when:* `tsc --noEmit`, `bin/npm api test`, `bin/npm api run lint`, `bin/audit api`,
      `bin/comments api` and `bin/build prod api` all exit 0.

### Group 3 — `web`

Depends on Group 2: the contract must exist before anyone consumes it.

- [x] **T011** `[web]` Read `coverUploaded` in the album types and page query; add
      `app/(dashboard)/music/albums/[id]/cover/route.ts`; make `MusicCover` render a `/`-relative
      `src` unoptimized (`web/plan.md` steps 1–3) → T010.
      *Done when:* with an upload stored, `/music/albums/<id>/cover?v=…` answers `image/jpeg` for an
      owner and 404 for a non-owner or a non-numeric id, and the album card on the artist page shows
      the picture.
- [x] **T012** `[web]` `actions/music-album-cover.ts`, `AlbumCoverButton` (pre-check, upload, reset,
      disabled during a retag) on the album page, `en.json`/`es.json` copy with the four keyed errors
      (`web/plan.md` steps 4–6) → T011.
      *Done when:* uploading a 600 × 400 picture shows the not-square message with both sizes inline
      and keeps the dialog open; a valid upload refreshes the page with the new cover and the reset
      action; `bin/cli web node scripts/check-messages.mjs` exits 0.
- [x] **T013** `[web]` Slice gate → T012.
      *Done when:* `bin/cli web npx --no -- tsc --noEmit` and `bin/npm web run lint` exit 0.

### Group 4 — verification and docs

- [x] **T014** `[docs] [P]` Update the root `CLAUDE.md` pipeline table (Register title: uploaded
      cover; Transcode: cover order and pick rule; Browse library: upload control), the `api` and
      `web` `CLAUDE.md` sections, and `docs/spec/graphql-contract.md` → T013.
      *Done when:* each file mentions `174` where its section describes covers, and
      `bin/comments` exits 0.
- [ ] **T015** `[docs] [P]` Manual pass on the dev stack with `music_cover_size` 1024, following
      `plan.md` § Verification items 1–5 (AC-1 to AC-12) → T013.
      *Done when:* each AC has a recorded observation (sizes from `ffprobe`, `music_albums` rows,
      log line counts, UI messages, the re-scanned size histogram).
- [ ] **T016** `[docs]` Walk the acceptance criteria in `spec.md`, tick each verified box, record
      any left unverified with its blocker, run `/pending-acs`, and set `status: Implemented` on
      `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md` → T014, T015.
      *Done when:* `bin/pending-acs --check` exits 0 and the four files read `Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T015 | docs | The manual pass needs a signed-in owner on the dev stack, a real library and an admin cover rework; no credential is available to the orchestrator, and entering one is not allowed. Only the unit-level evidence exists (AC-7, AC-8, AC-9 tick from `cover-image.spec`, `music-album-cover.service.spec`). | A person to run `plan.md` § Verification items 1–5 and record sizes, rows and log counts. |
