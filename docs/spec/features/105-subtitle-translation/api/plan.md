---
title: Subtitle Translation and Adaptation — api slice
service: api
last_updated: 2026-12-23
status: Implemented
---

# PLAN: Subtitle Translation and Adaptation — `api` (`api/plan.md`)

Read first: `../spec.md` (frozen contract), `../plan.md`, `services/api/CLAUDE.md`,
`.claude/agents/api.md`.

## Scope

`api` owns everything that is not FFmpeg or a filesystem write into the library:

- the Ollama client and REQ-9's error mapping (`clients/llm/`);
- provider/model administration and the "Probar" test (`llm/`);
- the translation request, its state machine, taking the SRT apart, checking answers and building it again, the
  staging directory and the media-server notification (`subtitle-translation/`);
- the Prisma migration and every GraphQL type, query and mutation in the delta;
- embedding the result through `embedStaged`, and translating an uploaded file (REQ-19): the `124` edits in
  `subtitle-upload/` and the signal from `subtitle-embed/`;
- the two `108` edits: `libraryProbeCompleted.subtitleSources` and the widened backfill predicate.

It does **not** extract the track or remux the file (`worker`), render anything (`web`), or touch
the destinations root: `api` mounts it read-only and `services/api/src` has no removal under it
(Article XII Check).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + new migration `add_llm_providers_and_subtitle_translation` | Modified / New | `LlmProvider`, `LlmModel`, `SubtitleTranslation`, 3 enums, `fileSubtitleSources Json?` on `Movie` and `Episode` (spec § Data Model). |
| `src/clients/llm/errors.ts` | New | `LlmError`: one REQ-9 key + `retryable`. Never carries a body or a URL. |
| `src/clients/llm/post-json.ts` | New | `postJson(url, body, timeoutMs)` over `node:http`/`node:https` with one timer for the whole exchange → `{ status, body }`. Not `fetch` (NFR-4). |
| `src/clients/llm/ollama.client.ts` | New | `@Injectable() OllamaClient.chat({ baseUrl, model, system, texts, timeoutMs, retries })` → raw answer text and whether it was cut. Status → key mapping, retry with backoff. |
| `src/clients/llm/*.spec.ts` | New | See Tests. |
| `src/llm/llm.module.ts`, `llm.service.ts`, `llm.resolver.ts` | New | Admin CRUD + `llmProviders` + `useLlmModel` + `testLlmModel`. All admin-only. |
| `src/llm/entities/*.ts`, `src/llm/dto/*.ts` | New | `LlmProvider`, `LlmModel`, `LlmModelTestResult`, `LlmProviderInput`, `LlmModelInput`, `LlmProviderKind` enum (`registerEnumType`). |
| `src/llm/base-url.ts` | New | `normalizeBaseUrl(raw)`: http(s) only, trailing slashes trimmed, else null. |
| `src/subtitle-translation/subtitle-translation.module.ts` | New | Wires the service, driver, resolver, queue service, staging. |
| `src/subtitle-translation/subtitle-translation-request.service.ts` | New | REQ-6/7 validation, creates the row, calls `driver.dispatchNext()`. |
| `src/subtitle-translation/subtitle-translation.driver.ts` | New | State machine (below). `OnApplicationBootstrap` recovery. |
| `src/subtitle-translation/subtitle-translation.service.ts` | New | Reads (`latestForMovie/Episode`, `byId`), the worker-facing guarded transitions, `details()`, `sources()`. |
| `src/subtitle-translation/subtitle-translation.resolver.ts` | New | Queries, `requestSubtitleTranslation`, the three service-only mutations, `ResolveField`s on `Movie`/`Episode`. |
| `src/subtitle-translation/srt-cues.ts` | New | `parseSrt(text)` → `{ number, timing, lines }[]` and `serializeSrt(cues)`. Numbers and timing lines are kept as strings, verbatim. |
| `src/subtitle-translation/cue-texts.ts` | New | `toTexts(cues)` (apart), `toArrays(…)` (≤ 30, never cutting a dialogue) and `rebuild(cues, texts)` (together again): REQ-8's rules. |
| `src/subtitle-translation/shift-cues.ts` | New | `shiftCues(cues, offsetMs)`: REQ-19's offset; offset 0 returns the timings verbatim. |
| `src/subtitle-embed/embed-settled.ts` | New | `EmbedSettled`: a listener registry (`on(fn)`, `emit(embedId)`), so `subtitle-embed/` never imports `subtitle-translation/`. A listener that throws is logged and never fails the embed. |
| `src/subtitle-embed/subtitle-embed-sync.service.ts` | Modified | `emit` after each of its terminal writes. |
| `src/subtitle-upload/subtitle-upload.service.ts` (+ DTO, module, spec) | Modified | `translateToTag`: refusals, and the waiting translation created in the `stage` callback. |
| `src/subtitle-translation/line-break.ts` | New | `breakLine(text)`: REQ-8's two-line rule. |
| `src/subtitle-translation/translate-texts.ts` | New | `checkAnswer(raw, count)` and `translateArray(call, texts)` with the halving. Used by the driver and by "Probar". |
| `src/subtitle-translation/prompts.ts` | New | `ADAPT_ES_419_PROMPT` (spec Annex, verbatim), `ADAPT_PROMPT` and `TRANSLATE_PROMPT` placeholders, `promptFor(mode, sourceIso3, targetTag)`. |
| `src/subtitle-translation/constants.ts` | New | `MAX_TEXTS = 30`, `MAX_LINE_CHARS = 43`, `CONTEXT_TOKENS = 8192`, `CALL_TIMEOUT_MS` (15 min), `TEST_TIMEOUT_MS` (3 min), `CALL_RETRIES`, `RETRY_BACKOFF_MS`. |
| `src/subtitle-translation/staging.ts` | New | A thin wrapper over the shared `StagingDirectory` for `.perceptor/subtitle-translation/<id>/{upload,source,output}.srt` (`upload.srt` only for REQ-19). |
| `src/subtitle-translation/entities/*.ts` | New | `SubtitleTranslation`, `SubtitleTranslationSource`, `SubtitleTranslationDetails`, enums. |
| `src/queue/types.ts` | Modified | Add `SUBTITLE_TRANSLATION_QUEUE = 'subtitle-translation'` (worker-consumed) with job `stage-source`, payload `{ subtitleTranslationId }`. |
| `src/queue/subtitle-translation-queue.service.ts` | New | Producer to the worker queue (`attempts: 1`, `removeOnComplete/Fail`). |
| `src/subtitle-translation/subtitle-translation-run-queue.service.ts` | New | `api`-internal queue `subtitle-translation-run`, concurrency 1, job `translate` (103's `SubtitleSearchQueueService` is the template; neither produced nor consumed by the worker). |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` (+ `messages.en.spec.ts`) | Modified | Every `error.llm.*` and `error.subtitleTranslation.*` key of the spec, with params if any. |
| `src/media/media-capabilities.service.ts` (+ entity + spec) | Modified | `subtitleTranslationAvailable` (REQ-6): the model in use has an enabled provider. |
| `src/library-probe/library-probe.service.ts` (+ DTO/resolver + spec) | Modified | `subtitleSources` optional arg; store translatable ones; clear with the language lists; backfill predicate widened (below). |
| `src/media-server/media-server-reconcile.service.ts` | Modified | `CLEARED_TRACKS` gains `fileSubtitleSources: Prisma.DbNull`; every demotion already spreads it. |
| `src/process-jobs/process-jobs.service.ts` | Modified | `reconcileOrphanedEncodes` also fails `EXTRACTING` translations (`interrupted`) and deletes their staging. |
| `src/subtitle-embed/subtitle-embed.service.ts` | Modified | `resolveTarget` becomes public; `emit` after its terminal writes (`failed`, `completed`). No change to the embed itself. |
| `src/app.module.ts` | Modified | Import the two new modules. |
| `src/schema.gql` | Regenerated | Never hand-edited (Article IV). |

## Existing code to reuse

- `src/subtitle-search/subtitle-search.driver.ts`, `-queue.service.ts`, `-request.service.ts` — the shape
  (bootstrap recovery, internal queue with a registered handler, guarded create). Copy the **shape**,
  not the states.
- `StagingDirectory` (`media-roots/staging-directory.ts`) — `write`, `removeDir`, `sweep`. The worker
  writes `source.srt` itself, so also resolve the two paths with `MediaRootsService.resolveFromRoot`.
- `SubtitleEmbedService.resolveTarget` (ownership and the existing not-found keys) and
  `assertUsableMkv`; `hasPossession`; `LibraryLocationService.locate` (`107` REQ-4).
  **Not** `assertManualSearchPreflight`: it also runs `101`'s busy guard, which this spec does not
  take and whose key is not in the contract.
- `SubtitleEmbedService.embedStaged` with its `stage` callback, as `subtitle-upload.service.ts` calls it.
- `decodeSidecar` (`subtitle-embed/sidecar-text.ts`) — BOM handling when reading the staged SRT.
- `MediaCapabilitiesService.read()` — add the field there; `web` reads one capabilities object.
- The `Language` table is the one place a tag maps to an ISO 639-2 code (`tag` is unique).
- `AdminGuard` (`@UseGuards(AdminGuard)` per method, as `environment.resolver.ts`), `@AllowService()` +
  `principal.type !== 'service'` check, `@CurrentUser()` (as `subtitle-search.resolver.ts`).
- `i18nError.badRequest/notFound/conflict/serviceUnavailable` + `ERROR_KEYS`.
- `POSSESSION_WHERE` (`pipeline-status/pipeline-status`) in `LibraryProbeService.backfill`.
- `MediaRootsService.resolveFromRoot`, `isInsideRoot('downloads', …)`, `containerToHostPath`.

## Steps

### A. Schema and contract skeleton
1. `schema.prisma`: models/enums/columns per spec § Data Model. `SubtitleTranslation` stores
   `libraryPath` (container path), `uploadEmbedId`, `resultEmbedId` (both nullable, SetNull), `sourceOrdinal` (nullable), `sourceLanguageIso3`, `sourceTitle`, `targetTag`,
   `modelId` (SetNull), `modelDisplayName`, `mode`, `status`, `cuesDone`, `cuesTotal`, `errorKey`,
   `requestedById`, timestamps. Index `(status, createdAt)`.
   Run `bin/npm api run prisma:migrate` → `add_llm_providers_and_subtitle_translation`.
2. Entities/DTOs/enums and empty resolver skeletons so `schema.gql` regenerates and matches the
   delta **exactly** (Article VIII check). Diff the generated SDL against the spec before going on.

### B. Ollama client (`clients/llm/`)
3. `post-json.ts`: `http.request`/`https.request`, JSON in and out, one timer covering connect to last
   byte; on expiry destroy the request. No redirects are followed.
4. `OllamaClient.chat`: `POST <baseUrl>/api/chat` with `stream: false`, `think: false`, `format` = the JSON
   schema of `[{ n: integer, t: string }]`, `options: { temperature: 0, num_ctx: CONTEXT_TOKENS }`, the
   prompt as the system message and the numbered array, as JSON, as the user message. Map: 404 →
   `model_not_found` (no retry); any other non-2xx, network error, timeout or a body that is not
   Ollama's JSON → `provider_unavailable` (retry with backoff, `retries` from the caller).
   `done_reason: 'length'` is returned as "cut", which the caller treats as an invalid answer. Log the
   status code only, never the texts or the URL.

### C. Administration (`llm/`)
5. `llm.service.ts`: create/update/delete provider and model. Empty name → `provider_name_empty`, bad URL →
   `invalid_base_url`, repeated name → `provider_name_taken`, empty model → `model_empty`, repeated model
   under that provider → `model_taken`, unknown id → `provider_not_found` / `model_not_found`. Catch
   Prisma's `P2002` for the two repeated cases rather than checking first.
6. The model in use: `createLlmModel` sets `inUse` when no other model has it; `useLlmModel` clears every
   other and sets this one in a single Serializable transaction. Deleting it promotes nothing.
   `MediaCapabilitiesService.read()`: `subtitleTranslationAvailable` = a model with `inUse` under an enabled
   provider exists. It is the first
   field there not read from the settings map, so the service gains `PrismaService`; use one
   `findFirst`, since every page load calls it. Update the specs that construct the service by hand.
7. `testLlmModel`: two fixed English texts through `promptFor(TRANSLATE, …)`, `OllamaClient.chat` with
   `TEST_TIMEOUT_MS` and no retries, and `checkAnswer`, with **no** halving. Returns
   `{ ok, elapsedMs, errorKey }`; writes nothing.

### D. Translation lifecycle (`subtitle-translation/`)
8. The pure units, all tested:
    - `toTexts`: strip only known tags (`<b> <i> <u> <s> <font …>` and their closings, `{\…}` blocks), so a
      literal `<3` survives; collapse white space. A cue of two or more lines **all** starting with `-`,
      `–` or `—` gives one text per line. A cue with no text gives none.
    - `toArrays`: fill up to `MAX_TEXTS`; start a new array when a cue's texts do not fit whole. Keep which
      cues each array covers, for the progress count.
    - `checkAnswer`: JSON array, exactly `n` = 1…count in order, every `t` a non-empty string after trimming.
      Anything else, or a cut answer → invalid.
    - `translateArray`: on invalid, split in two and recurse, depth first, renumbering each half from 1; one
      text still invalid → `LlmError(invalid_response)`. Never repeat the same call.
    - `rebuild`: a cue whose texts are all equal to what was sent returns its source lines untouched. Else
      collapse white space in the answer; dialogue → one line per text; otherwise `breakLine` when the
      source had two or more lines or the text is over `MAX_LINE_CHARS`. Put back a leading `{\an…}` and
      an `<i>` that wrapped the whole cue.
    - `breakLine`: score each space by the difference between both halves, better after `.?!:…`, a little
      better after `,;`, worse after an article, preposition or other short function word, much worse when
      a half is over `MAX_LINE_CHARS`; lowest wins. One word → one line. Reference:
      the measured script's `split()` weights are −30 (sentence end), −10 (comma), +12 (function
      word), +60 (too long).
    - `promptFor`: `ADAPT` with target `es-419` → the Annex text byte for byte; the placeholders receive the
      source language and target tag and repeat the Annex's last paragraph (the array rules).
