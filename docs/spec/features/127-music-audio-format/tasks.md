---
title: Music audio format and downward-only conversion — Tasks
last_updated: 2026-11-28
status: Done
---

# TASKS: Music audio format and downward-only conversion (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[music]` or `[infra]` task. `music` keeps handing over the stream untouched
(`../spec.md` § Out of Scope), and the worker image already ships `ffmpeg`. T011's *Done when*
checks that it carries the three encoders.

Two rules cross services without being in the SDL, so every agent reads `plan.md` § Contract
Freeze:

- the temporary file is `<input>.convert.part`;
- the worker never deletes the downloaded input.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 127 — Music audio format` section to
      `docs/spec/graphql-contract.md`, in the style of the `126` section. It covers:
      - the two settings keys;
      - `ENCODING` as a new value of the three music status strings;
      - `MusicTrack.audioConversion`;
      - `MusicConvertDetails` and the four service-only operations;
      - the queue payload and cancel channel (`trackDownloadId`);
      - the three new error keys, with `retryable: true`.

      Link the `M3` row in `docs/spec/music/README.md` to `127-music-audio-format`, as M1/M2 are.
      The sketch `docs/spec/music/M3-audio-format.md` is kept (the music sketches are the reference
      the tests are written against).

      *Done when:*
      - `grep -n "127" docs/spec/graphql-contract.md` finds the section;
      - the README row links the spec and the sketch is still there.

### Group 1 — `api`: schema, contract and queue

- [x] **T002** `[api]` Migration, seed and catalog (`api/plan.md` steps 1–2):
      - add `conversion`, `convertedAt`, `convertStartedAt` and `convertOrphanCount` on
        `MusicTrackDownload`;
      - add the migration `<ts>_music_audio_conversion`;
      - add `music_format` (enum `flac`/`opus`/`mp3`) and `music_conversion_enabled` (boolean) to
        `settings.catalog.ts`;
      - add their default rows to `prisma/seeds/settings.ts`.

      *Done when:*
      - `git status services/api/prisma/` shows a modified `schema.prisma` and one new migration;
      - `bin/cli api npx prisma migrate status` reports up to date;
      - `bin/mysql -e "select \`key\`, value from settings where \`key\` like 'music_%'"` lists both
        keys with `opus` / `false`;
      - `updateSettings` with `music_format = "aac"` answers `error.setting.expected_enum` (AC-10).
- [x] **T003** `[api]` Queue (`api/plan.md` step 3):
      - in `src/queue/types.ts`, add `MUSIC_CONVERT_QUEUE`, `MUSIC_CONVERT_JOB`,
        `MusicConvertJob { trackDownloadId }`, `MUSIC_CONVERT_CANCEL_CHANNEL = 'music-convert:cancel'`
        and `MusicConvertCancelMessage`;
      - add a new `src/queue/music-convert-queue.service.ts` (`enqueue`/`withdraw`/`publishCancel`,
        job id `music-convert-<id>`), shaped like `music-queue.service.ts`, plus its `.spec.ts`;
      - register it in `queue.module.ts`.

      *Done when:* `bin/npm api run test -- music-convert-queue` passes, and the spec asserts the
      deterministic job id and that `withdraw` removes it. → T002
- [x] **T004** `[api]` Status (`api/plan.md` step 4):
      - in `src/pipeline-status/music-status.ts`, a `READY`/`SCANNED` row with
        `convertedAt === null` reads `ENCODING`;
      - `musicDownloadRowStatus` takes the row;
      - the album order becomes `DOWNLOADING > ENCODING > QUEUED > PAUSED`;
      - update every caller (`title-status.service.ts`, `music-download.projection.ts`, the
        `acquire()` selects in `music-acquisition.service.ts`) to select `convertedAt`.

      *Done when:*
      - `bin/cli api npx --no tsc --noEmit` is clean;
      - `music-status.spec.ts` covers `READY`/null → `ENCODING`, converted → `DOWNLOADED`, the album
        order with `ENCODING`, and a superseded unconverted file still counting as a file;
      - `bin/npm api run test -- music-status` passes. → T002
- [x] **T005** `[api]` Conversion reports and producer hook (`api/plan.md` steps 5, 6, 12):
      - **`src/music-acquisition/music-conversion.service.ts`:** `details`/`started`/`converted`/
        `failed` as the plan describes:
        - `details` has no `music_enabled` gate and answers `download_gone` unless the row is live,
          `READY` and unconverted;
        - `converted` writes the final facts plus `convertedAt` in one guarded write, *then*
          deletes the old input through `MusicFilesService`, then calls `dropSupersededFiles`;
        - `failed` keeps `relativePath`.
      - **GraphQL:** add `MusicConvertDetails` (entity) and the four `@AllowService()` operations in
        `music-service.resolver.ts`. Each refuses a user principal with
        `error.auth.unauthenticated`.
      - **Producer hook:** `MusicReportsService.downloaded()` enqueues the conversion and no
        longer calls `dropSupersededFiles`. That function moves to a spot both services share and
        is not copied.
      - **Error keys:** `MUSIC_CONVERT_FAILED`/`UNREADABLE`/`INTERRUPTED` with English messages.

      *Done when:*
      - the regenerated `schema.gql` diff matches the spec's SDL exactly, apart from
        `audioConversion`, which is T008;
      - `music-conversion.service.spec.ts` passes, covering:
        - reports are idempotent;
        - the input is deleted only after the final file is recorded;
        - correction followed by a failed conversion keeps the previous final file (AC-14);
        - `details` answers while `music_enabled` is off (REQ-13);
        - a user token is refused (AC-13). → T003, T004
- [x] **T006** `[api]` Retry and stop paths (`api/plan.md` steps 7–8):
      - **Retry:** on `convert_failed`/`convert_interrupted` with a file, Retry resets the row to
        `READY`/unconverted and enqueues a conversion, never a download. `convert_unreadable`
        keeps `126`'s re-download path.
      - **Stop paths:** add a `stopConversion(row)` helper (cancel when started, otherwise
        withdraw, then delete `<relativePath>.convert.part`) used by `discard()`, `setYoutube()`
        and `unwind()`. `unwind` also selects `READY`/unconverted rows. Stop/Play leave
        conversions alone.

      *Done when:* `music-acquisition.service.spec.ts` gains and passes cases for:
      - Retry on `convert_failed` enqueuing on the convert queue, not the music queue;
      - Discard, Delete and correction each cancelling or withdrawing a pending conversion and
        deleting its `.convert.part` (AC-7);
      - Stop not touching a `READY`/unconverted row. → T005
- [x] **T007** `[api]` Recovery and boot pass (`api/plan.md` steps 9–10):
      - **Worker boot:** `MusicConversionService.reconcileOrphans()`, called from
        `ProcessJobsService.reconcileOrphanedEncodes()`. It deletes the `.convert.part` and
        requeues once; the second orphan fails with `convert_interrupted`, retryable.
      - **`api` boot:** `onApplicationBootstrap` → `void backfill()` enqueues every live
        `READY`/unconverted/unstarted row.
      - **Docs:** a short `services/api/CLAUDE.md` section for the conversion lifecycle, in that
        file's style.

      *Done when:* the spec covers both cases below and `bin/npm api run test` passes as a whole.
      - first orphan → requeued with `convertOrphanCount = 1`; second → `ERROR`
        `convert_interrupted` (AC-8);
      - `backfill` enqueues a `126`-era `READY` row and skips a converted or started one (AC-11).

      → T005
- [x] **T008** `[api] [P]` `MusicTrack.audioConversion` (`api/plan.md` step 11):
      - expose `conversion` from `musicTrackFileFacts`;
      - resolve the field in `music-track.resolver.ts`;
      - return `null` unless the caller `isAdmin`, from a fresh read, as `subtitle-embed` does.

      *Done when:*
      - the `schema.gql` diff now matches the spec's SDL in full;
      - querying a converted track's `audioConversion` returns `CONVERTED`/`REMUXED`/`KEPT` with an
        admin session and `null` with a non-admin one. → T004

### Group 2 — consumers

Everything here consumes Group 1's contract. The worker's pure units (T010) touch no contract and
can start at once.

- [x] **T009** `[worker]` Queue copy and cancellation (`worker/plan.md` step 1 and § Existing code
      to reuse):
      - copy T003's constants and shapes into `src/queue/types.ts`, names byte for byte;
      - generalize `src/encode/cancellation.ts` into `createCancellationRegistry()`, keeping the
        existing three exports working for `encode.job.ts`.

      *Done when:*
      - `bin/cli worker npx --no tsc --noEmit` is clean;
      - `cancellation.spec.ts` shows the encode and music registries do not see each other's ids;
      - `bin/npm worker run test` passes. → T003
- [x] **T010** `[worker] [P]` Pure decision and arguments (`worker/plan.md` steps 2–3):
      - `src/music/decide-conversion.ts` + `.spec.ts`, table-driven over every source rank,
        target and conversion on/off (spec NFR-6);
      - `src/music/convert-args.ts` + `.spec.ts`, the whole argv per target: Opus 192k VBR 48 kHz,
        MP3 `-q:a 0`, FLAC level 8, remux `-c:a copy`, always `-f`, `-map_metadata -1` and
        `-threads 1`.

      *Done when:* `bin/npm worker run test -- src/music` passes. The table proves the following
      (AC-15):
      - Opus never becomes FLAC (AC-3);
      - AAC with target `opus` is `CONVERTED` (AC-4);
      - `.webm` Opus with conversion off is `REMUXED` to `.opus` (AC-1);
      - `.m4a` AAC with conversion off is `KEPT`;
      - an unknown codec is `KEPT`.
- [x] **T011** `[worker]` Job and wiring (`worker/plan.md` steps 4–6):
      - **Reports:** `src/api/music-convert-reports.ts`.
      - **Job:** `src/jobs/music-convert.job.ts` + `.spec.ts`. It never deletes the input, writes
        to `<input>.convert.part`, renames, probes the final file and reports. On cancel, failure
        or `download_gone` it cleans up what it wrote.
      - **`index.ts`:** a `music-convert` `Worker` with concurrency 1, constructed after
        `encodeWorkerStarted`, plus the `music-convert:cancel` subscriber.
      - **Docs:** a `services/worker/CLAUDE.md` queue row and section.

      *Done when:*
      - `bin/npm worker run test` passes, the job spec covering every cleanup path;
      - `bin/cli worker npx --no tsc --noEmit` is clean;
      - `bin/cli worker sh -c "ffmpeg -hide_banner -encoders | grep -E 'libmp3lame|libopus|flac'"`
        lists all three;
      - the worker log on boot shows the `music-convert` worker started. → T005, T009, T010
- [x] **T012** `[web] [P]` Settings → Música (`web/plan.md` steps 1–4):
      - a `MusicFormatPanel` (FLAC/Opus/MP3 select, conversion switch, and the MP3 hint while the
        select reads `mp3`), rendered inside the Settings form on the Música tab, with the cookies
        panel unchanged;
      - `music_conversion_enabled` added to `BOOLEAN_KEYS`, and `music_format` saved;
      - the `settings.music` strings in `en`/`es`.

      *Done when:*
      - `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` are clean;
      - in the browser, an admin switches the format to MP3 and the hint appears;
      - saving with conversion on, reloading, then saving with it off and reloading shows the value
        held each time;
      - `bin/mysql` shows both rows changed. → T002
- [x] **T013** `[web]` `ENCODING`, errors and `audioConversion` (`web/plan.md` steps 5–6):
      - `audioConversion` on the `MusicTrack` type and query, rendered in `TrackList`
        (Convertido / Reempaquetado / Original) when non-null;
      - `ENCODING` falls to the safe default in `TrackList`, `DownloadRow` and
        `MusicTrackDownloadRow`: no acquire, correct, Stop or progress bar;
      - the three `error.music.convert_*` strings in `en`/`es`, from the spec's error table;
      - a `services/web/CLAUDE.md` note.

      *Done when:*
      - typecheck and lint are clean;
      - with the worker stopped, a downloaded track shows "Comprimiendo" in `/downloads` and on the
        album page with no progress bar and no Stop;
      - an admin sees the conversion label once it finishes, and a non-admin does not. → T005, T008

### Group 3 — verification and docs

- [x] **T014** `[docs]` Root `CLAUDE.md`:
      - the "Transcode" row gains a `127` sentence: music tracks are converted downward-only in the
        downloads root by `worker`'s `music-convert` queue, and read `ENCODING` until final;
      - `127` added to that row's specs column;
      - the "Download"/"Detect completion" rows note that `DOWNLOADED` now means "final format" for
        music.

      *Done when:* `git diff CLAUDE.md` shows those rows only. → T011, T013
- [x] **T015** `[docs]` Live pass, following `plan.md` § Verification in its order. It covers AC-1
      to AC-14 and starts with AC-11 on a database that still holds `126` downloads. Record each
      result, with the command or the observed UI state, in `spec.md` beside the criterion. A
      criterion that cannot be reached is left unticked with its blocker named, never ticked on
      faith.

      *Done when:* every AC from AC-1 to AC-14 is ticked or carries a named blocker. → T007, T011,
      T012, T013
- [x] **T016** `[docs]` Close out:
      - tick AC-15 from T010/T011's test runs;
      - set `status: Implemented` on `spec.md`, `plan.md` and the three `<svc>/plan.md`, and `Done`
        here;
      - append a `docs/spec/history.md` entry measured with the commands at the top of that file;
      - run `/pending-acs`.

      *Done when:* `bin/pending-acs --check` exits 0, and `grep -rn "^status:"` over the feature
      directory shows `Implemented`/`Done` everywhere. → T014, T015

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
