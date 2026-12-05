---
title: Latin-tagged Spanish tracks and encoding without the original audio — worker slice
service: worker
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Latin-tagged Spanish tracks and encoding without the original audio — `worker` (`worker/plan.md`)

## Scope

The worker owns both behaviours that touch a file:

- Reading a `lat` + Latin American marker track as `spa`/`es-419`, for audio and subtitles (REQ-1 to
  REQ-4).
- Not failing on a missing original when `EncodeJobDetails.allowMissingOriginalAudio` is `true`
  (REQ-7).
- Failing with `error.encode.no_allowed_audio` when nothing allowed is present (REQ-8).

It does not store or compute the switch (that is `api`) and does not render the error (that is
`web`).

`src/ffmpeg/` and `services/worker/ffmpeg/` are the `ffmpeg` agent's territory
(`.claude/agents/ffmpeg.md`). The brief that implements those tasks must read that file first and
update its rule document (the audio rules, A4, and the regional-Spanish vocabulary) in the same
change. Writes are confined to `services/worker/`, `.claude/agents/ffmpeg.md` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/ffmpeg/variants.ts` | Modified | `las` in `LATIN_AMERICAN_MARKERS`; new pure `relabelLatinAsSpanish(metadata)` |
| `src/ffmpeg/params.ts` | Modified | `findAudioCandidates`/`selectAudioStreams`/`getAudioParams` take a required `allowMissingOriginal: boolean`; skip `no_original_audio` when true; throw `no_allowed_audio` on empty candidates when true |
| `src/ffmpeg/buildCommand.ts` | Modified | passes `details.allowMissingOriginalAudio` to `getAudioParams` |
| `src/encode/encode.ffmpeg.ts` | Modified | calls `relabelLatinAsSpanish` on the probe before `resolveAudioLanguages` |
| `src/encode/audio-language.ts` | Modified | skips the `original_audio_undetermined` throw when the flag is true |
| `src/encode/stream-end-trim.ts` | Modified | passes the flag to `selectAudioStreams` |
| `src/encode/types.ts` | Modified | `EncodeInput.allowMissingOriginalAudio: boolean` (required) |
| `src/jobs/encode.job.ts` | Modified | the query field, normalize (missing → `false` + log), add to the `[encode]` log line and to both `EncodeInput` literals |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `ERROR_ENCODE_NO_ALLOWED_AUDIO = 'error.encode.no_allowed_audio'`, English `The file has no audio track in the chosen languages ({languages})` |
| `src/ffmpeg/cases.spec.ts` | Modified | optional `allowMissingOriginalAudio` input field; applies `relabelLatinAsSpanish` before `buildFfmpegCommand` |
| `ffmpeg/7.json`… | New | corpus cases from the real release (see Tests) |
| `.claude/agents/ffmpeg.md` | Modified | rule text for the `lat` relabel, `las`, and the original-audio exception |

## Existing code to reuse

- `src/encode/audio-language.ts`'s `resolveAudioLanguages` (`122`) is the pattern for the relabel: a
  `structuredClone` of the metadata with `tags.language` rewritten, bound to `metadata` in the driver
  so no later reader sees the raw probe. Copy that, but pure and synchronous: no detection, no
  verdict store.
- `src/ffmpeg/variants.ts`'s `detectVariant`/`titleMarks`/`LATIN_AMERICAN_MARKERS` are the one
  definition of "the title says Latin America". The relabel calls `detectVariant(stream) ===
  'es-419'`, not a second word list.
- `src/ffmpeg/iso639.ts`'s `normalizeIso3` compares the tag (so `LAT` and ` lat ` count).
- `findAudioCandidates` stays the one definition of "an original-language track is present",
  shared by `selectAudioStreams` and `resolveAudioLanguages`.
- `src/i18n/keyed-error.ts` and `renderMessage` build the new throw exactly like
  `ERROR_ENCODE_NO_ORIGINAL_AUDIO`'s, with params flat strings.
- `encode.job.ts`'s `subtitleVariantDetection` normalization (missing → `false` plus a log) is the
  posture for the new field.

## Steps

1. `variants.ts`: add `las`, and write `relabelLatinAsSpanish(metadata)`:
   - It deep-copies the metadata.
   - For each stream with `codec_type` `audio` or `subtitle`, `normalizeIso3(language) === 'lat'` and
     `detectVariant(stream) === 'es-419'`, it sets `tags.language = 'spa'`.
   - It returns the copy, with the input untouched. A `lat` stream with no marker is left as is
     (REQ-3).
2. Error key and English message.
3. `params.ts`: leave `findAudioCandidates` unchanged (it answers a question, it decides nothing),
   and add a required `allowMissingOriginal` parameter to `selectAudioStreams` and `getAudioParams`.
   In `selectAudioStreams`:
   - `!hasOriginal && !allow` → today's throw;
   - `allow && candidates.length === 0` → `no_allowed_audio` with
     `{ languages: allowedLangs.join(', ') }`.
4. `buildCommand.ts`, `stream-end-trim.ts`, `audio-language.ts`: pass or honour the flag. In
   `audio-language.ts`, `!after.hasOriginal && undetermined.length > 0 && !allow` throws; with
   `allow` it returns the relabelled metadata and lets selection decide.
5. `types.ts` + `encode.job.ts`: the query field, normalization, log and both literals.
6. `encode.ffmpeg.ts`: `const relabelled = relabelLatinAsSpanish(probed)` before
   `resolveAudioLanguages(details, input, relabelled, signal)`. `onProbe` still gets the raw probe.
7. Corpus cases and `cases.spec.ts` (see Tests), then the rule text in `.claude/agents/ffmpeg.md`.

## Contract obligations

Consumes `EncodeJobDetails.allowMissingOriginalAudio: Boolean!` (`../spec.md`). Add it to the
details query's field list in `encode.job.ts`. A missing or non-boolean value is `false` plus one log
line.

Produces `error.encode.no_allowed_audio` with param `languages` (a comma-joined iso3 string) through
the existing `encodeFailed` path. `no_original_audio` and `original_audio_undetermined` keep their
keys and params byte-identical.

## Tests

- **Corpus (`services/worker/ffmpeg/`, Article IX).** Capture the real probe read-only:

  ```bash
  ffprobe -v error -print_format json -show_format -show_streams <the .mkv>
  ```

  The file is `/home/dientuki/Media/Downloads/perceptor/c333a20da545bd97/Pokemon The Movie 2000 -
  The Power of One [BDRemux.AU.1080p.Multi.v2020.07.by.LightEssence].mkv`. Keep the stream objects
  verbatim. Cases:
  - **AC-1:** original `eng`, audio `eng`+`spa`, tags `es-419` → keeps stream 10 as `language=spa`,
    title `Latino 2.0`, and drops stream 14.
  - **AC-4:** original `jpn`, flag absent → `throws: error.encode.no_original_audio`.
  - **AC-5:** original `jpn`, flag `true` → builds with the Spanish track, no throw.
  - **AC-6:** original `jpn`, flag `true`, allowed `kor` only → `throws: error.encode.no_allowed_audio`.
  - **AC-2:** stream 10's title edited to `DUB - 2ch` → no Spanish from stream 10. This one case
    alters a title by hand, and its `title` field says so.
  - **AC-3:** a subtitle `lat`/`LAS` stream (appended to a copy of the probe; say so in `title`) with
    `es-419` subtitle tags → kept, `language=spa`, `Latino`.

  Each must fail when its rule is removed: the relabel, `las`, the flag branch, the empty-candidates
  throw.
- `src/ffmpeg/variants.spec.ts`: the relabel leaves the input object unchanged, leaves `lat` without
  a marker as `lat`, and never touches a `spa` stream.
- `src/encode/encode.ffmpeg.spec.ts`: the metadata handed to `resolveAudioLanguages` and
  `buildFfmpegCommand` carries `spa` for a `lat`/`LAS` stream. An unwired relabel is otherwise
  silent: the corpus mirrors it in the harness, so it would stay green.
- `src/encode/audio-language.spec.ts`: with the flag, an undecided untagged track no longer throws
  `original_audio_undetermined`; without it, it still does.
- `src/jobs/encode.job.spec.ts`: a details payload missing the field reaches the driver as `false`.

## Done when

```bash
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/comments worker
```

The typecheck reports 0 errors and the tests are green, apart from the pre-existing failures already
recorded in `services/worker/CLAUDE.md`, which are unchanged. The new corpus cases pass.