9. `request` (`requestSubtitleTranslation`), in this order, each with its spec'd key: capability
    (`unavailable`) → `resolveTarget` (ownership, existing not-found keys) → no possession →
    `no_library_path` → path: `filePath`, else `locate` (`unavailable` → `media_server_unavailable`,
    `outside_library` → the existing `subtitleEmbed` key, anything else → `no_library_path`) →
    `assertUsableMkv` (existing keys) → source among `fileSubtitleSources` (`source_not_found`; null
    language → `source_language_unknown`) → target in `Language` (`target_not_found`) → mode = source ISO 639-2 against `Language.iso3` → create the
    row in a Serializable transaction that refuses when one is non-terminal for the same film/episode
    (`busy`, also on Prisma's `P2034`; `createGuarded` in `103`'s request service is the idiom) →
    `driver.dispatchNext()`. `sourceId` is private to `api` (`track:<ordinal>`); re-resolve it against
    the stored sources, never trust its parts. `modelId` and `modelDisplayName` (`label ?? model`, kept
    for diagnosis, not in the contract) are the model in use read by the capability check.
10. `driver.dispatchNext()` (the "one at a time installation-wide" invariant, REQ-10): in one
    Serializable transaction, if any row is `EXTRACTING`/`TRANSLATING` do nothing; otherwise move the
    oldest `QUEUED` row to `EXTRACTING` and produce the worker `stage-source` job. A row with an
    `uploadEmbedId` (or a null `sourceOrdinal`) goes to `TRANSLATING` instead, through the same code as
    `sourceStaged` (step 11), since its `source.srt` is already there. `WAITING_EMBED` and `EMBEDDING` rows are
    neither active nor eligible. It runs `settleEmbeds()` (step 15b) first. Called after a
    request, after every terminal transition, and at boot.
