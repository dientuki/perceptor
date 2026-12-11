---
title: YouTube Music Matching False Negatives — Implementation Plan
spec_version: 0.6.0
last_updated: 2026-12-11
status: Implemented
---

> Sections up to "Verification" are the 0.1.0 plan, implemented. The 0.5.0 amendment (REQ-10 to
> REQ-14, NFR-6, NFR-7) is planned in "Amendments 0.5.0" and touches `music` only. The 0.6.0
> amendment (REQ-15 to REQ-18, NFR-8, NFR-9) is planned in "Amendments 0.6.0" at the end and touches
> `api` and `music`.

# PLAN: YouTube Music Matching False Negatives (`plan.md`)

## Approach

Three independent changes ride one spec because they were found together and share the corpus
measurement.

**Matching rules (`music` only).** Everything in REQ-1 to REQ-4 and REQ-6 lives in the pure
`services/music/src/match/score.ts`. Nothing new is introduced beside it: the title variants extend
`titleSimilarity` (today it already takes the max over candidate variants, it gains track-side
variants), the numbering canonicalization extends `normalizeTitle` (applied to both sides, since
both go through it), the typo tolerance extends `dice`, and the per-kind duration window extends
`MatchOptions`/`durationToleranceMs` so `scripts/measure-matching.ts` can keep sweeping the windows
as it does today. The rules were prototyped in a scratch copy and simulated before the spec; the
implementer writes them fresh against the spec and the fixtures, not by copying the prototype.

**Live recordings (`api` → `music`).** The disambiguation is already in the JSON `api` receives:
`MusicBrainzClient.release()` asks for `inc=recordings`, and `MbRawRecording.disambiguation` is
typed but `mapReleaseDetail` drops it. So no new MusicBrainz request exists for new tracks: the
mapper carries it to `MbTrack`, `music/rows.ts`'s `trackData` writes it, both track writers
(registration and `switchEdition`) persist it, and `MusicReportsService.details()` serves it.
`music` adds it to `TrackQuery` and `versionMismatch` adds its words to the allowed text. The
alternative — a recording lookup per track at job time — costs one MusicBrainz request per track
against a 1.1 s gate and is rejected.

**Backfill.** A new boot pass shaped exactly like `128`'s `MusicMetadataBackfillService`
(`services/api/src/music/music-metadata-backfill.service.ts`): detached from
`onApplicationBootstrap`, one `release()` per album, per-album marker, stop after consecutive
failures, leave the rest for the next boot. It is a sibling service rather than a second phase of
the `128` pass because that pass is keyed on `metadataBackfilledAt`, already set for every
existing album; reusing it would mean clearing that marker and re-reading release groups and
artists for nothing.

**Age restriction (`music` → `api` → `web`).** `music/src/download/classify-failure.ts` gains a
kind ahead of the unavailable list; `api`'s `MusicReportsService.failed()` substitutes the
`_with_cookies` key exactly as `blocked()` already does for `youtube_blocked`; `web` adds two
catalog entries. `MusicTrackDownloadRow` already offers Reintentar from `retryable`, so no
component changes.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration and the `recordingDisambiguation` field `music` reads; owns the two error keys and their English fallback |
| 2 | `music` | Reads the new field (an older `api` would answer "unknown field") and sends the new key |
| 2 | `web` | Two catalog entries; needs nothing from `music` |
| 3 | `orch` | Record the new fixtures (live YouTube searches), mark acceptable videos, run `measure-matching`, run the NFR-2 production check, write the Amendments and `graphql-contract.md` |

`music` and `web` can run in parallel once `api` is done. The scorer half of `music` (REQ-1 to
REQ-4, REQ-6) needs nothing from `api` and may start at step 1; only the `TrackQuery`/details
wiring waits for the field. Fixture recording waits for `music`, because the fixture `TrackQuery`
shape gains the disambiguation.

## Contract Freeze

`spec.md` § GraphQL Contract Delta is frozen as of `status: Approved`.

- **`recordingDisambiguation` stays a raw string.** It is tempting to send a parsed `isLive: Boolean`.
  Don't: the scorer allows any version marker MusicBrainz names (`live`, `acoustic`, `demo`,
  `instrumental`…), and parsing in `api` would duplicate `music`'s marker list across the boundary.
