---
title: Music Discography Refresh — api slice
service: api
last_updated: 2026-12-08
status: Implemented
---

# PLAN: Music Discography Refresh — `api` (`api/plan.md`)

## Scope

`api` adds the `refresh_artists` scheduled task, the `refreshMusicArtist` mutation, the album
entries of `calendar(from, to)`, and the two sync changes the spec requires (no re-link of known
albums, dates of known albums). It owns the Settings seed rows. It does not render anything and
does not touch `web`'s catalogs.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/music-registration.service.ts` | Modified | Claim split; drop `linkFollowers` on existing-album branches; date update on existing-album branches; `refreshArtist` entry point |
| `src/music/release-date.ts` | New | Pure `preferredReleaseDate(stored, incoming)` and `isFullDay(date)` |
| `src/music/music.resolver.ts` | Modified | `refreshMusicArtist(id)` mutation |
| `src/music/music-library.service.ts` | Modified | `findAlbumsReleasedBetween(userId, fromDay, toExclusiveDay)` for the calendar |
| `src/calendar/entities/calendar-entry-kind.enum.ts` | Modified | `ALBUM` |
| `src/calendar/entities/calendar-entry.entity.ts` | Modified | `artistName`, `artistId`, `inLibrary` (nullable) |
| `src/calendar/calendar.service.ts` | Modified | Music block gated on `musicEnabled` |
| `src/calendar/calendar.module.ts` | Modified | Import `MusicModule` (check for a cycle first, see Steps) |
| `src/scheduler/scheduler.registry.ts` | Modified | `refresh_artists` definition, `requiresMusic` flag |
| `src/scheduler/scheduler.service.ts` | Modified | `isAvailable` honours `requiresMusic` with `=== 'true'` |
| `src/scheduler/tasks/refresh-artists.task.ts` | New | The handler |
| `src/scheduler/scheduler.module.ts` | Modified | Provide the handler (and import `MusicModule` if the images task does not already) |
| `src/settings/settings.catalog.ts` | Modified | `schedule_refresh_artists_enabled` (boolean), `_cron` (cron) |
| `src/settings/settings.resolver.ts` | Modified | `music_enabled` in the re-arm guard's key list |
| `prisma/seeds/settings.ts` | Modified | Seed both rows, disabled, default cron |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `error.music.discography_refresh_in_progress` |

## Existing code to reuse

- `MusicRegistrationService.syncDiscography` — the only discography sync. Split it, never copy it.
- `discographyClaimKey`, `DISCOGRAPHY_CLAIM_TTL_SECONDS` — the claim. The mutation and the task take
  it with the same `SET … NX EX` call `syncDiscography` uses today.
- `MusicRegistrationService.createFollowed`/`createAlbum(..., { followersOf })` — the one place that
  links followers to a newly created album. After this change it is the only `linkFollowers` caller
  inside a sync.
- `follow()`/`linkExistingAlbums` — what gives a new follower the albums that already exist.
  Untouched.
- `ShowsService.syncCatalogClaimed` (`src/shows/shows.service.ts`) — the claim-split precedent from
  spec `074`. Copy its shape.
- `RefreshShowsTask` (`src/scheduler/tasks/refresh-shows.task.ts`) — sequential walk, held claim
  skipped not counted, throw with failed/total/succeeded counts when any failed.
- `heldArtistWhere`/`ownedAlbumWhere` (`src/music/ownership.ts`) — the follower and owner clauses
  for the mutation's guard and the calendar read.
- `MediaCapabilitiesService.read().musicEnabled` and `assertMusicEnabled()` — the music gate in the
  calendar and the mutation.
- `i18nError.conflict` / `i18nError.notFound` with `notAvailable()` as the existing music resolvers
  use it.
- `parseCalendarRange` (`src/calendar/calendar-range.ts`) — the range. Format its `from`/`toExclusive`
  as `YYYY-MM-DD` strings for the album query, since `firstReleaseDate` is a `VarChar(10)`.
- `MusicLibraryService.isDiscographyPending` — already reads true while `discographySyncedAt` is
  null and someone follows, which is what the mutation's return shows.

## Steps

1. **`release-date.ts`**: `isFullDay(date)` (`/^\d{4}-\d{2}-\d{2}$/`) and
   `preferredReleaseDate(stored, incoming)`, which returns the date to write or `null` for no write.
   Rules: a null or empty incoming → `null`. A null stored → incoming. Incoming less precise than
   stored → `null`. More precise → incoming. Same precision and different → incoming. Equal → `null`.
2. **Claim split** in `music-registration.service.ts`: `claimDiscography(artistId): Promise<boolean>`
   (the `SET NX`) and `syncDiscographyClaimed(artistId)`. The latter is today's body from the
   `discographySyncedAt: null` write onward, with the `finally` that deletes the claim.
   `syncDiscography` becomes `claim` + `claimed`, so its other callers are unchanged.
3. **REQ-6**: remove `linkFollowers` from `syncGroup`'s existing branch, `syncSummary`'s existing
   branch, `syncAppleGroup`'s `joined` loop and `mergeInto`. Check `createAlbum`'s raced-create path
   (`followersOf` on `P2002`): that one is a *new* album for this sync and keeps linking.
4. **REQ-7**: in the same branches, when the found album's `source` equals the listing's catalog,
   apply `preferredReleaseDate` to the listing date and write `firstReleaseDate` with a guarded
   `updateMany` (`where: { id, firstReleaseDate: <the value read> }`). That needs the album's
   `source` and `firstReleaseDate`: `registeredAlbums` already selects `firstReleaseDate` (as
   `year`), so extend `RegisteredAlbum` with the raw date, and read it by id for a `findAlbumId` hit.
   Write nothing else.