11. Worker-facing transitions in `SubtitleTranslationService`, each a guarded `updateMany` on the
    expected status returning `boolean` (false → the worker abandons):
    - `sourceStaged(id)`: `EXTRACTING → TRANSLATING`; reads the staged file, `parseSrt`, stores
      `cuesTotal`; a staged file with zero cues → `FAILED source_unreadable`; produces the
      `translate` job on the internal queue.
    - `workerFailed(id, key)`: any non-terminal → `FAILED` with the worker's key (accept only keys
      from the worker set; anything else → `source_unreadable`), delete staging, `dispatchNext()`.
    Both safe to receive twice (038's posture): the second finds the status already moved and returns `true` without effect only for the exact terminal it caused, `false` otherwise.
12. `translate` handler (internal queue, concurrency 1): status must still be `TRANSLATING` (else
    return); read the staged source, take it apart, run the arrays one after another, and after each one
    `UPDATE cuesDone` (cues fully done so far, guarded on `TRANSLATING`); on a model error → `FAILED`
    with its key; before each array re-check that the row is still `TRANSLATING` and that its
    model still exists and its provider is still enabled (`model_unavailable`, REQ-3; losing the in-use
    mark does not stop it), and read the base URL again. A run can
    last hours: the BullMQ worker must keep renewing its lock (the wait is asynchronous, so the default
    renewal works; do not lengthen the lock), and `attempts: 1`. On success rebuild the cues, write `output.srt` to the
    staging directory, `TRANSLATING → EMBEDDING`, call `embedResult(id)` (step 15b) and `dispatchNext()`.
13. `details(id)` (worker-facing): container `filePath` = stored `libraryPath`-or-`filePath`,
    `sourceOrdinal`, `sourceLanguageIso3`, `stagedSourcePath`; unknown id → `error.subtitleTranslation.not_found`.
14. Reads: `latestForMovie/Episode` (`createdAt desc`), `byId` with the ownership check
    (null for a title the caller does not own), `Movie.latestSubtitleTranslation` /
    `Episode.latestSubtitleTranslation` resolve for any owner of the title (the series for an
    episode); `movieTranslationSources`/`episodeTranslationSources` return `null` for
    `fileSubtitleSources` null.
15. Recovery (NFR-2): `onApplicationBootstrap` — rows `TRANSLATING` → `FAILED interrupted` + staging
    deleted (the api-side step died with the process); `QUEUED` stay; `EXTRACTING` is left
    to the worker's boot signal. Then `staging.sweep(keep)` (anything not belonging to a non-terminal
    row), then `dispatchNext()`. `ProcessJobsService.reconcileOrphanedEncodes` fails
    `EXTRACTING` rows (`interrupted`), deletes their staging and calls `dispatchNext()` through a
    `reconcileOrphans()` on the new module, wrapped in its own try/catch like its siblings there.

