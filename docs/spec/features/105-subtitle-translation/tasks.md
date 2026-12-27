---
title: Subtitle Translation and Adaptation — Tasks
last_updated: 2026-12-23
status: In Progress
---

# TASKS: Subtitle Translation and Adaptation (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` | Which subagent owns the task. Exactly one per task: a task that needs two services is two tasks. |
| `[docs]` | Documentation, the contract doc, the constitution patch and the manual pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |
| `[x]` `[~]` | `[~]` = implemented, awaiting a manual run by the maintainer. |

**Measuring.** If `bin/cli`/`bin/npm` find no container, run each *Done when* command through the
throwaway container (`measuring-without-dev-stack`): `docker run --rm --user 1000:1000 --network
perceptor_perceptor-net -v "$PWD/services/<svc>":/app -w /app -e HOME=/tmp
node:24.18.0-alpine sh -c '<command>'` (`api` also needs `-e NODE_OPTIONS=--experimental-vm-modules`
and `DATABASE_URL`). Report which form was used. Never `git stash`/`checkout`/`reset` in the shared
tree: other agents write there in parallel.

**Briefs.** Each agent reads `spec.md` (frozen contract), `plan.md` and its own `<svc>/plan.md`
first; the step numbers below point into that `<svc>/plan.md`.

## Tasks

### Group 0 — before anything else

- [x] **T021** `[docs]` Constitution amendment (NFR-1), ratified by the user through `/constitution`: Article XII's
      first exception gains the fourth case, and its caller check names `subtitle-translation/` for
      `embedStaged`; bump the version by one MINOR (1.24.0 → 1.25.0 today) with a Changelog row, as `124` did.
      *Done when:* `docs/constitution.md` shows the bump, the fourth case and the new caller.
      *Result (2026-12-23):* approved by the user; constitution v1.25.0.

### Group 1 — `api`: schema, contract and lifecycle

