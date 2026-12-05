---
title: Latin-tagged Spanish tracks and encoding without the original audio — Tasks
last_updated: 2026-12-04
status: Done
---

# TASKS: Latin-tagged Spanish tracks and encoding without the original audio (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation only. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

`[worker]` tasks touching `services/worker/src/ffmpeg/` or `services/worker/ffmpeg/` follow
`.claude/agents/ffmpeg.md` (its rules and its corpus conventions); the brief must say to read it
first.

## Tasks

### Group 1 — contract and schema (`api`)

- [x] **T001** `[api]` Add `allowMissingOriginalAudio Boolean @default(false)` to `UserMovie` and
      `UserShow` in `prisma/schema.prisma` and create migration
      `user_title_allow_missing_original_audio`.
      *Done when:* `bin/cli api npx prisma migrate status` is up to date and
      `bin/mysql -e 'select count(*) from user_movies where allowMissingOriginalAudio'` prints `0`.
- [x] **T002** `[api]` Add `MoviesService`/`ShowsService` `findAllowMissingOriginalAudioFor`/
      `setAllowMissingOriginalAudioFor`, the `Movie`/`Show.allowMissingOriginalAudio` field resolvers
      and the `setMovieAllowMissingOriginalAudio`/`setShowAllowMissingOriginalAudio` mutations,
      copying the `audioMandatory` twins (film gate in the service, series gate in the resolver).
      Add resolver cases: an unowned film throws `error.movie.not_found`, an unowned series
      `error.show.not_available`, and `update` is never called (AC-8). → T001
      *Done when:* `bin/npm api test` is green, each new case fails when its ownership check is
      removed, and `src/schema.gql` shows the two fields and two mutations exactly as in `spec.md`.
