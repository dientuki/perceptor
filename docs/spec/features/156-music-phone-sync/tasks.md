---
title: Music Phone Sync — Tasks
last_updated: 2026-12-10
status: Done
---

# TASKS: Music Phone Sync (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[music]` task. The `music` container is not involved: the rebuild runs on the
`worker`'s `music-convert` queue.

File ownership inside a service, which is what makes the `[P]` marks safe:

- `api`:
  - `src/i18n/error-keys.ts` and `messages.en.ts` belong to T003, which adds **every** new key of
    the spec's error table at once;
  - `src/music-devices/music-devices.module.ts` is created by T004 and extended by T006 and T007,
    which run in sequence;
  - T008 touches only the producer files outside `src/music-devices/` (and `owe-rebuild.ts` it
    calls but does not edit).
- `worker`: T009 owns `src/music/device-*.ts`. T010 owns the job, the reports, `queue/types.ts`,
  `index.ts` and the i18n files.
- `web`: `messages/{en,es}.json`, `src/types/` and `src/actions/music-devices.ts` belong to T011,
  which writes every string and key the slice needs. T012 and T013 only reference those keys, so
  two agents never edit the catalogs at once.

## Tasks

### Group 0 — contract docs

- [x] **T001** `[docs]` Append a `## 156 — Music phone sync` section to
      `docs/spec/graphql-contract.md`, copied from `spec.md` § GraphQL Contract Delta:
      - the enums, the types, `MediaCapabilities.phoneSyncAvailable` and `deviceIds` on
        `MusicArtist`/`MusicAlbum`/`MusicPlaylist`;
      - the queries and mutations, with the three service-only operations marked as such;
      - the `music-device-rebuild` job payload `{ rebuildId: number }` on `music-convert`;
      - the error table (`error.musicSync.*`, `error.settings.path_devices_overlap`,
        `error.settings.path_devices_in_use`).

      *Done when:* `grep -c "musicDeviceRebuild\|phoneSyncAvailable\|error.musicSync" docs/spec/graphql-contract.md`
      is at least 3, and the section's SDL matches the spec's delta.

### Group 1 — container and `api`

`infra` (T002) is independent of the contract and runs beside the whole `api` chain.

- [x] **T002** `[infra]` `[P]` Add the `syncthing` container and its key, per `infra/plan.md`:
      - `docker-compose.yaml`:
        - the pinned `syncthing/syncthing:<2.x>` service (`user`, `group_add: MEDIA_GID`,
          `hostname: perceptor`, the four env vars, `syncthing_config` and the destinations root
          `:ro` at `CONTAINER_DESTINATIONS_DIR`);
        - `SYNCTHING_PORT` published on TCP and UDP, no labels, no 8384 port, healthcheck);
        - `SYNCTHING_API_KEY` and `SYNCTHING_URL` on `api`, with no `depends_on`;
      - `.env.example`, `install.sh` and `bin/install`: generate the key, write the port, ask
        nothing new;
      - confirm `bin/stop` covers it unchanged;
      - do the live check of `infra/plan.md` step 4 and report it: a send-only folder on the
        read-only mount with a pre-made `.stfolder`, plus a hardlinked file readable through
        `MEDIA_GID`.

      → none

      *Done when:* `docker compose config --quiet`, the three-file `config --quiet`, `bash -n install.sh`
      and `bash -n bin/install` pass. After `bin/dev -d`, `docker compose ps syncthing` reads
      healthy, `docker compose port syncthing 22000` answers, and `curl -H "X-API-Key: …"
      http://syncthing:8384/rest/system/status` from inside `api` returns a `myID`. The live check's
      result is in the report.
- [x] **T003** `[api]` Schema, settings and error keys:
      - `prisma/schema.prisma`: `MusicDevice`, `MusicDeviceRule`, `MusicDeviceRebuild`, both enums
        and the back-relations;
      - the `music_phone_sync` migration, including the generated `targetKey` column and its
        unique key (`plan.md` § Migrations);
      - seeds for `path_devices` and `music_phone_sync_enabled`, and both catalog entries;
      - the NFR-2 overlap check in `settings.service.ts` `updateMany`, refusing both directions
        and a request that changes both keys, plus `path_devices_in_use` with a live device;
      - every new key of the spec's error table in `src/i18n/error-keys.ts` and `messages.en.ts`;
      - `src/settings/settings.service.spec.ts` cases from `api/plan.md` § Tests.

      → T001

      *Done when:* `bin/cli api npx prisma migrate status` reports no pending migration,
      `bin/cli api npx tsc --noEmit` passes, and the new `settings.service.spec.ts` cases pass in
      `bin/npm api run test`. (AC-14.)
