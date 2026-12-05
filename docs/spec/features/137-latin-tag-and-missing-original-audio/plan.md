---
title: Latin-tagged Spanish tracks and encoding without the original audio — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Latin-tagged Spanish tracks and encoding without the original audio (`plan.md`)

## Approach

The two halves are independent, and they meet only in the worker's audio selection.

**`lat` → `es-419` (worker only).** This is a pure relabel of the probe metadata, done once, at the
top of the encode driver. It is the same shape as `122`'s `resolveAudioLanguages`, which already
returns a deep copy with `tags.language` rewritten so that every later rule (`031`, `099`, `110`,
`102`, `buildFfmpegCommand`, the output `language=` tag) sees the track as if it had been tagged that
way. The new pure function lives in `src/ffmpeg/variants.ts`, beside `detectVariant` and the marker
lists:

- It rewrites `tags.language` from `lat` to `spa` on every audio and subtitle stream whose title
  `detectVariant` resolves to `es-419`.
- It changes nothing else. The title keeps its marker, so `031`'s `detectVariant` still reads
  `es-419` and `variantTitle` still writes `Latino` with no further change.

Adding `las` to `LATIN_AMERICAN_MARKERS` is the other half of REQ-1/REQ-2. Because the rewrite
happens before any reader, no rule in `params.ts` learns about `lat`. The alternative was an
`effectiveLanguage(stream)` helper called at each of the ~10 `normalizeIso3(s.tags?.language)` sites
across `params.ts`, `subtitle-prune.ts`, `audio-variant.ts` and `audio-language.ts`. It was rejected:
one forgotten site drops the track silently.

**Allow missing original (api → web, api → worker).**
- A per-owner column on `UserMovie`/`UserShow` is the exact twin of `039`'s `audioMandatory`: the
  same column shape, read field resolver, service read/write pair and resolver ownership split.
- `process-jobs/`'s `mergeMovieAllowedLanguages`/`mergeShowAllowedLanguages` already `findMany` the
  owner rows for the language merge. They OR the new column on that same read, with no extra query,
  onto `EncodeJobDetails.allowMissingOriginalAudio`.
- In the worker, the one definition of "original present" stays `findAudioCandidates`. Two throws
  stop being thrown when the flag is on: `selectAudioStreams`' `no_original_audio` and `122`'s
  `original_audio_undetermined`. A new `no_allowed_audio` throw covers an empty candidate set when
  the flag is on.
- In `web`, the checkbox joins the existing `TitleLanguagesForm` submit (its `Promise.all` already
  saves the languages plus `audioMandatory`). The hint is added where `DownloadErrorLine` renders
  `Download.lastError`.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the two mutations and the two new fields both consumers read. |
| 2a | `worker` | Reads `EncodeJobDetails.allowMissingOriginalAudio`. The `lat` half needs nothing from `api`. |
| 2b | `web` | Calls the mutations and reads `Movie`/`Show.allowMissingOriginalAudio`. |

