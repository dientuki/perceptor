---
title: YouTube Music Matching False Negatives — Tasks
last_updated: 2026-12-11
status: Done
---

# TASKS: YouTube Music Matching False Negatives (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[music]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, fixture recording, measurement and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]` or `[infra]` task: nothing in the encode pipeline or the stack's wiring
changes.

Cross-service rules the SDL does not state live in `plan.md` § Contract Freeze:

- `recordingDisambiguation` is the raw MusicBrainz string, `null` when absent, never `""`;
- `music` sends only `error.music.age_restricted`; the `_with_cookies` variant is `api`'s choice;
- `no_match` stays not retryable (NFR-4);
- the `music` queue payload does not change.

`services/api/src/music/rows.ts` carries an uncommitted user change (`GENRE_INCLUDE` selects
`votes`; `genreNames` sorts by votes). T003 edits `trackData` in the same file: build on that
change, never reset or revert it.

## Tasks

### Group 1 — schema and contract (`api`)

- [x] **T001** `[api]` Add `MusicTrack.recordingDisambiguation String? @db.VarChar(512)` and
      `MusicAlbum.disambiguationBackfilledAt DateTime?` to `prisma/schema.prisma`; generate the
      migration `music_track_disambiguation` with `bin/npm api run prisma:migrate`.
      *Done when:* `bin/cli api npx prisma migrate status` reports the schema up to date and
      `bin/mysql -e "show columns from music_tracks like 'recordingDisambiguation'"` shows a nullable
      `varchar(512)`.
- [x] **T002** `[api]` Carry the disambiguation from MusicBrainz: `MbTrack.recordingDisambiguation`
      in `src/clients/musicbrainz/types.ts`, mapped in `mapReleaseDetail` through the existing
      `text()` helper; extend `src/clients/musicbrainz/mappers.spec.ts` (present → string, `""` or
      absent → `null`). → T001
      *Done when:* `bin/npm api test -- mappers` passes with the new cases.
- [x] **T003** `[api]` Persist it on every track write: `trackData` in `src/music/rows.ts` writes
      `recordingDisambiguation` cut to 512; the album create in `music-registration.service.ts` and
      `switchEdition` in `music-library.service.ts` stamp `disambiguationBackfilledAt`. Test
      `trackData` (new `src/music/rows.spec.ts` or the nearest existing spec). → T002
      *Done when:* `bin/npm api test` passes, and registering a new album in the dev stack leaves
      `disambiguationBackfilledAt` set and live recordings' `recordingDisambiguation` filled.
- [x] **T004** `[api]` Add `src/music/music-disambiguation-backfill.service.ts`, shaped like
      `music-metadata-backfill.service.ts` (detached boot pass, one `release(editionMbid)` per album
      with `disambiguationBackfilledAt: null` and `tracksSyncedAt` set, per-track `updateMany` by
      disc/position, marker stamped only after a successful read, stop after consecutive failures);
      register it in `music.module.ts`; spec file covering fill, skip, failure leaves the album
      unstamped, consecutive-failure stop. → T003
      *Done when:* `bin/npm api test -- music-disambiguation-backfill` passes, and after
      `docker compose restart api` on a database with registered albums the log ends with
      `N of N album(s) filled` and `bin/mysql -e "select count(*) from music_albums where
      disambiguationBackfilledAt is null"` prints `0`.
- [x] **T005** `[api]` Serve the field: `recordingDisambiguation: String` (nullable, with the spec's
      description) on `MusicTrackDownloadDetails`; `MusicReportsService.details()` returns the
      track's column; extend `music-reports.service.spec.ts`. → T003
      *Done when:* the regenerated `src/schema.gql` shows the field on `MusicTrackDownloadDetails`
      and the spec asserts `details()` returns it.
- [x] **T006** `[api]` Age-restriction keys: `MUSIC_AGE_RESTRICTED` and
      `MUSIC_AGE_RESTRICTED_WITH_COOKIES` in `src/i18n/error-keys.ts` with English text in
      `messages.en.ts`; `MusicReportsService.failed()` computes the effective key first (age key +
      cookies configured → `_with_cookies`, mirroring `blocked()`), runs the idempotency check
      against that effective key, then writes it with `retryable` as sent. Spec cases: with and
      without cookies, and a repeated identical report acknowledged `true`, not `download_gone`.
      → T001
      *Done when:* `bin/cli api npx --no -- tsc --noEmit` and `bin/npm api test` pass, including
      `messages.en.spec.ts`.

