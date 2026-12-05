---
title: Music Cover Size and Genre Count Settings — Tasks
last_updated: 2026-12-05
status: Done
---

# TASKS: Music Cover Size and Genre Count Settings (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[music]` or `[infra]` task: the `music` container never reads `MusicFileDetails`, and
nothing about the stack's wiring changes. There is no Prisma migration: the two settings are rows in
`Setting`, created by the seed.

Cross-service rules that the SDL does not state live in `plan.md` § Contract Freeze:

- `coverSize` is always N (the setting), never the staged image's side, and never null;
- `MusicFileTags.genres` arrives already cut; the worker never re-cuts it;
- MP3 keeps one genre: `music_tag.py` already does this and is not touched;
- the error keys are `error.setting.expected_int` `{ key }` and `error.setting.out_of_range`
  `{ key, min, max }`.

`services/web/messages/en.json` and `es.json` carry uncommitted user changes from `137`. Build on
them, never reset them.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 138 — Music cover size and genre count settings` section to
      `docs/spec/graphql-contract.md`, after the `137` section:
      - `MusicFileDetails.coverSize: Int!` and its meaning (N, not the staged side);
      - the two setting keys with their ranges and defaults, sent through the existing
        `updateSettings`;
      - the error rows `error.setting.expected_int` `{ key }` and `error.setting.out_of_range`
        `{ key, min, max }`.

      Update the `MusicFileDetails` line in the `128` section to include `coverSize: Int!`.
      *Done when:* `grep -n "coverSize\|out_of_range" docs/spec/graphql-contract.md` shows both,
      and the `128` line lists `coverSize`.

### Group 1 — `api`: settings and contract

- [x] **T002** `[api] [P]` Settings catalog, validation and seed (`api/plan.md` steps 1–3):
      - optional `min`/`max` on `SettingCatalogEntry`;
      - `music_cover_size` (`int`, 100–3000) and `music_genres_max` (`int`, 1–10);
      - `DEFAULT_MUSIC_COVER_SIZE = 500` and `DEFAULT_MUSIC_GENRES_MAX = 3`;
      - `SETTING_OUT_OF_RANGE` and the range check in `updateMany`'s `int` branch;
      - two create-only seed rows.

      Add the `int range` suite to `settings.service.spec.ts`. → T001
      *Done when:* `bin/npm api test -- settings` passes, including these cases:
      - 99, 3001, 0 and 11 are refused with `out_of_range` and its params;
      - 100, 3000, 1 and 10 are accepted;
      - `media_server_port` = `70000` is still accepted;
      - a refused entry in a multi-entry call writes nothing.

      Also, `bin/cli api npx prisma db seed` on the dev database leaves both rows (`bin/mysql -e
      "select * from Setting where \`key\` in ('music_cover_size','music_genres_max')"` shows 500
      and 3) without changing an edited value.
- [x] **T003** `[api] [P]` Tier-aware cover staging in `music-cover.service.ts` (`api/plan.md`
      step 4):
      - `neededTier(n)`;
      - `stage(album, n)` with reuse of a staged tier ≥ needed and the release → release-group
        fallback order;
      - `<albumId>-<tier>.jpg` file names;
      - `drop()` removing every tier plus the legacy `<albumId>.jpg`.

      Write the new `music-cover.service.spec.ts` with its Article IX header, against a real
      `mkdtemp` root. → T001
      *Done when:* `bin/npm api test -- music-cover` passes with these cases:
      - the tier boundaries 100/250/251/500/501/1200/1201/3000;
      - `-500` reused for N=400 and not for N=1000;
      - `-1200` reused for N=600;
      - the fallback order against a mocked `fetch`;
      - all misses → `null`;
      - `drop` deleting every name.
- [x] **T004** `[api]` `music-filing.service.ts` and `MusicFileDetails` (`api/plan.md` steps 5–6):
      - inject `SettingsService` and read the map once in `details()`;
      - fall back to the default on a bad stored value;
      - pass N to `cover.stage` and the max to `topGenres`;
      - delete `MAX_GENRES`;
      - add `coverSize: Int!` to the entity;
      - regenerate `schema.gql` by booting `api`.

      Extend `music-filing.service.spec.ts`. → T002, T003
      *Done when:*
      - `bin/npm api test -- music-filing` passes with these cases:
        - max 1 → one genre, the most voted;
        - 10 with seven genres → seven in vote order;
        - missing setting → 3;
        - `coverSize` echoes the setting, and is 500 on garbage;
        - `cover.stage` receives N;
      - `bin/cli api npx tsc --noEmit` is clean;
      - `bin/npm api test` is green;
      - `git diff services/api/src/schema.gql` shows only `coverSize: Int!` added to
        `MusicFileDetails`.

### Group 2 — consumers

Both depend on T004: the field and the error keys must exist before anyone consumes them. They
touch different services and may run together.

- [x] **T005** `[worker] [P]` Square, never-enlarged cover (`worker/plan.md` steps 1–3):
      - `coverSize` in the `MusicFileDetails` interface and its query selection;
      - `musicCoverSize(raw)` with default 500 and a warning;
      - `usableAsIs(streams, side)` requiring a square;
      - `coverResizeArgs(..., side)` doing a centre crop then a `min(side, …)` scale;
      - `prepareMusicCover` taking the side, passed from `music-file.job.ts`.

      Write the new `src/music/cover.spec.ts` with its Article IX header. → T004
      *Done when:*
      - `bin/npm worker test -- cover` passes with these cases:
        - the crop comes before the scale, and there is no `force_original_aspect_ratio` and no
          `pad`;
        - `usableAsIs`: 500² and 400² true at side 500; 400×300, 600² and PNG false;
        - `musicCoverSize` edge and garbage values;
      - `bin/cli worker npx tsc --noEmit` is clean;
      - `bin/npm worker test` is green.
- [x] **T006** `[web] [P]` Settings → Música controls (`web/plan.md` steps 1–4):
      - the new `MusicTagsPanel.tsx`, with the cover size input, the single/multi radio, the
        conditional maximum input and the hidden `music_genres_max`;
      - rendered in `SettingsForm.tsx`'s music tab;
      - both keys in `EDITABLE_KEYS`;
      - the `settings.music.*` copy and `errors.setting.expected_int` / `out_of_range` in both
        catalogs, keeping the uncommitted `137` changes. → T004

      *Done when:*
      - `bin/cli web npx tsc --noEmit` is clean and `bin/npm web run lint` is clean;
      - on the dev stack, Settings → Música shows 500 and "Varios géneros" with 3;
      - selecting "Un género" hides the maximum, and "Varios géneros" shows it again with 3;
      - saving 50 as the cover size shows "El valor de music_cover_size tiene que estar entre 100
        y 3000".

### Group 3 — verification and docs

- [x] **T007** `[docs]` Live manual pass (`plan.md` § Verification steps 1–7) on a dev stack with
      music enabled, covering AC-1 to AC-11: ffprobe sizes for AC-2/3/4, `metaflac --list` and the
      MP3 `TCON` for AC-5/6, the refused saves for AC-8, a blocked or missing cover for AC-9, the
      re-staging after raising N for AC-10, and the `sha256sum` before/after for AC-11. → T005, T006
      *Done when:* each AC has an observed result recorded under a `## Verification` note in this
      file, or is named as blocked with the reason, for `/pending-acs` to carry.