- **`music` sends only `error.music.age_restricted`.** The `_with_cookies` variant is `api`'s
  decision, as for `youtube_blocked`; `music` never learns whether cookies are stored.
- **`no_match` stays not retryable** (NFR-4, a user decision). Making it retryable would be a
  one-line change in `api` and is out of scope.
- **The queue payload does not change.** The disambiguation travels in `musicTrackDownloadDetails`,
  never in the BullMQ job.

## Migrations

1. `music_track_disambiguation` — adds `music_tracks.recordingDisambiguation VARCHAR(512) NULL` and
   `music_albums.disambiguationBackfilledAt DATETIME(3) NULL`. Existing rows get `NULL` in both, which
   is exactly "not yet read" for the backfill.
2. Backfill: not SQL. The boot pass (spec NFR-3) fills tracks album by album. An album registered
   after the migration, and an album whose edition is switched, have their tracks written from a
   release detail that already carries the disambiguation, so both writers stamp
   `disambiguationBackfilledAt` too and the pass never re-reads them.

Reversibility: dropping both columns loses only data MusicBrainz can give again. A `music` that
still requests the field against a rolled-back `api` fails every job's details query, so roll the
two images back together (one `PERCEPTOR_TAG` already guarantees it).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A loosened rule makes a wrong automatic pick | Silent: the wrong song downloads, files and reads `COMPLETED` | NFR-1: 100 % precision in both `measure-matching` scenarios over the enlarged corpus; NFR-2 production check; `score.spec.ts` asserts the fixtures' picks |
| Typo tolerance merges two real words (`stand`/`stank`, `night`/`light`) | Silent wrong pick between two songs of the same artist and length | Only words of 5+ characters, one edit, each candidate word used once; duration and artist gates still apply; a unit test with a near-miss pair from the corpus |
| Suffix rule matches a single-word tail (`Home`) to another song of the same artist | Silent wrong pick | Duration and artist gates still apply; the corpus measures it; if a wrong pick appears, restrict tails to 2+ words and re-measure (NFR-1), never accept the pick |
| `api` substitutes the `_with_cookies` key but compares the idempotency check against the key `music` sent | A repeated `musicTrackDownloadFailed` (network retry) finds `ERROR` with a different key, answers `download_gone`; `music` cleans up and abandons — harmless today, but the report is mis-answered | Compute the effective key first, then compare, as `blocked()` does; unit test for a repeated age-restricted report with cookies |
| `mapReleaseDetail` stops dropping the field but a writer forgets to persist it | Silent: column stays `NULL`, live tracks keep failing, the backfill already stamped the marker | Unit test on `trackData`; AC-4 queries the column after both a fresh registration and the backfill |
| Backfill matches tracks by (`discNumber`, `position`) after an edition changed between registration and boot | Wrong disambiguation on a track | The pass re-reads the album's *current* `editionMbid`, the same edition the tracks were written from; `128`'s pass relies on the same invariant |
| Age-restricted regex stays in the unavailable list too | The first match wins: still `video_unavailable`, not retryable | Remove both patterns from `UNAVAILABLE`; `classify-failure.spec.ts` asserts the new kind for yt-dlp's real stderr |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/cli music npx --no -- tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments
```

Fixtures (live YouTube, dev stack up): build `albums.json` for the six albums of REQ-8 with each
track's MusicBrainz title, duration and recording disambiguation, then
`bin/cli music npx --no tsx scripts/record-matching.ts <albums.json>`, and mark `acceptable` by hand.

Manual pass (dev stack, music enabled):

1. Boot `api` on a database with registered albums; `bin/mysql -e "select count(*) from
   music_albums where disambiguationBackfilledAt is null"` reaches 0; the A Change of Seasons
   `Perfect Strangers` row holds the Ronnie Scott's disambiguation (AC-4).
2. Acquire Metropolis Pt. 2, Systematic Chaos, A Change of Seasons, When Dream and Day Unite, The
   Astonishing and Discovery; every track whose official `SONG` exists ends `DOWNLOADED` or later
   (AC-2, AC-3, AC-4, AC-6).
