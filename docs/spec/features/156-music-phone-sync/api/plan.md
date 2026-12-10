---
title: Music Phone Sync — api slice
service: api
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Phone Sync — `api` (`api/plan.md`)

## Scope

`api` owns the schema, the two new Settings, every GraphQL operation in the spec, rule resolution
(what files each device must hold), the owed-rebuild marker and its sweep, the `music-device-rebuild`
job enqueue, orphan recovery, and the Syncthing client and its reconciliation. It does **not**
create, remove or `stat`-then-modify anything under the destinations root. That root is mounted
read-only here, and it only `stat`s covered files to count them. The `worker` writes the device
folders. `web` renders everything. `infra` provides the container and `SYNCTHING_API_KEY`.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicDevice`, `MusicDeviceRule`, `MusicDeviceRebuild`, enums `MusicDeviceRuleKind`, `MusicDeviceRebuildState`; back-relations on `User`, `MusicArtist`, `MusicAlbum`, `UserMusicPlaylist` |
| `prisma/migrations/<ts>_music_phone_sync/migration.sql` | New | `../plan.md` § Migrations, including the generated `targetKey` column and its unique key |
| `prisma/seeds/settings.ts` | Modified | `path_devices` = `Devices`, `music_phone_sync_enabled` = `false` |
| `src/settings/settings.catalog.ts` | Modified | `path_devices: { kind: 'path', rootId: 'library' }`, `music_phone_sync_enabled: { kind: 'boolean' }` |
| `src/settings/settings.service.ts` | Modified | the NFR-2 overlap check across the five library path keys, and `path_devices_in_use` |
| `src/clients/syncthing/client.ts`, `auth.ts`, `types.ts` | New | REST client (below) |
| `src/music-devices/owe-rebuild.ts` | New | leaf functions, Prisma only: `oweDeviceRebuilds`, `dropRulesForLostOwnership` |
| `src/music-devices/rule-resolution.ts` | New | pure: rules + rows → target `files`/`playlists` |
| `src/music-devices/device-paths.ts` | New | pure: `filePath` → device path (REQ-6, `../plan.md` § Paths); safe, unique `.m3u8` names |
| `src/music-devices/music-devices.service.ts` | New | user operations, `deviceIds` lookups |
| `src/music-devices/music-device-rebuild.service.ts` | New | sweep, `claim`/`started`/`finished`, `reconcileOrphans`, daily `@Cron` |
| `src/music-devices/syncthing-sync.service.ts` | New | reconcile Syncthing config with the database; status reads |
| `src/music-devices/music-devices.resolver.ts`, `entities/*.ts` | New | the spec's SDL, resolve fields on `MusicArtist`/`MusicAlbum`/`MusicPlaylist` |
| `src/music-devices/music-devices.module.ts` | New | imports `PrismaModule`, `QueueModule`, `MediaCapabilitiesModule`, `MediaRootsModule`, `SettingsModule` |
| `src/media/media-capabilities.service.ts`, `entities/media-capabilities.entity.ts` | Modified | `phoneSyncAvailable`, `assertPhoneSyncAvailable()` |
| `src/queue/types.ts`, `src/queue/music-convert-queue.service.ts` | Modified | `MUSIC_DEVICE_REBUILD_JOB = 'music-device-rebuild'`, `{ rebuildId: number }`, job id `music-device-rebuild-<id>` |
| `src/music-acquisition/music-filing.service.ts` | Modified | `filed()` and the adoption at `music-acquisition.service.ts` ~1873: `oweDeviceRebuilds({ albumIds })` |
| `src/music-acquisition/music-retag.service.ts`, `src/music-clean/music-clean.service.ts` | Modified | `afterRun`: `oweDeviceRebuilds({ albumIds: [albumId] })` |
| `src/music/music-library.service.ts` | Modified | `removeAlbum`/`removeArtist`: `dropRulesForLostOwnership` + owe, in their transactions |
| `src/music-playlists/music-playlists.service.ts`, `playlist-run.service.ts` | Modified | `remove`: owe before the delete; `finish(READY)`: owe devices holding that playlist |
| `src/process-jobs/process-jobs.service.ts` | Modified | `musicDeviceRebuild.reconcileOrphans()` beside `musicClean.reconcileOrphans()` (~line 728) |
| `src/app.module.ts` | Modified | register `MusicDevicesModule` |
| `src/i18n/error-keys.ts`, `messages.en.ts` | Modified | every new key in the spec's error table |
| `src/schema.gql` | Generated | never hand-edited (Article IV) |

## Existing code to reuse

- `src/music-acquisition/music-owed-retag.service.ts` (`154`): the marker-plus-minute-sweep shape,
  `ticking` guard, bootstrap run. Copy it for `MusicDeviceRebuildService.sweep`.
- `src/music-clean/music-clean.service.ts` and `src/music-acquisition/music-retag.service.ts`: the
  `claim`/`started`/guarded `finished`/`reconcileOrphans` (`orphanCount`) lifecycle, `gone()` →
  `error.music.download_gone`-style answer (here `error.musicSync.device_gone`), `@AllowService()` plus
  `requireService` on service-only operations.
- `src/clients/torrent/auth.ts` / `client.ts`: an env-read bearer header and a fetch client with
  typed errors. Syncthing takes `X-API-Key: <key>`.
- `src/media/media-capabilities.service.ts`: `read()` from one settings map; add
  `phoneSyncAvailable = musicEnabled && map['music_phone_sync_enabled'] === 'true'`, and
  `assertPhoneSyncAvailable()` after `assertMusicEnabled()` throwing `error.musicSync.unavailable`.
- `src/media-roots/media-roots.service.ts`: `resolveFromRoot('library', segment)` for `outputRoot`
  and for the Syncthing folder path. Never return either to a user principal (Article V).
- `src/music/ownership.ts` (`ownedAlbumWhere`) for every ownership check. Also `notAvailable()` as
  `music-playlists.service.ts` uses it.
- `src/music-acquisition/music-library-paths.service.ts` / `src/settings/folder-name.ts`: the music
  filing name-safety rule for `.m3u8` names (REQ-8). Reuse the function, do not write a second one.
- `src/settings/settings.service.ts` `updateMany`: the `path` branch is where NFR-2 goes, comparing
  normalized segments (`normalize`), across the entries being written **and** the stored values.

## Steps

1. Schema, migration, seeds, catalog entries; `bin/cli api npx prisma migrate dev --name
   music_phone_sync`.
2. **Settings (NFR-2).** In `updateMany`, after normalizing, take the effective five library paths
   (stored values overlaid by this request's entries). If `path_devices` equals, contains or is
   inside any other one, refuse with `path_devices_overlap`, whichever key changed. If
   `path_devices` changes and a `MusicDevice` with `removedAt: null` exists, refuse with
   `path_devices_in_use`.
3. **Capabilities.** `phoneSyncAvailable`; `assertPhoneSyncAvailable`.
4. **Syncthing client** (`clients/syncthing/`). Base URL from `SYNCTHING_URL` (default
   `http://syncthing:8384`), key from `SYNCTHING_API_KEY`. An empty key throws before any request.
   Methods:
   - `status()` → `myID` (`GET /rest/system/status`);
   - `validateDeviceId(id)` (`GET /rest/svc/deviceid`);
   - `putDevice(id, name, paused)` (`PUT /rest/config/devices/{id}`), `deleteDevice`;
   - `putFolder(folderId, label, path, deviceIds)`: `type: 'sendonly'`, `fsWatcherEnabled: false`,
     `rescanIntervalS: 3600`, `ignorePerms: true`; `deleteFolder`;
   - `listDevices()`, `listFolders()`;
   - `scan(folderId)` (`POST /rest/db/scan`);
   - `completion(folderId, deviceId)` (`GET /rest/db/completion`);
   - `connections()` (`GET /rest/system/connections`), `deviceStats()` (`GET /rest/stats/device`).

   Put each endpoint's URL in a comment above its method (Article XI exception 1), as the torrent
   client does. The folder ID is `perceptor-device-<id>`; the label is the device name.
5. **Leaf helpers** (`owe-rebuild.ts`), each taking a Prisma client or transaction:
   - `oweDeviceRebuilds(db, { albumIds?, userIds?, playlistIds?, deviceIds?, all? })`. It sets
     `rebuildOwedAt = now` on live devices whose user owns one of `albumIds`, or is one of
     `userIds`, or that hold a rule on one of `playlistIds`, or are listed, or all. Over-marking is
     harmless.
   - `dropRulesForLostOwnership(db, userId, { albumIds?, artistIds? })`. It deletes that user's
     ALBUM rules for albums they no longer own, and ARTIST rules for artists they neither follow nor
     own an album of (REQ-13), then owes those devices.
6. **Producers.** Wire step 5 into `MusicFilingService.filed`, the adoption write, the clean's and
   the retag's `afterRun`, `removeAlbum`/`removeArtist` (inside their transactions, after the
   `userMusicAlbum`/`userMusicArtist` deletes), playlist `remove` (owe before the delete, the FK
   cascade drops the rule) and the playlist run's `READY` finish. An album removed by its last owner
   cascades its rules away. Owe first, through the album's owners, in the same transaction.
7. **Rule resolution** (`rule-resolution.ts`, pure, plus one query builder in the rebuild service).
   For a device's user:
   - ALL → tracks with `filePath` of albums in `UserMusicAlbum`;
   - ARTIST → tracks of owned albums whose album artist is the artist, plus tracks of owned albums
     with a `MusicTrackArtist` row for the artist;
   - ALBUM → that album's tracks with `filePath`, if owned;
   - PLAYLIST → `UserMusicPlaylistEntry` → `SpotifyTrackMatch` → tracks with `filePath`, in
     `position` order.

   Union by track id. Map each to `{ libraryPath: filePath, devicePath }` (`device-paths.ts`). Drop a
   track whose file is missing on disk (one `stat` through the read-only mount), and sum `size` into
   `fileCount`/`totalBytes`, stored on the device when the rebuild is created. Playlists:
   `fileName` from the name-safety rule, de-duplicated with ` (2)`, ` (3)`; `entries` = the covered
   entries' device paths in order.
8. **Rebuild lifecycle** (`music-device-rebuild.service.ts`):
   - `sweep()` (`@Cron(EVERY_MINUTE)`, bootstrap, and called directly by user mutations): first
     `SyncthingSyncService.reconcile()` (step 9, errors logged, never thrown). Then, for each device
     with `rebuildOwedAt` set and no `QUEUED`/`RUNNING` rebuild, create a rebuild `QUEUED`, clear
     the marker in the same transaction, and enqueue.
   - A tombstoned device's rebuild resolves to an empty list.
   - `claim(rebuildId)`: device gone or tombstone already settled → `device_gone`. Otherwise
     compute step 7 and return `{ rebuildId, outputRoot, deviceFolder: <path_devices>/<deviceId>,
     files, playlists }`.
   - `started`: `RUNNING`, `startedAt`.
   - `finished`: guarded on `finishedAt: null`, idempotent. `DONE` or `FAILED` with `errorKey`.
     After `DONE`, call `scan(folderId)` and swallow failure. After the empty-target rebuild of a
     tombstoned device, delete the device row once Syncthing no longer lists it (step 9).
   - `reconcileOrphans`: a started unfinished rebuild is requeued once, then
     `FAILED`/`rebuild_interrupted`. A `QUEUED` one is re-enqueued.
   - `@Cron('30 4 * * *')`: `oweDeviceRebuilds({ all: true })`.
9. **Syncthing reconciliation** (`syncthing-sync.service.ts`, `reconcile()`):
   - read the live devices, `music_phone_sync_enabled` and Syncthing's config;
   - `putDevice` each live device, `paused` = !enabled;
   - `putFolder` each with only that device;
   - delete folders and devices of tombstones, and any `perceptor-device-*` folder with no row;
   - never touch a Syncthing device or folder Perceptor did not create (prefix check, and the
     device set the database holds).

   On any error, log once per minute and stop. A Settings change of `music_phone_sync_enabled`
   triggers `reconcile()` right away, through `SettingsService` calling an injected hook or simply
   `sweep()`; choose the smaller wiring and keep it acyclic.
10. **User operations** (`music-devices.service.ts`). Each starts with `assertPhoneSyncAvailable`
    and acts on the caller's own rows:
    - `addMusicDevice`: name trimmed 1–100 → `device_name_invalid`; `validateDeviceId` (a
      Syncthing error → `syncthing_unavailable`, invalid → `device_id_invalid`); equal to
      `status().myID` → `device_is_server`; an existing row with that ID → `device_taken`. Then
      create, `putDevice`, owe and sweep. If `putDevice` fails, delete the row and throw
      `syncthing_unavailable`, leaving nothing created.
    - `renameMusicDevice`: rename; reconcile relabels the folder.
    - `removeMusicDevice`: set `removedAt`, delete its rules, owe, sweep, return `true`.
    - `addMusicDeviceRule`: `targetId` presence per kind → `rule_invalid`. Ownership: ALBUM via
      `ownedAlbumWhere`; ARTIST followed or any owned album; PLAYLIST `userId`. Otherwise
      `error.music.not_available`. A duplicate (`P2002` on the unique key) → `rule_exists`. Then owe
      and sweep.
    - `removeMusicDeviceRule`: `rule_not_found`; delete, owe, sweep.
    - `rebuildMusicDevice`: owe, sweep.
    - `musicDevices`: devices of the caller with `removedAt: null`. `syncStatus` is resolved per
      device from one `connections()` plus one `deviceStats()` per request (memoized) and one
      `completion()` per device. Any Syncthing error → `{ reachable: false, … null }`.
    - `musicSyncServer`: `status().myID` or `{ reachable: false, deviceId: null }`.
    - `deviceIds` on artist, album and playlist: the caller's live devices with a rule on it
      (memoize per request).

## Decisions taken during implementation

- `claim` returns `deleteFolder: true` only for a tombstoned device (spec 0.2.0).
- A tombstoned device's row is deleted only after a `deleteFolder` rebuild ended `DONE` **and**
  Syncthing no longer lists it. A failed one is owed again by the daily pass.
- `path_devices_in_use` counts every `MusicDevice` row, tombstoned ones included: while a row exists
  its folder may exist.
- With `path_devices` overlapping a library folder (a value stored before the check existed), the
  sweep creates no job: the rebuild is stored `FAILED` with `error.settings.path_devices_overlap`,
  and `addMusicDevice` refuses with the same key.

- Spec 0.3.0, REQ-1c: seed and catalog `music_phone_sync_internet_enabled` (`false`, boolean).
  `reconcile()` makes `/rest/config/options` match it (`globalAnnounceEnabled`, `relaysEnabled`,
  `natEnabled`), keeps usage and crash reporting off (`urAccepted: -1`,
  `crashReportingEnabled: false`), writes only on a difference, and runs on a change of either
  switch.

## Contract obligations

Expose exactly `../spec.md` § GraphQL Contract Delta, with the error table's keys and exception
classes:

- the three `service only` operations reject a user principal, and every user operation rejects the
  service principal;
- `musicDeviceRebuildFinished` is idempotent;
- the job `{ rebuildId: number }` named `music-device-rebuild` on `MUSIC_CONVERT_QUEUE` is the
  `worker`'s contract too. Record it in `queue/types.ts` beside `MusicCleanJob`;
- `outputRoot` and `deviceFolder` appear only in `musicDeviceRebuild`. No user-facing field carries
  a path (Article V).

## Tests

Owed under Article IX, each with its header naming the silent failure:

- `src/music-devices/rule-resolution.spec.ts`:
  - ALL / ARTIST / ALBUM / PLAYLIST over a two-user fixture: user B's albums never appear for
    user A's device;
  - ARTIST includes an owned compilation track through `MusicTrackArtist` and excludes a
    compilation the user does not own;
  - the union of overlapping rules lists a track once;
  - playlist order, entries with no match or no file left out;
  - colliding `.m3u8` names get distinct names.
- `src/music-devices/device-paths.spec.ts`: a path under the current `path_music`, one under an
  earlier `path_music`, and no `..` in any output.
- `src/settings/settings.service.spec.ts`: overlap is refused in both directions and in one request
  that changes both keys; `path_devices_in_use` is refused while any device row exists, tombstoned
  ones included.
- `src/music-devices/music-device-rebuild.service.spec.ts`:
  - a device is never given a second rebuild while one is `QUEUED`/`RUNNING`;
  - a marker set during a run produces exactly one more;
  - orphaned once → requeued; orphaned twice → `rebuild_interrupted`;
  - a duplicate `finished` changes nothing;
  - the removal of a device ends with its row deleted only after Syncthing no longer lists it.
- `src/music-devices/owe-rebuild.spec.ts`: `dropRulesForLostOwnership` keeps an ARTIST rule while
  the artist is still followed or an album of it is still owned.
- `src/music-devices/syncthing-sync.service.spec.ts` (fake client): never deletes a device or
  folder Perceptor did not create; pauses every device when the switch is off.

Not owed: the Syncthing client's thin HTTP wrappers (failure is loud, an HTTP error), and the
resolvers (covered by the service tests).

## Done when

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/comments api
```

All pass, `schema.gql` is regenerated, its diff matches the spec delta, and no other SDL changed.
