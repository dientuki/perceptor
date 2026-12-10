---
title: Music Phone Sync — web slice
service: web
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Phone Sync — `web` (`web/plan.md`)

## Amendment (spec 0.3.0)

- Settings → Música gets a second switch, `music_phone_sync_internet_enabled`, labelled as syncing
  away from home through third-party servers, off by default.
- "Mis dispositivos" shows `tcp://<host of the current request>:<SYNCTHING_PORT>` (read server-side
  from the environment, default 22000) with the step to set it as Perceptor's address on the phone,
  and a hint to use the server's IP if the name does not connect.
- The install step links to Syncthing-Fork on Play Store
  (`https://play.google.com/store/apps/details?id=com.github.catfriend1.syncthingandroid`).

## Scope

`web` renders the feature:

- the "Mis dispositivos" page;
- the "Enviar al celu" action on artist, album and playlist pages;
- the two new Settings (the `music_phone_sync_enabled` switch in Settings → Música, and the
  `path_devices` path beside `path_music`);
- the sidebar entry.

Every behaviour lives in `api`. `web` never computes coverage, never talks to Syncthing and never
shows a container path. All user-facing copy goes through `messages/{en,es}.json`, with `es` in
the existing Rioplatense register.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/actions/music-devices.ts` | New | server actions for every user operation in the spec, plus `musicDevices` / `musicSyncServer` reads |
| `src/types/media.ts` | Modified | `MediaCapabilities.phoneSyncAvailable` |
| `src/types/music-devices.ts` | New | hand-typed `MusicDevice`, `MusicDeviceRule`, `MusicDeviceSyncStatus`, `MusicSyncServer`, both enums |
| `src/app/(dashboard)/music/devices/page.tsx` (+ `not-found.tsx`) | New | "Mis dispositivos"; 404 when `phoneSyncAvailable` is false |
| `src/components/music/devices/ServerDeviceCard.tsx` | New | Perceptor's device ID, its QR and the setup steps (REQ-2) |
| `src/components/music/devices/AddDeviceModal.tsx` | New | name + device ID form |
| `src/components/music/devices/DeviceCard.tsx` | New | name (rename), ALL switch, rules list with remove, status (REQ-10), "Sincronizar ahora", remove device |
| `src/components/music/SendToPhoneButton.tsx` | New | "Enviar al celu" / "Sacar del celu" with a phone picker when there are several (REQ-5) |
| `src/app/(dashboard)/music/artists/[id]/page.tsx`, `albums/[id]/page.tsx`, `playlists/[id]/page.tsx` | Modified | render `SendToPhoneButton` when `phoneSyncAvailable`; query `deviceIds` |
| `src/app/(dashboard)/music/page.tsx` or its tab bar | Modified | a "Mis dispositivos" link beside the playlists entry |
| `src/components/settings/MusicPanel.tsx` (or the Música panel the switch fits best) | Modified | `music_phone_sync_enabled` switch |
| `src/components/settings/MediaManagerPanel.tsx` | Modified | `path_devices` with the existing `PathPicker`, beside `path_music` |
| `messages/en.json`, `messages/es.json` | Modified | every string and every new error key |
| `package.json` | Modified | the `qrcode` dependency (see below) |

## Existing code to reuse

- `src/lib/graphql-client.ts` `fetchGraphQL` and the error-envelope translation used by
  `src/actions/music.ts`. The new actions follow `src/actions/music-playlists.ts` exactly
  (`revalidatePath` after a mutation).
- `src/components/music/RetagAlbumButton.tsx` / `RetagAlbumModal.tsx` and `CleanAlbumModal.tsx`: the
  button-plus-modal pattern on the album page, inline error display with the modal kept open. The
  album page already places these at `albums/[id]/page.tsx:206`; put the new button in that action
  row.
- `src/app/(dashboard)/lists/page.tsx` + `src/components/lists/TmdbListsSection.tsx`: a per-user list
  page with add and remove forms. It is the closest shape for "Mis dispositivos".
- `src/layout/AppSidebar.tsx`: capability-gated entries (`capabilities.musicEnabled`). The devices
  page is reached from the music section, not a new top-level entry.
- `src/components/settings/PathPicker.tsx` for `path_devices`, and the existing boolean-setting
  rendering in the Música panels for the switch. `updateSettings`' new errors
  (`path_devices_overlap`, `path_devices_in_use`) are shown by the existing settings error display.
- The date formatter that honours `096` (per-user `DD/MM`/`MM/DD`, 24-hour) for `lastSeenAt` and the
  rebuild time.

## Steps

1. Types and actions, retyped by hand from `../spec.md` § GraphQL Contract Delta (no codegen).
2. **Settings:** the switch in Settings → Música and `path_devices` in the paths panel. Use the
   existing `updateSettings` action.
3. **"Mis dispositivos"** (`/music/devices`):
   - `ServerDeviceCard`: `musicSyncServer.deviceId` as copyable text and a QR code (SVG, rendered
     server-side), with the REQ-2 steps. When `reachable: false`, show "Syncthing no responde" and
     no QR.
   - Add form (`AddDeviceModal`).
   - One `DeviceCard` per device with:
     - its name (inline rename);
     - an ALL switch (add or remove the ALL rule);
     - its rules, each with a link to its artist, album or playlist and a remove button;
     - Perceptor's figures (`fileCount`, `totalBytes` formatted, `rebuildState`, `lastRebuiltAt`,
       translated `lastErrorKey`);
     - Syncthing's figures (`connected`, `lastSeenAt`, `completion`, `needBytes`), or "Syncthing no
       responde" when `syncStatus.reachable` is false;
     - "Sincronizar ahora";
     - "Quitar celular" behind a confirmation saying the library is not touched and what the phone
       keeps is up to Syncthing.
   - With no devices, show the empty state with the setup steps.
4. **`SendToPhoneButton`**, given the entity's `deviceIds` and the caller's devices from
   `musicDevices`:
   - with one phone, it toggles "Enviar al celu" / "Sacar del celu";
   - with several, a small menu with one checkbox per phone, checked when the phone is in
     `deviceIds`;
   - with none, a link to "Mis dispositivos";
   - an album or artist covered by an ALL rule still shows "Enviar al celu" (`deviceIds` lists
     rules, not coverage; `../plan.md` § Contract Freeze), with a hint that the phone already
     receives everything.
5. **Status refresh:** `router.refresh()` after each action and on a manual button. No polling
   (`064`'s posture for the downloads badge).
6. Messages for every new string and error key in `en` and `es`.

## Contract obligations

Consumes, exactly as in `../spec.md`:

- `musicDevices`, `musicSyncServer`, `MediaCapabilities.phoneSyncAvailable`, and the `deviceIds`
  field on `MusicArtist`, `MusicAlbum` and `MusicPlaylist`;
- the mutations `addMusicDevice`, `renameMusicDevice`, `removeMusicDevice`, `addMusicDeviceRule`,
  `removeMusicDeviceRule` and `rebuildMusicDevice`.

What it does with each error, all shown inline in the form or modal that caused it, which stays
open:

- `unavailable`, `device_id_invalid`, `device_taken`, `device_is_server`, `device_name_invalid`,
  `syncthing_unavailable` on `addMusicDevice` (nothing was created, so the form keeps its input);
- `device_not_found`, `rule_not_found`, `rule_exists`, `rule_invalid`, `error.music.not_available`
  on the rule and device actions. For `device_not_found` and `rule_not_found`, also refresh the page
  (another tab removed it);
- `error.media.type_disabled`;
- `path_devices_overlap` and `path_devices_in_use` on the Settings form;
- `lastErrorKey` values `link_failed`, `rebuild_refused` and `rebuild_interrupted`, translated beside
  the rebuild state.

`totalBytes`/`needBytes` arrive as `Float`. Format them as sizes and never as integers that
overflow.

## Tests

Nothing in this slice fails silently in the Article IX sense: every outcome is rendered and every
error key arrives through the existing envelope translation, which is already tested. A missing
translation key shows the key itself, visibly. No unit tests are owed. The manual pass in
`../plan.md` § Verification covers the slice.

## Dependency

`qrcode` (server-side `toString(…, { type: 'svg' })`) is added to render Perceptor's device ID as a
QR code. No QR library is in the tree today, and hand-writing an encoder is worse (Article X). It
is a production dependency, so it has to pass `bin/audit web` with no new allowlist entry.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments web
bin/audit web
```
