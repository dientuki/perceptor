---
title: Music Discography Refresh — Tasks
last_updated: 2026-12-08
status: Done
---

# TASKS: Music Discography Refresh (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

No `[worker]`, `[music]` or `[infra]` task: a refresh only registers albums, through `api`'s
existing catalog clients and scheduler. No migration either. The two Settings rows are seed data.

The `api` tasks T003–T006 all edit `src/music/music-registration.service.ts` and are chained.
T009 touches only the calendar and `MusicLibraryService`, so it runs beside them. The `web` tasks
share `messages/{en,es}.json` and are chained so two agents never edit the catalogs at once.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 145 — Music discography refresh` section to
      `docs/spec/graphql-contract.md`. It holds:
      - the SDL from `spec.md` (`CalendarEntryKind.ALBUM`, the three nullable `CalendarEntry`
        fields, `refreshMusicArtist`);
      - the error table, including the new `error.music.discography_refresh_in_progress`;
      - the cross-service rules: `mediaId` is `MusicAlbum.id` for `ALBUM`; the three fields are
        null, never `false`/`0`, for every other kind; the mutation returns before the sync
        finishes, with `discographyPending: true`.

      *Done when:* `grep -n "145" docs/spec/graphql-contract.md` shows the section, and its SDL
      matches `spec.md` § GraphQL Contract Delta line for line.

### Group 1 — `api`: the sync, the mutation, the task, the calendar

- [x] **T002** `[api] [P]` Create `src/music/release-date.ts` with `isFullDay(date)` and
      `preferredReleaseDate(stored, incoming)`, following the rules in `api/plan.md` step 1, plus
      `src/music/release-date.spec.ts`.

      *Done when:* `bin/npm api test -- music/release-date` is green. A less precise incoming never
      wins, and `2027-04` is not a full day. Each case was checked to fail with its rule removed.
- [x] **T003** `[api]` Split `MusicRegistrationService.syncDiscography` into
      `claimDiscography(artistId)` and `syncDiscographyClaimed(artistId)`, following
      `ShowsService.syncCatalogClaimed`. `syncDiscography` keeps its signature and behaviour for its
      three existing callers: `follow`, `resumeIfPending` and the catalog backfill.

      *Done when:* `bin/npm api test -- music/` is green with no existing test changed, and
      `bin/cli api npx --no tsc --noEmit` reports 0 errors.
- [x] **T004** `[api]` REQ-6: remove `linkFollowers` from the four existing-album branches of the
      sync: `syncGroup`'s existing branch, `syncSummary`'s existing branch, `syncAppleGroup`'s join
      loop and `mergeInto`. `createFollowed` and `createAlbum`'s raced-create path keep linking.
      Add tests to `src/music/music-registration.service.spec.ts`:
      - one per branch: a follower without the album still lacks it after a re-read;
      - one through the real `addArtist`/`follow` path: a new follower still owns every album that
        existed before they followed.

      Update the existing tests that asserted the old re-link, and name each one in the report.
      → T003

      *Done when:* `bin/npm api test -- music/` is green. Re-inserting any one removed
      `linkFollowers` call makes its branch test fail (checked, and stated in the report).
- [x] **T005** `[api]` REQ-7: in the same four branches, when the found album's `source` is the
      listing's catalog, write `firstReleaseDate` through `preferredReleaseDate`. The write is a
      guarded `updateMany` on the value read, and nothing else is written. Extend
      `RegisteredAlbum` with the raw stored date, and read it by id for a `findAlbumId` hit. Tests:
      a more precise date from the album's own catalog is written; a less precise one, or one
      from another catalog, is not; title, tracks and owners are unchanged. → T002, T004

      *Done when:* `bin/npm api test -- music/` is green, and dropping the `source` comparison
      makes the other-catalog test fail.
- [x] **T006** `[api]` Implement the button's path:
      - `refreshArtist(artistId, userId)` on the registration service: the caller must follow the
        artist, else `notAvailable()`; claim or throw `conflict(MUSIC_DISCOGRAPHY_REFRESH_IN_PROGRESS)`;
        write `discographySyncedAt: null` synchronously; run `syncDiscographyClaimed` detached.
      - The `refreshMusicArtist(id)` mutation in `src/music/music.resolver.ts`, with
        `assertMusicEnabled()` first.
      - The error key in `src/i18n/error-keys.ts` and `messages.en.ts`.

      Tests:
      - a held claim throws the conflict and starts no sync;
      - a non-follower gets `not_available` and starts nothing;
      - the returned artist reads `discographyPending: true`.

      → T005

      *Done when:* `bin/npm api test -- music/` is green, and `src/schema.gql` (after a dev boot)
      shows `refreshMusicArtist(id: Int!): MusicArtist!`.
- [x] **T007** `[api]` Create `src/scheduler/tasks/refresh-artists.task.ts` and its spec, following
      `api/plan.md` step 7:
      - `F` is read once per run;
      - due artists are ordered nulls first, then oldest;
      - the batch is `ceil(F/30)`, minimum 1;
      - a held claim is skipped and not counted;
      - artists are read one after another;
      - the run throws with failed/total/succeeded counts when any artist failed.

      Tests:
      - `F` = 30 reads 1 artist, `F` = 31 reads 2, `F` = 0 makes no call;
      - the order;
      - the skip;
      - one of two artists throws, the run reads `FAILED`, and the other is still read (AC-10).

      → T003

      *Done when:* `bin/npm api test -- scheduler/tasks/refresh-artists` is green.
- [x] **T008** `[api]` Wire the task:
      - `requiresMusic` on `ScheduledTaskDefinition`;
      - `SchedulerService.isAvailable` reads `music_enabled === 'true'` for it;
      - the registry entry `refresh_artists`, `0 8 * * *`;
      - the provider in `scheduler.module.ts`;
      - both `schedule_refresh_artists_*` entries in `settings.catalog.ts` and the create-only seed
        rows in `prisma/seeds/settings.ts` (`false`, `0 8 * * *`);
      - `music_enabled` in `SettingsResolver.updateSettings`' re-arm guard list.

      Test in `scheduler.service.spec.ts`: an absent row and `"false"` read unavailable, and only
      `"true"` reads available. A manual run while unavailable throws `task_unavailable` and writes
      no run row. → T007

      *Done when:* `bin/npm api test -- scheduler/` is green, and after a dev boot
      `bin/mysql -e "select \`key\`, value from settings where \`key\` like 'schedule_refresh_artists%'"`
      shows both rows.
- [x] **T009** `[api] [P]` Calendar:
      - `CalendarEntryKind.ALBUM` and the three nullable fields on `CalendarEntry`;
      - `MusicLibraryService.findAlbumsReleasedBetween`, covering owned albums and albums of
        followed artists, with the artist's id and name and the caller's ownership;
      - export `MusicLibraryService` from `MusicModule` and import that module into `CalendarModule`;
      - the music block in `CalendarService.list`: gated on `musicEnabled`, `isFullDay` applied
        before an entry is built, `artistName` as the tie-break after `title`.

      Tests in `calendar.service.spec.ts`:
      - `2027` and `2027-04` produce no entry;
      - an owned album gives `inLibrary: true`, and a removed album of a followed artist gives
        `inLibrary: false`;
      - film and episode entries carry null for the three fields;
      - with music off there is no album entry and films are unchanged (AC-9).

      → T002

      *Done when:* `bin/npm api test -- calendar/` is green, and `src/schema.gql` (after a dev
      boot) shows `ALBUM` and the three fields.
- [x] **T010** `[api]` Close the `api` slice:
      - regenerate `schema.gql` with a dev boot;
      - confirm `git diff services/api/src/schema.gql` is exactly the spec delta;
      - run the full suite, the typecheck and `bin/comments api`.

      → T006, T008, T009

      *Done when:* those four commands pass (0 type errors, all suites green, no comment violation),
      and the schema diff contains nothing outside the spec's SDL.

### Group 2 — `web`: the button, the calendar, the task label

Everything here consumes the contract produced in Group 1.

- [x] **T011** `[web]` Implement the button:
      - `refreshMusicArtistAction(id)` in `src/actions/music.ts`, a result union with `errorKey`;
      - `src/components/music/RefreshDiscographyButton.tsx`, using the `RefreshCw` icon;
      - mount it in `music/artists/[id]/page.tsx`, inside the `artist.followed` block beside
        `AcquireArtistButton`;
      - catalog keys `music.artist.refreshDiscography` and
        `errors.music.discography_refresh_in_progress`, in `en` and `es`.

      Behaviour:
      - on success, `router.refresh()`, which shows `DiscographyPendingNotice`;
      - on `discography_refresh_in_progress`, the message inline and a refresh;
      - on `not_available` or `type_disabled`, the message inline.

      → T010

      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors,
      `bin/cli web node scripts/check-messages.mjs` reports matching catalogs, and on the dev stack
      a follower sees the button and a second quick press shows "Ya se está actualizando la
      discografía de este artista." (AC-6). A non-follower sees no button (AC-7).
- [x] **T012** `[web]` Calendar:
      - `"ALBUM"` and the three nullable fields in `src/types/calendar.ts`, and the query selection
        in `src/actions/calendar.ts`;
      - the `ALBUM` `href` in `Calendar.tsx`: `/music/albums/<mediaId>` when `inLibrary`, else
        `/music/artists/<artistId>`, and no link when `artistId` is null;
      - the `Disc3` icon and the `calendar.kindAlbum` label in `CalendarEventContent.tsx`;
      - the `Artista — Título` label in `lib/calendar-label.ts`.

      → T011

      *Done when:* typecheck and catalog parity pass, and on the dev stack an owned album with a
      full date shows on its day linking to the album page. A removed album of a followed artist
      links to the artist page (AC-8).
- [x] **T013** `[web]` Add the `refresh_artists` task name and description to both catalogs, beside
      `refresh_artist_images`. → T012, T008

      *Done when:* Settings → Scheduling lists "Actualizar discografías" with its description. With
      music off its switch is locked and "Ejecutar ahora" shows the task-unavailable message (AC-1).

### Group 3 — verification and docs

- [x] **T014** `[docs]` Run the manual pass in `plan.md` § Verification for AC-2 to AC-5 (task by
      hand, re-created album, removed album stays removed, dates), with dev `path_music` on
      `Music-dev`. Record any failure under § Blocked. → T010, T013
- [x] **T015** `[docs]` Update the docs:
      - root `CLAUDE.md` pipeline table: in "Register title in DB", the periodic discography
        refresh, the button, re-reads that link only new albums and update only dates; in "Browse
        library", music albums on `/calendar`;
      - `services/api/CLAUDE.md` `music/` section: the claim split, no re-link of known albums,
        `release-date.ts`, `refreshMusicArtist`;
      - `services/api/CLAUDE.md` `scheduler/` section: `refresh_artists` and `requiresMusic`;
      - `services/api/CLAUDE.md` `calendar/` section: the album block;
      - `services/web/CLAUDE.md` music and calendar sections: the button and the `ALBUM` kind.

      → T014
- [x] **T016** `[docs]` Walk AC-1 to AC-10 in `spec.md` and tick each one verified. An unverified AC
      stays unticked with its blocker named. Set `status: Implemented` on `spec.md`, `plan.md`,
      `api/plan.md` and `web/plan.md`, and `status: Done` here. Run `/pending-acs`. → T015

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
