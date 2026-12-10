---
title: YouTube pacing, automatic block retry and age-only cookies — music slice
service: music
last_updated: 2026-12-09
status: Implemented
---

# PLAN: YouTube pacing, automatic block retry and age-only cookies — `music` (`music/plan.md`)

## Scope

`music` owns three things in this feature:

- the request gap, 5 s (spec REQ-7);
- when cookies are sent: never on a first attempt or a search, once on an age-restricted retry
  (REQ-1, REQ-2, NFR-2);
- naming the block variant: `error.music.youtube_blocked_with_cookies` only when the blocked
  request carried cookies (REQ-3).

It does **not** implement the automatic wait. After `musicServiceBlocked` it ends the job exactly as
today. `api` withdraws the other jobs and decides when anything runs again (`../api/plan.md`). No
sleep, retry loop or queue pause is added here.

Writes are confined to `services/music/`.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/pacing.ts` | Modified | `YOUTUBE_REQUEST_GAP_MS = 5_000` |
| `src/jobs/music-track.job.ts` | Modified | The yt-dlp step: anonymous run, then at most one cookie run on `age_restricted`; the block key depends on which attempt was blocked |
| `src/i18n/error-keys.ts` | Modified | `ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES = 'error.music.youtube_blocked_with_cookies'` |

## Existing code to reuse

- `download/cookies-file.ts`'s `withCookiesFile`: wraps **only** the retry. Its `finally` is the
  NFR-2 delete. Do not write a cookie file any other way.
- `download/classify-failure.ts`'s `classifyFailure`: unchanged. Its `age_restricted` and `blocked`
  kinds are the two branch points.
- `download/ytdlp-args.ts`'s `buildYtDlpArgs`: already omits `--cookies` for `cookiesPath: null`.
  The anonymous run passes `null` explicitly.
- `deps.pacer.run(...)`: both attempts go through it, so the retry is paced like any request
  (REQ-7) and `126` NFR-1's single-request rule holds.
- `reportFailure(id, failure, deps)`: still the single reporting exit. The `_with_cookies` variant
  is chosen by building the `ClassifiedFailure` with that key before calling it, not by a second
  reporting path.

## Steps

1. **`pacing.ts`.** Set `YOUTUBE_REQUEST_GAP_MS = 5_000`. Keep the `// Spec 126, NFR-1` locator and
   add `Spec 149, REQ-7`.
2. **`music-track.job.ts`, the yt-dlp block (around the current `withCookiesFile` call).**
   1. Run `deps.pacer.run(() => deps.runYtDlp(buildYtDlpArgs({ …, cookiesPath: null }), …))`.
   2. If it exited non-zero, classify it. When the kind is `age_restricted` **and**
      `details.youtubeCookies?.trim()` is non-empty, log one line saying the anonymous attempt was
      age-restricted and that it is retrying with cookies. Then run the same call inside
      `withCookiesFile(details.youtubeCookies, …, deps.cookiesDir)`, and mark the outcome as
      `withCookies`.
   3. Classify the final outcome as today. If it is `blocked` and the run carried cookies, replace
      the error key with `ERROR_MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES`.
   4. A cancellation between attempts (`checkpoint()`) behaves exactly as today. Call it after the
      first attempt too, before the retry starts.
   5. Progress reporting covers whichever attempt is running. The scratch output directory is the
      same for both. A partial file from the failed first attempt is yt-dlp's `.part` and does not
      need a separate clean-up, but verify that `isDownloadedFileInPlace` still looks only at the
      final file.
3. **Search** (`classifySearchFailure`, the youtubei.js path) is untouched. It never had cookies,
   and its `blocked` stays plain `youtube_blocked`.
4. Run `bin/comments music` and a typecheck.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta (read-only):

- `musicServiceBlocked(id, errorKey)` with `error.music.youtube_blocked` for an anonymous request,
  and `error.music.youtube_blocked_with_cookies` for the cookie retry. Handle the answers as today:
  `true` → `'blocked'`; `error.music.download_gone` → abandon and clean up.
- `musicTrackDownloadFailed(id, 'error.music.age_restricted', true)` for a final age failure,
  whether or not cookies were tried. **Never** send `age_restricted_with_cookies`; `api` rewrites it.
- `musicTrackDownloadDetails.youtubeCookies` arrives on every job and may be `null` or blank. Treat
  blank as absent, as `withCookiesFile` already does.

## Tests

Owed under Article IX, because a wrong branch here is silent (the download still succeeds, just as
the account):

- `src/jobs/music-track.job.spec.ts` (extend; the existing deps fakes already capture yt-dlp
  arguments):
  - with cookies stored and a successful first run, no invocation carries `--cookies` and no file
    appears in `cookiesDir` (AC-1). Fault-inject: wrapping the first attempt in `withCookiesFile`
    again must fail this case;
  - first run age-restricted with cookies stored → exactly two invocations, the second with
    `--cookies`; the track is reported downloaded and the cookie file is gone afterwards (AC-2);
  - first run age-restricted with no cookies → one invocation, `musicTrackDownloadFailed` with
    `age_restricted` (AC-3);
  - both runs age-restricted → `age_restricted` reported after two invocations (AC-4);
  - first run blocked with cookies stored → one invocation, no retry,
    `musicServiceBlocked(id, 'error.music.youtube_blocked')` (AC-5);
  - first run age-restricted, retry blocked →
    `musicServiceBlocked(id, 'error.music.youtube_blocked_with_cookies')`;
  - a generic failure with cookies stored → no retry.
- `src/pacing.spec.ts`, if one exists: update the gap expectation. If none exists, the constant is
  not owed a test (a number).

## Done when

```bash
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/comments music
```