2a and 2b run **in parallel** once step 1's schema is regenerated: the contract is frozen in
`spec.md` and the two consumers share nothing. The worker's `lat` half (REQ-1 to REQ-4) has no
dependency at all and may start before step 1. Its only `api` contact is the details field, and that
is the flag half.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`.

- **`allowMissingOriginalAudio` on `Movie`/`Show` is the caller's own value, not the effective
  one.** From inside `web` it looks as if it should say whether the encode will proceed. It must
  not: `audioMandatory` reads the caller's own value too, and the effective OR over owners exists
  only on `EncodeJobDetails`.
- **The mutation argument is named `allow`, not `mandatory`/`enabled`.** Do not rename it to match
  the twin.
- **`no_allowed_audio`'s param is `languages`, a comma-joined string of the allowed iso3 codes.** It
  is not an array: `KeyedError` params are flat strings, rendered by `web`'s `{languages}` placeholder.
- **No change to `no_original_audio` or `original_audio_undetermined`.** Their keys and params stay
  byte-identical. Only whether they are thrown changes.
- **`lat` is never sent across the boundary as `spa`.** `api` has no `lat` rule, and
  `allowedAudioLanguagesIso3` is not widened with `lat`. The relabel is the worker's alone.

## Migrations

1. `user_title_allow_missing_original_audio`: adds `allowMissingOriginalAudio BOOLEAN NOT NULL
   DEFAULT false` to `user_movies` and `user_shows`.
2. Backfill: none. The default `false` is the "behave as before" value (NFR-1). Verify with
   `bin/mysql -e 'select count(*) from user_movies where allowMissingOriginalAudio'`, which returns
   `0` after migrating.

Reversibility: dropping the two columns loses only the switches. A worker that already reads the
field then gets an error from `api` on the details query (an unknown field), so roll back `worker`
before `api`.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The relabel runs after a reader (e.g. called after `resolveAudioLanguages` instead of before) | `122` sees no original and runs whisper on nothing, or `110` pairs the wrong tracks. No error, the Latin track just disappears again. | It is called first in `encode.ffmpeg.ts`. `encode.ffmpeg.spec.ts` asserts the `metadata` reaching `buildFfmpegCommand` and `resolveAudioLanguages` carries `spa`. |
| The corpus harness does not mirror the driver | Every corpus case passes while the driver never relabels. | `cases.spec.ts` applies the same function before `buildFfmpegCommand`, the way it already mirrors `audioVariants`. The driver wiring is pinned separately (above). |
| `stream-end-trim.ts` calls `selectAudioStreams` without the flag | With the flag on, `099` throws `no_original_audio` and fails silently (a `099` failure is silent by design), so the trim never runs on these files. No error anywhere. | The flag is a required parameter of `selectAudioStreams`, so a call site that forgets it fails to compile. |
| The worker's details query omits the field | It reads `undefined` → `false`: the switch does nothing, and the encode fails as before with a misleading `no_original_audio`. | `encode.job.ts` logs `allowMissingOriginalAudio missing or not a boolean` (the `subtitleVariantDetection` posture), and the `[encode] <id>:` line prints it. AC-5's live pass shows it. |
| `las` matches the article in a `spa` track title | The track is labelled `Latino` wrongly. | Accepted in NFR-4: `la` already has the same risk, and only a `lat` tag changes language. |
| `api` ORs over the wrong owner set | One owner's switch fails another owner's encode, or no owner's switch counts. | `process-jobs.service.spec.ts` covers one owner on, one off → `true`, and none on → `false`. Each case fails when the OR becomes AND or the column is dropped from the `select`. |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments
```

Manual pass, on the real release under
`/home/dientuki/Media/Downloads/perceptor/c333a20da545bd97` (read-only until it is attached as a
source):

1. Owner audio languages `es-419`, the film registered. Attach the release and let it encode → it
   fails with `no_original_audio (jpn)`, and `/downloads` shows the hint (AC-4).
2. Detail page → "Cambiar" → tick "Permitir sin audio original" → save, then reload → the box is
   still ticked (AC-9). Play on the failed row → the encode completes. `mkvinfo`/`ffprobe` on the
   library file shows one Spanish track, `language=spa`, title `Latino 2.0`, and no `SPA` track
   (AC-1, AC-5).
3. Second user owning the film opens "Cambiar" → their box is unticked (AC-9).
4. Set every owner's audio (global and per title) to Korean only, with the installation's
   `default_languages` not holding Spanish or any language the file carries. Play →
   `no_allowed_audio` naming the languages, and no library file is written (AC-6). The allowed list
   is the union of original, defaults and every owner, so one stray Spanish entry anywhere makes
   this pass by keeping Spanish.

AC-2, AC-3, AC-7 and AC-8 are covered by the corpus and unit cases named in the service plans.
