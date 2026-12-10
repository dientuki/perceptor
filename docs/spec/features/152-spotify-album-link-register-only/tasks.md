---
title: Spotify Album Link Registers Without Acquiring — Tasks
last_updated: 2026-12-10
status: Done
---

# TASKS: Spotify Album Link Registers Without Acquiring (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[worker]`, `[music]` or `[infra]` tasks, and no migration. The SDL does not change,
only two descriptions, so the `web` task does not consume anything `api` produces. The `api` and
`web` tasks run in parallel from the start.

## Tasks

### Group 1 — behaviour (parallel)

- [x] **T001** `[api] [P]` In `services/api/src/music-playlists/spotify-link.service.ts`, make
      `importAlbum` register only:
      - remove the `acquireAlbum` call, the `MusicAcquisitionService` constructor parameter and its
        import;
      - extend the locator with `Spec 152, REQ-1 REQ-3 REQ-6`;
      - leave `MusicPlaylistsModule`'s imports unchanged.

      In `spotify-link.service.spec.ts`:
      - drop `h.acquisition` from both constructor calls;
      - invert the album-link assertions to zero `musicTrackDownload` and zero `mediaSource` rows,
        with every track still `MISSING`;
      - assert that a re-paste changes nothing (one album, one `userMusicAlbum` row for the owner,
        zero downloads);
      - add a test that an album another user holds gains the caller as owner, with no download;
      - add the blocked-queue test only if the harness models it (`api/plan.md` step 3).

      Leave the track-link tests untouched.
      *Done when:*
      - `bin/cli api npx --no tsc --noEmit` is clean;
      - `bin/npm api test -- spotify-link` and `bin/npm api test` are green, and
        `bin/comments api` passes;
      - `grep -n acquireAlbum services/api/src/music-playlists/spotify-link.service.ts` prints
        nothing.
- [x] **T002** `[api]` Update the `album` field description in
      `entities/spotify-link-import.entity.ts` and the `importSpotifyLink` description in
      `music-playlists.resolver.ts` to the exact text in `spec.md` § GraphQL Contract Delta, and
      let the dev server regenerate `schema.gql`. → T001
      *Done when:* `git diff services/api/src/schema.gql` shows exactly those two description
      changes and nothing else, and `bin/cli api npx --no tsc --noEmit` is clean.
- [x] **T003** `[web] [P]` Add `services/web/src/lib/spotify-link.ts` with `isSpotifyAlbumLink`.
      It mirrors `api`'s `parseSpotifyReference` grammar restricted to `album`, exactly as
      `web/plan.md` step 1 specifies. In `PlaylistImportBar.tsx`, change `handleSubmit` so an
      album link calls `runImport()` without the notice, and add `Spec 152, REQ-5 AC-3` to the
      locator. Add the hint sentence to `music.playlists.import.hint` in `messages/es.json` and
      `messages/en.json`.
      *Done when:*
      - `bin/cli web npx --no tsc --noEmit` is clean;
      - `bin/npm web run lint`, `bin/cli web node scripts/check-messages.mjs` and
        `bin/comments web` pass;
      - `isSpotifyAlbumLink` returns the expected values for these inputs, checked with a one-off
        `node` evaluation in the container:
        - `true` for `https://open.spotify.com/album/1kNwLPweR4ieuoGvbm1kP1`, the same URL with
          `?si=x` appended, and the same URL with an `/intl-es/` segment before `album`;
        - `true` for `spotify:album:1kNwLPweR4ieuoGvbm1kP1`;
        - `false` for a `/track/` URL, a `/playlist/` URL, `http://open.spotify.com/album/…`,
          `album` and an empty string.

### Group 2 — verification and docs

- [x] **T004** `[docs]` Update `docs/spec/graphql-contract.md`:
      - add a `152` note under the spec `129` 0.2.0 section: an `ALBUM` link registers and owns
        without acquiring;
      - correct the "Album and track answer inside the request" bullet, which still says every
        track is acquired.

      Add an Amendments entry to `docs/spec/features/129-*/spec.md` saying that REQ-15's
      acquisition is superseded by `152`. → T002
      *Done when:* both `grep -n "152" docs/spec/graphql-contract.md` and
      `grep -n "152" docs/spec/features/129-*/spec.md` show the new text.
- [x] **T005** `[docs]` In the root `CLAUDE.md` pipeline table, append a "Since `152`" sentence and
      add `152` to the spec column of the "Register title in DB" row: a Spotify album link registers
      and owns without acquiring, and downloading is the album page's job. Fix the
      "acquires … every track" wording of `129` 0.2.0 in that row. Update the
      `music-playlists/` section of `services/api/CLAUDE.md`, and the `PlaylistImportBar` section
      of `services/web/CLAUDE.md` if it mentions the notice. → T001, T003
      *Done when:* `grep -n "152" CLAUDE.md services/api/CLAUDE.md` finds the new sentences, and no
      line in those files still says an album link acquires.
- [x] **T006** `[docs]` Run the manual pass in `plan.md` § Verification (steps 1–6) for AC-1 to
      AC-7. Each AC that passed live is ticked. Any AC that could not be run is left unticked with
      its blocker named. Then set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and
      `web/plan.md`, set this file to `status: Done`, and run `/pending-acs`.
      → T002, T003, T004, T005
      *Done when:*
      - every AC in `spec.md` is either ticked or carries its blocker;
      - the four files read `status: Implemented`;
      - `bin/pending-acs --check` exits 0.

AC coverage:

| AC | Task |
| :-- | :-- |
| AC-1 | T001 (zero downloads), T006 live |
| AC-2 | T006 live (`151` behaviour, no code here) |
| AC-3 | T003 (input checks), T006 live |
| AC-4 | T001 (unchanged track tests), T006 live |
| AC-5 | T001 (re-paste test), T006 live |
| AC-6 | T006 live (existing embed error path, unchanged; amended in `spec.md` 0.1.1) |
| AC-7 | T001 (optional test), T006 live |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