3. With no cookies, acquire Electric Callboy "Fuckboi": `/downloads` shows the age-restricted
   message and Reintentar; upload adult-account cookies, Reintentar, it downloads (AC-7). A known
   removed video stays `video_unavailable` with no Reintentar (AC-8).
4. A track left in `no_match` from before the upgrade still shows no Reintentar; picking its first
   candidate downloads it (AC-9).
5. Block `musicbrainz.org` for the `api` container, restart: `api` is healthy and a download runs;
   unblock, restart: the column fills (AC-10).
6. NFR-2 / AC-11: export each auto-matched track's stored candidates from the production install
   and score them with the new rules; every pick is unchanged. Record the count in the Amendments.

## Amendments 0.5.0

### Approach

Everything lands in `music`. The contract, the schema, `api` and `web` do not move, so the 0.1.0
`api/plan.md` and `web/plan.md` stay `Implemented` and get no 0.5.0 work.

There are two kinds of change.

**Scorer changes, in the pure `score.ts`:**

- **REQ-10:** the featured-artist clause becomes a second source for `artistScore`.
- **REQ-10a:** six named mixes join `VERSION_MARKERS`.
- **REQ-13:** an adjacent transposition counts as one edit in `oneEditApart`.

**Search changes, in `search.ts`:**

- **REQ-11:** one more song and video search pair, run after the album fallback.
- **REQ-12:** a fix to the album fallback. Its cause is not known yet.

REQ-12 is the one step that cannot be planned blind. The 2026-12-09 inspection only read stored
candidates, and the fallback's rejections are not stored anywhere. So the work starts with a live
diagnosis on the dev stack. Its finding is written into the spec's Amendments, and `music/plan.md`
step 5 names the fix before that task is dispatched. Three outcomes are possible:

- `plausibleRecord` rejects the album title;
- the album item's `author` or header artist fails `sameArtist`;
- YouTube Music does not list the compilation at all.

In the third case REQ-12 is struck with the evidence and nothing changes in code.

**Alternatives rejected:**

- **Making REQ-11 the first search for every track.** It would roughly double YouTube requests for
  the about 95 % of tracks that already match (NFR-7).
- **Folding REQ-11 into the album fallback.** The fallback reads album pages; REQ-11 is a free-text
  search. They fail differently, and the Vomitron tracks exist only as videos, so no album page
  holds them.

### Order of Work

| Step | Who | Why here |
| :-- | :-- | :-- |
| 1 | `music` | REQ-10, REQ-10a, REQ-13 in `score.ts`, REQ-11 in `search.ts`. None needs the diagnosis |
| 2 | `orch` | REQ-12 diagnosis, live, dev stack up. Writes the cause into the spec's Amendments and fills `music/plan.md` step 5 |
| 3 | `music` | REQ-12 fix as named in step 2, or nothing if YouTube Music does not list the albums |
| 4 | `orch` | REQ-14: build `albums.json` from a read-only `ptor` export, record the three fixtures with the step 1–3 code, mark `acceptable` by hand, run `measure-matching` (AC-12) |
| 5 | `orch` | NFR-6 / AC-19 production check, Amendments, `music/CLAUDE.md` and root `CLAUDE.md` text |

Steps 1 and 2 can run in parallel. Step 4 must come after step 3. `record-matching.ts` records
whatever `searchYoutubeMusic` returns, and the fallback and REQ-11 add only candidates that pass
with the scorer of the moment. A fixture recorded earlier would not contain what 0.5.0 finds.

### Contract Freeze

- `musicTrackMatched`'s candidate fields do not change. A candidate's `album` still never leaves
  `music`, and REQ-11's results are reported like any other candidate.
- The threshold (0.85), the `SONG`/same-album windows and the `VIDEO`/`UPLOAD` window do not move.
  REQ-10a adds markers. It does not change how markers work.
- `no_match` stays not retryable (NFR-4/NFR-6). A track already in `no_match` is never re-searched
  by this change.

### Migrations