15b. **Embeds: the result (REQ-13) and uploads (REQ-19).**
    - `embedResult(id)`, for an `EMBEDDING` row with no `resultEmbedId`: a `ProcessJob` of the title completed after
      the row's `createdAt` → `FAILED file_gone`. Else `embedStaged(ref, [track], libraryPath, [], stage)` with
      `languageIso3` and `variantTag` from the target, `fileName` `translation.srt`, no offset, not default, not forced,
      `provider: 'translation'`, `provenance` = the model string. `stage` writes `resultEmbedId` (guarded on
      `EMBEDDING` and null) and returns `output.srt`'s path. `error.subtitleEmbed.busy` → leave the row and try
      again every `EMBED_RETRY_MS` (1 min) until `EMBED_WAIT_MS` (30 min) from the end of the model calls, then
      `embed_busy`. Any other refusal → `embed_failed`. The retry is a timer over the rows in the database, so
      it survives a restart.
    - `SubtitleUploadService.upload`: after `124`'s input checks and before `decodeUpload`, when a row has
      `translateToTag`: `upload_too_many` → `upload_forced` → `unavailable` → `target_not_found` → `busy`.
      Rows without it change nothing.
    - Create the translation inside that upload's `stage` callback, after the staging `try` (its `busy` must not
      become `upload_staging_failed`): same guarded create as step 9, status `WAITING_EMBED`, `uploadEmbedId`,
      `libraryPath` = the path being embedded, source language = the row's `Language.iso3`, `sourceTitle` = the
      file name, `modelId` = the model in use; then write the normalized bytes as its `upload.srt`. Because
      `queueEmbed` deletes the embed on any later error and the key is SetNull, delete the translation and its
      staging in the same failure path.
    - `settleEmbeds()`, over every `WAITING_EMBED` row and every `EMBEDDING` row with a `resultEmbedId`:
      - waiting, embed `COMPLETED` → parse `upload.srt`, apply the track's stored `offsetMs` (matched by file
        name) with `shiftCues`, write `source.srt`, then guarded `WAITING_EMBED → QUEUED`; never rewrite
        `upload.srt`, so repeating it is safe. No cues → `source_unreadable`;
      - waiting, embed `FAILED` or gone → `FAILED upload_not_embedded`;
      - embedding, embed `COMPLETED` → `COMPLETED`; `FAILED` or gone → `FAILED embed_failed`;
      - staging deleted on every terminal outcome; any embed still running is left alone.
    - Register it on `EmbedSettled`; also call it at boot before the staging sweep and in `reconcileOrphans()`,
      because `reconcileOrphanedEncodes` fails embeds with its own `updateMany`. Follow with `dispatchNext()`.

