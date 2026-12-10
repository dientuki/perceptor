---
title: Music Phone Sync — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Phone Sync (`plan.md`)

## Approach

Three pieces with one owner each. `api` decides **what** each device folder must hold and keeps
Syncthing's configuration matching the database. `worker` makes a device folder match a target list,
which is the only filesystem write, under Article XII exception 6 (`docs/constitution.md` v1.18.0).
`syncthing` serves the folders. `web` is the UI over `api`'s operations, and `infra` adds the
container and its key.

- **Desired state, not commands.** Every input that can change a folder (a rule added or removed,
  a filing, a clean, a retag, a removal, a playlist sync, the daily pass, "Sincronizar ahora") only
  **marks the device as owed a rebuild** (`MusicDevice.rebuildOwedAt`). One sweep starts the
  rebuilds. This is `154`'s owed-retag pattern
  (`services/api/src/music-acquisition/music-owed-retag.service.ts`): a marker column plus an
  `@Cron(EVERY_MINUTE)` sweep with a `ticking` guard, run on bootstrap. It gives REQ-7's "never
  concurrently, once more after" for free: the sweep skips a device whose last rebuild is
  `QUEUED`/`RUNNING`, and a marker set during a rebuild is picked up by the next tick. User mutations
  also call the sweep directly, so a rule change does not wait up to a minute.
- **No module cycle.** The producers live in `music-acquisition/`, `music-clean/`, `music/` and
  `music-playlists/`, and some of those import each other. Marking a device is a plain exported
  function over Prisma (`oweDeviceRebuilds(db, { albumIds | userId | playlistId })`), in a leaf file
  with no Nest dependency, as `ActiveEmbedGuard` is a Prisma-only leaf. The producers call it inside
  or after their own transaction. Nothing imports the devices module.
- **One rebuild = one job.** The `music-device-rebuild` job on the existing `music-convert` queue
  (concurrency 1, beside `144`'s retag and `146`'s clean) carries only `{ rebuildId }`. The `worker`
  asks `musicDeviceRebuild` for the full target list, diffs the device folder against it, applies the
  diff behind a guard modelled on `services/worker/src/music/clean-target.ts`, and reports counts.
  `api` computes the list. The `worker` decides nothing about rules and knows no user.
- **Syncthing reconciliation is the same idea.** A second step of the same sweep makes Syncthing's
  configuration match the database: every live device present, paused iff
  `music_phone_sync_enabled` is off, one send-only folder per device shared with exactly that
  device, tombstoned devices removed. So "applied on `api`'s next contact" (REQ-1b, REQ-9, REQ-10) is
  one rule, not three retry paths. The client lives in `services/api/src/clients/syncthing/`, shaped
  like `clients/torrent/` (an auth-header helper reading `SYNCTHING_API_KEY` from the environment,
  never a Setting, Article XIII).
- **Device ID validation is Syncthing's.** `GET /rest/svc/deviceid?id=` normalises and checks the
  ID, so `api` does not reimplement the Luhn-base32 check. Linking a device therefore needs Syncthing
  up, which the spec already accepts (`syncthing_unavailable` on `addMusicDevice`).
