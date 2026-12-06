---
title: YouTube Music Matching False Negatives — music slice
service: music
last_updated: 2026-12-05
status: Implemented
---

# PLAN: YouTube Music Matching False Negatives — `music` (`music/plan.md`)

## Scope

`music` changes how candidates are scored (spec REQ-1 to REQ-4 and REQ-6), lets the recording
disambiguation it now receives allow version markers (REQ-5), and classifies yt-dlp's age-gate
failure as `error.music.age_restricted`, retryable (REQ-7). It also extends the measurement script
so the per-kind duration window can be swept like the existing one. It does **not** decide the
`_with_cookies` variant (`api`), store anything (`api`), write user-facing copy (`web`), or record
the new fixtures — that needs live YouTube searches and hand-marked answers, and is an
orchestrator task after this slice lands. The threshold (0.85) and the `VIDEO`/`UPLOAD` window
(`max(3 s, 2 %)`) do not move.

Writes are confined to `services/music/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/match/score.ts` | Modified | REQ-1 to REQ-6 |
| `src/match/candidate.ts` | Modified | `TrackQuery.recordingDisambiguation?: string \| null` |
| `src/api/music-reports.ts` | Modified | `MusicTrackDownloadDetails.recordingDisambiguation: string \| null`, requested in the query |
| `src/jobs/music-track.job.ts` | Modified | Passes the disambiguation into the `TrackQuery` |
| `src/download/classify-failure.ts` | Modified | New `age_restricted` kind |
| `src/i18n/error-keys.ts` | Modified | `ERROR_MUSIC_AGE_RESTRICTED` |
| `scripts/measure-matching.ts` | Modified | Sweeps the `SONG` window too |
| `CLAUDE.md` | Modified | "Matching and its measurement" and "The job" step 6 describe the new rules and key |

## Existing code to reuse

- `normalizeTitle` / `fold` / `words` in `score.ts` — the one normalization both sides already go
  through. Part numbering and list markers are canonicalized there (after `fold`, before the
  bracket/dash split), so track and candidate are treated identically.
- `titleSimilarity` — already takes the max over candidate variants (full, segments, segments
  without the artist). Track-side variants (REQ-1 tails, REQ-3 article) extend the same max; do
  not add a second similarity function.
- `withoutArticle` — already strips a leading `the ` for artist comparison; extend it to `a`/`an`
  and use it for titles too rather than writing another.
- `dice` — the single token comparator; REQ-4 changes how two tokens count as shared, inside it.
- `MatchOptions` / `DEFAULT_MATCH_OPTIONS` / `durationToleranceMs` — the window is already an
  option so `measure-matching` can sweep it. Add `songToleranceMinMs` / `songToleranceRatio` (8000 /
  0.04) there; `durationToleranceMs` takes the candidate kind.
- `versionMismatch` — the allowed text is already track title + album title; the disambiguation's
  folded words join it.
- `classify-failure.ts`'s pattern lists and `ClassifiedFailure` — the new kind is one more list,
  tested before `UNAVAILABLE`. `reportFailure` in `music-track.job.ts` already sends any non-blocked
  kind through `reports.failed(id, errorKey, retryable)`; nothing else in the job changes.

## Steps

1. `candidate.ts`, `music-reports.ts` (type and query field), `music-track.job.ts` (copy
   `details.recordingDisambiguation` into the `TrackQuery`).
2. REQ-2 numbering, in `normalizeTitle`: `part`/`pt`/`pt.` + Roman I–X or Arabic → one canonical
   form; Roman list marker `I.`–`X.` at the start or after `:`, `/`, `(` dropped. A lone `I` that is
   not followed by `.` (the pronoun, "I Want You") must stay.
3. REQ-1 tails and REQ-3 articles as track-side variants in `titleSimilarity`; REQ-3 also on the
   candidate variants.
4. REQ-4 in `dice`: two tokens of length ≥ 5 at edit distance 1 count as shared; each right-hand
   token can be consumed once; exact matches are taken first.
5. REQ-6: kind-dependent window in `scoreCandidate`'s duration branch; the out-of-window slope uses
   the same kind's window.
6. REQ-5: `versionMismatch` allows markers present in the disambiguation.
7. REQ-7: `age_restricted` kind with `/sign in to confirm your age/i` and `/age[- ]restricted/i`,
   **removed** from `UNAVAILABLE`, `retryable: true`, key `error.music.age_restricted`.
8. `measure-matching.ts`: add a `SONG`-window sweep table (at least 3 s/2 %, 5 s/3 %, 8 s/4 %,
   10 s/5 %, 15 s/8 %) marking the current one; the fixture `track` may carry
   `recordingDisambiguation`, and the script passes it through untouched (it already passes the
   whole `track`).
9. `CLAUDE.md` update.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta:

- `musicTrackDownloadDetails(id)` returns `recordingDisambiguation: String` (nullable). `null` and
  `""` both mean "no disambiguation". The field must be requested explicitly; an `api` without it
  answers a GraphQL validation error, which today's `deliverReport` treats as a non-network error
  (job fails, not retried) — the images ship together under one `PERCEPTOR_TAG`.
- Sent: `musicTrackDownloadFailed(id, 'error.music.age_restricted', true)`. `music` never sends the
  `_with_cookies` variant. Every existing answer (`download_gone`, network retry) is handled as
  today.
- The `music` queue payload and `music:cancel` are unchanged.

## Tests

- `src/match/score.spec.ts` — owed (Article IX: a wrong pick downloads, files and reads done with
  no error anywhere). Unit cases taken from the production evidence in the spec:
  `Act I: Scene One: Regression` vs `Scene One: Regression` passes; `In the Presence of Enemies,
  Part I` vs `…, Pt. 1` passes and vs `…, Pt. 2` does not; `The Ytse Jam` vs `Ytse Jam` passes;
  `Throug My Words` vs `Through My Words` passes, and a 4-letter one-edit pair does not; the three
  tracks that regress under REQ-2 alone (`Act I: Scene Two: I. Overture 1928`, `… II. Strange Deja
  Vu`, `Act II: Scene Seven: II. One Last Time`) still pass; a `(Live at …)` candidate passes with a
  `live, …` disambiguation and fails without one; a `SONG` 5.5 s off a 207 s track passes and a
  `VIDEO` with the same offset does not. The existing fixture-driven assertions keep passing.
- `src/download/classify-failure.spec.ts` — owed: yt-dlp's real age-gate stderr (from the
  production log in the spec's evidence) classifies as `age_restricted`, retryable; "Video
  unavailable" and "Private video" still classify as `video_unavailable`, not retryable. Silent
  failure defended: the pattern left in both lists, so the first match keeps it unretryable.
- `src/jobs/music-track.job.spec.ts` — the `TrackQuery` handed to `search`/`score` carries the
  details' disambiguation.
- Not tested: `measure-matching.ts` (a report script; its output is read by a human and recorded).

## Done when

```bash
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/comments music
```

All pass; `measure-matching` over the existing six fixtures shows 100 % precision in both scenarios
with the new defaults and prints the new `SONG`-window table.