### E. `108` edits
16. `libraryProbeCompleted`: new optional `subtitleSources: [LibrarySubtitleSourceInput!]` (DTO +
    resolver). When present: keep text codecs `subrip`/`srt`/`ass`/`ssa`/`webvtt`/`mov_text`, drop
    `forced`, store `{ ordinal, codec, languageIso3, title }[]` (`[]` when none) in the same guarded
    `updateMany` as the language lists (a stale report writes nothing). When absent: do not touch the
    column. A track whose `languageIso3` is null is stored (so REQ-7 can list it as unpickable).
17. `LibraryProbeService.backfill`: predicate `fileSubtitleSources: null, ...POSSESSION_WHERE`
    (was `tracksReadAt: null, …`). Add the column to `CLEARED_TRACKS`.
18. Update `library-probe.service.spec.ts` for the three behaviours above.

### F. Wiring and checks
19. `messages.en.ts` + its spec; `app.module.ts`; regenerate `schema.gql`; diff against the spec delta.
20. `bin/comments api`, typecheck, tests, `bin/audit api` (no new dependency expected — NFR-4).

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta, including: admin-only on `llmProviders` and every
`Llm*` mutation; owner-only `*TranslationSources`,
`requestSubtitleTranslation`, `Movie/Episode.latestSubtitleTranslation` and `subtitleTranslation(id)`
(null for a title the caller does not own); `@AllowService()` + `principal.type === 'service'` for
`subtitleTranslationDetails`, `subtitleTranslationSourceStaged`,
`subtitleTranslationWorkerFailed` and the changed `libraryProbeCompleted`. Thrown keys are exactly
the spec table's; outcome keys are only ever **stored** (`errorKey`), never thrown.
The base URL is only ever in the admin-only `LlmProvider`.

