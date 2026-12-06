---
title: YouTube Music Matching False Negatives — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-05
status: Implemented
---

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
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli music npx --no tsc --noEmit
bin/npm music test
bin/npm music run measure-matching
bin/cli web npx --no tsc --noEmit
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