None.

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| REQ-10 lets a cover by another artist that features the track's artist pass | Silent wrong pick | Title, duration and version-marker gates unchanged; NFR-1 precision over the corpus; a unit test with a guest credit on a `(Live …)` and on a `(… Radio Mix)` result |
| `(With Lyrics)` and similar read as a featured artist | Harmless: the name is "lyrics" and never matches an artist | None needed; the unit test pins it |
| REQ-10a refuses a mix that was the only right answer | A track that matched before now reads `no_match` | AC-12: no track of the 13 albums may lose its match; NFR-6 production check |
| NFR-6 finds a production pick that changes under REQ-10a | Ambiguous: a regression or a corrected wrong pick (a `Radio Mix` chosen for a plain track) | Not decided by the implementer. The check stops and the case goes to the user, then is recorded in the Amendments |
| REQ-11's extra searches turn a soft block into a hard one | Two more requests per missed track during a bad period | Only after nothing passed; through the pacer; a bot check propagates and holds the queue under `149`, same as the first search (AC-17) |
| Fixtures recorded with an incomplete scorer | REQ-11/REQ-12 candidates missing from the fixtures; recall understated, never overstated | Record after step 3 (Order of Work) |
| A track with no acceptable video left with `acceptable: []` | Any pick counts as a false positive; precision misread | Every track is marked by hand. An empty list is allowed only with a `note` saying YouTube has no correct video |

### Verification

```bash
bin/cli music npx --no -- tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/comments music
```

The REQ-12 diagnosis and the REQ-14 recording run with the dev stack up and hit YouTube. Use
`scripts/search-track.ts`, plus any throwaway script kept out of the repository.

The `ptor` data is read-only `SELECT`s against `ptor-db-1`. NFR-6 scores the export with the
repo's `score.ts` in a throwaway Node container, as in 0.2.0.

Manual pass (dev stack, music enabled, Settings → Música allows YouTube):

1. Register the three albums; acquire the tracks of AC-13 to AC-16. Do not file into the shared
   production library: dev and `ptor` share `/mnt/perceptor`. Use `matchOnly` or stop after
   `musicTrackMatched` if filing cannot be kept out.
2. Check each chosen `youtubeVideoId` against AC-13 to AC-16.
3. AC-17 is covered by the unit tests in `search.spec.ts` with a stubbed search, not by provoking a
   real bot check.

## Amendments 0.6.0

### Approach

`api` already knows the track artist. `MusicReportsService.details()` computes it for a compilation
with `matchingArtist` (`154` REQ-4c): first separated artist, else the credit, else the album
artist. 0.6.0 sends the same value for every other album as a second field, `trackArtistName`.
`artistName` keeps its meaning, so the album fallback, the `filedUnder` check and every older
`music` are unaffected.

`music` does the rest:

- **Scorer (REQ-15).** `score.ts` judges the artist against a list of one or two names instead of
  one name. That covers the channel, the `feat.` clause, the artist named in the title, and the
  removal of an artist segment from the title.
- **Search (REQ-16).** `search.ts` asks the first song and video pair with the track artist. If
  nothing passes, it asks the same pair with the album artist, then runs the album fallback and
  REQ-11 as today.
- **Version marker (REQ-17).** `versionMismatch` canonicalizes the re-recording spellings on both
  sides before it looks for the marker.

**Why `api` sends a second field rather than replacing `artistName`.** Replacing it for
non-compilations would move the album fallback to the track artist. YouTube files Starship's
compilation under Starship, so that lookup would stop finding the album at all. It would also need
`music` to learn the album artist some other way, which is the same field under another name.

**Who decides "the two artists differ".** `api` sends `trackArtistName` whenever the two names
differ, ignoring case. `music` decides whether that counts, using its own artist comparison
(articles, punctuation, the 0.85 threshold). In `ptor` (2026-12-11), 946 of 19 461 non-compilation
tracks have a first credited artist that is not the album artist. The largest group is `The Black
Eyed Peas` on `Black Eyed Peas` albums (299), which the scorer already treats as one artist. Doing
the normalization in `api` would copy `score.ts`'s normalizer a second time (Article X). Leaving
it to `music` keeps NFR-9 true for that group: no extra search.

### Order of Work