- [x] **T001** `[api]` Schema, migration and keys (`api/plan.md` Step 1, Step 19's keys):
      `LlmProvider`, `LlmModel`, `SubtitleTranslation`, the three enums, `fileSubtitleSources Json?` on
      `Movie` and `Episode`, in migration `<ts>_add_llm_providers_and_subtitle_translation` (no data
      step); every `error.llm.*` and `error.subtitleTranslation.*` key of the spec in `error-keys.ts`
      and `messages.en.ts` (+ `messages.en.spec.ts`).
      *Done when:* `bin/cli api npx prisma migrate status` reports the migration applied, `git status
      services/api/prisma/` shows both `schema.prisma` and the new migration directory (Article III),
      and `bin/npm api test -- messages.en` passes. → T021
- [x] **T002** `[api]` Contract skeleton (`api/plan.md` Step 2): every entity, input, enum, query,
      mutation and field resolver of `spec.md` § GraphQL Contract Delta — including
      `MediaCapabilities.subtitleTranslationAvailable`, `subtitleTranslation(id)`,
      `Movie/Episode.latestSubtitleTranslation`, the service-only details/transitions and
      `libraryProbeCompleted`'s optional `subtitleSources` — wired with stub bodies, guards already in
      place (`AdminGuard` on admin ops, `@AllowService()` + service-principal check on worker ops).
      *Done when:* `bin/cli api npx --no -- tsc --noEmit` exits 0 and `git diff
      services/api/src/schema.gql` matches the spec delta type-for-type, field-for-field (recorded in the
      task report). → T001
- [x] **T003** `[api] [P]` Ollama client (`api/plan.md` Steps 3–4): `src/clients/llm/` — `errors.ts`,
      `post-json.ts`, `ollama.client.ts` and its spec against a real local server.
      *Done when:* `bin/npm api test -- clients/llm` passes, covering every REQ-9 cause, "only
      `provider_unavailable` retries", "a cut answer is reported as cut", "`num_ctx` is in the request" and
      "delayed headers fail at our timeout"; `grep -rn "fetch(" services/api/src/clients/llm` returns
      nothing. → T001
- [x] **T004** `[api] [P]` Apart, check and together (`api/plan.md` Step 8): `srt-cues.ts`,
      `cue-texts.ts`, `line-break.ts`, `translate-texts.ts`, `prompts.ts`, `constants.ts` and their specs.
      *Done when:* `bin/npm api test -- subtitle-translation/` passes, including "identity is
      byte-identical", missing/extra/swapped/empty items, halving down to `invalid_response` with no call
      repeated, dialogue, italics, `{\an8}` and a literal `<3`; and the task report shows an empty diff between
      the `es-419` prompt and the spec's Annex (the container cannot read `docs/`, so not a unit test). → T003
- [x] **T005** `[api] [P]` `108` edits (`api/plan.md` Steps 16–18): `libraryProbeCompleted` stores
      the translatable `subtitleSources` in the same guarded `updateMany`, leaves the column untouched
      when the argument is absent; `backfill` predicate becomes `fileSubtitleSources: null` +
      `POSSESSION_WHERE`; `CLEARED_TRACKS` includes `fileSubtitleSources`.
      *Done when:* `bin/npm api test -- library-probe` passes with new cases for "absent argument
      leaves the column", "stale report writes nothing" and "forced/image tracks are not stored", and
      `bin/npm api test -- media-server-reconcile` passes. → T002
- [x] **T006** `[api]` Administration (`api/plan.md` Steps 5–6): `src/llm/` — `base-url.ts`,
      `llm.service.ts`, resolver bodies for the admin CRUD and `useLlmModel`;
      `MediaCapabilitiesService.subtitleTranslationAvailable`; specs per `api/plan.md` § Tests.
      *Done when:* `bin/npm api test -- "(llm|media-capabilities)"` passes, including each `error.llm.*` key,
      "the first model is put in use", "`useLlmModel` leaves exactly one" and "available only while its provider
      is enabled". → T002
- [x] **T007** `[api]` `testLlmModel` (`api/plan.md` Step 7): two fixed texts, one call, the short
      timeout, no halving, storing nothing.
      *Done when:* a unit case with a stubbed client returns `{ ok: true, elapsedMs ≥ 0 }` on a valid
      answer, `{ ok: false, errorKey: 'error.subtitleTranslation.invalid_response' }` on a one-text answer
      after exactly one call, and the provider key on a provider error; nothing is written (asserted on
      the Prisma mock). → T004, T006
- [x] **T008** `[api]` Request, staging and queues (`api/plan.md` Step 9, staging, both queue
      services): `subtitle-translation-request.service.ts`, `staging.ts`,
      `src/queue/subtitle-translation-queue.service.ts` (+ `SUBTITLE_TRANSLATION_*` in `queue/types.ts`),
      `subtitle-translation-run-queue.service.ts`; reuse of `StagingDirectory`,
      `LibraryLocationService`, `assertUsableMkv` and `resolveTarget` (made public). Not
      `assertManualSearchPreflight`.
      *Done when:* `bin/npm api test -- subtitle-translation-request` passes covering each thrown key of
      the spec table in the plan's validation order, `busy` under the guarded create, mode derivation
      (`en→es` translate, `es-ES→es-419` adapt), a null-language source refused, an embed in flight not refusing it, and
      `bin/npm api test -- "(subtitle-search-request|subtitle-embed)"` still passes unmodified. → T005, T006
- [x] **T009** `[api]` Driver and transitions (`api/plan.md` Steps 10–15 and Step 15b's `embedResult`): `dispatchNext`,
      the two guarded worker transitions, the `translate` handler (progress, model-gone abort), `details`,
      reads and ownership, `embed-settled.ts` and its `emit` calls, `embedResult` with its retry,
      `settleEmbeds()`, boot recovery and `reconcileOrphanedEncodes`' arm.
      *Done when:* `bin/npm api test -- subtitle-translation` passes, including "never two active rows", "request
      order", "transition from the wrong status returns false and changes nothing", "double delivery is
      safe", "busy retries, then `embed_busy`", "a newer encode is `file_gone` and nothing is embedded", "never
      embedded twice", "boot fails `TRANSLATING`, keeps `QUEUED`", "worker boot fails `EXTRACTING`"; `bin/npm api
      test -- "(subtitle-embed|process-jobs)"` still passes. → T007, T008
- [x] **T026** `[api]` Translate an upload (`api/plan.md` Step 15b, REQ-19): `shift-cues.ts`, the `WAITING_EMBED` arm of
      `settleEmbeds()`, `translateToTag` in `subtitle-upload/`.
      *Done when:* `bin/npm api test -- "(subtitle-translation|subtitle-upload|subtitle-embed|process-jobs)"` passes,
      including "settled twice shifts once", "embed failed fails the translation", "each new refusal creates
      no embed" and "without `translateToTag` nothing changes". → T009
- [x] **T010** `[api]` Close the slice (`api/plan.md` Steps 19–20).
      *Done when:* `bin/cli api npx --no -- tsc --noEmit`, `bin/npm api run test`, `bin/comments api` and
      `bin/audit api` all exit 0, and the `schema.gql` diff still matches the spec delta. → T026

### Group 2 — consumers: `worker` and `web`

The worker tasks consume the contract produced in Group 1; the web tasks can start against T002's
schema and only need T009 for a live check.

- [x] **T013** `[worker] [P]` Per-track library read (`worker/plan.md` Step 1):
      `subtitles/subtitle-sources.ts` (+ spec), `library-probe.job.ts` sends `subtitleSources`,
      `api/library-probe-reports.ts` sends the optional argument.
      *Done when:* `bin/npm worker test -- "(subtitle-sources|library-probe)"` passes, with ordinals that
      count image and forced tracks and `und`/untagged → `null`. → T005
- [x] **T015** `[worker]` Staging job (`worker/plan.md` Steps 2–4): queue types, `index.ts` registration,
      `api/subtitle-translation-reports.ts`, `jobs/subtitle-translation.job.ts` (`stage-source`),
      `subtitles/subtitle-sources.ts`'s `resolveTextSource`, the two worker keys in `i18n/`, and its spec
      against a real `mkdtemp`.
      *Done when:* `bin/npm worker test -- subtitle-translation` passes, covering `source_mismatch` extracts
      nothing, an unreadable file is `source_unreadable`, `false` from `api` is swallowed; and
      `bin/npm worker test -- subtitle-embed` passes with no file of that job changed. → T009, T013
- [x] **T016** `[worker]` Close the slice.
      *Done when:* `bin/cli worker npx --no -- tsc --noEmit`, `bin/npm worker run test`, `bin/comments
      worker` and `bin/audit worker` all exit 0. → T015
- [x] **T017** `[web] [P]` Types, queries and actions (`web/plan.md` Steps 1–2): `types/media.ts`,
      `types/translation.ts`, `actions/translation.ts`, `latestSubtitleTranslation` and
      `subtitleTranslationAvailable` added to the existing film / series / capabilities queries.
      *Done when:* `bin/cli web npx --no -- tsc --noEmit` exits 0, and only the admin queries of
      `actions/translation.ts` select `baseUrl`. → T002
- [~] **T018** `[web]` Translation section in Settings → Subtítulos (`web/plan.md` Step 3, REQ-18):
      `TranslationPanel` with its title, description and disabled "Tipo de modelo" select, `LlmProviderForm`,
      `LlmModelRow`, rendered below `SubtitleProvidersPanel` in `SettingsForm`, `getLlmProviders()` in the
      settings page.
      *Done when:* typecheck and `bin/npm web run lint` exit 0; with T010 deployed, the section shows
      the select disabled on `PC local`, and an admin can create a provider, read the `localhost` / `OLLAMA_HOST` help,
      add a model, choose the one in use and see "Probar" return a result inline. → T017
- [~] **T019** `[web]` Button, modal and poll (`web/plan.md` Steps 4–5): `TranslateSubtitlesButton`,
      `TranslateSubtitlesModal`, `hooks/useTranslationPoll.ts`, placed in `Movie.tsx` beside
      `SearchSubtitlesButton` and in `SeasonAccordion.tsx`'s "Pistas" cell.
      *Done when:* typecheck and lint exit 0; with T010 deployed, `/movies/<id>` of a `COMPLETED` film shows
      the button only while translation is available, the modal shows no model or mode and lists sources / "not read yet" / greyed
      null-language tracks, and the browser network tab shows the poll
      starting on a non-terminal row and stopping on the terminal status and on navigation. → T017
- [~] **T027** `[web]` "Traducir a" in the upload dialog (`web/plan.md` Step 4b, REQ-19).
      *Done when:* typecheck and lint exit 0; with T010 deployed, each row shows the select on `No traducir`, it
      is disabled on a forced row, only one row can have a language, it is absent while translation is
      unavailable, and an upload with it shows the button waiting and ends with both tracks in the file. → T019
- [x] **T020** `[web]` Catalogs and close (`web/plan.md` Steps 6–7): every key in `messages/en.json`
      and `messages/es.json` (spec's Spanish text verbatim in `es`).
      *Done when:* both catalogs have identical key sets (a `jq` key diff prints nothing), every spec
      key exists under `errors.llm.*` / `errors.subtitleTranslation.*`, and `bin/cli web npx --no tsc
      --noEmit`, `bin/npm web run lint` and `bin/comments web` exit 0. → T018, T027
      *Result (2026-12-23):* catalogs match, typecheck and comments pass. `lint` already failed before this
      feature (136 errors) and reports the same counts after it; the changed files add no error.

### Group 2b — own rules (spec 0.10.0)

- [x] **T028** `[api]` Own rules and answer check (REQ-20, REQ-21): `llm/rule-lines.ts`,
      `llm/translation-rules.service.ts`, `translationRules` / `saveTranslationRules`, the rules block in
      `prompts.ts`, `isSuspicious` in `translate-texts.ts`. Stored as two hidden `settings` rows, no migration.
      *Done when:* typecheck, `bin/npm api run test` and `bin/comments api` exit 0. → T010
- [~] **T029** `[web]` `TranslationRulesForm` in the translation section, its actions and catalogs (REQ-20).
      *Done when:* typecheck, the catalog check and `bin/comments web` exit 0; with T028 deployed, AC-17 is seen. → T028

### Group 3 — verification and docs

- [x] **T022** `[docs]` `docs/spec/graphql-contract.md`: the 105 delta (types, queries, mutations,
      the worker queue and its payload, the `libraryProbeCompleted` change) and every new error key in
      the i18n vocabulary.
      *Done when:* every type and key in `spec.md` § GraphQL Contract Delta appears in the contract doc. → T010
- [x] **T023** `[docs]` `CLAUDE.md` files: root pipeline table (Notify media server, Transcode,
      Browse library rows gain the `105` sentence and spec ref); `services/api/CLAUDE.md` (`clients/llm/`,
      `llm/`, `subtitle-translation/`, the `library-probe/` change); `services/worker/CLAUDE.md` (the
      `subtitle-translation` queue row); `services/web/CLAUDE.md` (Settings section, button,
      the first poll in `web`).
      *Done when:* each of the four files mentions `105` where its module map or pipeline row changed. → T010, T016, T020
- [ ] **T024** `[docs]` Manual pass (`plan.md` § Verification items 1–7) covering AC-1 … AC-12 and
      AC-14 … AC-17, and the provisional constants: run one feature film and one English → Spanish
      translation, record halvings, retries, timeouts and observed durations in a new
      `docs/spec/history.md` entry for `105` (REQ-8/REQ-9).
      *Done when:* each AC has an observed result written in this task, and `history.md` has the `105`
      entry with the measurements. → T010, T016, T020, T021
- [~] **T025** `[docs]` Walk the acceptance criteria in `spec.md` (AC-13 is ticked from T010/T016's
      test runs), tick each verified box, leave unverified ones with their blocker, set
      `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, and run `/pending-acs`.
      *Done when:* `bin/pending-acs --check` exits 0. → T022, T023, T024

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T018, T019, T027, T029 | `web` | Static checks pass; the live half of each *Done when* was not seen. The in-app browser is not signed in. | A signed-in session on the dev stack |
| T024 | `docs` | Not run. A translation rewrites a `.mkv` in the library the dev stack shares with production. | A signed-in session and a film chosen by the user |