5. **`refreshArtist(artistId, userId)`** on the registration service: assert the caller follows the
   artist (`heldArtistWhere` is held, not followed — use a `userMusicArtist` lookup; a non-follower
   gets `notAvailable()`), `claimDiscography` or throw `conflict(DISCOGRAPHY_REFRESH_IN_PROGRESS)`,
   write `discographySyncedAt: null` synchronously, then run `syncDiscographyClaimed` detached
   (`void …catch(log)`). Return the artist row.
6. **Mutation** `refreshMusicArtist` in `music.resolver.ts`: `assertMusicEnabled()` first, then
   `refreshArtist`, returning `MusicArtist` like `addMusicArtist`.
7. **Task**: `refresh-artists.task.ts`. Read `F` = distinct followed artists. Select due artists
   (a follower exists, and `discographySyncedAt` is null or older than 30 days), ordered nulls first
   then oldest. Walk them in order until `ceil(F/30)` (minimum 1) have been claimed. For each:
   claim or skip; run `syncDiscographyClaimed`, awaited; count a `false` return or a throw as
   failed. Throw `refresh_artists: <failed> of <total> failed, <succeeded> succeeded` when any
   failed, else return `{ itemsProcessed: succeeded }`. Constants `REFRESH_WINDOW_DAYS = 30` and
   `REFRESH_SPREAD_DAYS = 30` at module level.
8. **Scheduler**: `requiresMusic?: boolean` on `ScheduledTaskDefinition`; `isAvailable` returns
   `settingsMap['music_enabled'] === 'true'` for it before the `mediaType` branch. Registry entry
   `{ id: 'refresh_artists', defaultCron: '0 8 * * *', handler: RefreshArtistsTask, requiresMusic: true }`.
   Add `music_enabled` to the re-arm guard's key list in `settings.resolver.ts`.
9. **Settings**: catalog entries and seed rows (`false`, `0 8 * * *`), create-only like the
   `refresh_artist_images` pair.
10. **Calendar**: `MusicLibraryService.findAlbumsReleasedBetween(userId, fromDay, toExclusiveDay)`
    selects albums where `firstReleaseDate` is in `[fromDay, toExclusiveDay)` and
    (`users some userId` or `artist.users some userId`), with the artist's id and name and the
    caller's ownership. In `CalendarService.list`, when `capabilities.musicEnabled`, keep only
    `isFullDay` rows and push `{ kind: ALBUM, mediaId: album.id, title, date, status, artistName,
    artistId, inLibrary }`. Add `artistName` as a sort tie-break after `title`. Import `MusicModule`
    into `CalendarModule` and add `MusicLibraryService` to `MusicModule`'s `exports` (today it
    exports `MusicBrainzClient`, `MusicRegistrationService`, `ArtistImagesService` and
    `CatalogSourcesService` only). Nothing under `music/`, `music-acquisition/` or
    `music-playlists/` imports `calendar/` (checked 2026-12-08), so this closes no cycle.
11. **Error key**: `MUSIC_DISCOGRAPHY_REFRESH_IN_PROGRESS = 'error.music.discography_refresh_in_progress'`,
    English message `A discography refresh for this artist is already running.`.
12. Regenerate `schema.gql` by booting dev and diff it against the spec's delta. Nothing else may
    change.

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta:

- `refreshMusicArtist(id: Int!): MusicArtist!`, returning with `discographyPending: true`;
- `CalendarEntryKind.ALBUM`;
- nullable `CalendarEntry.artistName: String`, `artistId: Int`, `inLibrary: Boolean`, null for every
  non-`ALBUM` entry;
- errors: `error.music.discography_refresh_in_progress` (409), `error.music.not_available` (404),
  `error.media.type_disabled` (403, `{ type: 'music' }`), and `error.schedule.task_unavailable` for a
  manual run while music is off.

## Tests

Owed under Article IX, each written fault-injection style (verified to fail when the rule is removed):

- `src/music/release-date.spec.ts` — the precision rules: a less precise incoming never wins, and a
  month-only date is not a full day.
- `src/music/music-registration.service.spec.ts` — for each existing-album branch (MusicBrainz group,
  Discogs/iTunes summary, Apple join, cross-catalog merge), a follower without the album stays
  without it after a re-read. A new follower still owns every pre-existing album after `addArtist`.
  A date from a different catalog than the album's `source` is never written. A held claim makes
  `refreshArtist` throw the conflict and start nothing.
- `src/scheduler/tasks/refresh-artists.task.spec.ts` — batch size (`F` = 30 → 1, 31 → 2, 0 → no
  call), order (nulls first, then oldest), skip on a held claim without counting, the `FAILED` throw
  with counts when one of two throws.
- `src/scheduler/scheduler.service.spec.ts` — `requiresMusic` reads unavailable for an absent row
  and for `"false"`, and available only for `"true"`.
- `src/calendar/calendar.service.spec.ts` — `2027-04` and `2027` produce no entry, an owned album
  carries `inLibrary: true`, a followed-artist album the caller removed carries `inLibrary: false`,
  and music off produces no album entry.

Not owed: the resolver wiring of `refreshMusicArtist` beyond the guard order (covered through the
service), and the seed rows (create-only, same code path as every other schedule pair).

## Done when

```bash
bin/cli api npx --no tsc --noEmit        # 0 errors
bin/npm api test                          # green, new suites included
bin/comments api                          # no violation
git diff services/api/src/schema.gql      # exactly the spec delta
```