| Step | Who | Why here |
| :-- | :-- | :-- |
| 1 | `api` | Adds `trackArtistName` to `MusicTrackDownloadDetails`. `music` requests it, and an older `api` would answer "unknown field" |
| 1 | `music` | REQ-15 and REQ-17 in `score.ts`. They need only a `TrackQuery` field, not the API |
| 2 | `music` | REQ-16 in `search.ts`, the details query and the job wiring. Needs step 1's field |
| 3 | `orch` | REQ-18: build the Starship `albums.json` from a read-only `ptor` export, record it with the step 2 code, mark `acceptable` by hand, run `measure-matching` (AC-24) |
| 4 | `orch` | NFR-8 / AC-25 production check, Amendments, `graphql-contract.md`, `music/CLAUDE.md`, root `CLAUDE.md` |

The two step-1 tasks are independent. The `music` scorer change does not touch the GraphQL query.
The fixture comes after step 2: `record-matching.ts` records what `searchYoutubeMusic` returns, and
REQ-16's second pair exists only from step 2 on.

### Contract Freeze

- `artistName` does not change meaning: the album artist, or the track artist for a compilation.
  Do not repoint it to the track artist.
- `trackArtistName` is `null` for a compilation and when the two names are equal ignoring case.
  `api` never sends a MusicBrainz placeholder (`[no artist]`, `[unknown]`, `Various Artists`) as a
  track artist: in `ptor`, 11 Daft Punk tracks credit `[no artist]`.
- The threshold, every duration window and `MAX_KEPT_CANDIDATES` stay where they are.
- `musicTrackMatched`'s candidate fields do not change. The queue payload does not change.
- `no_match` stays not retryable, and nothing re-matches on its own (NFR-8).

### Migrations

None. `creditedArtists` and `artistCredit` already exist on every track (`154`).

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A credit naming another performer opens the gate to every recording of that performer, not only the one on this album: `Queensrÿche` on the Dream Theater live bootleg *A Pleasant Shade of Dreams*, `Majesty` (Dream Theater's early name) on its demos, `Gary Moore` on ZZ Top's | Silent wrong pick: the performer's studio recording chosen for a live or demo track, when the title carries no `live` and the duration falls inside the window | Title, duration and version gates still apply, as they already do for the album artist's own live albums. NFR-8 lists every changed production pick (none of these tracks is acquired in `ptor` today). NFR-1 requires 100 % precision over the corpus |
| `api` sends a joint credit (`Aretha Franklin & Whitney Houston`) as one name when `creditedArtists` is empty | Neither artist reaches the 0.85 threshold, the track scores as today, and it costs the extra searches | The album artist still passes. Rare: 21 production tracks have an empty `creditedArtists` |
| The second search pair runs for a track whose artists only look different | NFR-9 broken in silence: two extra YouTube requests per missed track | `music` compares with `channelSimilarity`, not string equality. A unit test covers `The Black Eyed Peas` against `Black Eyed Peas` |
| REQ-17 turns a correct automatic pick into a miss | A track that matched before reads `no_match` | NFR-8 lists them. The user decides whether each is a regression or a corrected pick; the implementer does not |
| REQ-17's canonicalization swallows a real word (`record`, `recorder`) | A title containing `record` is refused | The pattern requires `re` + `record`/`recorded`/`recording` as whole words. A unit test with `Record Collection` and `Recorder` |
| An older `music` with a newer `api` | None: the field is additive | Article VIII. A newer `music` against an older `api` fails every details query: roll both together, as one `PERCEPTOR_TAG` does |

### Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/cli music npx --no -- tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/comments
```

REQ-18's recording hits YouTube from a throwaway Node container built from `services/music`, as on
2026-12-11, without the dev stack. Its `albums.json` comes from read-only `SELECT`s against
`ptor-db-1`. NFR-8 scores `ptor`'s stored candidates with the repo's `score.ts`, in the same
throwaway container, giving each track the `trackArtistName` `api` would send.

Manual pass (needs the dev stack and the user's go-ahead to start it; music enabled):

1. Register Starship, *Greatest Hits (Ten Years and Change 1979-1991)* from Spotify and acquire it
   with `matchOnly` (fallback setting on) or stop after `musicTrackMatched`, so nothing is filed.
2. Check the chosen `youtubeVideoId` of the five Jefferson Starship tracks against AC-20, and of the
   Starship tracks against AC-21.
3. AC-22 and AC-23 are covered by unit tests with recorded data.
