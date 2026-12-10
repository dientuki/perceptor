---
title: Music Phone Sync
spec_version: 0.3.0
author: Juan "Dientuki" Farias
created_at: 2026-12-10
last_updated: 2026-12-10
status: Implemented
services: [api, worker, web, infra]
---

# SPEC: Music Phone Sync (`spec.md`)

> **Constitution.** REQ-6 and REQ-9 write and remove links under the destinations root. They are
> authorised by Article XII exception 6, adopted in `docs/constitution.md` v1.18.0 (2026-12-10);
> the constitution's text is authoritative over the wording in § Constitution Amendment below.

## Context & Goal

Perceptor runs on a NAS the user seldom has physical access to, and the music it files under
`path_music` (`128-music-library-filing`) stays there. Getting it onto a phone today means copying
files by hand from the host. The phone is not reachable from the NAS over USB, and a browser cannot
write to a phone. Downloading from the web UI, per file or as a zip, lands everything flat in
Downloads, remembers nothing and cannot delete. Sketch `docs/spec/music/M7-phone-sync.md` weighed
the options and settled on the shape this spec writes down. The phone's agent is Syncthing
(Syncthing-Fork on Android), not an app of Perceptor's own. Perceptor only records what each phone
should hold, and the phone pulls it whenever it is online, the way the Play Store installs an app on
a phone from a computer.

A user links one or more Android phones to their account by Syncthing device ID, then adds **rules**
to each: all their music, an artist, an album or a playlist ("Enviar al celu"). Perceptor keeps one
folder per phone under the destinations root, made of **hardlinks** to the library files the rules
cover, laid out exactly as the library is. A Syncthing container on the NAS shares that folder
send-only with the phone. The phone gets an exact copy of what Perceptor filed, never a conversion.
The folder is recomputed whenever the rules or the library change. A new album of an artist rule
reaches the phone by itself, and removing a rule deletes from the phone what no other rule still
covers. A playlist rule also writes the playlist as an `.m3u8`. The web UI shows each phone's sync
progress from Syncthing's API.

This adds no pipeline stage. It reads the result of "Transcode" (music filing) and runs after it, in
the `worker`'s `music-convert` queue, like `144`'s retag and `146`'s clean. It touches "Browse
library" (the "Enviar al celu" buttons and a new "Mis dispositivos" page) and the topology: a seventh
third-party container, `syncthing`, always running and switched on or off from Settings → Música. iPhone is out of scope (see § Out of
Scope).

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Availability)**: Phone sync is available when music is enabled (`music_enabled`) and
      an administrator turned it on in Settings → Música (`music_phone_sync_enabled`, a new boolean
      Setting, off by default). When it is not available, `web` shows no "Enviar al
      celu" button and no "Mis dispositivos" entry, and every operation in § GraphQL Contract Delta
      refuses with `error.musicSync.unavailable`.
- [ ] **REQ-1b (Switching off and on)**: Turning `music_phone_sync_enabled` off pauses every linked
      device in Syncthing, so nothing is sent to any phone. Devices, rules and device folders are
      kept, and rebuilds driven by library changes (REQ-7) keep running so the folders stay current.
      Turning it on again resumes every device, and each phone picks up from where it stopped. A
      Syncthing that does not answer at the moment of the switch is paused or resumed on `api`'s
      next contact; the Setting is saved either way.
- [ ] **REQ-1c (Third-party servers, off by default)**: A second boolean Setting,
      `music_phone_sync_internet_enabled` (Settings → Música, off by default), decides whether
      Syncthing may use the community's servers. Off: global discovery, relays and NAT traversal are
      disabled, so nothing about a phone leaves the local network and sync works only where the phone
      reaches the server directly (home, or a VPN). On: the three are enabled. Usage and crash
      reporting are always disabled.