- [x] **T004** `[api]` Syncthing client, capability and reconciliation:
      - `src/clients/syncthing/{client,auth,types}.ts` per `api/plan.md` step 4, with the endpoint
        URL commented above each method;
      - `MediaCapabilities.phoneSyncAvailable` and `assertPhoneSyncAvailable()`;
      - `src/music-devices/syncthing-sync.service.ts` `reconcile()` (step 9);
      - create `music-devices.module.ts` and register it in `app.module.ts`;
      - `syncthing-sync.service.spec.ts` with a fake client: never deletes a device or folder
        Perceptor did not create, and pauses every device when the switch is off.

      → T003

      *Done when:* `bin/cli api npx tsc --noEmit` passes, `syncthing-sync.service.spec.ts` passes,
      and `{ mediaCapabilities { phoneSyncAvailable } }` answers `false` on a fresh database.
      (AC-1's capability half, AC-1b's pause.)
- [x] **T005** `[api]` `[P]` Rule resolution and the owed marker, all pure or Prisma-only:
      - `src/music-devices/owe-rebuild.ts`: `oweDeviceRebuilds` and `dropRulesForLostOwnership`
        (steps 5);
      - `rule-resolution.ts`: ALL, ARTIST with the "Aparece en" tracks through `MusicTrackArtist`,
        ALBUM, PLAYLIST in order, union by track (step 7);
      - `device-paths.ts`: `filePath` to device path, including a file under an earlier
        `path_music`; `.m3u8` names through the existing music name-safety function, de-duplicated
        with ` (2)`;
      - the specs `rule-resolution.spec.ts`, `device-paths.spec.ts` and `owe-rebuild.spec.ts` from
        `api/plan.md` § Tests.

      → T003

      *Done when:* the three specs pass in `bin/npm api run test`, including the two-user fixture
      where user B's albums never reach user A's device. (AC-5, AC-6, AC-7 logic; AC-15's data half.)
- [x] **T006** `[api]` Rebuild lifecycle and the job:
      - `MUSIC_DEVICE_REBUILD_JOB` and `{ rebuildId }` in `src/queue/types.ts`, with the enqueue in
        `music-convert-queue.service.ts`;
      - `music-device-rebuild.service.ts`:
        - the minute `sweep()` with its `ticking` guard and bootstrap run, calling `reconcile()`
          first;
        - `claim`/`started`/`finished`, with `scan(folderId)` after `DONE` and the tombstoned
          device's row deleted once Syncthing no longer lists it;
        - `reconcileOrphans`;
        - the `@Cron('30 4 * * *')` daily owe;
      - wire `reconcileOrphans()` into `ProcessJobsService.reconcileOrphanedEncodes` beside
        `musicClean.reconcileOrphans()`;
      - the three service-only operations (`musicDeviceRebuild`, `musicDeviceRebuildStarted`,
        `musicDeviceRebuildFinished`) on the resolver, rejecting a user principal;
      - `music-device-rebuild.service.spec.ts` from `api/plan.md` § Tests.

      → T004, T005

      *Done when:* the spec passes: no second rebuild while one is `QUEUED`/`RUNNING`, exactly one
      more after a mid-run marker, requeued once and then `rebuild_interrupted`, an idempotent
      `finished`. `schema.gql` shows the three service operations and `MusicDeviceRebuildDetails`
      exactly as the spec's delta.
- [x] **T007** `[api]` User operations:
      - `music-devices.service.ts` and the resolver for `musicDevices`, `musicSyncServer`,
        `addMusicDevice`, `renameMusicDevice`, `removeMusicDevice`, `addMusicDeviceRule`,
        `removeMusicDeviceRule` and `rebuildMusicDevice` (`api/plan.md` step 10);
      - every error of the spec's table in the order the plan gives, with `addMusicDevice` leaving
        nothing behind when `putDevice` fails;
      - `syncStatus` memoized per request, never an error;
      - the `deviceIds` resolve fields on `MusicArtist`, `MusicAlbum` and `MusicPlaylist`;
      - every user operation rejects the service principal.

      → T006

      *Done when:* `bin/cli api npx tsc --noEmit` and `bin/npm api run test` pass, `bin/comments api`
      passes, and the `schema.gql` diff against `master` equals the spec's delta with no other SDL
      change. A GraphQL call of `addMusicDeviceRule` on another user's device answers
      `error.musicSync.device_not_found`. (AC-3, AC-15.)
- [x] **T008** `[api]` `[P]` Producers. Mark devices owed from every input that changes a folder:
      - `MusicFilingService.filed` and the adoption write in `music-acquisition.service.ts`;
      - the `afterRun` of `music-retag.service.ts` and `music-clean.service.ts`;
      - `removeAlbum`/`removeArtist` in `music-library.service.ts`, calling
        `dropRulesForLostOwnership` and owing inside their transactions, before an album's last
        owner cascades its rules away;
      - `music-playlists.service.ts` `remove` (owe before the delete) and the playlist run's
        `finish(READY)`.

      → T005

      *Done when:* `bin/cli api npx tsc --noEmit` and `bin/npm api run test` pass with no existing
      test changed in meaning, and `grep -rn "oweDeviceRebuilds\|dropRulesForLostOwnership" services/api/src`
      lists all seven call sites above. (AC-5, AC-8, AC-9 triggers; REQ-13.)

- [x] **T016** `[api]` Spec 0.3.0, REQ-1c: the `music_phone_sync_internet_enabled` Setting and
      the Syncthing options in `reconcile()`.

      → T004

      *Done when:* `syncthing-sync.service.spec.ts` covers both values, and a live read of
      `/rest/config/options` shows discovery, relays and NAT off with the default. (AC-17.)
- [x] **T017** `[infra]` Pass `SYNCTHING_PORT` to `web`.

      → T002

      *Done when:* `docker compose config` shows `SYNCTHING_PORT` in `web`'s environment.

### Group 2 — consumers

Everything here consumes the contract `api` produced in Group 1. T009 is pure filesystem code
against the frozen contract and needs no `api` task.

- [x] **T009** `[worker]` `[P]` The guard and the plan, per `worker/plan.md` steps 2–4:
      - `src/music/device-folder.ts`, modelled on `clean-target.ts`, reusing `isInsideRoot`;
      - `src/music/device-plan.ts`, pure: link, relink by `dev`+`ino`, keep, remove, refuse a
        symbolic link or a non-regular entry, `rmdir` deepest first, skipping `.stfolder`,
        `.stversions` and `.syncthing.*`;
      - `device-folder.spec.ts` and `device-plan.spec.ts` on a real `mkdtemp` tree with real
        hardlinks and symbolic links.

      → T001

      *Done when:* both specs pass in `bin/npm worker run test`, `bin/cli worker npx tsc --noEmit`
      passes, and `grep -rn "symlink\|copyFile\|cp(" services/worker/src/music/device-*.ts` prints
      nothing. (AC-13, AC-16.)
- [x] **T010** `[worker]` The job:
      - `MUSIC_DEVICE_REBUILD_JOB` in `src/queue/types.ts`;
      - `src/api/music-device-rebuild-reports.ts`, with `device_gone` meaning abandon silently;
      - `src/jobs/music-device-rebuild.job.ts`: claim and start through `sendOrStop`, apply the
        plan (relink via `.perceptor-link` plus `rename`, `.m3u8` via `.perceptor-part` plus
        `rename`, `.stfolder` created), stop linking and report `link_failed` on
        `EXDEV`/`EPERM`/`EACCES` with no copy, report `rebuild_refused` after applying the rest;
      - dispatch in `index.ts` beside `MUSIC_CLEAN_JOB`;
      - `error.musicSync.link_failed` and `rebuild_refused` in the worker's i18n files;
      - `music-device-rebuild.job.spec.ts` from `worker/plan.md` § Tests.

      → T006, T009

      *Done when:* `bin/npm worker run test`, `bin/cli worker npx tsc --noEmit` and
      `bin/comments worker` pass, and the `grep` of T009 over the job file also prints nothing.
      The spec shows that after an empty-target rebuild every library file still exists with its
      content, and that it fails when the guard is removed or the inode comparison is skipped.
      (AC-4, AC-6, AC-7, AC-8, AC-10, AC-12, AC-13, AC-16.)
- [x] **T011** `[web]` `[P]` Types, actions, Settings and every string:
      - `src/types/music-devices.ts` and `MediaCapabilities.phoneSyncAvailable` in
        `src/types/media.ts`, hand-typed from the delta;
      - `src/actions/music-devices.ts` for every user operation, in `music-playlists.ts`'s shape;
      - the `music_phone_sync_enabled` switch in Settings → Música and `path_devices` through
        `PathPicker` beside `path_music`;
      - in `messages/en.json` and `messages/es.json`: every string of the page, the cards, the
        modals and the button that T012 and T013 will need, plus every new error key.

      → T007

      *Done when:* `bin/cli web npx tsc --noEmit` and `bin/npm web run lint` pass. In Settings, the
      switch saves, and a `path_devices` equal to `path_music` shows the overlap message inline.
      (AC-1's switch, AC-14's UI.)
- [x] **T012** `[web]` `[P]` "Mis dispositivos" at `/music/devices`, with a 404 when
      `phoneSyncAvailable` is false:
      - `ServerDeviceCard` with the device ID as copyable text and a server-side SVG QR through the
        new `qrcode` dependency;
      - `AddDeviceModal`, keeping its input on an error;
      - `DeviceCard`: rename, the ALL switch, rules with links and remove, Perceptor's and
        Syncthing's figures, "Syncthing no responde", "Sincronizar ahora", "Quitar celular" behind
        its confirmation;
      - the empty state;
      - the link from the music section's tab bar.

      → T011

      *Done when:* `bin/cli web npx tsc --noEmit`, `bin/npm web run lint`, `bin/comments web` and
      `bin/audit web` pass with no new allowlist entry. With the stack up, the page shows the
      server's ID and QR, adding a malformed ID shows the invalid-ID message with the form still
      filled, and with `syncthing` stopped the page shows "Syncthing no responde" plus the file
      count. (AC-2, AC-3, AC-11.)
- [x] **T013** `[web]` `[P]` `SendToPhoneButton` on the artist, album and playlist pages when
      `phoneSyncAvailable`:
      - one phone toggles "Enviar al celu" / "Sacar del celu";
      - several phones open a checklist;
      - none links to "Mis dispositivos";
      - the ALL-rule hint;
      - `deviceIds` queried on each page;
      - `router.refresh()` after each action.

      → T011

      *Done when:* `bin/cli web npx tsc --noEmit` and `bin/npm web run lint` pass. On an owned
      album, "Enviar al celu" turns into "Sacar del celu" after a click, and with phone sync off
      the button is absent on all three pages. (AC-1, AC-1b, AC-4's UI path.)

### Group 3 — verification and docs

- [x] **T014** `[docs]` Update the documentation:
      - the root `CLAUDE.md`:
        - the topology: a `syncthing` container with no ingress, its published sync port and its
          read-only mount;
        - the Environment list: `SYNCTHING_API_KEY` and `SYNCTHING_PORT`;
        - the "Browse library" row: "Mis dispositivos" and "Enviar al celu";
        - the "Transcode" row: the `music-device-rebuild` job and Article XII exception 6;
        - add `156` to both rows' spec lists;
      - `services/api/CLAUDE.md`: `music-devices/` and `clients/syncthing/`;
      - `services/worker/CLAUDE.md`: the rebuild job and its guard;
      - `services/web/CLAUDE.md`: `/music/devices` and `SendToPhoneButton`;
      - `.claude/agents/infra.md`, if it lists the containers;
      - append a `156` entry to `docs/spec/history.md` with the re-measured counts.

      → T002, T008, T010, T012, T013

      *Done when:* `grep -c "156" CLAUDE.md` is at least 2, `grep -n syncthing CLAUDE.md` names
      the container in the topology, and `docs/spec/history.md`'s newest entry is `156`.
- [x] **T015** `[docs]` Do the manual pass of `plan.md` § Verification with a real Android phone
      running Syncthing-Fork, `path_music` pointed at a throwaway folder first (dev shares the
      production library):
      - AC-1 to AC-15 live, where they can be;
      - AC-16 through the T005/T006/T009/T010 tests, by removing the guard and the inode comparison
        once and seeing them fail;
      - measure `musicDeviceRebuild`'s time on an ALL rule over the real library (`plan.md`
        § Risks).

      Tick each criterion in `spec.md` and record which rest on unit tests. Set
      `status: Implemented` on `spec.md`, `plan.md` and the four `<svc>/plan.md`, and
      `status: Done` here. Then run `/pending-acs`.

      → T014

      *Done when:* every AC box in `spec.md` is ticked, or left open with its blocker named in
      `docs/spec/pending-acs.md`, and `bin/pending-acs --check` exits 0.

## Blocked

Anything an agent stopped on rather than working around. Empty is the normal state; a non-empty
entry is a decision waiting for a human.

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

Contract problems always land here (Constitution, Article VIII): an agent that finds the GraphQL
delta wrong stops and reports, it does not amend the delta from inside its slice.
