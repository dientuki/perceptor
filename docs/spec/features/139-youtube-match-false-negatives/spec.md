---
title: YouTube Music Matching False Negatives
spec_version: 0.4.0
author: Juan "Dientuki" Farias
created_at: 2026-12-05
last_updated: 2026-12-07
status: Implemented
services: [api, music, web]
---

# SPEC: YouTube Music Matching False Negatives (`spec.md`)

## Context & Goal

Spec `126` matches every music track to a YouTube Music result in the `music` service
(`services/music/src/match/score.ts`). A candidate passes when its normalized title and artist each
score at least 0.85 (token Dice), it carries no version marker the track lacks, and its duration is
within `max(3 s, 2 %)` of MusicBrainz's. On 2026-12-05 the production install held 19 music tracks in
`ERROR`. Eighteen read `error.music.no_match`, and in every one of them the right video was already
stored as the first candidate (`MusicTrackCandidate`) and rejected by one rule. The nineteenth read
`error.music.video_unavailable`, but yt-dlp had actually answered "Sign in to confirm your age" for
a correct match, and the installation had no YouTube cookies.

The false negatives fall into four families. Concept albums title tracks hierarchically in
MusicBrainz (`Act I: Scene One: Regression`, `A Change of Seasons: I. The Crimson Sunrise / II. …`)
while YouTube Music drops the outer level or the list numbering (`Scene One: Regression`). The same
work is numbered differently (`Part I` against `Pt. 1`), a leading article differs (`The Ytse Jam`
against `Ytse Jam`), and MusicBrainz carries a typo (`Throug My Words`). On short titles the token
Dice falls under 0.85 for any one of these. Second, a release that is a live recording without
saying so in its title or album title (Dream Theater's *A Change of Seasons* EP covers, recorded at
Ronnie Scott's) has only `(Live at …)` candidates, which the version-marker rule rejects. MusicBrainz
says so in the recording's disambiguation (`live, 1995-01-31: Ronnie Scott's Jazz Club, London…`),
which the release lookup already returns and `api` drops today. Third, an album whose edition cuts
its tracks at different points from the streaming master (Daft Punk *Discovery*, gapless) or whose
MusicBrainz duration is rounded (*The Astonishing*, `240000` against 248 s) misses the `±2 %` window
on an otherwise perfect `SONG` result. Spec `126` Amendments 0.1.2 recorded a wider tolerance for
`SONG` results only as "the obvious next experiment"; this spec runs it. Fourth, an age-restricted
video is reported as if it were gone, so the user is told to pick another video when uploading
cookies in Settings → Música would fix it.

Once this ships, the Find release stage for music (root `CLAUDE.md`, "Find release", `126`) still
matches on title, artist, duration and version markers with the same 0.85 threshold, but it
compares hierarchical titles by their tail, canonicalizes part numbering, articles and one-letter
typos, allows version markers MusicBrainz attributes to the recording itself, and gives `SONG`
results a wider duration window. A simulation over a scratch copy of the scorer, before any of this
spec existed, gave: on `126`'s six-album corpus recall 94.1 % → 98.5 % at 100 % precision (the
"songs removed" scenario unchanged at 87.5 % / 100 %); on the 219 production tracks that had matched,
219 unchanged picks; on the 19 errors, 18 fixed. These numbers are evidence for the design, not its
acceptance — REQ-8 re-measures them against recorded fixtures.

## Requirements

### Functional Requirements

- [x] **REQ-1 (Hierarchical titles)**: When a MusicBrainz track title contains `:`, the title score
      must also be computed for every tail after a `:` (for `Act I: Scene One: Regression`: also
      `Scene One: Regression` and `Regression`), and the best one counts. The candidate side is
      unchanged: it is already split on ` - ` and `|`.
- [x] **REQ-2 (Part numbering)**: On both sides, `Part`/`Pt`/`Pt.` followed by a Roman (I–X) or
      Arabic number must compare equal across spellings (`Part I` = `Pt. 1` = `Pt. I` = `Part 1`),
      and a Roman list marker `I.`–`X.` that opens a title or follows `:`, `/` or `(` must be ignored.
      REQ-1 and REQ-2 ship together: REQ-2 alone regressed three production tracks that pass today
      (`Act I: Scene Two: I. Overture 1928`, `… II. Strange Deja Vu`, `Act II: Scene Seven: II. One
      Last Time`), because the list marker was the token that made them pass.
- [x] **REQ-3 (Leading article)**: A leading `the`, `a` or `an` must be ignored on both sides when
      computing the title score (`The Ytse Jam` = `Ytse Jam`). An article anywhere else still counts.
- [x] **REQ-4 (One-letter typo)**: Two title words of at least 5 characters that differ by a single
      insertion, deletion or substitution must count as the same word (`throug` = `through`).
      Shorter words must still match exactly.
- [x] **REQ-5 (Live recordings by MusicBrainz)**: `api` must store each track's MusicBrainz
      recording disambiguation, filled from the same release lookup that registers the track (no
      extra MusicBrainz request), and hand it to `music` with the track's job details. A version
      marker (REQ-3 of `126`) that appears in the disambiguation must be treated like one that
      appears in the track or album title: allowed, never a mismatch. A track with no
      disambiguation behaves exactly as today.
- [x] **REQ-6 (Duration window per result kind)**: A `SONG` candidate must pass the duration check
      when it differs from MusicBrainz by at most `max(8 s, 4 %)`. `VIDEO` and `UPLOAD` candidates
      keep `max(3 s, 2 %)`. The duration score's slope beyond the window keeps its current shape,
      relative to each kind's window.
- [x] **REQ-6a (Same-album window, Amendments 0.3.0)**: A `SONG` candidate whose YouTube Music
      album matches the track's album (the same normalization as titles, so `The Metal Opera, Pt. 2`
      = `The Metal Opera, Pt. II`; dice at the match threshold) passes within `max(8 s, 8 %)`
      instead of REQ-6's `max(8 s, 4 %)`. A `VIDEO`/`UPLOAD`, a `SONG` with no album and a `SONG`
      on another album keep REQ-6's window. The album travels only inside `music`; it is never sent
      to `api` as part of a candidate.
- [x] **REQ-7 (Age restriction)**: A yt-dlp failure that says the video needs sign-in to confirm
      age (or is age-restricted) must be stored as `error.music.age_restricted` when the
      installation has no YouTube cookies, and as `error.music.age_restricted_with_cookies` when it
      has them, instead of `error.music.video_unavailable`. Both are retryable: Retry on
      `/downloads` re-runs the track exactly as it does for any retryable music failure today
      (`126` REQ-8: a hand-picked video is kept, an automatic match is searched again, which with
      unchanged results picks the same video). The other "unavailable" causes (removed,
      private, members-only, region, copyright…) keep `video_unavailable`, not retryable.
- [x] **REQ-8 (Corpus)**: The albums that produced these errors must be recorded as fixtures in
      `services/music/fixtures/matching/` with their acceptable videos marked: Dream Theater
      *Metropolis Pt. 2: Scenes From a Memory*, *Systematic Chaos*, *A Change of Seasons*, *When
      Dream and Day Unite*, *The Astonishing*, and Daft Punk *Discovery*. A fixture track carries
      the recording disambiguation, so REQ-5 is measured too. `measure-matching` is re-run over the
      whole corpus, and the numbers, for both scenarios, go into this spec's Amendments before it is
      `Implemented`.
- [x] **REQ-9 (Copy)**: `web` must show a message for each new key that tells the user what to do:
      without cookies, upload a YouTube `cookies.txt` in Configuración → Música and press Reintentar;
      with cookies, that the stored cookies may belong to an account that cannot see age-restricted
      content or may have expired.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Precision first)**: Over the corpus, with the new rules, precision must stay 100 % in
      both `measure-matching` scenarios ("as searched" and "songs removed"). If a new fixture shows
      a wrong pick, the rule that caused it is narrowed and re-measured, never kept with the wrong
      pick recorded as accepted (`126` Amendments 0.1.2: a wrong pick looks done; a miss asks for a
      hand pick).
- [x] **NFR-2 (No regression on what already matched)**: For every production track that matched
      automatically before this spec, the stored candidates scored by the new rules must choose the
      same video. This is checked once against a production export before release, and the result
      recorded in the Amendments.
- [x] **NFR-3 (Backfill)**: Tracks registered before this spec get their disambiguation by a
      one-time pass at `api` boot that re-reads each album's chosen edition through the existing
      MusicBrainz gate (one request per album, never per track), in the shape of `128`'s
      `metadataBackfilledAt` pass. A failed or unreachable lookup leaves the album for the next boot
      and never blocks startup or a download. An edition switch (`126` REQ-9) writes the new
      edition's disambiguations as it replaces the tracks.
- [x] **NFR-4 (No retroactive re-match)**: Nothing re-runs matching on its own. A track already in
      `error.music.no_match` stays there, not retryable, as today; the user hand-picks a candidate
      (`setMusicTrackYoutube`) or discards and re-acquires, and only a new acquisition goes through
      the new rules. (User decision, 2026-12-05.)
- [x] **NFR-5 (Two contracts move together)**: The new job-details field and the new error keys are
      retyped by hand in `music` and `web`; `docs/spec/graphql-contract.md` is updated in the same
      change.

## GraphQL Contract Delta

One additive field on a service-only type, and two new stored keys. No operation is added or
changes its arguments.

```graphql
type MusicTrackDownloadDetails {
  # existing fields unchanged
  """MusicBrainz recording disambiguation, e.g. "live, 1995-01-31: …". Null when MusicBrainz has none or it was never read."""
  recordingDisambiguation: String
}
```

`MusicTrackDownloadDetails` is read only by `music`, through the service-only
`musicTrackDownloadDetails(id)`. `music` treats `null` and an empty string the same: no
disambiguation. An older `music` that does not request the field is unaffected (Article VIII:
additive).

Stored keys (on `MusicTrackDownload` / `MusicTrack.lastError`, never thrown):

| Condition | Key | `retryable` | Message the user sees (`es`) |
| :-- | :-- | :-- | :-- |
| yt-dlp: sign in to confirm age / age-restricted, installation has no YouTube cookies | `error.music.age_restricted` | `true` | `YouTube pide confirmar la edad para este video. Subí un cookies.txt de una cuenta adulta en Configuración → Música y tocá Reintentar.` |
| Same, with cookies stored | `error.music.age_restricted_with_cookies` | `true` | `YouTube pide confirmar la edad aunque hay cookies cargadas. Puede que hayan vencido o que la cuenta no pueda ver este contenido: subí unas nuevas en Configuración → Música.` |

`music` reports the failure through the existing `musicTrackDownloadFailed(id, errorKey,
retryable)` with `error.music.age_restricted`; `api` substitutes the `_with_cookies` variant when
cookies are stored, exactly as it already does for `error.music.youtube_blocked`. `web` renders both
from its catalog (`en`/`es`) wherever `MusicTrack.lastError` is shown, and offers Reintentar because
`retryable` is true. An unknown key falls back as every key does today.

The queue payload (`music-track`) is unchanged.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrack` | new `recordingDisambiguation String?` (`VARCHAR(512)`) | nullable, no default | Yes — NFR-3 |
| `MusicAlbum` | new `disambiguationBackfilledAt DateTime?` marking NFR-3's pass done for the album | nullable | Set by the pass itself |

## Acceptance Criteria

- [x] **AC-1**: `bin/npm music run measure-matching` over the corpus with REQ-8's fixtures prints
      100 % precision in both scenarios, and recall in "as searched" at or above the 98.5 % the
      simulation reached on the original six albums; the full output is recorded in the Amendments.
- [x] **AC-2**: Given a fresh acquisition of Dream Theater *Metropolis Pt. 2*, every track whose
      official `SONG` is in the results reads `DOWNLOADED` or later with no `no_match`, including
      `Act I: Scene One: Regression`, `Act II: Scene Six: I. Home` and `Act I: Scene Three: I.
      Throug My Words`.
- [x] **AC-3**: Given a fresh acquisition of *In the Presence of Enemies, Part I* and *Part II*, *The
      Ytse Jam* and *A Change of Seasons* (the suite), each matches the Dream Theater `SONG` result
      (`… Pt. 1`, `… Pt. 2`, `Ytse Jam`, `A Change of Seasons - The Crimson Sunrise / …`).
- [x] **AC-4**: After `api` boots on a database registered before this spec, `bin/mysql -e "select
      title, recordingDisambiguation from music_tracks where title = 'Perfect Strangers'"` shows
      `live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK` for the *A Change of
      Seasons* track; a fresh acquisition of that EP's four covers matches the `(Live at Ronnie
      Scott's Jazz Club…)` Dream Theater results.
- [x] **AC-5 (failure path)**: A track whose only candidates are `(Live …)` results and whose
      recording has no live disambiguation (any studio track from the corpus with its studio
      `SONG` removed) still reads `error.music.no_match`; the live candidates are listed but not
      chosen.
- [x] **AC-6**: A fresh acquisition of *Aerodynamic* (*Discovery*, MusicBrainz 207 533 ms, `SONG`
      213 000 ms) and *The Gift of Music* (240 000 ms against 248 000 ms) matches the Daft Punk /
      Dream Theater `SONG`; a `VIDEO` of the same title 5 s off from MusicBrainz still does not pass
      on duration (covered by a fixture or a unit test with recorded data).
- [ ] **AC-7 (failure path)**: Acquiring Electric Callboy "Fuckboi" (`aQ2rEQARH8Q`) on an
      installation with no cookies leaves the track `ERROR` with the `es` message of
      `error.music.age_restricted` and a Reintentar button on `/downloads`; after a valid
      `cookies.txt` of an adult account is uploaded, Reintentar downloads it. With cookies of an
      account that cannot pass the check, the row reads `error.music.age_restricted_with_cookies`.
- [ ] **AC-8 (failure path)**: A video that is removed or private still reads
      `error.music.video_unavailable`, not retryable (no Reintentar).
- [x] **AC-9**: A track that was already `error.music.no_match` before the upgrade is unchanged after
      it (still `ERROR`, no Reintentar); picking its first candidate by hand downloads it (NFR-4).
- [x] **AC-10**: With MusicBrainz unreachable at `api` boot, `api` becomes healthy, downloads still
      run (with `recordingDisambiguation` null), and the next boot with MusicBrainz back fills the
      column (NFR-3).
- [x] **AC-11**: The NFR-2 check over a production export (each auto-matched track's stored
      candidates scored with the new rules) reports the same chosen video for every track; the count
      is recorded in the Amendments.

## Out of Scope

- **Re-matching tracks already in `no_match`.** Decided against (NFR-4): no Retry for `no_match` and
  no boot pass that searches YouTube on its own. A hand pick or Discard + re-acquire is the path.
- **Titles translated on YouTube.** Attaque 77 "Do You Wanna Dance?" is "Quieres Tu Bailar?" on
  YouTube Music. No title rule can match it without breaking precision; it is a hand pick.
- **Moving the 0.85 threshold or the `VIDEO`/`UPLOAD` duration window.** `126` measured both;
  nothing here argues for changing them.
- **Using release-group secondary types (`Live`) or ISRCs to match.** The disambiguation covers the
  observed case; release types were empty on the affected EP. ISRC lookup against YouTube is a
  different matcher.
- **Torrent fallback behaviour (`131`).** It still triggers on `no_match` exactly as today; fewer
  false `no_match` simply means it fires less.
- **Age-restricted content without cookies.** yt-dlp cannot download it signed out; Perceptor does
  not try to work around the age gate.

## Amendments

### 0.4.0 (2026-12-07, album fallback, REQ-6a)

Asked by the user. YouTube Music's song search for artist and title can omit an official song
altogether (Andrew Hulshult, `Dusk` and `Mistache`).

- When no search result passes, `music` searches for the album (artist and album name without a
  soundtrack suffix), reads at most three plausible albums and scores their tracks with the same
  scorer. Only passing tracks are added, so a `no_match` reports the same candidates as before.
- The album's own artist must match; a Various Artists compilation is never used. An album whose
  title carries a version marker the track does not name is rejected.
- Album searches and reads are cached in memory for 30 minutes. An abort, a bot check or a 429
  propagates; any other fallback error keeps the search results.
- The song and video searches now score every first-page result, not the first 6.
- Verified live without downloading: both tracks resolve to their official videos.

### 0.3.0 (2026-12-05, same-album window, REQ-6a)

**Why.** Avantasia *The Metal Opera, Pt. II* in production (album 945). The edition's MusicBrainz
durations run up to 16 s shorter than YouTube Music's, on the band's own `SONG`s filed under that
album. Six of the ten tracks were picked by hand. Three still fail under REQ-6's 4 %:

| Track | MusicBrainz | YouTube | Off by |
| :-- | :-- | :-- | :-- |
| The Looking Glass | 276 893 ms | 293 000 ms | 16.1 s (5.8 %) |
| Neverland | 288 666 ms | 301 000 ms | 12.3 s (4.3 %) |
| Memory | 330 040 ms | 344 000 ms | 14.0 s (4.2 %) |

**Why "official channel" alone was rejected.** Dream Theater's "In the Presence of Enemies" Pt. 1
and Pt. 2 are both official `SONG`s on *Systematic Chaos*, and their titles score 0.857, above the
threshold. Only the duration (540 s against 999 s) tells them apart. So the album widens the
window, and the window stays bounded.

**What changed.**

- `search.ts` keeps the `SONG` result's album name. The field is `SearchCandidate.album`, and it is
  never part of `MusicCandidateInput`.
- `score.ts` adds `sameAlbum` and `SAME_ALBUM_TOLERANCE_RATIO = 0.08`.

**Fixtures.**

- *The Metal Opera, Pt. II* was recorded live, with the production edition's durations. Each
  track's acceptable id is the one production holds.
- The album was filled into the existing 12 fixtures by re-running the same searches and joining
  on `videoId`. 187 of the 193 acceptable `SONG` candidates got their album. A candidate that no
  longer appears keeps no album, so it keeps REQ-6's window: the measurement understates the rule,
  never overstates it.

**`measure-matching`.** Corpus: 13 albums, 160 tracks. As searched, 159 tracks have an answer.

| Same-album ratio | Precision | Recall | tp | fp | fn |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 4 % (no widening) | 100.0 % | 97.5 % | 155 | 0 | 4 |
| 6 % | 100.0 % | 99.4 % | 158 | 0 | 1 |
| **8 %** (current) | 100.0 % | 99.4 % | 158 | 0 | 1 |
| 10 % | 100.0 % | 99.4 % | 158 | 0 | 1 |
| 15 % | 100.0 % | 99.4 % | 158 | 0 | 1 |
| 25 % | 100.0 % | 99.4 % | 158 | 0 | 1 |

- At 4 %, the misses are the three tracks above plus Soda Stereo "Té para 3", which was already the
  one miss.
- 6 % is the smallest ratio that fixes all three. The Looking Glass sits at 5.8 %, so 8 % is the
  margin.
- No ratio up to 25 % picks a wrong video.
- With song results removed, every ratio reads 100.0 % / 93.5 %, unchanged; the rule never touches
  a `VIDEO`.

**Production check.** The stored candidates carry no album, so the 2026-12-05 export cannot
exercise the rule. It confirms nothing else moved: 219 of 219 automatic matches are unchanged, and
18 of 19 former errors match, as in 0.2.0.

### 0.2.0 (2026-12-05, measured during `/implement`)

No requirement changed. This records REQ-8's corpus, AC-1's measurement and AC-11's production
check.

**Fixtures.** Six albums recorded live into `services/music/fixtures/matching/` (81 tracks), each
track's `recordingDisambiguation` taken from the edition the production install holds:

- Dream Theater: *Metropolis Pt. 2*, *Systematic Chaos*, *A Change of Seasons*, *When Dream and Day
  Unite*, *The Astonishing*;
- Daft Punk: *Discovery*.

Every track has at least one acceptable candidate. Two markings are deliberate:

- **"One More Time (Radio Edit)" is acceptable.** The `SONG` runs 321 000 ms, the album length; the
  real radio edit is about 3:55. YouTube Music mislabels the album recording. `126`'s scorer picked
  it too, and production downloaded it.
- **"The One Who Help To Set The Sun" is acceptable.** YouTube Music misspells the title; the
  recording is the right one.

**`measure-matching`** over the 12 fixtures (150 tracks), threshold 0.85, `VIDEO`/`UPLOAD`
`max(3 s, 2 %)`, `SONG` `max(8 s, 4 %)`:

| Scenario | Precision | Recall | tp | fp | fn | tn |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| As searched (149 with an answer) | 100.0 % | 99.3 % | 148 | 0 | 1 | 1 |
| Song results removed (77 with an answer) | 100.0 % | 93.5 % | 72 | 0 | 5 | 73 |

The one miss as searched is Soda Stereo "Té para 3", the same miss as before this spec. With songs
removed, the misses are:

- Daft Punk "Aerodynamic": its official `VIDEO` is 5.5 s off, outside the unchanged `VIDEO` window;
- Pink Floyd "Time", "Money" and "Us and Them";
- Queen "Seaside Rendezvous".

`SONG` window sweep, as searched (VIDEO/UPLOAD held at `max(3 s, 2 %)`):

| `SONG` window | Precision | Recall | tp | fp | fn |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 3 s, 2 % (`126`'s) | 100.0 % | 96.0 % | 143 | 0 | 6 |
| 5 s, 3 % | 100.0 % | 98.7 % | 147 | 0 | 2 |
| **8 s, 4 %** (current) | 100.0 % | 99.3 % | 148 | 0 | 1 |
| 10 s, 5 % | 100.0 % | 99.3 % | 148 | 0 | 1 |
| 15 s, 8 % | 100.0 % | 99.3 % | 148 | 0 | 1 |

With song results removed, every `SONG` window reads 100.0 % / 93.5 %. The `VIDEO`/`UPLOAD` sweep
with songs removed is unchanged from `126`: 3 s/3 % reaches 100 % recall at 97.5 % precision. The
`VIDEO` window therefore stays where it is.

**NFR-2 production check (AC-11).** This used the production export taken on 2026-12-05 (`ptor`,
read-only `SELECT`): 238 tracks with their stored candidates and the recording disambiguations
MusicBrainz returns for them. The export was scored with the repo's `score.ts` in a throwaway
`node:24.18.0-alpine` container.

- **219 of 219** automatically matched tracks keep the same chosen video. No track had been picked by
  hand.
- **17 of the 18** former `error.music.no_match` tracks now match their official `SONG`. The
  remaining one is Attaque 77 "Do You Wanna Dance?", which is out of scope.
- The age-gated "Fuckboi" (`video_unavailable` at the time) scores its `SONG` as before. Its fix is
  REQ-7, not matching.
