---
title: YouTube Music Matching False Negatives — Tasks
last_updated: 2026-12-05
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
      *Done when:* `bin/cli api npx --no tsc --noEmit` and `bin/npm api test` pass, including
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
      *Done when:* `bin/cli music npx --no tsc --noEmit` and `bin/npm music test` pass.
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
      *Done when:* `bin/cli web npx --no tsc --noEmit`, `bin/npm web run lint` and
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
