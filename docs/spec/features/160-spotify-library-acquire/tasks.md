---
title: Spotify library acquire — Tasks
last_updated: 2026-12-12
status: Draft
---

# TASKS: Spotify library acquire (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. `159/Tnnn` is a task of `159-spotify-library-import/tasks.md`. |

**Prerequisite.** `158` and `159` must be implemented first. `160` edits files that `159`
creates (`src/spotify-library/*`, `SpotifyFailureGroup.tsx`, `SpotifyUnmatchedList.tsx`) and
`158` creates (`SpotifyLinkFlow.tsx`). Every `[api]` task here depends on `159/T008`, and every
`[web]` task on `159/T011`. An agent that does not find those files stops and reports.

## Tasks

### Group 1 — `api`: schema, pure rules, contract

- [ ] **T001** `[api]` Schema and migration `spotify_library_acquire`, per `../plan.md`
      § Migrations and `api/plan.md` step 1:
      - `REFUSED` appended to `SpotifyLibraryItemOutcome`;
      - `SpotifyLibraryItem.acquiredAt`;
      - `UserMusicPlaylistEntry.acquiredAt` and `acquireRefusedAt`.

      Add `REFUSED` to the registered GraphQL enum, and `albumId: Int` / `albumTitle: String` to
      `SpotifyMatchFailure` (resolving null for now). Add `retrySpotifyPlaylistEntry` to the
      resolver as a stub that throws `not_available`, so the schema is complete.
      → 159/T008
      *Done when:*
      - `bin/cli api npx prisma migrate status` reports no pending migration;
      - `git diff services/api/src/schema.gql` shows exactly spec § GraphQL Contract Delta
        (`REFUSED`, the two fields, the new mutation, `retrySpotifyItem`'s description);
      - typecheck is clean.
- [ ] **T002** `[api] [P]` Pure rules, tests first, per `api/plan.md` steps 2–3:
      - `isFutureRelease(date, today)` in `src/music/release-date.ts`;
      - `src/spotify-library/acquire-decision.ts`;
      - `src/spotify-library/busy-keys.ts`.

      → 159/T008
      *Done when:* `bin/npm api test -- release-date acquire-decision` passes, and covers:
      - each boundary listed in step 2 (`"2027"`, `"2026"`, `"2026-12"`, `"2026-12-13"`,
        `"2026-12-12"` on 2026-12-12);
      - held album → `nothing`;
      - future → `tick`, never `acquire`;
      - partial future → `follow`, except for a compilation.
- [ ] **T003** `[api]` `src/spotify-library/spotify-acquire.service.ts` (`forAlbum`), per
      `api/plan.md` step 4, with `MusicAcquisitionModule` imported into
      `spotify-library.module.ts`. → T002
      *Done when:* `spotify-acquire.service.spec.ts` passes, and covers:
      - each busy key → `'busy'`;
      - another keyed error → `{ refused }`;
      - an unkeyed error → `'busy'`;
      - `type_disabled` propagates;
      - `tick` calls `setAutoAcquire` (and `followArtist` only when told to);
      - a fully held album never calls `acquireAlbum`.

### Group 2 — `api`: the two paths and the surface

- [ ] **T004** `[api] [P]` Item path, per `api/plan.md` step 5:
      - in `saved-album.step.ts`: call `forAlbum` after registration. A `PENDING` item with
        `albumId` skips registration. Outcomes are `done` → `DONE` + `acquiredAt`, `busy` →
        `PENDING` with `lastError` null, and `refused` → `REFUSED` + `lastError`;
      - in `spotify-sync.service.ts`: the item selection names its outcomes and excludes
        `REFUSED`.

      → T001, T003
      *Done when:* the extended `saved-album.step.spec.ts` and `spotify-sync.service.spec.ts`
      pass, and assert:
      - `REFUSED` on a non-busy refusal;
      - `PENDING` with `lastError` null on busy;
      - no registrar call for a `PENDING` item with `albumId`;
      - a `REFUSED` item is not acted on by a run.
- [ ] **T005** `[api] [P]` Entry path, per `api/plan.md` step 6:
      - **`playlist-run.service.ts`**: in the kept walk only, after resolve, call `forAlbum` when
        `acquiredAt` is null and there is no removal mark. Write `acquiredAt`, or nothing (busy),
        or `errorKey` + `acquireRefusedAt`;
      - **`kept-playlists.service.ts`**: the re-walk rule's third trigger;
      - **`music-playlists.service.ts`**: `replaceEntries` carries both new columns by
        `spotifyTrackId`. `setEntryTrack`/`restoreEntry` on an `autoSynced` playlist reset
        `acquiredAt` and call the album step.

      → T001, T003
      *Done when:* `bin/npm api test -- playlist-run kept-playlists music-playlists` passes, and
      asserts:
      - one `forAlbum` per kept entry, and none on a second walk or after a reorder;
      - no call for a marked entry;
      - an unreleased album only ticks, with no `acquireTrack`;
      - a non-kept walk still calls `acquireTrack` and never `forAlbum`;
      - an unchanged snapshot with a pending-acquisition entry re-walks;
      - two entries of one album: both get `acquiredAt` and a single source.
- [ ] **T006** `[api]` Retries and failures, per `api/plan.md` step 7:
      - **`retrySpotifyPlaylistEntry`** for real (`retryEntry`): it validates the entry, stores
        as the sync does and rethrows;
      - **`retrySpotifyItem`** on a `REFUSED` item runs `forAlbum` and rethrows;
      - **`matchFailures`** projects refused items and entries with `albumId`/`albumTitle`, and
        applies the read-time clearing (drop + flip).

      → T004, T005
      *Done when:*
      - `spotify-library.service.spec.ts` passes, with `retryEntry` rejecting a non-refused
        position (`not_available`), and a refused row dropped and flipped once a newer
        `MusicTrackDownload` exists;
      - `bin/npm api test`, typecheck, `bin/comments api` and the schema diff are all clean.

### Group 3 — `web`

Depends on Group 1 for the contract and on T006 for live behaviour. It can be written once T001
has produced the schema.

- [ ] **T007** `[web]` Types and actions, per `web/plan.md` step 1:
      - `REFUSED` in the outcome union;
      - `albumId`/`albumTitle` on `SpotifyMatchFailure` and in `getSpotifyMatchFailures`'
        selection;
      - a new `retrySpotifyPlaylistEntry(playlistId, position)` action;
      - catalog keys `downloads.spotify.refused` and `downloads.spotify.viewAlbum` in `es.json`
        and `en.json`.

      → T001, 159/T011
      *Done when:* `bin/cli web npx --no tsc --noEmit` is clean.
- [ ] **T008** `[web] [P]` Refused rows, per `web/plan.md` steps 2–3:
      - **`SpotifyFailureGroup.tsx`**: branch on `albumId !== null`, with Reintentar
        (`retrySpotifyItem` or `retrySpotifyPlaylistEntry` by kind), Ver álbum →
        `/music/albums/<albumId>`, the error inline and `router.refresh()` on success or
        `not_available`;
      - **`SpotifyUnmatchedList.tsx`**: also lists `REFUSED`, with Ver álbum;
      - every switch over the outcome enum is exhaustive (`never`).

      → T007
      *Done when:* typecheck and `bin/npm web run lint` are clean, and with `api` from T006 a
      stubbed refusal renders the row with exactly those two actions (AC-13).
- [ ] **T009** `[web] [P]` Terms notice before Vincular, per `web/plan.md` step 4: in
      `SpotifyLinkFlow.tsx`, follow `AcquireAlbumButton`'s pattern (`hasAcceptedYoutubeNotice`,
      `YoutubeNoticeModal`). → T007
      *Done when:*
      - typecheck and lint are clean;
      - with the `perceptor_youtube_notice` cookie cleared, Vincular shows the notice first, and
        after accepting, a second press goes straight to Spotify (AC-12);
      - `bin/comments web` is clean.

