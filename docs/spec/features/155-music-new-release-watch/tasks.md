---
title: Music New Release Watch — Tasks
last_updated: 2026-12-10
status: Done
---

# TASKS: Music New Release Watch (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There are no `[worker]`, `[music]` or `[infra]` tasks. The sweep calls `api`'s existing album
acquisition, and the `music` and `worker` queues see ordinary jobs.

File ownership inside `api`:

- `src/music/release-date.ts` belongs to T003.
- `src/music/music-library.service.ts` belongs to T006.
- `music.module.ts`, `music.resolver.ts` and `music-album.resolver.ts` belong to T004/T005.
- The scheduler and settings files belong to T007/T008.

That split is what makes the `[P]` marks below safe. In `web`, every `messages/{en,es}.json` edit
is in T011, so two agents never edit the catalogs at once.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 155 — Music new release watch` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL from `spec.md`: `MusicAlbum.autoAcquire`/`isNewRelease`,
        `MediaCapabilities.musicAutoAcquireEnabled`, `newMusicReleases`,
        `setMusicAlbumAutoAcquire`;
      - the error table with the new `error.music.not_new_release` (409);
      - the cross-service rules:
        - `newMusicReleases` is already ordered and `web` never re-sorts it;
        - the artist comes through the existing `MusicAlbum.artist` field;
        - `autoAcquire` is `false`, never null, for a non-owner;
        - an untick by a non-owner answers the album with no error;
        - the mutation succeeds while `acquire_music` is disabled.

      *Done when:* `grep -n "155" docs/spec/graphql-contract.md` shows the section, and its SDL
      matches `spec.md` § GraphQL Contract Delta line for line.

### Group 1 — `api`: schema, window rules, check, re-read, task

- [x] **T002** `[api]` Add `UserMusicAlbum.autoAcquire Boolean @default(false)` and
      `autoAcquireAt DateTime?` to `prisma/schema.prisma`, and generate the migration
      `<ts>_music_album_auto_acquire` through `bin/npm api run prisma:migrate`.

      *Done when:* `git status services/api/prisma/` shows the modified schema and one new
      migration directory, and
      `bin/mysql -e "show columns from user_music_albums like 'autoAcquire%'"` lists both columns,
      `autoAcquire` with default `0`.
- [x] **T003** `[api] [P]` Add the following to `src/music/release-date.ts`, following
      `api/plan.md` step 2:
      - `utcToday(now)`, `isNewRelease(date, today)`, `isDueRelease(date, today)` and
        `releaseSortKey(date)`;
      - the constants `NEW_RELEASE_LOOKBACK_DAYS = 30` and `ACQUIRE_DELAY_DAYS = 2`.

      Extend `src/music/release-date.spec.ts` with:
      - day −30 is new and −31 is not;
      - a future day is new;
      - `2026-12` is new in December 2026 and not in January 2027;
      - `2026` is new until year end, and null is never new;
      - day +1 is not due and +2 is due;
      - −31 is not due, and `2027-03` is never due;
      - `2027-03` sorts after `2027-03-31`.

      *Done when:* `bin/npm api test -- music/release-date` is green, and each new case was checked
      to fail with its rule removed (spec NFR-4).
- [x] **T004** `[api]` Create `src/music/music-new-releases.service.ts` with `list(userId)` and
      `setAutoAcquire(albumId, userId, enabled)` (`api/plan.md` steps 3–4), and provide it in
      `music.module.ts`. It reuses `ownedAlbumWhere`, the `UserMusicArtist` follow relation and
      `MusicRegistrationService.linkOwners`. Add `MUSIC_NOT_NEW_RELEASE` to `src/i18n/error-keys.ts`
      and its English message to `src/i18n/messages.en.ts`.

      Add `src/music/music-new-releases.service.spec.ts`, with the Article IX header, covering:
      - a tick outside the window is refused with `error.music.not_new_release` and writes nothing;
      - a tick on a removed album of a followed artist re-owns it with `autoAcquire: true`;
      - an untick by a non-owner writes nothing and returns `autoAcquire: false`;
      - a repeated tick keeps the first `autoAcquireAt`;
      - a tick by a user who neither follows the artist nor owns the album is `not_available`;
      - `list` orders full days before the partial date of the same period and leaves out an
        album nobody follows or owns.

      → T002, T003

      *Done when:* `bin/npm api test -- music/music-new-releases` is green, and
      `bin/cli api npx --no tsc --noEmit` reports 0 errors.
- [x] **T005** `[api]` Expose the GraphQL surface:
      - add `autoAcquire` and `isNewRelease` to `src/music/entities/music-album.entity.ts`, with the
        spec's descriptions;
      - resolve them in `music-album.resolver.ts`. `isNewRelease` uses `isNewRelease(…, utcToday(…))`
        and needs the caller to follow the artist or own the album. `autoAcquire` is `false` when
        the caller has no row;
      - add the `newMusicReleases` query and the `setMusicAlbumAutoAcquire` mutation to
        `music.resolver.ts`, both starting with `assertMusicEnabled()`.

      → T004

      *Done when:* on the dev stack, `query { newMusicReleases { id title isNewRelease autoAcquire artist { name } } }`
      returns the caller's new releases, and with music off it answers `error.media.type_disabled`.
- [x] **T006** `[api] [P]` Add `MusicLibraryService.rereadTracklist(albumId)` (`api/plan.md` step 6):
      - add a `current: true` option to `resolveReleaseTarget`, `resolveAppleTarget` and
        `resolveSpotifyTarget` that skips the "unchanged → null" return;
      - build the current edition reference from the album row;
      - write through `writeEdition` under `lockAlbum`, `lockEdition`, `assertNotRetagging` and
        `assertNotCleaning`, only when no track has a `filePath` or a `MusicTrackDownload` and the
        album has no `MediaSource`; then call `afterSwitch`;
      - a Discogs-source album keeps its tracks;
      - return `{ trackCount }`.

      Extend `src/music/music-library.service.spec.ts`:
      - a current-edition re-read whose catalog lists 11 tracks over 3 stored writes 11;
      - an album with one track holding a `filePath` keeps its tracks unchanged;
      - a `151` edition switch to the current edition still does nothing.

      → T002

      *Done when:* `bin/npm api test -- music/music-library` is green with no existing test changed.
- [x] **T007** `[api] [P]` Add the settings and capability:
      - `schedule_acquire_music_enabled` (boolean) and `schedule_acquire_music_cron` (cron) in
        `src/settings/settings.catalog.ts`;
      - both rows (`false`, `0 9 * * *`) in `prisma/seeds/settings.ts`, create-only like the
        `refresh_artists` pair;
      - `musicAutoAcquireEnabled` in `MediaCapabilities` (entity and
        `media-capabilities.service.ts`), as `map['schedule_acquire_music_enabled'] === 'true'`.

      → T002

      *Done when:* after a dev `api` restart, `bin/mysql -e "select \`key\`, value from settings where \`key\` like 'schedule_acquire_music%'"`
      shows both rows, and `query { mediaCapabilities { musicAutoAcquireEnabled } }` returns
      `false`.
- [x] **T008** `[api]` Create `src/scheduler/tasks/acquire-music.task.ts` (`api/plan.md` step 7):
      - select albums with `users: { some: { autoAcquire: true } }`, `status: 'MISSING'` and a
        full-day date `<= today − 2`;
      - filter by `isDueRelease`, then sort by date and `id`, and cap at `MAX_ALBUMS_PER_RUN = 10`;
      - call `rereadTracklist` when `createdAt` is before the release day (0 tracks → failed);
      - call `acquireAlbum(id, earliestTicker, true)`;
      - collect failures and throw with counts.

      Register `{ id: 'acquire_music', defaultCron: '0 9 * * *', handler: AcquireMusicTask, requiresMusic: true }`
      in `scheduler.registry.ts`. Provide the handler and import `MusicAcquisitionModule` in
      `scheduler.module.ts`.

      Add `acquire-music.task.spec.ts`, with the Article IX header, covering:
      - an unticked album on the same day is never acquired;
      - 12 due albums → 10 acquired, oldest first;
      - a non-`MISSING` album is skipped;
      - the owner passed is the earliest ticker;
      - one album refused (active torrent) leaves the others acquired, and the run throws
        `1 of N failed`;
      - `rereadTracklist` is called only for an album created before its release day;
      - a ticked album dated 31 days ago is not acquired.

      → T003, T006, T007

      *Done when:* `bin/npm api test -- scheduler/` is green, and `query { scheduledTasks { id available } }`
      lists `acquire_music` with `available: false` while music is off and `true` while it is on.
- [x] **T009** `[api]` Boot dev to regenerate `src/schema.gql`, and diff it against `spec.md`
      § GraphQL Contract Delta. → T005, T007, T008

      *Done when:* `git diff services/api/src/schema.gql` shows exactly the delta's additions and
      nothing else, and `bin/cli api npx --no tsc --noEmit`, `bin/npm api test` and
      `bin/comments api` all pass.

### Group 2 — `web`: check, carousel, album page

Everything in this group depends on T009. The contract must exist and be verified before anyone
consumes it.

- [x] **T010** `[web]` Update the types and actions:
      - retype `MusicAlbum.autoAcquire`/`isNewRelease` (`src/types/music.ts`) and
        `musicAutoAcquireEnabled` (`src/types/media.ts`, the capabilities query in
        `src/actions/media.ts`);
      - in `src/actions/music.ts`, add `NEW_MUSIC_RELEASES_QUERY`, `getNewMusicReleases()` and
        `setMusicAlbumAutoAcquireAction(albumId, enabled)`, and add `autoAcquire isNewRelease` to
        the album page query;
      - add `formatReleaseDate(partial, monthFirst)` to `src/lib/format.ts`;
      - add `schedule_acquire_music_enabled` to `src/actions/settings.ts`' boolean keys.

      → T009

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors.
- [x] **T011** `[web]` Create `src/components/music/AlbumAutoAcquireCheck.tsx`, modelled on
      `AutoAcquireSwitch`:
      - ticking goes through the `YoutubeNoticeModal` gate; unticking does not;
      - a refusal remounts the switch and shows the error inline;
      - `not_new_release` also calls `router.refresh()`;
      - when `taskEnabled` is false, a hint says automatic downloads are off.

      Add every message key of this feature to `messages/en.json` and `messages/es.json` (Rioplatense):
      - the check and its hints;
      - the carousel heading and the "Ya salió"/"Próximamente" labels;
      - `error.music.not_new_release`;
      - the `acquire_music` scheduling label and description.

      → T010

      *Done when:* `bin/cli web node scripts/check-messages.mjs` and `bin/cli web npx --no tsc --noEmit`
      pass.
- [x] **T012** `[web] [P]` Create `src/components/music/NewReleasesCarousel.tsx` with
      `MediaCarousel` and `AlbumCard`:
      - each card carries the type, `formatReleaseDate`, released/upcoming, a status badge when not
        `MISSING`, and the check;
      - `href` is the album page when the caller owns it, the artist page otherwise;
      - an empty list renders nothing.

      Wire it into `src/app/(dashboard)/page.tsx` above the film and series carousels:
      - fetch only when `musicEnabled`, inside the same `Promise.allSettled` with `unstable_rethrow`;
      - a failed fetch shows the carousel's error line;
      - the "unavailable" message does not show while music has items.

      → T011

      *Done when:* on the dev stack, with a followed artist that has an album 10 days old, one next
      month and one from 2019, the home page shows the first two in that order and not the third
      (AC-1). Ticking one opens the YouTube notice the first time and stays ticked after a reload
      (AC-2, first half).
- [x] **T013** `[web] [P]` On `src/app/(dashboard)/music/albums/[id]/page.tsx`, render
      `AlbumAutoAcquireCheck` while `album.isNewRelease`:
      - for owners, in the right column next to `AcquireAlbumButton`;
      - for a follower who does not own the album, in the header area.

      → T011

      *Done when:* on the dev stack, an album page of a new release shows the check and an album
      from 2019 does not, and `bin/comments web` passes.

### Group 3 — verification and docs

- [x] **T014** `[docs]` Update the documentation:
      - the root `CLAUDE.md` "Find release" row: a `155` sentence on the per-album check and the
        opt-in daily `acquire_music` sweep two days after release, through the album's own
        acquisition;
      - the "Browse library" row: the home "Nuevos lanzamientos" carousel;
      - add `155` to both rows' spec lists;
      - the `services/api/CLAUDE.md` and `services/web/CLAUDE.md` music sections, if they list
        modules or components;
      - append a `155` entry to `docs/spec/history.md` with the re-measured counts.

      → T012, T013

      *Done when:* `grep -c "155" CLAUDE.md` is at least 2, and `docs/spec/history.md`'s newest
      entry is `155`.
- [x] **T015** `[docs]` Do the manual pass of `plan.md` § Verification on the dev stack (AC-1 to
      AC-8 live; AC-5, AC-9 and AC-10 through the T006/T008 tests, with AC-9 live if an Apple album
      is at hand). Tick each criterion in `spec.md`, record which rest on unit tests, set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `web/plan.md` and
      `status: Done` here, then run `/pending-acs`.

      → T014

      *Done when:* every AC box in `spec.md` is ticked or left open with its blocker named in
      `docs/spec/pending-acs.md`, and `bin/pending-acs --check` exits 0.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