- [x] **T008** `[docs]` Update the docs. → T005, T006
      - Root `CLAUDE.md` Transcode row: the cover is square at `music_cover_size` (default 500,
        centre-cropped, never enlarged), the genres are cut at `music_genres_max` (default 3, MP3
        one), and `138` is added to the spec refs.
      - `services/api/CLAUDE.md`: the `music-acquisition/` cover tiers and the int range in the
        settings catalog.
      - `services/worker/CLAUDE.md`: the `music-file` cover rule.
      - `services/web/CLAUDE.md`: `MusicTagsPanel`.

      *Done when:* `grep -n "music_cover_size\|music_genres_max" CLAUDE.md services/*/CLAUDE.md`
      hits the root and every touched service, and no line still says "at most 500×500" or "up to
      three genres" as a fixed rule.
- [x] **T009** `[docs]` Walk the acceptance criteria in `spec.md`, tick each box T007 verified,
      tick the REQ/NFR boxes the diff satisfies, and set `status: Implemented` on `spec.md`,
      `plan.md` and the three `<svc>/plan.md`; this file → `status: Done`. Then run `/pending-acs`.
      Append a `docs/spec/history.md` entry with the re-measured counts. → T007, T008
      *Done when:* `grep -n "^status" docs/spec/features/138-*/**.md` shows `Implemented`/`Done`
      everywhere and `bin/pending-acs --check` exits 0.

## Verification

Live pass on the dev stack, 2026-12-05, UI in English (the English catalog strings were shown; the
Spanish ones are in `messages/es.json` and `check-messages.mjs` reports both catalogs equal).

| AC | Result |
| :-- | :-- |
| AC-1 | **Observed.** Settings → Music: cover size `500`, "Several genres" checked, maximum `3`, hidden `music_genres_max` = `3`. Seeded rows `music_cover_size=500`, `music_genres_max=3`. |
| AC-2 | Blocked: needs a live album filing with `music_cover_size` 1000. |
| AC-3 | Blocked: needs a live filing. The worker's ad-hoc ffmpeg run in the container turned a 600×600 source at side 1000 into 600×600 with the shipped filter. |
| AC-4 | Blocked: needs a live filing. The same ad-hoc run turned a 1200×1000 red/blue/green source at side 500 into 500×500 with the red edge cropped and no bands. |
| AC-5 | Blocked: needs a live FLAC filing with "One genre". |
| AC-6 | Blocked: needs a live FLAC + MP3 filing of an album with seven genres. |
| AC-7 | **Observed.** "One genre" removed the maximum input (hidden value `1`); saved, `music_genres_max` stored `1`; after a reload "Several genres" showed the maximum at `3` (hidden `3`). Restored to `3` afterwards. |
| AC-8 | **Observed (cover half).** Entering 50: the browser's own `min` blocked the submit. With `min` removed to reach the server guard, the save showed "music_cover_size must be between 100 and 3000"; the database kept `music_cover_size=500` and `music_genres_max=1`, although the same submit carried `music_genres_max=3`, so nothing in that save was written. The `music_genres_max=11` half is covered by `settings.service.spec.ts` (refused with `out_of_range`, nothing written), not sent live. |
| AC-9 | Blocked: needs a live filing with the CAA original unreachable. The fallback order is covered by `music-cover.service.spec.ts`. |
| AC-10 | Blocked: needs a live filing across a settings change. Reuse/refetch by tier is covered by `music-cover.service.spec.ts`. |
| AC-11 | Blocked: needs a filed track before and after a settings change (`sha256sum`). Nothing in this feature writes to a filed track. |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
