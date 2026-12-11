---
title: YouTube Music Matching False Negatives — music slice
service: music
last_updated: 2026-12-11
status: Implemented
---

> Sections up to "Done when" are the 0.1.0 slice, and "Amendments 0.5.0" its 0.5.0 work, both
> implemented. The work to do now is "Amendments 0.6.0" at the end.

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
bin/cli music npx --no -- tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/comments music
```

All pass; `measure-matching` over the existing six fixtures shows 100 % precision in both scenarios
with the new defaults and prints the new `SONG`-window table.

## Amendments 0.5.0

### Scope

This slice implements spec REQ-10, REQ-10a, REQ-11, REQ-13 and, once the orchestrator's diagnosis
names it, REQ-12. It does not:

- record fixtures (REQ-14) or run the production check (NFR-6); both are orchestrator steps;
- touch the contract, the queue payload, `api` or `web`;
- move the threshold or any duration window.

Writes are confined to `services/music/` and this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/match/score.ts` | Modified | REQ-10 featured artist, REQ-10a markers, REQ-13 transposition |
| `src/match/search.ts` | Modified | REQ-11 album-qualified search; REQ-12 fix (step 5) |
| `src/match/score.spec.ts` | Modified | Unit cases below |
| `src/match/search.spec.ts` | Modified | REQ-11 cases below |
| `CLAUDE.md` | Modified | "Matching and its measurement" gains the 0.5.0 rules. "Tests" drops `search.ts` from "Not tested on purpose": `search.spec.ts` already exists |

### Existing code to reuse

- `FEAT_PREFIX` / `FEAT_CLAUSE` in `score.ts` already find the clauses `normalizeTitle` throws away.
  Read the names from them before they are dropped; do not write a second feat regex.
  `FEAT_PREFIX` also accepts Spanish `con`. Keep it: it is a superset of the spec's four words and
  the same regex the title side already uses.
- `artistSimilarity` / `channelSimilarity` compare the track artist against one name or a
  comma-separated list. REQ-10 compares against the whole clause and against each name split on
  `,`, `&` and ` and `, and takes the max with the channel score. Do not add a third similarity
  function.
- `VERSION_MARKERS` + `hasMarker` + `versionMismatch` already implement "refused unless the track,
  album or disambiguation names it". REQ-10a is six entries in the list: `radio mix`, `club mix`,
  `house mix`, `extended mix`, `dance mix`, `dub mix`. `mix`, `stereo` and `mono` stay noise words.
- `oneEditApart` is REQ-4's comparator. REQ-13 adds the equal-length case where the only
  difference is two adjacent letters swapped. Callers and the 5-letter rule are unchanged.
- `searchYoutubeMusic`'s song/video block (two `pacer.run` calls, `shelfItems`, `toCandidate`, the
  `artistChannels` rule for `VIDEO` vs `UPLOAD`, `seen` dedupe) is what REQ-11 runs a second time
  with another query. Extract it into one function both calls use, rather than copying it.
- The album fallback's `try`/`catch` (abort or `isBlockedRequestError` rethrown, anything else logged
  and the earlier candidates kept) is the error policy NFR-7 asks for. REQ-11 uses the same policy.
- `shortAlbumName`, `asciiPunctuation`, `normalizeTitle(...).full` are the album-name trimming,
  query cleaning and title normalization REQ-11 needs, including the "album equals track title"
  skip.

### Steps

1. **REQ-10a** in `score.ts`: the six markers. `Oh! Darling (2019 Mix)`, `(Stereo Mix)` and
   `(Radio Edit)` must keep passing.
2. **REQ-10** in `score.ts`: `artistScore = max(channel, clause names, artist-in-title 0.5)`. The
   clause is read from the raw candidate title: bracketed (`(feat. X)`, `[ft. X]`) or trailing
   (`… feat. X`).
3. **REQ-13** in `oneEditApart`.
4. **REQ-11** in `search.ts`. The order is first searches → album fallback → album-qualified
   searches:
   - it runs only when nothing passed after the album fallback;
   - the query is `asciiPunctuation(<artist> <track title> <shortAlbumName(album)>)`;
   - it is skipped when there is no album, or when the normalized album title equals the
     normalized track title;
   - only passing results are added, deduped by `videoId` against everything already found;
   - both requests go through `pacer.run`;
   - `artistChannels` takes the song results of both searches.
