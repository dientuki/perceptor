---
title: Subtitle Translation and Adaptation — worker slice
service: worker
last_updated: 2026-12-23
status: Implemented
---

# PLAN: Subtitle Translation and Adaptation — `worker` (`worker/plan.md`)

Read first: `../spec.md` (frozen contract), `../plan.md`, `services/worker/CLAUDE.md`,
`.claude/agents/worker.md`.

## Scope

Two small things `api` cannot do:

1. **Report each embedded subtitle track** from the existing `library-probe` job (REQ-17).
2. **`stage-source`**: re-validate the requested track in the library file and extract it as UTF-8 SRT into
   the downloads root.

It does **not** talk to an LLM, take apart or rebuild cues, or delete staging files (`api` does, once the row
is terminal). It gains no new write to the library: the translation arrives as one more staged track in the
existing `subtitle-embed` job, which must not change.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | Add `SUBTITLE_TRANSLATION_QUEUE = 'subtitle-translation'`, `SUBTITLE_TRANSLATION_STAGE_JOB = 'stage-source'`, `SubtitleTranslationJob = { subtitleTranslationId: number }` — copied by hand from `api` (no codegen). |
| `src/index.ts` | Modified | One more `Worker` (concurrency 1) constructed **after** `encodeWorkerStarted`, dispatching on `job.name`; unknown names log and return, as the others do. Add it to the "listening on queue" log. |
| `src/jobs/subtitle-translation.job.ts` (+ spec) | New | `handleStageSource(job)`. |
| `src/api/subtitle-translation-reports.ts` | New | `subtitleTranslationDetails`, `subtitleTranslationSourceStaged`, `subtitleTranslationWorkerFailed` — same shape as `subtitle-probe-reports.ts`. |
| `src/subtitles/subtitle-sources.ts` (+ spec) | New | `embeddedSubtitleSources(streams)` → `{ ordinal, codec, languageIso3, title, forced }[]`; `resolveTextSource(streams, ordinal, expectedIso3)`. |
| `src/jobs/library-probe.job.ts` (+ spec) | Modified | Also send `subtitleSources`. |
| `src/api/library-probe-reports.ts` | Modified | `libraryProbeCompleted` takes and sends the optional `subtitleSources` argument. |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts`, `src/i18n/messages.en.spec.ts` | Modified | The two worker-emitted keys below. |

## Existing code to reuse

- `getMetadata(filePath)` (`ffmpeg/metadata.ts`) for the `ffprobe` read; `runFfmpegCapture(args, signal,
  { binary: 'ffmpeg' })` (`ffmpeg/capture.ts`) for the extraction — the same pair `subtitle-sync.job.ts`
  and `encode/subtitle-prune.ts` use. Extraction is `-map 0:s:<ordinal> -c:s srt -f srt <out>`.
- `normalizeIso3` (`ffmpeg/iso639.ts`) — compare the stream's language to the request's `sourceLanguageIso3`
  the way `embeddedLanguages` already normalizes it.
- `embeddedLanguages` (`subtitles/embedded-languages.ts`) and its codec set — `subtitle-sources.ts` must apply
  the same forced/und rules so the two lists never disagree.
- `deliverReport(label, fn)` (`api/deliver-report.ts`) — retries a lost report until `api` acknowledges it.
- `KeyedError` + `renderMessage` + the `keyed(key, params)` helper idiom in `subtitle-embed.job.ts`.
- `fixtures/` in `src/subtitles/` for ffprobe stream samples (extend, don't invent a new layout).

## Steps

1. `subtitle-sources.ts` + `library-probe.job.ts`: count **all** subtitle streams (text and image, forced or
   not) to get the subtitle-relative ordinal `N` that `-map 0:s:N` addresses; report each with `codec_name`,
   `normalizeIso3(tags.language)` (`null` when absent or `und`), `tags.title`, `disposition.forced === 1`.
   `api` filters to translatable text codecs; the worker reports all. The rest of the report is unchanged.
2. `stage-source`:
   - `subtitleTranslationDetails(id)`; a `KeyedError` from it (e.g. `not_found`) → log, report nothing, return
     (the `library-probe` posture).
   - `getMetadata(filePath)`; `resolveTextSource(streams, sourceOrdinal, sourceLanguageIso3)` must find a
     **text-codec, non-forced** subtitle stream at that ordinal whose normalized language equals the
     request's. Otherwise report `source_mismatch` and stop. A missing/unreadable file → `source_unreadable`.
   - `mkdir -p dirname(stagedSourcePath)`; run ffmpeg to the staged path (UTF-8 by construction —
     `-c:s srt`); a non-zero exit, or an empty output → `source_unreadable` (detail = stderr tail, bounded
     like `STDERR_TAIL_CHARS`).
   - `deliverReport('subtitleTranslationSourceStaged(id)', …)`; `false` means the row is no longer
     `EXTRACTING` → just return.
   - Any unexpected throw → `subtitleTranslationWorkerFailed(id, source_unreadable)`.
3. Register the worker in `index.ts`, mirroring the `library-probe` registration.
4. Error keys emitted by this slice, exactly as in the spec: `error.subtitleTranslation.source_mismatch` and
   `.source_unreadable`. Add each to `error-keys.ts`, `messages.en.ts` (English text, `{detail}` param where it
   carries one) and the `messages.en.spec.ts` params table.

## Contract obligations

Consumes (read-only): `subtitleTranslationDetails` (`filePath`, `sourceOrdinal`, `sourceLanguageIso3`,
`stagedSourcePath`), `subtitleTranslationSourceStaged`, `subtitleTranslationWorkerFailed`, and the extended
`libraryProbeCompleted(…, subtitleSources)` with `LibrarySubtitleSourceInput { ordinal, codec, languageIso3,
title, forced }`.

Every report is `deliverReport`-wrapped. A `false` answer means "not yours any more": abandon silently. The
worker must handle the error condition on `subtitleTranslationDetails` (`error.subtitleTranslation.not_found`,
a `KeyedError`): log and return, report nothing. It must never send an error key outside the two it owns.

## Tests

- `subtitles/subtitle-sources.spec.ts` — a wrong ordinal translates the wrong track silently: ordinal counts
  image tracks and forced tracks; mismatch on language, on codec (image), on forced; und/untagged becomes
  null.
- `jobs/subtitle-translation.job.spec.ts` — against a real `mkdtemp`: `source_mismatch` extracts nothing and
  leaves no staged file, an unreadable or missing file, an empty output, `false` from `api` is swallowed.
- `jobs/library-probe.job.spec.ts` (extend) — the report carries `subtitleSources`.
- `i18n/messages.en.spec.ts` — every new key renders.

Not owed: `api/subtitle-translation-reports.ts` (GraphQL plumbing identical to its siblings), the `index.ts`
registration.

## Done when

```bash
bin/cli worker npx --no tsc --noEmit
bin/npm worker run test
bin/comments worker
bin/audit worker
```

`tsc` and tests pass, `bin/comments worker` and `bin/audit worker` exit 0, and `git diff --stat` shows no change
to `jobs/subtitle-embed.job.ts` or `subtitles/sidecars.ts`.