## Tests

Article IX applies where a bug is silent. Each file opens with the header paragraph naming the failure.

- `clients/llm/ollama.client.spec.ts` — against a real local `http` server: 404, 500, refused connection, a
  body that is not JSON, a cut answer, only `provider_unavailable` retries and the budget is bounded, the
  request carries `num_ctx`, `think: false`, `format` and temperature 0; and a server that delays its
  headers fails at **our** timeout, not before (use a short injected timeout and assert no global
  `fetch` is used).
- `llm/llm.service.spec.ts` — each `error.llm.*` key; the first model is put in use, `useLlmModel` leaves
  exactly one, deleting it leaves none.
- `subtitle-translation/srt-cues.spec.ts` — BOM, CRLF, multi-line cues, extra blank lines, a cue with no
  text, round trip.
- `subtitle-translation/cue-texts.spec.ts` — the core silent-failure suite: apart and together with an
  identity answer is byte-identical; dialogue, italics, `{\an8}`, a literal `<3`; no array over 30 nor
  cutting a dialogue; timings and numbers equal the source's when every text changed.
- `subtitle-translation/line-break.spec.ts` — sentence end, middle, no dangling article, one word.
- `subtitle-translation/translate-texts.spec.ts` — missing, extra, swapped, repeated and empty items; a cut
  answer; a bad 30 split until the good halves pass; one bad text → `invalid_response`; no call repeated.