### Group 2 — consumers

`music`'s scorer work (T007, T008) depends on nothing in Group 1 and may start at once. Everything
that reads the new field or sends the new key waits for the `api` task that produces it.

- [x] **T007** `[music] [P]` Title rules in `src/match/score.ts`: REQ-2 numbering in
      `normalizeTitle` (`Part`/`Pt`/`Pt.` + Roman I–X or Arabic canonical; list markers `I.`–`X.`
      at the start or after `:`, `/`, `(` dropped; a bare pronoun `I` kept), REQ-1 track-side tails
      after each `:`, REQ-3 leading `the`/`a`/`an` on both sides (extend `withoutArticle`), REQ-4
      one-edit tolerance for words of 5+ characters inside `dice`. Add the spec's unit cases to
      `score.spec.ts`, including the three tracks REQ-2 alone regresses.
      *Done when:* `bin/npm music test` passes and `bin/npm music run measure-matching` shows 100 %
      precision in both scenarios over the existing six fixtures.
- [x] **T008** `[music] [P]` REQ-6 per-kind duration window: `songToleranceMinMs`/`songToleranceRatio`
      (8000 / 0.04) in `MatchOptions`/`DEFAULT_MATCH_OPTIONS`, `durationToleranceMs` taking the
      candidate kind, slope relative to that kind's window; `scripts/measure-matching.ts` gains a
      `SONG`-window sweep table (3 s/2 %, 5 s/3 %, 8 s/4 %, 10 s/5 %, 15 s/8 %). Unit cases: a
      `SONG` 5.5 s off a 207 s track passes, a `VIDEO` with the same offset does not. → T007
      *Done when:* `bin/npm music test` passes and `measure-matching` prints the new table with
      8 s/4 % marked current and 100 % precision in both scenarios.
- [x] **T009** `[music]` REQ-5 wiring: `TrackQuery.recordingDisambiguation` in
      `src/match/candidate.ts`; `MusicTrackDownloadDetails` type and query field in
      `src/api/music-reports.ts`; `music-track.job.ts` copies it into the `TrackQuery`;
      `versionMismatch` treats the disambiguation's words as allowed. Tests: a `(Live at …)`
      candidate passes with a `live, …` disambiguation and fails without one (`score.spec.ts`); the
      job hands the disambiguation to scoring (`music-track.job.spec.ts`). → T005, T008
      *Done when:* `bin/cli music npx --no -- tsc --noEmit` and `bin/npm music test` pass.
- [x] **T010** `[music] [P]` REQ-7 in `src/download/classify-failure.ts`: new `age_restricted` kind
      (`/sign in to confirm your age/i`, `/age[- ]restricted/i`), checked before `UNAVAILABLE` and
      removed from it, `retryable: true`, key `ERROR_MUSIC_AGE_RESTRICTED` in
      `src/i18n/error-keys.ts`. `classify-failure.spec.ts`: yt-dlp's real age-gate stderr →
      `age_restricted`; "Video unavailable" and "Private video" still `video_unavailable`, not
      retryable. → T006
      *Done when:* `bin/npm music test` passes.
- [x] **T011** `[music]` Update `services/music/CLAUDE.md`: "Matching and its measurement" (the new
      title rules, the per-kind window, the disambiguation) and "The job" step 6 (the
      `age_restricted` failure). → T009, T010
      *Done when:* the file names the 8 s/4 % `SONG` window, the disambiguation field and the new
      key, and `bin/comments music` passes.