- **Paths.** `MusicTrack.filePath` is relative to the destinations root and includes `path_music`
  (`146`'s `relativePath` is the same value). A device path is `filePath` relative to the current
  `path_music`. A file filed under an earlier `path_music` (outside the current one) gets its path
  relative to the destinations root with the first segment dropped, so the artist/album tree is
  still kept. `api` mounts the destinations root read-only, which is enough to `stat` the covered
  files for `fileCount`/`totalBytes` and to skip a `filePath` whose file is gone.
- **Syncthing sees the same paths.** The container mounts the destinations root read-only at
  `CONTAINER_DESTINATIONS_DIR` (spec NFR-4 as amended at approval), so the folder path `api`
  registers is the one `MediaRootsService.resolveFromRoot('library', …)` returns. The `worker`
  creates each folder's `.stfolder` marker directory, because Syncthing cannot on a read-only
  mount.

Rejected alternatives:

- **One shared Syncthing folder (the library itself) with per-device ignore patterns.** Ignore
  files are per folder, not per device, so every phone would get the same selection. They would
  also be written inside `path_music`.
- **Rebuilding in `api`.** `api` mounts the library read-only, and Article XII's check says
  `services/api/src` holds no removal under the destinations root.
- **A scheduler task for the daily pass.** Scheduler tasks are opt-in and seeded off
  (`prisma/seeds/settings.ts`), but REQ-7 makes the daily pass unconditional. A `@Cron` on the
  devices service owes every device once a day at 04:30.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[docs]` | Add the `156` section to `docs/spec/graphql-contract.md` from `spec.md`'s delta. Article XII exception 6 is already in the constitution (v1.18.0). |
| 1a | `infra` | The `syncthing` container, `SYNCTHING_API_KEY`/`SYNCTHING_PORT` and the env passed to `api`. `api`'s client cannot be tried live without it. It is independent of the contract. |
| 1b | `api` | Owns the migration, both settings, every operation, the sweep, the Syncthing client and the job enqueue. The `worker`'s and `web`'s queries do not exist before it. |
| 2a | `worker` | Consumes `musicDeviceRebuild`/`Started`/`Finished` and the `music-device-rebuild` job. |
| 2b | `web` | Consumes every user operation, `MediaCapabilities.phoneSyncAvailable` and the `deviceIds` fields. |
| 3 | `[docs]` | Root `CLAUDE.md` (topology: a seventh third-party container; "Browse library" and "Notify media server" rows; `bin/` unchanged), `services/api/CLAUDE.md`, `services/worker/CLAUDE.md`, `services/web/CLAUDE.md`, `.claude/agents/infra.md` label contract if it lists the containers. |
| 4 | `[verify]` | Manual pass on a real Android phone, AC-1…AC-16. |

1a and 1b run in parallel. 2a and 2b run in parallel once 1b's schema is generated. The `worker`
can be written and unit-tested against the frozen contract before 1b lands, but not run.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`musicDeviceRebuild` returns the whole target list, every time.** It looks wasteful next to a
  delta. A delta would need the `worker` to trust `api`'s memory of the folder, and a crash or a hand
  edit would then never be corrected (NFR-8). The `worker` diffs against the disk.
- **`removeMusicDevice` returns before the folder is gone.** The folder deletion is an empty-target
  rebuild that runs after the mutation answers. `web` must not wait for it.
- **`syncStatus` is never an error.** An unreachable Syncthing is `reachable: false` with null
  fields, also on `musicSyncServer`, as `069`/`078` treat an unreachable media server or indexer.
  Only `addMusicDevice` throws `syncthing_unavailable`, because nothing can be linked without it.
- **`totalBytes` and `needBytes` are `Float`.** There is no `BigInt` scalar in the schema, and a
  music library passes 2³¹ bytes.
- **`deviceIds` lists rules, not coverage.** An album covered only through ALL or an ARTIST rule
  does not list the device on the album page. "Sacar del celu" can only remove a rule that exists.
- **The `worker` never sends `rebuild_interrupted`.** That key comes from `api`'s orphan
  reconciliation, as `clean_interrupted` does in `146`.
- **`error.music.not_available` for a target not owned.** Do not invent a `musicSync` key for it.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief every
service listed in `services:` (Article VIII).

## Migrations

1. `<timestamp>_music_phone_sync` (`api`):
   - enums `MusicDeviceRuleKind` (`ALL`, `ARTIST`, `ALBUM`, `PLAYLIST`) and
     `MusicDeviceRebuildState` (`QUEUED`, `RUNNING`, `DONE`, `FAILED`);
   - `music_devices`: `id`, `userId` FK cascade, `name` `VARCHAR(100)`, `syncthingDeviceId`
     `VARCHAR(63)` unique, `fileCount` int default 0, `totalBytes` bigint default 0,
     `rebuildOwedAt` nullable, `removedAt` nullable (the tombstone the spec calls "pending-unshare"),
     `createdAt`, index on `userId`;
   - `music_device_rules`: `id`, `deviceId` FK cascade, `kind`, `artistId`/`albumId`/`playlistId`
     nullable FK cascade, `createdAt`, plus a unique key on (`deviceId`, `kind`, a generated
     `targetKey` column = the one non-null target id or 0), because MariaDB treats NULLs in a unique
     index as distinct;
   - `music_device_rebuilds`: `id`, `deviceId` FK cascade, `state`, `linked`/`removed` int
     default 0, `errorKey` nullable, `orphanCount` int default 0, `startedAt`/`finishedAt` nullable,
     `createdAt`, index on `deviceId`.

   The device's rebuild state, last rebuilt time and last error are read from its newest
   `music_device_rebuilds` row, not duplicated on `music_devices`.
2. Seeds (`prisma/seeds/settings.ts`, production seed, insert-if-absent): `path_devices` =
   `Devices`, `music_phone_sync_enabled` = `false`. No existing row changes.

Reversibility: dropping the three tables loses devices and rules. The device folders stay on disk
as links (no extra space), and the admin can delete them by hand. Syncthing keeps its configuration
until it is edited.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A stale link keeps a cleaned or replaced file alive | Silent: disk space is not freed and the phone keeps the old file | Every producer marks the device owed (`146` `afterRun`, `144` `afterRun`, `128` filing, `151`'s switch goes through the clean). The rebuild compares `dev`+`ino` of the device file and the library file and relinks or removes on mismatch. A `worker` test replaces the library inode under the same path. The daily pass catches whatever a producer missed. |
| A removal escapes the device folder | A library file is deleted | The guard resolves real paths: device folder strictly inside the real `path_devices`, which is strictly inside the real destinations root; every target's real parent inside the real device folder; `lstat` before removal (a link is refused, never followed). Tests cover `..`, a symlinked file, a symlinked directory and a sibling device. `api` also refuses an overlapping `path_devices` (NFR-2). |
| The library side of a link is removed | A library file is lost | The `worker` only ever calls `unlink`/`rmdir` on paths built from the device folder. It never receives a removal target, only the desired list. A test asserts library files survive a full-folder removal. |
| `EXDEV` on a split mount | Silent if it fell back to copying: doubled space and stale copies | No fallback: `link_failed` (NFR-3). The compose file keeps the destinations root one volume in `worker`. The infra slice must not add a separate `path_devices` mount there. |
| Syncthing cannot create `.stfolder` on the read-only mount | Folder stuck "folder marker missing", phone gets nothing, no Perceptor error | The `worker` creates `.stfolder` in every rebuild. The infra slice verifies a send-only folder runs on the read-only mount before closing. |
| Syncthing misses an in-place retag | Silent: the phone keeps old tags | inotify on the device folder does not see writes through the library path. `144`/`153`/`154`'s `afterRun` owes a rebuild, and the rebuild always ends with `POST /rest/db/scan`, which rehashes changed files. |
| Rules resolved over the wrong user | Another user's albums reach a phone | Rule resolution joins `UserMusicAlbum` on the device's `userId` for ALL, ARTIST and the "Aparece en" tracks. `api` tests cover two users sharing an artist. |
| A rebuild stays `RUNNING` forever | The device shows "preparando" with no error | `reconcileOrphans` requeues a started rebuild once, then fails it with `rebuild_interrupted`, wired beside `musicClean.reconcileOrphans()` in `ProcessJobsService.reconcileOrphanedEncodes`. |
| A huge library makes `musicDeviceRebuild` slow | The `worker` report timeout fires on an ALL rule with ~10k tracks | The list is two short strings per file (≈2–3 MB for 10k). Measure on the real library during verification. If `deliverReport` times out, report it rather than paginating ad hoc (that would be a contract change). |

## Verification

```bash
bin/cli api npx tsc --noEmit
bin/npm api run test
bin/cli api npx prisma migrate status
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments
docker compose config --quiet
grep -rn "symlink\|copyFile\|cp(" services/worker/src/jobs/music-device-rebuild.job.ts services/worker/src/music/device-*.ts
```

Manual pass. Dev shares the production library, so point `path_music` at a throwaway folder and
`path_devices` at a sibling first. Use a real Android phone with Syncthing-Fork.

1. AC-1: fresh `bin/dev -d`; `docker compose ps syncthing`, `docker compose port syncthing 22000`;
   no "Enviar al celu"; turn it on in Settings → Música, then reload.
2. AC-2/AC-3: QR on "Mis dispositivos"; link the phone; a malformed ID; the same ID from a second
   user.
3. AC-4: ALBUM rule; `stat -c %i` on both sides; `sha256sum` on the phone after sync;
   `find <path_music> -newer <marker>` is empty.
4. AC-5/AC-6: ARTIST rule, file another album of the artist, own a compilation it appears on;
   add a PLAYLIST rule, remove the ARTIST rule.
5. AC-7: open the `.m3u8` in VLC on the phone.
6. AC-8/AC-9: clean a covered album (`df` before/after), re-acquire; retag one.
7. AC-1b: switch off (phone shows paused), file an album, switch on; set `SYNCTHING_PORT=22001`.
8. AC-10: remove the device; `ls <path_devices>`; Syncthing's device list via
   `bin/cli api` and `curl` to `http://syncthing:8384/rest/config/devices`.
9. AC-11: `docker compose stop syncthing`, add a rule, then start it again.
10. AC-12/AC-13: make a device file unlinkable with `chattr +i` on a library file (or a read-only
    bind), and plant `ln -s` in a device folder.
11. AC-14/AC-15: overlapping `path_devices`; a second user's session.