- [ ] **REQ-2 (Perceptor's own device)**: "Mis dispositivos" shows Perceptor's own Syncthing device
      ID as text and as a QR code, with the steps to add it on the phone: install Syncthing-Fork, add
      the device, accept the folder Perceptor offers and place it in shared storage (e.g.
      `Music/Perceptor`, never under `Android/data/`), and grant "all files access".
      The steps also tell the user to set, in the phone's entry for Perceptor, the address
      `tcp://<server>:<SYNCTHING_PORT>` shown on the page: from inside Docker the phone cannot
      discover the server by itself, and global discovery is off by default.
- [ ] **REQ-3 (Link a phone)**: A user links a phone by entering a name and its Syncthing device ID.
      `api` validates the ID's format and check digits, adds the device to Perceptor's Syncthing and
      shares that phone's folder (REQ-6) with it, send-only. A device ID belongs to at most one user
      and one device row installation-wide. A user may link several phones, and the name can be
      changed later.
- [ ] **REQ-4 (Rules)**: A device holds a set of rules, each one of:
      - **ALL**: every album the user owns (`UserMusicAlbum`);
      - **ARTIST**: every album the user owns whose album artist is that artist, plus every track,
        on an album the user owns, that lists that artist among its track artists (`154`'s
        `MusicTrackArtist`, the artist page's "Aparece en"). Such a track is linked alone, at its
        own path inside its compilation's folder;
      - **ALBUM**: one album the user owns;
      - **PLAYLIST**: one of the user's playlists (`129`): every track matched to an entry.
      A rule can be added once per device (a second identical rule is refused). Adding an ARTIST,
      ALBUM or PLAYLIST rule to a device that already has ALL is accepted and stored, so it survives
      if ALL is removed later.
- [ ] **REQ-5 (Enviar al celu)**: The artist, album and playlist pages carry an "Enviar al celu"
      action that adds the matching rule. It asks which phone when the user has more than one, and it
      shows which phones already hold the rule, with the option to remove it there ("Sacar del
      celu"). "Mis dispositivos" holds the ALL switch per phone and lists each phone's rules, each
      removable.
- [ ] **REQ-6 (Device folder)**: Each device has one folder under the `path_devices` segment of the
      destinations root, named from the device's stable id, never from its user-chosen name. Its
      content is exactly:
      - one **hardlink** per library file the device's rules cover, at the same path relative to
        the device folder that the file has relative to `path_music`, so the phone gets the
        library's own tree (artist/album, the compilations folder, whichever `128` layout each
        album was filed with);
      - one `.m3u8` per PLAYLIST rule (REQ-8);
      - the directories those need, and nothing else.
      Covered files are the tracks with a recorded `filePath` whose file exists in the library,
      adopted files included (a hardlink does not write to its target). A track not filed yet is
      not covered and is linked once it is filed. A symbolic link is never used.
- [ ] **REQ-7 (Recompute)**: A device folder is rebuilt to match its rules:
      - when a rule of it is added or removed;
      - when an album or track it covers is filed, cleaned (`146`), replaced (`147`), switched to
        another edition (`151`), retagged (`144`, `153`, `154`) or removed from the user's library;
      - when a playlist it covers is synced (`129`);
      - on `api`'s boot and once a day;
      - when the user presses "Sincronizar ahora" for that device.
      A rebuild links what is missing, removes what is no longer covered, replaces a link whose
      inode no longer matches the library file at that path (the file was replaced since), removes
      the directories it emptied and rewrites changed `.m3u8` files. It then asks Syncthing to
      rescan that folder. Rebuilds of one device never run concurrently; a request arriving during
      a rebuild runs once more after it.
- [ ] **REQ-8 (Playlists)**: Each PLAYLIST rule writes one `<playlist name>.m3u8` at the root of the
      device folder, made safe with the music filing rule for names. It is UTF-8 extended M3U, in the
      playlist's own order, one line per entry whose matched track is covered, each a path relative
      to the device folder. Entries with no match or no file are left out and appear on a later
      rebuild. Two playlists whose safe names collide get distinct file names.
- [ ] **REQ-9 (Removing a rule or a device)**: Removing a rule rebuilds the folder (REQ-7). A file
      another rule still covers stays. Removing a device unshares its folder in Syncthing, removes the
      device from Syncthing and deletes its device folder (links, `.m3u8` files and directories).
      The library is never touched. What the phone does with files it already holds once the folder
      is unshared is Syncthing's behaviour and is not promised here.
- [ ] **REQ-10 (Status)**: For each device, "Mis dispositivos" shows, from Syncthing:
      - whether the phone is connected now, and when it was last seen;
      - completion of its folder (percentage) and the bytes still to send;
      - from Perceptor: the number of files and total size the rules cover, and the state of the
        last rebuild (queued, running, done, failed with its reason).
      When Syncthing does not answer, the page says so and still shows Perceptor's own figures.
      Rules can still be added and removed, and rebuilds run anyway. Syncthing is told about them
      once it answers.
- [ ] **REQ-11 (Exact copy)**: The phone receives the library file byte for byte: no conversion, no
      remux, no tag change, no per-device format. A FLAC in the library is a FLAC on the phone.
- [ ] **REQ-12 (Ownership)**: A user sees and manages only their own devices and rules, and a rule
      can only name an artist, album or playlist the user owns or follows. An administrator has no
      extra power over another user's devices.
- [ ] **REQ-13 (Losing ownership)**: When a user stops owning an album (removal, `067`'s rules) or
      removes a playlist, the rules naming it are deleted and the affected devices rebuilt. An ARTIST
      rule stays while the user follows the artist or owns any album of it.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Library untouched)**: No rebuild, rule change or device removal writes, renames or
      deletes anything under `path_music`, `path_movies`, `path_shows` or `path_shorts`. Every write and
      removal of this feature resolves inside that one device's folder under `path_devices`, checked
      against the destinations root before touching disk (Article V). A removal inside a device
      folder removes a link or a `.m3u8` or an emptied directory there, never a library path.
- [ ] **NFR-2 (Non-overlapping folder)**: `path_devices` (a `library`-root path Setting, default
      `Devices`, editable in Settings like `path_music`) must not be equal to, inside, or contain any
      of `path_music`, `path_movies`, `path_shows` or `path_shorts`. `updateSettings` refuses an
      overlapping value, whichever of the two paths is the one being changed, so a media server scanning the music folder never indexes the device copies.
      It also refuses changing `path_devices` while any device is linked
      (`error.settings.path_devices_in_use`): the folders already shared would be left behind,
      outside what the sixth exception lets the `worker` remove.
- [ ] **NFR-3 (Same filesystem)**: Hardlinks need the device folder and the library on one
      filesystem under one mount. Both live under the destinations root, which the `worker` already
      mounts read-write as a single volume. A link that fails (`EXDEV`, permissions, unsupported
      filesystem) fails the rebuild with `error.musicSync.link_failed`, leaves what was already in
      place and is shown on the device. It never falls back to copying.
- [ ] **NFR-4 (Syncthing container)**: `syncthing` is a pinned third-party image (like
      `flaresolverr`). It runs on every installation, with no compose profile, because `api` cannot
      start a container and the switch lives in the UI (REQ-1). It has no Traefik label and its web
      UI port is not published. Since `path_devices` is a runtime Setting and a compose mount is
      fixed, it mounts the whole destinations root **read-only** at `CONTAINER_DESTINATIONS_DIR`
      (the same container path `api` and `worker` use, so a folder path means the same thing in all
      three) plus its own config volume. It runs as the stack's `PUID`/`PGID` with the library's
      group, so it can read what the links point at, and publishes the
      sync port on the host, TCP and UDP, so a phone on the LAN syncs directly. The host port is
      `SYNCTHING_PORT` from `.env`, default `22000`, so an installation whose host already runs
      Syncthing can move it. Syncthing with no device linked, or with every device paused, refuses
      connections from unknown devices and stays idle. Relays and
      global discovery follow `music_phone_sync_internet_enabled` (REQ-1c), off by default. Only `api` talks to its REST API, over
      `perceptor-net`.
- [ ] **NFR-5 (Credential)**: `SYNCTHING_API_KEY` is generated by both installers into `.env`, handed
      to `syncthing` and `api` at runtime and never written into an image (Article XIII). It is never
      logged or returned by any GraphQL field. Like `TORRENT_API_KEY`, rotating it is "change `.env`,
      restart `syncthing` and `api`".
- [ ] **NFR-6 (Install)**: Neither installer asks anything new. Both always generate
      `SYNCTHING_API_KEY` and write `SYNCTHING_PORT=22000` when absent, and fill them into an existing
      `.env` without touching anything else, so upgrading an older install means re-running
      `install.sh`, as for `TORRENT_API_KEY`. A key missing at runtime leaves the switch usable, and
      `syncStatus.reachable`/`musicSyncServer.reachable` read `false` until it is set.
- [ ] **NFR-7 (Cost)**: A rebuild reads the database and the filesystem only. It makes no external
      request besides Syncthing's local API, and never re-reads a library file's content. Comparing
      inodes and sizes is enough.
- [ ] **NFR-8 (Crash)**: A `worker` crash mid-rebuild leaves a folder that the next rebuild corrects.
      A rebuild is requeued once, then fails with `error.musicSync.rebuild_interrupted`, as `146`'s
      clean does. Syncthing never sees a half-written `.m3u8`: it is written to a scratch name in the
      device folder and renamed.
- [ ] **NFR-9 (Tests owed)**: Article IX tests are owed where failure is silent:
      - the rebuild's diff (what is linked, removed, relinked) against a real `mkdtemp` tree with
        real hardlinks, including an inode replaced under the same path;
      - the removal guard (nothing outside the device folder, never a library path, `..`, a
        symbolic link);
      - the rule resolution (ALL, ARTIST with "Aparece en", PLAYLIST, overlap between rules,
        ownership lost);
      - `path_devices` overlap validation.

## Constitution Amendment

Sixth exception to Article XII, adopted in v1.18.0 (the constitution's text is authoritative; this
is the wording proposed here):

> 6. **The device folders under `path_devices` are not the library** (`156-music-phone-sync`).
>    The `worker` may create, inside one device's folder, directories, hardlinks to music files in
>    the library and `.m3u8` playlists, and may remove those same links, playlists and the
>    directories it emptied, when the device's rules no longer cover them or the device is removed.
>    It never removes anything outside that device's folder, and `path_devices` never overlaps a
>    library folder (`path_music`, `path_movies`, `path_shows`, `path_shorts`). Removing a hardlink
>    never removes the library file it shares an inode with. A library file is never written,
>    renamed or deleted by this feature.

The Check would gain the rebuild job's removals as allowed only after its device-folder path check,
and a line stating that `path_devices` overlap is refused by `updateSettings`.

## GraphQL Contract Delta

```graphql
enum MusicDeviceRuleKind { ALL ARTIST ALBUM PLAYLIST }

enum MusicDeviceRebuildState { QUEUED RUNNING DONE FAILED }

type MusicDeviceRule {
  id: Int!
  kind: MusicDeviceRuleKind!
  """Filled for ARTIST."""
  artist: MusicArtist
  """Filled for ALBUM."""
  album: MusicAlbum
  """Filled for PLAYLIST."""
  playlist: MusicPlaylist
  createdAt: DateTime!
}

"""From Syncthing. Null fields when Syncthing did not answer (REQ-10)."""
type MusicDeviceSyncStatus {
  reachable: Boolean!
  connected: Boolean
  lastSeenAt: DateTime
  """0–100."""
  completion: Float
  needBytes: Float
}

type MusicDevice {
  id: Int!
  name: String!
  syncthingDeviceId: String!
  rules: [MusicDeviceRule!]!
  """Files and bytes the rules cover now (REQ-10)."""
  fileCount: Int!
  totalBytes: Float!
  rebuildState: MusicDeviceRebuildState!
  lastRebuiltAt: DateTime
  lastErrorKey: String
  syncStatus: MusicDeviceSyncStatus!
  createdAt: DateTime!
}

"""Perceptor's own Syncthing identity (REQ-2). Null deviceId when Syncthing did not answer."""
type MusicSyncServer {
  reachable: Boolean!
  deviceId: String
}

type MediaCapabilities {
  # every existing field unchanged
  """REQ-1: music enabled and music_phone_sync_enabled on. Never exposes the Syncthing key."""
  phoneSyncAvailable: Boolean!
}

type MusicArtist {
  # every existing field unchanged
  """Ids of the caller's devices holding an ARTIST rule for it (REQ-5)."""
  deviceIds: [Int!]!
}

type MusicAlbum {
  # every existing field unchanged
  """Ids of the caller's devices holding an ALBUM rule for it (REQ-5)."""
  deviceIds: [Int!]!
}

type MusicPlaylist {
  # every existing field unchanged
  """Ids of the caller's devices holding a PLAYLIST rule for it (REQ-5)."""
  deviceIds: [Int!]!
}

"""Worker only (service token). What one rebuild must make the device folder hold."""
type MusicDeviceRebuildFile {
  """Library file, relative to outputRoot."""
  libraryPath: String!
  """Target inside the device folder, relative to it."""
  devicePath: String!
}

type MusicDeviceRebuildPlaylist {
  """File name at the device folder root, already made safe and unique."""
  fileName: String!
  """Paths relative to the device folder, in playlist order."""
  entries: [String!]!
}

type MusicDeviceRebuildDetails {
  rebuildId: Int!
  outputRoot: String!
  """The device folder, relative to outputRoot."""
  deviceFolder: String!
  """True only for a removed device: after emptying the folder, remove it too (REQ-9)."""
  deleteFolder: Boolean!
  files: [MusicDeviceRebuildFile!]!
  playlists: [MusicDeviceRebuildPlaylist!]!
}

type Query {
  musicDevices: [MusicDevice!]!
  musicSyncServer: MusicSyncServer!
  musicDeviceRebuild(rebuildId: Int!): MusicDeviceRebuildDetails!          # service only
}

type Mutation {
  addMusicDevice(name: String!, syncthingDeviceId: String!): MusicDevice!
  renameMusicDevice(id: Int!, name: String!): MusicDevice!
  removeMusicDevice(id: Int!): Boolean!
  """targetId is the artist, album or playlist id; null for ALL."""
  addMusicDeviceRule(deviceId: Int!, kind: MusicDeviceRuleKind!, targetId: Int): MusicDeviceRule!
  removeMusicDeviceRule(id: Int!): Boolean!
  """REQ-7: "Sincronizar ahora"."""
  rebuildMusicDevice(id: Int!): MusicDevice!
  musicDeviceRebuildStarted(rebuildId: Int!): Boolean!                     # service only
  musicDeviceRebuildFinished(rebuildId: Int!, linked: Int!, removed: Int!, errorKey: String): Boolean!   # service only
}
```

Cross-service rules not in the SDL:

- Every user operation is user principal only, checks REQ-1 and acts on the caller's own devices
  (REQ-12). The three `service only` operations refuse any principal but the service.
- `api` computes the full target set and enqueues one `music-device-rebuild` job, `{ rebuildId }`,
  on `music-convert`. The `worker` diffs the folder against `musicDeviceRebuild`'s answer, applies
  it under NFR-1's guard and reports. After `musicDeviceRebuildFinished` without `errorKey`, `api`
  asks Syncthing to rescan the folder.
- `musicDeviceRebuild` answers `error.musicSync.device_gone` for a rebuild whose device was
  removed. The `worker` abandons it silently (`126`'s posture). `musicDeviceRebuildFinished` is
  idempotent.
- `removeMusicDevice` enqueues the folder's deletion as a rebuild with an empty target set and
  `deleteFolder: true`; the `worker` empties the folder and then removes it. A live device with
  nothing to cover also gets an empty set, with `deleteFolder: false`, and keeps its folder. The
  mutation returns once Syncthing has been told, or once Syncthing failed to answer, in which case
  `api` retries the unshare on its next contact.
- `syncthingDeviceId` and `deviceId` are Syncthing's own public identifiers, not credentials.
  No path from `outputRoot` onwards ever reaches `web` (Article V).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Music disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Phone sync not available (REQ-1) | `ForbiddenException`, new `error.musicSync.unavailable` | `La sincronización con celulares no está habilitada en esta instalación.` |
| Device ID malformed or bad check digits | `BadRequestException`, new `error.musicSync.device_id_invalid` | `El ID de dispositivo de Syncthing no es válido.` |
| Device ID already linked (to anyone) | `ConflictException`, new `error.musicSync.device_taken` | `Ese dispositivo ya está vinculado.` |
| Device ID is Perceptor's own | `BadRequestException`, new `error.musicSync.device_is_server` | `Ese es el ID de Perceptor, no el del celular.` |
| Empty or overlong name | `BadRequestException`, new `error.musicSync.device_name_invalid` | `Poné un nombre para el celular.` |
| Device missing or not the caller's | `NotFoundException`, new `error.musicSync.device_not_found` | `Recurso no disponible para este usuario` |
| `targetId` missing for ARTIST/ALBUM/PLAYLIST, or given for ALL | `BadRequestException`, new `error.musicSync.rule_invalid` | `La regla no es válida.` |
| Target not owned or followed by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| Same rule already on that device | `ConflictException`, new `error.musicSync.rule_exists` | `Ese celular ya tiene esto.` |
| Rule missing or not the caller's | `NotFoundException`, new `error.musicSync.rule_not_found` | `Recurso no disponible para este usuario` |
| Syncthing refused or did not answer while linking a device | `ServiceUnavailableException`, new `error.musicSync.syncthing_unavailable` | `No se pudo contactar a Syncthing. Probá de nuevo en un rato.` |
| `path_devices` overlaps a library folder (NFR-2) | `BadRequestException`, new `error.settings.path_devices_overlap` | `La carpeta de dispositivos no puede estar dentro de la biblioteca ni contenerla.` |
| `path_devices` changed while a device is linked (NFR-2) | `BadRequestException`, new `error.settings.path_devices_in_use` | `No se puede cambiar la carpeta de dispositivos mientras haya celulares vinculados.` |
| Rebuild outcome: a link could not be made (NFR-3) | `errorKey` `error.musicSync.link_failed` | `No se pudieron enlazar los archivos para este celular.` |
| Rebuild outcome: a path failed the guard (NFR-1) | `errorKey` `error.musicSync.rebuild_refused` | `La carpeta del celular tiene algo que Perceptor no puso; no se tocó.` |
| Rebuild outcome: `worker` crashed twice (NFR-8) | `errorKey` `error.musicSync.rebuild_interrupted` | `La preparación de la carpeta del celular se interrumpió.` |

What each consumer does with them:

- `web`: thrown keys appear inline in the form or dialog that caused them, which stays open.
  `lastErrorKey` is translated beside the device's rebuild state. `syncStatus.reachable: false`
  shows "Syncthing no responde" with Perceptor's own figures still visible.
  `syncthing_unavailable` on `addMusicDevice` leaves nothing created.
- `worker`: `device_gone` abandons the rebuild and reports nothing; any other refusal of a report is
  logged and the rebuild stops, as in `146`.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicDevice` | new: user, name, Syncthing device ID (unique), rebuild state, last rebuilt at, last error key, covered file count and bytes, pending-unshare flag, created at | state default `DONE`, rest nullable or zero | No |
| `MusicDeviceRule` | new: device, kind, artist/album/playlist id (one or none, by kind), created at; unique per device, kind and target; deleted with its device or its target | target ids nullable | No |
| `MusicDeviceRebuild` | new: device, state, started/finished, linked/removed counts, error key, interrupt count | counts default 0, the rest nullable | No |
| `Setting` | new seeded keys `path_devices` (default `Devices`) `music_phone_sync_enabled` and `music_phone_sync_internet_enabled` (both default `false`, admin-editable in Settings → Música) | — | Seeded |

## Acceptance Criteria

- [ ] **AC-1**: On a fresh install, `docker compose ps` lists `syncthing` running,
      `docker compose port syncthing 22000` answers, and no Traefik router or published port exists
      for its web UI. `mediaCapabilities.phoneSyncAvailable` is `false` and `web` shows no "Enviar al
      celu" until an administrator turns phone sync on in Settings → Música, with no restart.
- [ ] **AC-1b**: With a phone linked and syncing, turning phone sync off pauses the device in
      Syncthing (the phone shows Perceptor paused or disconnected) and hides "Enviar al celu".
      Turning it on again resumes it, and the phone receives what was filed meanwhile. With
      `SYNCTHING_PORT=22001` in `.env`, the sync port is published on 22001.
- [x] **AC-2**: On "Mis dispositivos", Perceptor's device ID and its QR code are shown. Adding that
      ID on an Android phone running Syncthing-Fork, then linking the phone's ID in Perceptor, makes
      the phone receive a folder offer from Perceptor.
- [ ] **AC-3**: Linking a malformed ID shows `El ID de dispositivo de Syncthing no es válido.` and
      creates nothing. Linking an ID another user already linked shows `Ese dispositivo ya está
      vinculado.`.
- [ ] **AC-4**: With an ALBUM rule for a filed album, the device folder holds the album's tree as
      in `path_music`, and `stat -c %i` of each device file equals its library file's. After the
      phone syncs, its folder holds the same files with the same sizes and checksums (`sha256sum`
      on both sides). Nothing under `path_music` changed (`find path_music -newer <marker>` is empty).
- [ ] **AC-5**: With an ARTIST rule, an album of that artist filed afterwards appears in the device
      folder without any user action, and a track where the artist appears on an owned compilation
      is linked alone, inside the compilation's folder.
- [ ] **AC-6**: A device with an ARTIST rule and a PLAYLIST rule holding one of that artist's tracks.
      Removing the ARTIST rule removes the artist's other files from the device folder, keeps the
      playlist's track, removes the emptied directories, and the phone deletes them at its next sync.
- [ ] **AC-7**: A PLAYLIST rule writes `<name>.m3u8` at the folder root, in playlist order, with
      relative paths that VLC on the phone opens and plays. An entry not yet filed is missing and
      appears after it is filed.
- [ ] **AC-8**: After cleaning an album (`146`) covered by a device, the device folder no longer
      holds its files, and the disk space is freed (`df` shows it). After re-acquiring it, the new
      files are linked, with the new inodes.
- [ ] **AC-9**: After `154`'s compilation retag or `144`'s retag of a covered album, the phone
      receives the updated tags at its next sync.
- [x] **AC-10**: Removing a device deletes its folder under `path_devices` and removes it from
      Syncthing's device list. Every library file is untouched.
- [ ] **AC-11 (failure)**: Stopping `syncthing`, "Mis dispositivos" shows "Syncthing no responde"
      with the file count and size still visible, and adding a rule still rebuilds the folder.
      Starting it again, the phone receives the new files without further action.
- [ ] **AC-12 (failure)**: With the device folder on a filesystem where links fail (or a file made
      unlinkable on purpose), the rebuild ends `FAILED` with `No se pudieron enlazar los archivos
      para este celular.`, no copy is made, and the library is untouched.
- [x] **AC-13 (failure)**: Placing a symbolic link to a library file inside a device folder, the
      next rebuild reports `error.musicSync.rebuild_refused` for it and never deletes or follows it
      into the library.
- [ ] **AC-14 (failure)**: Setting `path_devices` to the same value as `path_music`, or to a folder
      inside it, is refused with `La carpeta de dispositivos no puede estar dentro de la biblioteca
      ni contenerla.`.
- [ ] **AC-15**: A second user cannot see the first user's devices, and `addMusicDeviceRule` on
      another user's device answers `Recurso no disponible para este usuario`.
- [x] **AC-16**: `bin/npm api run test` and `bin/npm worker run test` include NFR-9's tests, and they
      fail when the rebuild guard is removed or the inode comparison is skipped.
- [ ] **AC-17**: On a fresh install, Syncthing's options read global discovery, relays and NAT
      traversal disabled; turning on the internet switch enables them with no restart. With it off,
      a phone on the home network that has the server's address set syncs.

## Amendments

- **0.3.0 (2026-12-10, asked by the user during `/implement`).** Third-party servers are off by
  default behind `music_phone_sync_internet_enabled` (REQ-1c, AC-17), and the page shows the
  server's address to type on the phone. No GraphQL change.

- **0.2.0 (2026-12-10, approved by the user during `/implement`).** `MusicDeviceRebuildDetails`
  gains `deleteFolder`. Without it the `worker` could not tell a removed device from a linked one
  with nothing to cover, since both get an empty target set.

## Out of Scope

- **iPhone.** iOS gives a third-party app no reliable background sync and no shared music folder.
  Syncthing clients there keep files in their own sandbox. The iPhone path would be a player with
  offline downloads over Jellyfin, which needs no Perceptor work for files.
- **An own phone or desktop app.** Syncthing is the phone-side agent. A desktop agent for a phone
  plugged into a PC was rejected in M7. An own Android app is M7's plan B, only if Syncthing falls
  short.
- **Conversion for the phone.** Decided: an exact copy, always (REQ-11). Phone storage is the user's
  concern, handled by choosing fewer rules.
- **Choosing the player app, and playlist support in it.** The `.m3u8` is written; whether a given
  player reads it is that player's business.
- **Films and series.** Music only.
- **Two-way sync.** The folder is send-only; a file deleted or added on the phone is never reflected
  in Perceptor.
- **Syncthing's own web UI.** Not exposed. Perceptor drives Syncthing entirely through its REST API.
- **What the phone keeps after a device is removed.** That is Syncthing-Fork's behaviour once the
  folder is unshared (REQ-9).