- [x] **T003** `[api] [P]` In `process-jobs.service.ts`, select the column in
      `mergeMovieAllowedLanguages`/`mergeShowAllowedLanguages`, OR it over owners, and expose it as
      `EncodeJobDetails.allowMissingOriginalAudio` on both arms. Add `process-jobs.service.spec.ts`
      cases: one owner of two on → `true`, none → `false`, an episode via its series → `true`
      (AC-7's api half). → T001
      *Done when:* `bin/npm api test` is green, the cases fail when OR becomes AND or the column
      leaves the `select`, and `src/schema.gql` shows the `EncodeJobDetails` field.

### Group 2 — worker: `lat` read as Latin American Spanish (no `api` dependency)

- [x] **T004** `[worker] [P]` In `src/ffmpeg/variants.ts`, add `las` to `LATIN_AMERICAN_MARKERS` and
      add the pure `relabelLatinAsSpanish(metadata)`. It works on a deep copy and rewrites
      `tags.language` `lat` → `spa` on audio and subtitle streams whose title `detectVariant`
      resolves to `es-419`. Add `variants.spec.ts` cases: the input is unchanged, `lat` without a
      marker stays `lat`, and a `spa` stream is untouched.
      *Done when:* `bin/npm worker test` passes the new cases, and each fails when its rule is
      removed.
- [x] **T005** `[worker]` In `src/encode/encode.ffmpeg.ts`, apply `relabelLatinAsSpanish` to the
      probe before `resolveAudioLanguages` (`onProbe` keeps the raw probe). Add an
      `encode.ffmpeg.spec.ts` case asserting that the metadata reaching `resolveAudioLanguages` and
      `buildFfmpegCommand` carries `spa` for a `lat`/`LAS` stream. → T004
      *Done when:* the case passes and fails when the call is removed.
- [x] **T006** `[worker]` Make `src/ffmpeg/cases.spec.ts` apply `relabelLatinAsSpanish` before
      `buildFfmpegCommand`. Add corpus cases from the real release's probe (`ffprobe -v error
      -print_format json -show_format -show_streams`, read-only, path in `worker/plan.md`):
      - AC-1: original `eng`, `es-419` → stream 10 kept, `language=spa`, `Latino …` (the existing title rule gives `Latino Stereo (Opus)`); stream 14
        dropped.
      - AC-2: stream 10 retitled `DUB - 2ch`, edited by hand and said so in `title` → not kept.
      - AC-3: an appended `lat`/`LAS` subtitle with `es-419` subtitle tags → kept, `spa`, `Latino`.
      → T004
      *Done when:* `bin/npm worker test` runs the three cases green, and AC-1/AC-3 fail with `las`
      removed or the harness relabel removed.

### Group 3 — worker: allow a missing original (consumes `api`)

- [x] **T006b** `[worker]` REQ-4 for subtitles: `getSubtitleParams` (`src/ffmpeg/params.ts`) writes
      only a subtitle `title`, so a relabelled `lat` subtitle keeps `language=lat` in the output
      (found by T006). Write `-metadata:s:s:N language=<stream.tags.language>` beside the title,
      as audio already does, and re-freeze the corpus commands that gain the argument (`9.json`
      must show `language=spa`). → T006
      *Done when:* `bin/npm worker test` is green, `9.json` freezes `language=spa` on the `Latino`
      subtitle, and it fails with the new argument removed.

- [x] **T007** `[worker]` Add `ERROR_ENCODE_NO_ALLOWED_AUDIO` (`error.encode.no_allowed_audio`, param
      `languages`, a comma-joined iso3 string) to `src/i18n/error-keys.ts`/`messages.en.ts`. Give
      `selectAudioStreams`/`getAudioParams` a required `allowMissingOriginal`: skip
      `no_original_audio` when true, and throw `no_allowed_audio` when true and no candidate
      remains. Pass it from `buildCommand.ts` (`details.allowMissingOriginalAudio`) and from
      `stream-end-trim.ts`, and add `EncodeInput.allowMissingOriginalAudio: boolean` (required).
      `findAudioCandidates` stays unchanged. → T003
      *Done when:* `bin/cli worker npx --no tsc --noEmit` reports 0 errors and the existing tests
      are still green.
- [x] **T008** `[worker]` In `src/jobs/encode.job.ts`, add `allowMissingOriginalAudio` to the details
      query, normalize it (missing or non-boolean → `false` plus a log), print it on the `[encode]`
      line and set it on both `EncodeInput` literals. In `src/encode/audio-language.ts`, skip the
      `original_audio_undetermined` throw when the flag is true. Add cases:
      - `encode.job.spec.ts`: a missing field reaches the driver as `false`;
      - `audio-language.spec.ts`: an undecided untagged track throws without the flag and not with
        it.
      → T007
      *Done when:* `bin/npm worker test` is green and both cases fail when their branch is removed.
- [x] **T009** `[worker]` Add an optional `allowMissingOriginalAudio` input field to the corpus
      harness, and corpus cases from the real probe:
      - AC-4: original `jpn`, no flag → `throws: error.encode.no_original_audio`.
      - AC-5: original `jpn`, flag on, `es-419` → builds with the Spanish track.
      - AC-6: original `jpn`, flag on, allowed `kor` only → `throws: error.encode.no_allowed_audio`.
      → T006, T008
      *Done when:* `bin/npm worker test` runs them green; AC-5 fails with the flag branch removed and
      AC-6 fails with the empty-candidates throw removed.
- [x] **T010** `[worker]` Update `.claude/agents/ffmpeg.md`'s rule document: the `lat` relabel
      (REQ-2/REQ-3), `las` in the regional vocabulary, and the original-audio exception and
      `no_allowed_audio` in the audio rules. → T006, T009
      *Done when:* the file names all four rules and points at the corpus cases that prove them.

### Group 4 — web (consumes `api`)

- [x] **T011** `[web] [P]` Add `setMovieAllowMissingOriginalAudioAction`/
      `setShowAllowMissingOriginalAudioAction` to `src/actions/languages.ts` (copying the
      `audioMandatory` actions). Add `allowMissingOriginalAudio` to `src/types/media.ts` and to the
      film and series detail queries. Add the `en`/`es` catalog strings from `web/plan.md` (label,
      help, hint, `error.encode.no_allowed_audio`). → T002
      *Done when:* `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` are clean.
- [x] **T012** `[web]` Add the checkbox to `TitleLanguagesForm.tsx` as a fourth member of the submit
      `Promise.all`; a failed save shows the inline error and reverts. Wire it from `Movie.tsx` and
      `Show.tsx` (and `SeasonAccordion.tsx` if it forwards form props). → T011
      *Done when:* typecheck and lint are clean, and in the browser the box saves for a film and a
      series, survives a reload, and another owner sees their own value (AC-9).
- [x] **T013** `[web] [P]` In `DownloadErrorLine` (`src/components/downloads/DownloadRow.tsx`), show
      the hint under an `error.encode.no_original_audio` error. → T011
      *Done when:* typecheck and lint are clean, and a row carrying that key shows the hint on
      `/downloads` and on the detail panel (AC-4's web half).

### Group 5 — verification and docs

- [x] **T014** `[docs]` Update the docs:
      - the root `CLAUDE.md` Transcode row and the Browse library row, citing `137`;
      - `services/worker/CLAUDE.md`: the relabel beside `122`'s section and the flag in the audio
        rules;
      - `services/api/CLAUDE.md`: the `process-jobs/` merge and the `audioMandatory` twin;
      - `services/web/CLAUDE.md` if it lists the form's props;
      - `docs/spec/graphql-contract.md`: the two mutations, the fields and
        `error.encode.no_allowed_audio` in the worker key list.
      → T003, T010, T013
      *Done when:* `bin/comments` passes and each file names `137`.
- [x] **T015** `[docs]` Live pass on the real release per `plan.md` § Verification, steps 1–4
      (AC-1, AC-4, AC-5, AC-6, AC-9 live). → T005, T009, T012, T013
      *Done when:* the steps are recorded with their observed results in a `history.md` entry,
      including `ffprobe` of the library file showing `language=spa`, `Latino`, and no `jpn`/`SPA`
      track.
- [x] **T016** `[docs]` Walk the acceptance criteria in `spec.md`, tick each box, set
      `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, set this file to
      `Done`, and run `bin/pending-acs`. → T014, T015
      *Done when:* `bin/pending-acs --check` exits 0.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T015 (partial) | docs | AC-9's second owner: no other user owns the film in dev | A session as a second owner of the title |