- [x] **T012** `[web] [P]` Add `errors.music.age_restricted` and
      `errors.music.age_restricted_with_cookies` to `messages/es.json` (the spec's exact strings) and
      `messages/en.json` (the plan's English). No component change. → T006
      *Done when:* `bin/cli web npx --no -- tsc --noEmit`, `bin/npm web run lint` and
      `bin/cli web node scripts/check-messages.mjs` pass.
      *Result:* typecheck 0 errors, parity OK (1330 keys); `bin/npm web run lint` fails with 133
      pre-existing errors, none in `messages/` (`biome check` on both catalogs is clean).

### Group 3 — corpus and measurement

- [x] **T013** `[docs]` Record REQ-8's fixtures. Build `albums.json` for Dream Theater *Metropolis
      Pt. 2: Scenes From a Memory*, *Systematic Chaos*, *A Change of Seasons*, *When Dream and Day
      Unite*, *The Astonishing* and Daft Punk *Discovery*: each track's MusicBrainz title, duration
      and `recordingDisambiguation` from the edition the production install uses. Run
      `bin/cli music npx --no tsx scripts/record-matching.ts <albums.json>` (live YouTube, dev stack
      up), then mark `acceptable` by hand for every track and a `note` per album (the production
      evidence: which rule each failure exercised). → T009
      *Done when:* six new files under `services/music/fixtures/matching/`, every track with
      `acceptable` filled or deliberately empty with a reason in `note`.
- [x] **T014** `[docs]` Measure: `bin/npm music run measure-matching` over the enlarged corpus;
      record both scenario tables and the `SONG`-window sweep in `spec.md` § Amendments as `0.2.0`.
      If any wrong pick appears, stop and narrow the rule that caused it (a new `[music]` task),
      never mark the pick acceptable (NFR-1). → T013, T008, T007
      *Done when:* the Amendments hold the output, precision is 100 % in both scenarios, and
      "as searched" recall is ≥ 98.5 % (AC-1).
- [x] **T015** `[docs]` NFR-2 production check (AC-11): export each automatically matched track's
      stored candidates from the production install (`ptor`, read-only `SELECT`), score them with
      the new `score.ts` through a throwaway container over `services/music`, and compare the
      chosen video with the stored one. → T009
      *Done when:* the Amendments record "N of N unchanged" (and the count of former `no_match` rows
      the new rules would resolve); any changed pick is listed and blocks the feature.

### Group 4 — verification and docs

- [x] **T016** `[docs]` Add a `## 139 — YouTube Music matching false negatives` section to
      `docs/spec/graphql-contract.md` after `138`: the new `MusicTrackDownloadDetails` field and its
      `null` semantics, the two stored keys with `retryable: true` and the `_with_cookies` rule.
      → T005, T006
      *Done when:* the section exists and matches `spec.md` § GraphQL Contract Delta.
- [x] **T017** `[docs]` Live pass on the dev stack for AC-2 to AC-10: acquire the six albums
      (AC-2, AC-3, AC-4, AC-6); a studio track with only `(Live …)` candidates stays `no_match`
      (AC-5, may be checked with a fixture-driven test if no live case is at hand); "Fuckboi" with no
      cookies, then with adult-account cookies (AC-7); a removed video stays `video_unavailable`
      (AC-8); a pre-upgrade `no_match` row is unchanged and a hand pick works (AC-9); `api` boots
      healthy with `musicbrainz.org` unreachable and fills the column on the next boot (AC-10).
      → T004, T011, T012, T014
      *Done when:* each AC has a recorded observation (query output, log line or `/downloads` state);
      an AC that cannot be exercised is left unticked with its blocker named.
- [x] **T018** `[docs]` Update `services/api/CLAUDE.md` (`music/`: the disambiguation column, the
      new backfill service beside `128`'s; `music-acquisition/`: `details()` field and the
      age-restriction key choice) and the root `CLAUDE.md` pipeline table ("Find release": the
      scorer's new rules, the per-kind window, the disambiguation; "Download": the age-restriction
      keys), adding `139` to both rows' spec lists. Append a `docs/spec/history.md` entry. → T017
      *Done when:* both files mention `139` where described and `bin/comments` passes.
- [x] **T019** `[docs]` Walk the acceptance criteria in `spec.md`, tick each verified box, run
      `bin/pending-acs`, and set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md`,
      `music/plan.md`, `web/plan.md` and `status: Done` here. → T015, T016, T017, T018
      *Done when:* every AC is ticked or names its blocker in `docs/spec/pending-acs.md`, and every
      file in the feature directory carries its final status.

## Amendments 0.5.0 tasks

Spec REQ-10 to REQ-14, NFR-6, NFR-7, AC-12 to AC-19; plans § "Amendments 0.5.0". `music` only:
no `[api]`, `[web]`, `[worker]` or `[infra]` task, and no contract change (`plan.md` § Amendments
0.5.0 › Contract Freeze). Every `[music]` task stays inside `services/music/`.

### Group 5 — scorer and search (`music`)

- [x] **T020** `[music] [P]` REQ-10a in `src/match/score.ts`: add `radio mix`, `club mix`, `house
      mix`, `extended mix`, `dance mix`, `dub mix` to `VERSION_MARKERS`; `mix`, `stereo`, `mono`
      stay noise words. Unit cases in `score.spec.ts` per `music/plan.md` § Amendments 0.5.0 › Tests.
      *Done when:* `bin/npm music test` passes with `(Hip Hop Radio Mix)`/`(House Radio Mix)` refused
      and `(2019 Mix)`, `(Stereo Mix)`, `(Radio Edit)` passing; `bin/npm music run measure-matching`
      still shows 100 % precision and no track lost against the 0.3.0 table.
- [x] **T021** `[music]` REQ-10 in `score.ts`: read the names in a `FEAT_PREFIX` bracket or a
      trailing `FEAT_CLAUSE` of the raw candidate title, split on `,`, `&`, ` and `, and take
      `artistScore = max(channel, clause, artist-in-title)` through the existing
      `artistSimilarity`/`channelSimilarity`. → T020
      *Done when:* `bin/npm music test` passes with the Aretha Franklin `(Album Edit) (feat. Whitney
      Houston)` case passing, the same title without the clause failing on artist, `(With Lyrics)`
      still failing, and a featured `(Live …)`/`(House Radio Mix)` still refused; `measure-matching`
      as in T020.
- [x] **T022** `[music]` REQ-13 in `oneEditApart`: an equal-length pair differing only by two
      adjacent letters swapped is one edit; the 5-letter rule is unchanged. → T021
      *Done when:* `bin/npm music test` passes with `Bradinksy` = `Bradinsky`, a 4-letter swap and a
      two-edit word not matching (AC-18).
- [x] **T023** `[music] [P]` REQ-11 in `src/match/search.ts`: extract the song/video search block
      into one function; after the album fallback, when nothing passed, run it once more with
      `<artist> <track title> <shortAlbumName(album)>`, skipped with no album or when the normalized
      album equals the normalized track title; add only passing results, deduped by `videoId`;
      `artistChannels` from both song searches; the fallback's error policy (abort and
      `isBlockedRequestError` rethrown, anything else keeps the earlier candidates). Cases in
      `search.spec.ts` per `music/plan.md`.
      *Done when:* `bin/npm music test` passes with the REQ-11 cases, including a 429 and an abort
      reaching the caller and another error keeping the earlier candidates (AC-17).
- [x] **T024** `[docs] [P]` REQ-12 diagnosis (dev stack up, live YouTube). For *I Will Always Love
      You: The Best Of Whitney Houston* and *The Very Best of UB40: 1980-2000*, trace the album
      fallback with a throwaway script kept out of the repository: the album search's raw results,
      then `plausibleRecord`, the item `author` against `sameArtist`, `readAlbum`'s header artist, and
      whether `I Learned From the Best (Radio Edit)` / `The Earth Dies Screaming (Edit)` /
      `Sing Our Own Song` are among the album's tracks.
      *Done when:* `spec.md` § Amendments 0.5.0 has a "REQ-12 diagnosis" paragraph naming the cause
      with the observed values, and `music/plan.md` § Amendments 0.5.0 step 5 names the change, or
      "no code change" with REQ-12 struck as YouTube Music not listing the albums.
- [x] **T025** `[music]` REQ-12 as written in `music/plan.md` step 5, with a `search.spec.ts` case
      built from the result shape T024 recorded. If step 5 says "no code change", close the task with
      that note and no diff. → T024, T023
      *Done when:* `bin/npm music test` passes with the new case; `bin/cli music npx --no tsx
      scripts/search-track.ts "Whitney Houston" "I Learned From the Best" "I Will Always Love You:
      The Best Of Whitney Houston" 237000` lists a candidate from that album (or T024 recorded that
      YouTube Music does not list it).
      *Note:* the album fallback cannot supply the track: on the album pages it is a `video` row (spec
      Amendments, REQ-12 diagnosis). AC-15 is checked in T030.
- [x] **T026** `[music]` Update `services/music/CLAUDE.md`: "Matching and its measurement" gains
      REQ-10, REQ-10a, REQ-11, REQ-12 (if any) and REQ-13; "Tests" drops `search.ts` from "Not
      tested on purpose". → T022, T025
      *Done when:* the section describes each rule as shipped and `bin/comments music` passes.

### Group 6 — corpus and measurement

- [x] **T027** `[docs]` REQ-14 fixtures. From `ptor` (read-only `SELECT` on `ptor-db-1`), build
      `albums.json` for Whitney Houston *I Will Always Love You: The Best Of Whitney Houston*,
      Vomitron *No NES for the Wicked (Reset)* and UB40 *The Very Best of UB40: 1980-2000*: each
      track's title, duration and `recordingDisambiguation`. Record with `bin/cli music npx --no tsx
      scripts/record-matching.ts <albums.json>` (dev stack, live YouTube) after T025. Mark
      `acceptable` by hand: the video `ptor` holds where it was chosen from YouTube, otherwise checked
      by hand; the six manual Vomitron tracks and `Sing Our Own Song` carry the user's pick, so they
      measure as known misses (REQ-14). `acceptable: []` only with a `note` that YouTube has no right
      video. → T025
      *Done when:* three new files under `services/music/fixtures/matching/`; every track has
      `acceptable` filled or an empty list with its `note`.
- [x] **T028** `[docs]` Measure (AC-12): `bin/npm music run measure-matching` over the 16 albums;
      record both scenario tables in `spec.md` § Amendments 0.5.0. A wrong pick stops the feature: a
      new `[music]` task narrows the rule (NFR-1), the pick is never marked acceptable. → T027, T022
      *Done when:* the Amendments hold the output, precision is 100 % in both scenarios, and no track
      that matched in 0.3.0 misses.
- [x] **T029** `[docs] [P]` NFR-6 production check (AC-19): export every automatically matched
      track's stored candidates from `ptor` (read-only), score them with the new `score.ts` in a
      throwaway Node container over `services/music`, compare with the stored choice. A changed pick
      is not decided here: list it and ask the user (regression or corrected pick), then record the
      answer. → T022
      *Done when:* the Amendments record "N of N unchanged", or each changed pick with the user's
      decision.

### Group 7 — verification and docs

- [x] **T030** `[docs]` Live check of AC-13 to AC-16 on the dev stack. Run `scripts/search-track.ts`
      with each track's `ptor` title, album and duration; it runs the same `searchYoutubeMusic` +
      `scoreCandidates` as the job's matching step. A real acquisition is not required: dev and
      `ptor` share `/mnt/perceptor`, and filing would write into the production library. Run one
      only if the dev library is pointed elsewhere. Tracks:
      - `It Isn't It Wasn't, It Ain't Never Gonna Be` (AC-13);
      - `Kalinka` and `The Soviet Mind Game` (AC-14);
      - `The Earth Dies Screaming` and `I Learned From the Best` (AC-15);
      - `Filtered Blow`, `Troika`, `Bradinksy`, `Korobeyniki` and `Sing Our Own Song` (AC-16).
      → T025
      *Done when:* each AC has the chosen id (or "none") recorded under a "Live pass (0.5.0)" heading
      here. An AC that YouTube Music cannot satisfy is struck in the Amendments with that output
      (AC-14, AC-15).
- [x] **T031** `[docs]` Root `CLAUDE.md` "Find release" row: one sentence on 0.5.0 (featured artist,
      named mixes as markers, album-qualified search, the REQ-12 outcome, transposition). Append a
      `docs/spec/history.md` entry. `docs/spec/graphql-contract.md` is unchanged (no delta). → T026,
      T028
      *Done when:* the row mentions 0.5.0 and `bin/comments` passes.
- [x] **T032** `[docs]` Walk AC-12 to AC-19 in `spec.md`, tick each verified box, run
      `bin/pending-acs`, set `status: Implemented` on `spec.md`, `plan.md` and `music/plan.md`
      (`api/plan.md` and `web/plan.md` stay `Implemented`), and `status: Done` here. → T028, T029,
      T030, T031
      *Done when:* every 0.5.0 AC is ticked or names its blocker in `docs/spec/pending-acs.md`, and
      every file carries its final status.

## Amendments 0.6.0 tasks

Spec REQ-15 to REQ-18, NFR-8, NFR-9, AC-20 to AC-25. Plans: `plan.md`, `api/plan.md` and
`music/plan.md`, each under "Amendments 0.6.0". `web` has no work.

### Group 8 — contract and scorer (`api`, `music`)

- [x] **T033** `[api] [P]` Add `trackArtistName: String` (nullable) to `MusicTrackDownloadDetails`.
      Fill it in `MusicReportsService.details()` per `api/plan.md` § Amendments 0.6.0 Steps:
      - use `matchingArtist`;
      - `null` for a compilation, for a case-insensitive equal name and for a MusicBrainz
        placeholder.

      Add the five `details` cases of that plan's Tests.
      *Done when* `bin/cli api npx --no -- tsc --noEmit` reports 0 errors and `bin/npm api test`
      and `bin/comments api` pass. Dropping the compilation branch fails a case.
- [x] **T034** `[music] [P]` REQ-15 and REQ-17 in `src/match/score.ts`, plus `TrackQuery.trackArtistName`
      in `candidate.ts`, per `music/plan.md` § Amendments 0.6.0 steps 1–3. Export the one
      artist-list helper that `search.ts` will use. Add the `score.spec.ts` cases of that plan
      (Starship recorded data, third artist, *Various Artists*, the re-recording spellings,
      `Record Collection`).
      *Done when* `bin/cli music npx --no -- tsc --noEmit` reports 0 errors and `bin/npm music test`
      passes. `bin/npm music run measure-matching` over the 16 fixtures shows 100 % precision in
      both scenarios. Any track lost against 0.5.0 is reported, not accepted.

### Group 9 — search and wiring (`music`)

- [x] **T035** `[music]` → T033, T034. REQ-16 in `src/match/search.ts`, plus the field in
      `src/api/music-reports.ts`'s query and type and in `music-track.job.ts`'s `TrackQuery`,
      per `music/plan.md` steps 4–5. Add the `search.spec.ts` cases of that plan:
      - query order;
      - one fallback pair;
      - unchanged request count when the artists are equal;
      - the album lookup still uses `artistName`;
      - a bot check propagates, any other error keeps the first pair's candidates.

      *Done when* the same three commands as T034 pass, plus `bin/comments music`.
- [x] **T036** `[music]` → T035. Update `services/music/CLAUDE.md` "Matching and its measurement":
      either artist, the search order, the re-recording marker, the new details field.
      *Done when* the section names all four and `bin/comments music` passes.

### Group 10 — corpus, production check, docs

- [x] **T037** `[docs]` → T035. REQ-18 fixture.
      1. From `ptor` (read-only `SELECT` on `ptor-db-1`), build an `albums.json` for Starship,
         *Greatest Hits (Ten Years and Change 1979-1991)*. Each track needs its title and duration,
         `artistName: Starship`, and the `trackArtistName` `api` would send.
      2. Record it with `scripts/record-matching.ts` in a throwaway Node container from
         `services/music`, without starting the dev stack.
      3. Mark `acceptable` by hand. `We Built This City` keeps its accepted video as a known miss.

      Run `measure-matching` over the 17 albums (AC-24).
      *Done when* `fixtures/matching/starship-greatest-hits-ten-years-and-change-1979-1991.json`
      exists, every track has a non-empty `acceptable` or a `note`, and the output is recorded in
      the spec's Amendments 0.6.0 with 100 % precision in both scenarios.
- [x] **T038** `[docs] [P]` → T035. NFR-8 production check (AC-25). Load a fresh `ptor` backup into
      a throwaway MariaDB container. Score every automatically matched track's stored candidates
      with the 0.5.0 and 0.6.0 scorers, giving each track the `trackArtistName` `api` would send.
      *Done when* the Amendments record the counts and list every changed pick. Any change not
      explained by REQ-17 goes to the user before T040, not decided here.
- [x] **T039** `[docs]` → T037, T038.
      - `docs/spec/graphql-contract.md`: the `trackArtistName` field in the `139` section.
      - Root `CLAUDE.md` "Find release" row: one sentence on 0.6.0, after the 0.5.0 one.
      - `docs/spec/history.md`: a new top entry.

      *Done when* all three are updated and `bin/comments` passes.
- [x] **T040** `[docs]` → T039. Walk AC-20 to AC-25.
      - AC-20 and AC-21 come from a live run of `searchYoutubeMusic` and `scoreCandidates` on the
        Starship tracks, in a throwaway container as on 2026-12-11.
      - A real acquisition needs the dev stack, so it runs only if the user allows it.

      Tick each verified box and run `bin/pending-acs`. Flip `status: Implemented` on `spec.md`,
      `plan.md`, `api/plan.md` and `music/plan.md`, and `status: Done` here.
      *Done when* `bin/pending-acs --check` reports the file up to date.

**Critical path:** T034 → T035 → T037 → T039 → T040 (T033 runs beside T034; T038 beside T037).

## Live pass (0.5.0)

Recorded in `spec.md` § Amendments 0.5.0 › Live pass: AC-13 holds, AC-14 struck, AC-15 and AC-16
open.

## Live pass (T017, 2026-12-05, dev stack)

- **AC-2, AC-3, AC-6:** Metropolis Pt. 2 and A Change of Seasons were acquired as albums. Six target tracks were acquired one by one: the Enemies parts, The Ytse Jam, The Gift of Music, Aerodynamic and Fuckboi. All 22 tracks read `COMPLETED`.
  - 15 of them matched the official `SONG` the fixtures name, for example `H2UHWFU5uFY` "Scene One: Regression", `TPOfOuMSNKg` "…Through My Words", `methQx40Vd8`/`KOqFAHwYETg` "…Pt. 1/2", `S9E0_LZoN1U` "Ytse Jam", `i9qZ4Tntg8I` (the suite), `kFEkQnzIUKQ` "The Gift of Music" and `52fNscjkST4` "Aerodynamic".
  - Five Metropolis tracks were adopted from the dev library and never searched: Overture 1928, Strange Deja Vu, The Dance of Eternity, One Last Time and The Spirit Carries On. The fixture covers them.
- **AC-4:**
  - After clearing album 427's column and marker, `docker compose restart api` logged `album 427 "A Change of Seasons" filled (5 track(s))`.
  - `Perfect Strangers` then read `live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK`.
  - The four covers matched the Ronnie Scott's `SONG` results `O8CFWQpJQpk`, `o0KD3jaBxAM`, `-585zzA5bMs` and `Oog4WsKPJ7I`.
- **AC-5:** Metropolis "Regression" and "Overture 1928" were scored with their studio `SONG` removed. They kept 2 and 5 `(Live …)` candidates, the first only 40 ms off, and gave no match.
- **AC-7, partly observed:**
  - With no cookies, "Fuckboi" stored `error.music.age_restricted`, retryable. `/downloads` showed the message and a Retry button, in `en` because the dev admin's locale is `en`; the `es` string sits in the catalog.
  - Retried with a dummy `cookies.txt`, it stored `error.music.age_restricted_with_cookies`, and the UI showed that message. The dummy cookies were cleared afterwards.
  - Still open: a download with an adult account's real cookies.
- **AC-8, not observed live:**
  - A made-up video id (`Zz9x8Qq7Wp0`) made yt-dlp print "This video is unavailable". That reads `error.music.download_failed`, retryable, because the classifier's `/video unavailable/` does not match the wording.
  - This is not a `139` change: the `UNAVAILABLE` list only lost its two age patterns.
  - A video that was really removed or made private prints "Video unavailable"/"Private video". `classify-failure.spec.ts` covers that case, but no such id was at hand.
- **AC-9:**
  - Download 145, "The Ecstasy of Gold", was already `error.music.no_match`, retryable 0, before the upgrade, and stayed unchanged.
  - Picking its first candidate `F1xl5UlrBLs` by hand downloaded it: the track read `DOWNLOADED` with `youtubeChosenByUser = 1`.
- **AC-10:**
  - With `musicbrainz.org` pointed at `127.0.0.1` in the `api` container, boot logged `left for the next boot: … Could not reach MusicBrainz` and `0 of 1 album(s) filled`. `api` read `healthy` and the marker stayed `NULL`.
  - The next boot logged `1 of 1 album(s) filled`.
  - Tracks with a null disambiguation (most of Metropolis) downloaded normally.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| AC-7 (part) | — | A real adult-account `cookies.txt` is needed to see Retry download the age-gated video | The user uploads one in Settings → Música and presses Retry |
| AC-8 | — | No removed or private YouTube id at hand; a made-up id produces a different yt-dlp wording | A known removed/private video id |