5. **REQ-12** (spec Amendments 0.5.0, "REQ-12 diagnosis"): `shortAlbumName` also strips a
   trailing year range, with whatever joins it to the title (`: 1980-2000`, ` 1980-2000`,
   ` (1980-2000)`, `1980–2000` with an en dash). A single year is kept, and a title that is only a
   year range is kept whole. Nothing else changes: `video` rows of an album page stay skipped and
   "Other versions" is not followed.
6. `CLAUDE.md`.

### Contract obligations

Unchanged from 0.1.0. `musicTrackMatched` receives the same candidate fields, and a REQ-11
candidate is indistinguishable from any other. `album` is never sent.

### Tests

- `src/match/score.spec.ts`: owed (Article IX: a wrong pick downloads and reads done with no error).
  - REQ-10: Aretha Franklin `It Isn't, It Wasn't, It Ain't Never Gonna Be (Album Edit) (feat.
    Whitney Houston)`, 290 000 ms, passes for a Whitney Houston track of 290 600 ms. The same
    title without the feat clause fails on artist. A trailing `feat.`, a `[ft. …]`, and `feat. A &
    Whitney Houston` pass too. `(With Lyrics)` from another channel still fails. A `(Live …)` or
    `(House Radio Mix)` result featuring the track artist is still refused.
  - REQ-10a: `(Hip Hop Radio Mix)` and `(House Radio Mix)` are refused for a track that does not
    name them; a track titled `… (Radio Mix)` accepts its own. `(2019 Mix)`, `(Stereo Mix)` and
    `(Radio Edit)` still pass (AC-18).
  - REQ-13: `Bradinksy` = `Bradinsky`; a 4-letter swap does not match; a word two edits away does
    not match (AC-18).
  - The existing fixture-driven assertions keep passing.
- `src/match/search.spec.ts`: owed. A search change that drops or mis-adds candidates fails
  silently as a `no_match` or a wrong pick. Cases:
  - the album-qualified searches are not made when the first searches or the album fallback
    already matched;
  - they are skipped when the album title equals the track title, and when there is no album;
  - a passing result from them is added and a failing one is not;
  - each of their requests goes through the pacer;
  - a 429 or an abort in them reaches the caller (AC-17);
  - any other error keeps the earlier candidates.
- Not tested: `measure-matching.ts` and `record-matching.ts` are unchanged.

### Done when

```bash
bin/cli music npx --no -- tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/comments music
```

All pass. `measure-matching` over the 13 existing fixtures still shows 100 % precision in both
scenarios with no track lost (the 0.3.0 numbers or better). The three new fixtures are the
orchestrator's.

## Amendments 0.6.0

### Scope

This slice implements spec REQ-15, REQ-16 and REQ-17, and reads the new `trackArtistName` field.
It does not:

- record the Starship fixture (REQ-18) or run the production check (NFR-8); both are orchestrator
  steps;
- change the threshold, a duration window, `MAX_KEPT_CANDIDATES`, `musicTrackMatched` or the queue
  payload.