### Group 4 — verification and docs

- [ ] **T010** `[docs]` Update the docs:
      - `docs/spec/graphql-contract.md` gains the delta;
      - the root `CLAUDE.md` gains `160`:
        - "Find release" gets the scheduled music entry point (a saved album, or a kept playlist
          entry's whole album, acquired by `sync_spotify`; unreleased → `155`'s check, partial
          date → artist followed);
        - "Register title in DB" notes that a saved album now downloads;
      - `services/api/CLAUDE.md`'s `spotify-library/` section gains `spotify-acquire.service.ts`,
        the busy rule, `REFUSED` and the read-time clearing.

      → T006, T009
      *Done when:* each file names `160` in the right place, and `bin/comments` is clean.
- [ ] **T011** `[docs]` Walk the acceptance criteria with `../plan.md` § Verification, on a fresh
      `bin/dbreset` database. That needs `158`'s Spotify app, `sync_spotify` and
      `refresh_artists` enabled, and a phone under `156` for AC-1. Cover:
      - AC-1 to AC-12, AC-4b and AC-7b live;
      - AC-13 by its unit test plus the live Descargar check.

      Tick each box, record unreached ones in `docs/spec/pending-acs.md` with their blocker, set
      `status: Implemented` on `spec.md`, `plan.md` and both `<svc>/plan.md`, and append an entry
      to `docs/spec/history.md`. → T010
      *Done when:* every AC is ticked or listed with a named blocker, and `bin/pending-acs --check`
      passes.

## Coverage

| AC | Reached by |
| :-- | :-- |
| AC-1, AC-2 | T004, T011 |
| AC-3 | T002, T003 (held → nothing), T011 |
| AC-4, AC-4b | T002, T003, T011 |
| AC-5 | T004 (`159`'s re-save rule), T011 |
| AC-6, AC-7, AC-8, AC-10 | T005, T011 |
| AC-7b | T002, T005, T011 |
| AC-9 | T003 (busy), T005 (re-walk trigger), T011 |
| AC-11 | T005 (once), T004, T011 |
| AC-12 | T009 |
| AC-13 | T006, T008 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
