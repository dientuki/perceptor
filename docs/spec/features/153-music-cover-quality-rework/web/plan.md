---
title: Music Cover Quality and Library Cover Rework — web slice
service: web
last_updated: 2026-12-10
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music Cover Quality and Library Cover Rework — `web` (`web/plan.md`)

## Scope

`web` adds three things:

- the "Calidad de la portada" input in Settings → Música, beside the cover size;
- the admin-only "Rehacer portadas de la biblioteca" block, with a button, a confirmation and a
  status display that refreshes every 4 s while the rework is open;
- on the album page, the cover-only retag labelled "Actualizando portada", with a `noCover`
  count.

It decides nothing about which albums or files are reworked. Busy checks, counters and completion
are all `api`'s. Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/components/settings/MusicTagsPanel.tsx` | Modified | Quality input (`music_cover_quality`, 1–100) beside the cover size, saved through the existing settings form |
| `services/web/src/components/settings/MusicCoverReworkBlock.tsx` | New | Button, confirmation, status and counts; polls while open |
| `services/web/src/components/settings/SettingsForm.tsx` | Modified | Passes the latest rework into the Música section and renders the block (admin page only) |
| `services/web/src/app/(dashboard)/settings/page.tsx` | Modified | Fetches `musicCoverRework` beside `getLibraryTagMigration()` |
| `services/web/src/actions/music-cover-rework.ts` | New | `getMusicCoverRework()`, `startMusicCoverRework()` |
| `services/web/src/types/music.ts` | Modified | `MusicCoverRework`, `MusicCoverReworkStatus`; `MusicAlbumRetag.coverOnly`/`noCover`; `NO_COVER` |
| `services/web/src/actions/music.ts` | Modified | The album retag query selects `coverOnly` and `noCover` |
| `services/web/src/components/music/AlbumRetagStatus.tsx` | Modified | Label "Actualizando portada" when `coverOnly`; shows `noCover` in the outcome |
| `services/web/messages/en.json`, `services/web/messages/es.json` | Modified | New copy and `error.music.cover_rework_running` |

## Existing code to reuse

- `LibraryTagMigrationBlock.tsx` (Settings → Environment, `123`) is the shape of an admin
  library-wide operation block: start action, conflict notice, counts. Copy its structure. Do
  **not** copy its manual refresh, which the spec replaced with polling.
- `AlbumRetagStatus.tsx`'s `POLL_MS = 4000` / `setInterval(() => router.refresh())` loop, running
  only while `QUEUED`/`RUNNING`. Use the same constant value and the same stop condition (decided
  2026-12-10).
- `actions/library-tags.ts`, the pattern for the new action file: `fetchGraphQL`, the i18n error
  envelope, `revalidatePath`.
- The existing settings save path in `actions/settings.ts` and `SettingsForm.tsx`, which already
  renders `error.setting.out_of_range`/`expected_int` inline for `music_cover_size`. The quality
  input gets the same treatment with no new error handling.
- `RetagAlbumButton.tsx` + `RetagAlbumModal.tsx` + `hooks/useModal`, the button-plus-confirmation
  pattern for the start confirmation.

## Steps

1. Types and actions:
   - in `types/music.ts`, add `MusicCoverRework` and its status, `MusicAlbumRetag.coverOnly` and
     `noCover`, and `NO_COVER` in the outcome union;
   - create `actions/music-cover-rework.ts`;
   - add `coverOnly noCover` to the album retag selection in `actions/music.ts`.
2. **Quality input** in `MusicTagsPanel.tsx`: a number input, min 1, max 100, labelled "Calidad de
   la portada" with a hint that 75 is the default and that it applies to covers embedded from now
   on, or after a rework.
3. **`MusicCoverReworkBlock.tsx`**:
   - the button opens a confirmation that states three things: the rework rewrites the cover of
     every file Perceptor filed and skips adopted files; it uses the current size and quality;
     while it runs, downloads and edition changes on those albums are refused and new downloads
     wait in line;
   - the button is disabled while the latest rework is `QUEUED`/`RUNNING`;
   - `error.music.cover_rework_running` shows as a notice beside the button;
   - the status reads "En cola", "Procesando N de M álbumes" or "Terminado". It also shows
     `reworked`, `skippedAdopted`, `albumsSkippedBusy`, `missing`, `noCover` and `failed`, and the
     finish time;
   - it polls every 4 s only while the rework is open.
4. Wire the block into the Música section of `SettingsForm.tsx`, fed from `settings/page.tsx`. The
   Settings page is already admin-only; render the block nowhere else.
5. **`AlbumRetagStatus.tsx`**: when `coverOnly`, the running label is "Actualizando portada" and
   the outcome adds "Sin portada disponible; el archivo no se tocó." with the `noCover` count. A
   full retag renders exactly as today.
6. Copy in `es.json` (Rioplatense, as the existing music copy) and `en.json`. Run
   `scripts/check-messages.mjs`.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta:

- `musicCoverRework: MusicCoverRework` (nullable: no rework ever ran);
- `startMusicCoverRework: MusicCoverRework!`;
- `MusicAlbumRetag.coverOnly: Boolean!` and `noCover: Int!`;
- `MusicRetagOutcome.NO_COVER`;
- `music_cover_quality` through the generic `settings`/`updateSettings`.

Every error:

- `music_cover_quality` not an integer or outside 1–100: the existing
  `error.setting.expected_int` / `out_of_range` `{ key, min, max }`, inline as for the size.
- `startMusicCoverRework`:
  - `ConflictException` with `error.music.cover_rework_running`: the notice "Ya se están rehaciendo
    las portadas de la biblioteca.";
  - `error.media.type_disabled` `{ type: music }`: the existing copy, shown as the block's notice;
  - the `AdminGuard` refusal: the existing copy. It is unreachable from the admin-only page, but
    handle it rather than crash.
- `musicCoverRework` failing: render the block without a status and log. The rest of Settings must
  still render.
- On the album page, `error.music.retag_running` already appears for acquisitions on a retagging
  album. Nothing new, but it must still show while a **cover-only** retag is open. Verify it in the
  manual pass.

The delta is read-only. If it is wrong, stop and report.

## Tests

`web` has no unit test runner for components in this repo, and nothing here fails silently in a
way a typecheck and `check-messages.mjs` miss:

- a missing message key fails `check-messages.mjs`;
- a wrong field name in a selection fails at runtime on the first render, which the manual pass
  covers (AC-2, AC-3, AC-9).

No tests are owed. The polling stop condition is the one behaviour that could fail silently (it
would keep refreshing forever). Write it as the same expression `AlbumRetagStatus.tsx` uses, and
check it in the manual pass by watching the network panel stop after `COMPLETED`.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

All green. Do not run `bin/npm web run build` while the dev stack is up.