Writes are confined to `services/music/` and this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/match/candidate.ts` | Modified | `TrackQuery.trackArtistName?: string \| null` |
| `src/match/score.ts` | Modified | REQ-15 artist list, REQ-17 marker |
| `src/match/search.ts` | Modified | REQ-16 search order |
| `src/api/music-reports.ts` | Modified | `MusicTrackDownloadDetails.trackArtistName: string \| null`, requested in the query |
| `src/jobs/music-track.job.ts` | Modified | Passes it into the `TrackQuery` |
| `scripts/record-matching.ts` | Modified only if needed | Its `AlbumInput.tracks` is `TrackQuery[]`, so the field flows through. Check that the recorded fixture keeps it |
| `src/match/score.spec.ts`, `src/match/search.spec.ts` | Modified | Cases below |
| `CLAUDE.md` | Modified | "Matching and its measurement" gains the 0.6.0 rules and the search order |

### Existing code to reuse

- `normalizeArtist` and `channelSimilarity` decide whether two artists are the same. REQ-16's test
  for "the two artists differ" is `channelSimilarity(normalizeArtist(album), trackArtist) <
  MATCH_THRESHOLD`, so `The Black Eyed Peas` and `Black Eyed Peas` count as one artist. Export one
  helper from `score.ts` (for example `trackArtists(track): string[]`, returning one or two
  normalized names) and use it in both files. Do not write a second comparison.
- `scoreCandidate` already takes the max of the channel, the `feat.` names (REQ-10) and
  artist-in-title. REQ-15 takes that max over each name in the list. `titleSimilarity`'s
  `withoutArtist` filter drops a segment matching either name.
- `VERSION_MARKERS`, `hasMarker` and `versionMismatch` hold the marker rule. REQ-17 adds one
  canonical marker (`rerecorded`). `versionMismatch` rewrites `re record`, `re recorded`,
  `re recording`, `rerecord` and `rerecording` to it on both the observed and the allowed text,
  after `words()` and before the check. Whole words only.
- `searchSongsAndVideos`, `withFallback`, `searchQuery` and `asciiPunctuation` already exist.
  REQ-16 is a second `searchSongsAndVideos` call with another query, sharing `artistChannels`. It
  goes through `withFallback` like REQ-11, so a bot check or abort propagates and any other error
  keeps the first pair's candidates (NFR-9).
- `filedUnder`, `sameArtist` and `searchAlbumTracks` keep using `track.artistName`, the album
  artist. The spec requires this: the album is found under the album artist.

### Steps

1. `candidate.ts`: the optional field. `null`, `undefined` and `''` all mean "only `artistName`".
2. **REQ-15** in `score.ts`. For a compilation `artistName` already is the track artist and
   `trackArtistName` is `null`, so no special case is needed. Add a defensive test anyway.
3. **REQ-17** in `score.ts`. `Remastered` stays a noise word.
4. **REQ-16** in `search.ts`. The order becomes:
   1. songs and videos asked with the track artist, or with `artistName` when there is only one
      artist;
   2. only when the artists differ and nothing passed: songs and videos asked with `artistName`;
   3. the album fallback, unchanged;
   4. REQ-11, asked with the track artist.

   `searchQuery` takes the artist to ask with. Return as soon as something passes, as today.
5. `src/api/music-reports.ts` and `music-track.job.ts`: request the field and pass it through.
6. `CLAUDE.md`.

### Contract obligations

- `musicTrackDownloadDetails` now requests `trackArtistName`. Retype it by hand as
  `string | null`, per the spec's delta. It is nullable, so `music` must treat `''` like `null`.
- Nothing else in the contract moves. `musicTrackMatched` receives the same candidate fields.

### Tests

- `src/match/score.spec.ts`: owed (Article IX: a wrong pick downloads and reads done with no error).
  - REQ-15, from the recorded `ptor` data. For `Find Your Way Back` (255 s, album artist
    `Starship`, track artist `Jefferson Starship`), the Jefferson Starship `SONG` `Ax0lwua4bqw`
    (256 s) passes. With no `trackArtistName` it fails, as on 2026-12-11. A Starship `SONG` still
    passes for the same track. A candidate by a third artist fails (AC-23).
  - REQ-15 for a compilation: a candidate whose channel is `Various Artists` never passes.
  - REQ-17: `Sara (Re-Recorded)` and `Jane (Rerecorded)` are refused for tracks that do not name
    it. A track titled `… (Re-Recorded)` accepts `… (Rerecorded)`. `Remastered` still passes.
    `Record Collection` and `Recorder` are not markers (AC-22).
  - The existing fixture-driven assertions keep passing.
- `src/match/search.spec.ts`: owed. A wrong search order fails in silence as `no_match` or as extra
  YouTube requests. Use a stubbed search, as the existing cases do.
  - With differing artists, the first query names the track artist.
  - The `artistName` pair runs only when nothing passed, and only once.
  - With equal artists (`The Black Eyed Peas` against `Black Eyed Peas`), or no `trackArtistName`,
    the request count is the same as before (NFR-9).
  - The album lookup still queries with `artistName`.
  - A bot check in the second pair propagates. Any other error keeps the first pair's candidates.
- `src/jobs/music-track.job.spec.ts` (if it builds the `TrackQuery`): the field reaches the query.
  Otherwise not tested: it is a one-line pass-through, and the search tests cover its use.

### Done when

```bash
bin/cli music npx --no -- tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/comments music
```

All pass. `measure-matching` over the 16 existing fixtures shows 100 % precision in both scenarios,
and no track that matched in 0.5.0's measurement misses. Any loss caused by REQ-17 is reported,
not accepted by the agent. The Starship fixture is the orchestrator's.
