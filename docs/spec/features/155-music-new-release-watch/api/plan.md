---
title: Music New Release Watch — api slice
service: api
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music New Release Watch — `api` (`api/plan.md`)

## Scope

`api` adds:

- the per-owner check (migration, `setMusicAlbumAutoAcquire`);
- the new-release read (`newMusicReleases`, `MusicAlbum.isNewRelease`/`autoAcquire`);
- the `musicAutoAcquireEnabled` capability;
- the `acquire_music` scheduled task with its Settings rows;
- the current-edition tracklist re-read the task runs before acquiring.

It does not register albums (spec `145` does) and does not change how an album is acquired: it
calls the existing acquisition. It renders nothing.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `UserMusicAlbum.autoAcquire Boolean @default(false)`, `autoAcquireAt DateTime?` |
| `prisma/migrations/<ts>_music_album_auto_acquire/` | New | The two columns |
| `src/music/release-date.ts` | Modified | `isNewRelease(date, today)`, `isDueRelease(date, today)`, `releaseSortKey(date)`, `utcToday(now)` |
| `src/music/music-new-releases.service.ts` | New | `list(userId)`, `setAutoAcquire(albumId, userId, enabled)`, `autoAcquireOf(albumId, userId)` |
| `src/music/music.module.ts` | Modified | Provide the new service |
| `src/music/music.resolver.ts` | Modified | `newMusicReleases` query, `setMusicAlbumAutoAcquire` mutation |
| `src/music/music-album.resolver.ts` | Modified | `autoAcquire` and `isNewRelease` resolve fields |
| `src/music/entities/music-album.entity.ts` | Modified | The two fields, with the descriptions from the spec delta |
| `src/music/music-library.service.ts` | Modified | `rereadTracklist(albumId)`, current-edition option on the `resolve*Target` readers |
| `src/media/entities/media-capabilities.entity.ts`, `src/media/media-capabilities.service.ts` | Modified | `musicAutoAcquireEnabled` |
| `src/scheduler/tasks/acquire-music.task.ts` | New | The handler |
| `src/scheduler/scheduler.registry.ts` | Modified | `{ id: 'acquire_music', defaultCron: '0 9 * * *', handler: AcquireMusicTask, requiresMusic: true }` |
| `src/scheduler/scheduler.module.ts` | Modified | Provide the handler, import `MusicAcquisitionModule` |
| `src/settings/settings.catalog.ts` | Modified | `schedule_acquire_music_enabled` (boolean), `_cron` (cron) |
| `prisma/seeds/settings.ts` | Modified | Both rows, `false` and `0 9 * * *`, create-only |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `error.music.not_new_release` |

## Existing code to reuse

- `src/music/release-date.ts` — `isFullDay`. The new window functions live beside it and use it.
- `src/music/ownership.ts` — `ownedAlbumWhere`, plus `heldArtistWhere`/the `UserMusicArtist`
  relation for "follows the artist". Do not write new ownership clauses inline.
- `MusicRegistrationService.linkOwners(albumId, [userId])` — re-owning an album on tick. It is
  idempotent (`skipDuplicates`).
- `MusicAcquisitionService.acquireAlbum(albumId, userId, true)` — the only acquisition the task
  calls. It is called exactly as `music-acquisition.resolver.ts:31` calls it, so the `131` fallback
  rule is the button's.
- `MusicLibraryService.resolveTarget`/`resolveReleaseTarget`/`resolveAppleTarget`/
  `resolveSpotifyTarget` and `writeEdition` (`151`), with `lockAlbum`, `lockEdition`,
  `assertNotRetagging`, `assertNotCleaning` and `afterSwitch`. These read and write a tracklist;
  the re-read reuses them.
- `RefreshArtistsTask` (`src/scheduler/tasks/refresh-artists.task.ts`) — handler shape: sequential
  walk, failures counted and not thrown per item, then one throw naming
  `<failed> of <total> failed, <succeeded> succeeded`.
- `AcquireMoviesTask` (`MAX_MOVIES_PER_RUN`) — the per-run cap as a module constant.
- `ScheduledTaskDefinition.requiresMusic` and the `music_enabled` re-arm guard — already in place
  since `145`, nothing to add.
- `MediaCapabilitiesService.read()` — `listImportEnabled` is the pattern for the new flag.
- `MediaCapabilitiesService.assertMusicEnabled()`, `notAvailable()`, `i18nError.conflict` — as the
  other music resolvers use them.

## Steps

1. **Migration**: add the two columns, through `bin/npm api run prisma:migrate`.
2. **`release-date.ts`**:
   - `utcToday(now)` returns `YYYY-MM-DD` in UTC.
   - `isNewRelease(date, today)`:
     - a full day: true when it is on or after `today − 30 days` (any future day included);
     - `YYYY-MM`: true when it is `>= today.slice(0, 7)`;
     - `YYYY`: true when it is `>= today.slice(0, 4)`;
     - null or empty: false.
   - `isDueRelease(date, today)`: `isFullDay(date)`, `date <= today − 2 days` and
     `isNewRelease(date, today)`.
   - `releaseSortKey(date)`: pads a partial date to the end of its period (`2027` → `2027-99-99`,
     `2027-03` → `2027-03-99`), so it sorts after that period's full days.
   - Constants `NEW_RELEASE_LOOKBACK_DAYS = 30` and `ACQUIRE_DELAY_DAYS = 2`.
3. **`MusicNewReleasesService.list(userId)`**: read albums where
   (`artist.users some userId` or `ownedAlbumWhere(userId)`) and
   `firstReleaseDate >= today.slice(0, 4)`, a string prefilter that keeps partial years. Keep
   `isNewRelease`, sort by `releaseSortKey` then `id`, and return `MusicAlbum` rows loaded the way
   the album page loads them (`loadAlbum`-style mapping, `inLibrary` for the caller).