- `subtitle-translation/prompts.spec.ts` — `ADAPT` + `es-419` picks the measured prompt and no other pair does.
- `subtitle-translation/subtitle-translation.service.spec.ts` — every worker transition returns
  `false` from the wrong status and never moves a terminal row; double delivery is safe; a second
  `sourceStaged` starts no second run.
- `subtitle-translation/subtitle-translation.driver.spec.ts` — `dispatchNext` never starts a second
  row while one is active; order is request order; `translate` aborts when the model is disabled
  mid-run; boot recovery fails `TRANSLATING` and keeps `QUEUED`; the staging sweep keeps only live rows.
- `subtitle-translation/subtitle-translation-request.service.spec.ts` — the validation order and each
  key; `busy` when one is in flight and the guarded create does not race; an embed in flight does not refuse it; mode derivation (`en→es`
  translate, `es-ES→es-419` adapt, same tag → adapt); a source with null language is refused.
- `subtitle-translation/shift-cues.spec.ts` — a wrong shift is a silent desync: positive, negative, past zero,
  over the hour, 0 is verbatim.
- `subtitle-translation/subtitle-translation.driver.spec.ts`, embeds — the result's track arguments (title
  `Latino`, not default, nothing replaced); busy retries, then `embed_busy`; a newer encode → `file_gone` and
  `embedStaged` never called; never embedded twice; a waiting row is queued on `COMPLETED` with the stored
  offset, settled twice shifts once, failed on `FAILED`, never sent to `stage-source`; neither state blocks
  another title.
- `subtitle-upload/subtitle-upload.service.spec.ts` (extend) — each new refusal creates no embed; without
  `translateToTag` no translation is created and a translation in flight does not refuse.
- `subtitle-embed/*.spec.ts` (extend) — every terminal write emits once; a throwing listener does not
  change the embed's result.
- `library-probe/library-probe.service.spec.ts` (extend) — the three `108` behaviours of steps 16–17,
  including "absent argument leaves the column alone" and "stale report writes nothing".
- `media/media-capabilities.service.spec.ts` (extend) — the new boolean.
- `i18n/messages.en.spec.ts` — every new key has a message.

Not owed: the entities/DTOs, the thin resolvers' pass-through bodies, the queue producer services
(no logic).

## Done when

```bash
bin/npm api run prisma:migrate
bin/cli api npx --no tsc --noEmit
bin/npm api run test
bin/comments api
bin/audit api
```

`tsc` and the test suite pass, `bin/comments api` and `bin/audit api` exit 0, and `git diff
services/api/src/schema.gql` matches `../spec.md` § GraphQL Contract Delta type-for-type.