4. **`setAutoAcquire(albumId, userId, enabled)`**:
   - The album is missing → `notAvailable()`.
   - `enabled: false`: `updateMany` the caller's row to `autoAcquire: false, autoAcquireAt: null`
     (zero rows is fine) and return the album.
   - `enabled: true`: the caller must follow the artist or own the album, else `notAvailable()`.
     `isNewRelease` must be true, else `conflict(MUSIC_NOT_NEW_RELEASE)`. Then `linkOwners`, then
     set `autoAcquire: true` and set `autoAcquireAt: now` only if it was null, so a repeated tick
     keeps its place.
5. **Resolver**: `newMusicReleases` and `setMusicAlbumAutoAcquire`, each starting with
   `assertMusicEnabled()`. `music-album.resolver.ts` gets `autoAcquire` (the caller's row, `false`
   when absent) and `isNewRelease` (`isNewRelease(album.firstReleaseDate, utcToday(new Date()))` and
   the caller follows the artist or owns the album).
6. **`rereadTracklist(albumId)`** on `MusicLibraryService`:
   - Build the album's current edition reference: `editionMbid` when `editionSource` is
     `MUSICBRAINZ` or the source is `MUSICBRAINZ`, else `editionSourceId`/`sourceId`.
   - Call the matching `resolve*Target` with a `current: true` option that skips the "unchanged →
     null" return.
   - In one transaction (`lockAlbum`, `lockEdition`, `assertNotRetagging`, `assertNotCleaning`),
     write only when no track of the album has a `filePath` or a `MusicTrackDownload` row and the
     album has no `MediaSource`.
   - Then `writeEdition` and, after the transaction, `afterSwitch`.
   - Return `{ trackCount }`, or `{ trackCount: <stored> }` when the album was held.
   - A Discogs-source album has no reader. Keep its stored tracks (since `150`, Discogs no longer
     feeds a discography, so a re-read never registers one).
7. **Task `acquire-music.task.ts`**:
   - `today = utcToday(now)`.
   - Read albums with `users: { some: { autoAcquire: true } }`, `status: 'MISSING'` and
     `firstReleaseDate` matching a full day `<= today − 2 days`, including `createdAt` and the
     ticked owners ordered by `autoAcquireAt`.
   - Keep the albums where `isDueRelease` is true. Sort by date ascending, then `id`, and take
     `MAX_ALBUMS_PER_RUN = 10`.
   - For each album:
     - When `createdAt` is before the release day, call `rereadTracklist`. A result of 0 tracks
       counts as failed and the album is skipped.
     - Call `acquireAlbum(album.id, firstTickedOwner, true)`.
     - Any throw counts as failed and is logged with the album id.
   - Throw `acquire_music: <failed> of <total> failed, <succeeded> succeeded` when any failed, else
     return `{ itemsProcessed: succeeded }`.
8. **Registry, settings, seed, capability** as listed in Files. The capability is
   `map['schedule_acquire_music_enabled'] === 'true'`.
9. **Error key**: `MUSIC_NOT_NEW_RELEASE = 'error.music.not_new_release'`, English message
   `This album is no longer a new release.`.
10. Regenerate `schema.gql` by booting dev and diff it against the spec's delta. Nothing else may
    change.

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta:

- `newMusicReleases: [MusicAlbum!]!`, ordered as REQ-2;
- `setMusicAlbumAutoAcquire(albumId: Int!, enabled: Boolean!): MusicAlbum!`;
- `MusicAlbum.autoAcquire: Boolean!`, `MusicAlbum.isNewRelease: Boolean!`;
- `MediaCapabilities.musicAutoAcquireEnabled: Boolean!`;
- errors:
  - `error.music.not_new_release` (409);
  - `error.music.not_available` (404, existing);
  - `error.media.type_disabled` (403, `{ type: 'music' }`, existing);
  - `error.schedule.task_unavailable` on a manual run while music is off;
  - no error for an untick on an album the caller does not own.

## Tests

Owed under Article IX, fault-injection style (each verified to fail when its rule is removed):

- `src/music/release-date.spec.ts` (extend):
  - `isNewRelease`: day −30 is new and −31 is not; a future day is new; `2026-12` is new during
    December 2026 and not in January 2027; `2026` is new until the end of the year; null is not.
  - `isDueRelease`: +1 day is not due, +2 is due, −31 is not due, and `2027-03` is never due.
  - `releaseSortKey` puts `2027-03` after `2027-03-31`.
- `src/music/music-new-releases.service.spec.ts` — silent failures:
  - a tick outside the window is refused and writes nothing;
  - a tick on a removed album re-owns it;
  - an untick by a non-owner writes nothing;
  - a repeated tick keeps the first `autoAcquireAt`;
  - an album of an artist nobody follows and nobody owns is not listed.
- `src/scheduler/tasks/acquire-music.task.spec.ts`:
  - an unticked album on the same day is never acquired;
  - the batch is capped at 10, oldest day first;
  - a non-`MISSING` album is skipped;
  - the owner passed to `acquireAlbum` is the earliest ticker;
  - one refused album leaves the others acquired, and the run throws with both counts;
  - `rereadTracklist` is called only for an album created before its release day.
- `src/music/music-library.service.spec.ts` (extend):
  - a current-edition re-read with a longer catalog tracklist writes the new tracks;
  - a re-read on an album with one adopted track (`filePath` set) changes no track.

Not owed: the capability flag and the seed rows. A missing flag or row fails loudly in the UI and in
`scheduledTasks`.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/comments api
```

all pass, and the regenerated `schema.gql` diff matches the spec's delta and nothing else.
