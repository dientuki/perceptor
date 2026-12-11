---
title: YouTube Music Matching False Negatives
spec_version: 0.6.0
author: Juan "Dientuki" Farias
created_at: 2026-12-05
last_updated: 2026-12-11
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

REQ-10 to REQ-14 were added by Amendments 0.5.0 and touch `music` only.

- [x] **REQ-10 (Featured artist in the candidate title)**: A name in a `feat.`, `ft.`, `featuring`
      or `with` clause of a candidate's title, bracketed or trailing, must count toward the artist
      score as the channel does today. The track's artist is compared against the whole clause and
      against each name in it separated by `,`, `&` or ` and `, and the best of channel and clause
      counts. The title score, the duration window and the version-marker veto are unchanged, so a
      remix or live result naming the artist as a guest is still refused. Case: Aretha Franklin's
      `It Isn't, It Wasn't, It Ain't Never Gonna Be (Album Edit) (feat. Whitney Houston)` for a track
      of Whitney Houston's. REQ-10 ships with REQ-10a.
- [x] **REQ-10a (Named mixes are versions)**: `radio mix`, `club mix`, `house mix`, `extended mix`,
      `dance mix` and `dub mix` must become version markers under `126` REQ-3's rules: refused unless
      the track title, album title or recording disambiguation names the same marker. A mix named by a
      year, `stereo` or `mono` (`Oh! Darling (2019 Mix)`, `… (Stereo Mix)`) and a bare `mix` keep
      passing as today, and so does `Radio Edit`. Why: the same Aretha Franklin results include
      `(Hip Hop Radio Mix)` at 293 s, inside the `SONG` window of a 290.6 s track; with REQ-10 alone
      it would tie with the album edit and win on search order. (User decision, 2026-12-10.)
- [x] **REQ-11 (Search with the album)**: When neither the song and video searches nor the album
      fallback (Amendments 0.4.0) produce a passing candidate, `music` must run one more song search
      and one more video search for the artist, the track title and the album title without a
      soundtrack suffix. Only passing results are added, as with the album fallback, so a track that
      still reads `no_match` reports the same candidates as before. The step is skipped when the album
      title, normalized as titles are, equals the track title (a single named after its song).
      Cases: Vomitron `Kalinka` and `The Soviet Mind Game`, which exist only as videos on the band's
      own channel, and UB40 `The Earth Dies Screaming`, whose edit is lost among 25+ versions.
- [x] **REQ-12 (Compilations in the album fallback)**: The album fallback must find and read a
      compilation by the track's own artist whose YouTube Music title matches the track's album,
      including a title with a `:` subtitle and "Best Of": *I Will Always Love You: The Best Of
      Whitney Houston* and *The Very Best of UB40: 1980-2000*. The cause of today's miss is diagnosed
      in the plan, not here. If YouTube Music does not list such an album at all, the requirement
      cannot apply to it, and the Amendments record the evidence. A Various Artists compilation is
      still never used.
- [x] **REQ-13 (Adjacent transposition)**: REQ-4's typo rule must also count two adjacent letters
      swapped as one edit, under the same conditions: both words at least 5 characters, each word
      consumed once, exact matches first (`bradinksy` = `bradinsky`). A word two edits away still
      does not match.
- [x] **REQ-14 (Corpus 0.5.0)**: Three albums must be recorded as fixtures with their acceptable
      videos marked, as production holds them:
      - Whitney Houston, *I Will Always Love You: The Best Of Whitney Houston*;
      - Vomitron, *No NES for the Wicked (Reset)*;
      - UB40, *The Very Best of UB40: 1980-2000*.
      A recording must capture what the REQ-11 and REQ-12 steps see, not only the first searches.
      Tracks expected to stay manual are kept with their accepted video, so the measurement shows them
      as known misses:
      - re-uploads by another channel: Vomitron `Filtered Blow` and `Troika`;
      - remixes by another channel: `Bradinksy` and `Korobeyniki`;
      - the official clip longer than the track: UB40 `Sing Our Own Song`, unless REQ-12 finds the
        audio.
      `measure-matching` is re-run over the whole corpus and the numbers go into the Amendments.

REQ-15 to REQ-18 were added by Amendments 0.6.0 and touch `api` and `music`.

The **track artist** of a track is the one `154` REQ-4c already defines: its first separated artist,
else its artist credit, else the album artist.

- [ ] **REQ-15 (Either artist)**: For a track of an album that is not a compilation, a candidate's
      artist must pass when it matches the album artist **or** the track artist, everywhere the
      matcher judges an artist (the channel, a `feat.` clause, an artist named in the title). The
      0.85 threshold and the title, duration and version rules do not change. A compilation is
      unchanged: only the track artist counts, never *Various Artists*.
- [ ] **REQ-16 (Search by the track artist first)**: When the two artists differ after
      normalization, the song and video searches must ask with the track artist. When no candidate
      passes, the same two searches must be made once with the album artist before the later steps.
      The album fallback (REQ-6a) keeps finding the album under the album artist, and REQ-11's search
      uses the track artist.
- [ ] **REQ-17 (Re-recordings are versions)**: `re-recorded`, `rerecorded` and `re-record` are one
      version marker, however either side spells it: a candidate naming it is refused for a track
      whose title, album title and recording disambiguation do not. `Remastered` stays ignored.
- [ ] **REQ-18 (Corpus 0.6.0)**: Starship, *Greatest Hits (Ten Years and Change 1979-1991)* (12
      tracks, five of them credited to Jefferson Starship) must be recorded as a fixture with its
      acceptable videos marked, including what REQ-16's second search sees. `We Built This City`
      (278 s) is kept as a known miss. `measure-matching` is re-run over the whole corpus and the
      numbers go into the Amendments.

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
- [x] **NFR-6 (0.5.0 keeps NFR-1, NFR-2 and NFR-4)**: Precision stays 100 % in both scenarios with
      the 0.5.0 corpus, and every automatic match in a fresh `ptor` export keeps its chosen video,
      recorded in the Amendments. Nothing re-matches on its own: tracks already in `no_match` or
      already picked by hand stay as they are.
- [x] **NFR-7 (YouTube request budget)**: REQ-11 adds at most two search requests per track, and
      only for a track with no passing candidate after the earlier steps. Every request goes through
      the YouTube pacer (`149`, 5 s). A bot check, a 429 or an abort in REQ-11's searches propagates
      as it does from the first search (the queue is held per `149`). Any other error keeps the
      candidates already found, and the track reads `no_match` as it would without the step.

- [ ] **NFR-8 (0.6.0 keeps NFR-1 and NFR-4)**: Precision stays 100 % in both scenarios with the
      0.6.0 corpus. Every automatic match in a fresh `ptor` export keeps its chosen video, except one
      whose chosen candidate names a re-recording the track does not (REQ-17); each such track is
      listed in the Amendments. Nothing re-matches on its own and no filed file is touched.
- [ ] **NFR-9 (YouTube request budget)**: A track whose two artists are equal after normalization
      makes the same requests as in 0.5.0. A track whose artists differ adds at most two search
      requests, only when the first two chose nothing. REQ-16's second search follows NFR-7's pacing
      and error rules.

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

Amendments 0.5.0 adds nothing to this delta: REQ-10 to REQ-14 live entirely inside `music`.
Candidates are still reported through `musicTrackMatched` with the same fields, and a candidate's
album still never leaves `music`.

Amendments 0.6.0 adds one field to the same service-only type:

```graphql
type MusicTrackDownloadDetails {
  # existing fields unchanged
  """The track artist, when the album is not a compilation and it differs from artistName. Null otherwise."""
  trackArtistName: String
}
```

`artistName` keeps its meaning (the album artist; the track artist for a compilation). `music` treats
`null` and an empty string the same: only `artistName` exists. No error key, operation or queue
payload changes.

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
- [x] **AC-12**: `bin/npm music run measure-matching` over the corpus with REQ-14's fixtures prints
      100 % precision in both scenarios. On the 13 albums measured in 0.3.0, no track that matched
      there misses. The full output is recorded in the Amendments.
- [x] **AC-13**: A fresh acquisition of `It Isn't It Wasn't, It Ain't Never Gonna Be` (290 600 ms)
      on *I Will Always Love You: The Best Of Whitney Houston* chooses Aretha Franklin's album edit
      (`IZhd9nU5iqo`) or the plain `SONG` (`27k5GRBaODc`), never a `Radio Mix`.
- [x] **AC-14** (struck, see Amendments 0.5.0 live pass): A fresh acquisition of Vomitron `Kalinka` and `The Soviet Mind Game` on *No NES for
      the Wicked (Reset)* chooses the band's own videos (`aH6G_IDIuRw`, `KsDheXMrBqs`). If REQ-14's
      recording shows that no search returns them, this criterion is struck in the Amendments with
      that evidence.
- [ ] **AC-15**: A fresh acquisition of UB40 `The Earth Dies Screaming` (278 307 ms) and Whitney
      Houston `I Learned From the Best` (237 000 ms), on the albums above, chooses the Topic `(Edit)`
      (`3kiUC_g5jjs`) and the `(Radio Edit)` (`AAvWHCGUzBI`). The same rule as AC-14 applies if
      YouTube Music does not list them.
- [ ] **AC-16 (failure path)**: A fresh acquisition of Vomitron `Filtered Blow`, `Troika`,
      `Bradinksy` and `Korobeyniki` still reads `error.music.no_match`; the re-uploads (WeirdcongLP)
      and the remixes (Xenysys) are listed but not chosen. UB40 `Sing Our Own Song` never chooses the
      UB40VEVO clip (`OiE1Ir0Gnxc`, 269 s against 247.4 s).
- [x] **AC-17 (failure path)**: With a bot check answered during REQ-11's searches (a stubbed search
      or a unit test with recorded data), the queue is held exactly as when the first search is
      blocked. With any other error there, the track reads `no_match` with the earlier candidates.
- [x] **AC-18**: `bin/npm music test` covers REQ-13 and REQ-10a. For REQ-13, `Bradinksy` scores the
      same title as `Bradinsky`, and a word two edits away does not. For REQ-10a, `(Hip Hop Radio Mix)`
      and `(House Radio Mix)` are refused for a track that does not name them, while `(2019 Mix)`,
      `(Stereo Mix)` and `(Radio Edit)` still pass.
- [x] **AC-19**: NFR-6's check over a fresh `ptor` export reports the same chosen video for every
      automatically matched track; the count is recorded in the Amendments.

- [x] **AC-20**: Fresh acquisitions of `Jane`, `Find Your Way Back`, `Stranger`, `No Way Out` and
      `Layin' It on the Line` on the REQ-18 album each choose a Jefferson Starship `SONG` within the
      duration window (observed 2026-12-11: `3sG1e9aRQEE`, `Ax0lwua4bqw`, `GgjmQxjW288`,
      `oU1g8QYIHc8`, `cfYbhPM8wKk`). Verified 2026-12-11 over live search results, not by a
      download.
- [x] **AC-21**: On the same album, the tracks credited to Starship (`Sara`, `Nothing's Gonna Stop
      Us Now` and the rest) still match as before, never to a re-recording.
- [x] **AC-22 (failure path)**: A track whose only candidates within the duration window are
      `(Re-Recorded)` ones reads `error.music.no_match`; they are listed and can be picked by hand. A
      track titled `… (Re-Recorded)` still matches a `(Rerecorded)` result.
- [x] **AC-23 (failure path)**: A candidate by an artist that is neither the album artist nor the
      track artist is refused, and a compilation track is never matched under *Various Artists*.
- [x] **AC-24**: `bin/npm music run measure-matching` over the corpus with REQ-18's fixture prints
      100 % precision in both scenarios, and no track that matched in 0.5.0's measurement misses,
      except by REQ-17, listed in the Amendments.
- [x] **AC-25**: NFR-8's check over a fresh `ptor` export reports its counts in the Amendments.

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
- **Re-uploads and remixes by another channel (0.5.0).** `Vomitron - Filtered Blow` on WeirdcongLP
  or `Tetris (Bradinsky) METAL Remix - Vomitron` on Xenysys have the shape covers and tributes have.
  Accepting the artist named only in the title (0.5 today) or a `remix` from another channel would
  break NFR-1. They stay hand picks.
- **Widening the `VIDEO` window (0.5.0).** The UB40VEVO clip of `Sing Our Own Song` is 8 % longer
  than the track because of its intro and outro; the 0.2.0 sweep keeps `VIDEO` at `max(3 s, 2 %)`.
- **Splitting the track's own artist credit (0.5.0).** A credit such as `Aretha Franklin & Whitney
  Houston` on the track side was not observed. REQ-10 covers only the candidate's title.
- **Shorter edits no catalog result matches (0.6.0).** Starship `We Built This City` is 278 s on the
  compilation and 292 to 299 s in every result seen. No duration window changes; it is a hand pick.
- **Other re-issue wordings (0.6.0).** `Taylor's Version` and similar labels are not covered by
  REQ-17; none was observed.

## Amendments

### 0.6.0 (2026-12-11, album artist against track artist)

Asked by the user, from Starship's *Greatest Hits (Ten Years And Change 1979-1991)* in production
(`ptor`, read-only), registered from Spotify. Six of its twelve tracks read `error.music.no_match`
and were picked by hand.

**Why.** Five are credited to Jefferson Starship on an album filed under Starship. The matcher is
given only the album artist for an album that is not a compilation, so correct `SONG` results at the
right duration were stored and rejected on the artist alone. Running the 0.5.0 matcher on
2026-12-11 with each name: as `Starship` all five find nothing, as `Jefferson Starship` all five
match. The sixth, `We Built This City`, is a duration miss (see Out of Scope). The same data showed
`(Re-Recorded)` results passing the filter for `Sara`; they were not chosen, but could have been.

For `Find Your Way Back`, `Stranger`, `No Way Out` and `Layin' It on the Line` the user picked the
official video, 10 to 44 s longer than the track. REQ-15 would choose the record's audio instead.

**What changed.** REQ-15 to REQ-18, NFR-8, NFR-9, the `trackArtistName` field, AC-20 to AC-25 and
two Out of Scope entries. `api` and `music`; `web` is unchanged. Status leaves `Implemented` until
0.6.0 is implemented and measured (done 2026-12-11).

**Measured (2026-12-11).**

- *Fixture (AC-24).* `starship-greatest-hits-ten-years-and-change-1979-1991.json`, recorded from the
  12 tracks of album 2220 with the `trackArtistName` `api` sends (`Jefferson Starship` for tracks 1
  to 5, none for the rest). With it, `measure-matching` covers 17 albums and 238 tracks:
  - as searched: precision 100.0 %, recall 97.0 % (tp 225, fp 0, fn 7, tn 6);
  - song results removed: precision 100.0 %, recall 92.0 % (tp 103, fp 0, fn 9, tn 126);
  - the other 16 albums lose no track against 0.5.0.
  `We Built This City` stays a known miss (278 s against 292 to 299 s). The first run of the
  second scenario found one wrong pick, the official video of `Nothing's Gonna Stop Us Now` (268 s
  against 270 s, channel `Starship`); it was added to `acceptable` under the fixture's own rule
  (artist's official video, same title and length).
- *Production (NFR-8, AC-25).* Every automatically chosen track of `ptor` (1,914) was re-scored from
  its stored candidates with the 0.5.0 and the 0.6.0 scorer, `trackArtistName` computed as `api`
  does (126 tracks carry one). 1,911 picks are unchanged; 3 change. The stored candidates are the
  passing ones only and carry no album, so this checks regressions, not new matches.

  | Track | Chosen before | Chosen now |
  | :-- | :-- | :-- |
  | `Dawn of Victory` | `QKl9JL1hXWY`, `Rhapsody Of Fire`, `(Re-Recorded)` | `aHolTqDXipc`, `Rhapsody` |
  | `Dargor, Shadowlord of the Black Mountain` | `9Kv6x2wzshg`, `(Re-Recorded)` | `AeiDiM7GF8s`, `Rhapsody` |
  | `Holy Thunderforce` | `JIk1HN6ehko`, `(Re-Recorded)` | `E20BIb6ULQg`, `Rhapsody` |

  All three are explained by REQ-17 and REQ-15 together: the old pick is a re-recording, and the
  replacement is the original on the channel of the credited artist (`Rhapsody`, the album artist
  being `Rhapsody of Fire`). This corrects the 2026-12-11 remark above that no re-recording had been
  chosen. The three files already in the library are untouched: nothing re-matches a `COMPLETED`
  track.

### 0.5.0 (2026-12-10, candidates that never reach the list)

Asked by the user, from cases in production (`ptor`, read-only, 2026-12-09). Working notes with
every case, its stored candidates and the video the user picked:
`docs/spec/music/notes-youtube-match-misses.md`.

**Why.** In most of these cases the scorer would accept the right video, but the video never
becomes a candidate:

- Whitney Houston *I Learned From the Best* (`(Radio Edit)`, 237 s): the song search returns only
  the 260 s album version and longer mixes.
- UB40 *The Earth Dies Screaming* (`(Edit)`): the installation holds 25+ versions of this title.
- Vomitron `Kalinka` and `The Soviet Mind Game`: these exist only as videos on the band's channel.

Both compilations hold tracks the 0.4.0 album fallback should have read, and it did not. One case is
a scorer miss: an Aretha Franklin `SONG` credits Whitney Houston only in `(feat. …)`, which the
scorer drops. One case is a catalog typo (`Bradinksy`).

**What changed.** REQ-10, REQ-10a (user decision: named mixes become version markers), REQ-11 to REQ-14, NFR-6, NFR-7, AC-12 to AC-19, and three Out of Scope entries.
`music` only; the contract delta is unchanged. Status leaves `Implemented` until 0.5.0 is implemented
and measured.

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

**REQ-12 diagnosis (2026-12-10, dev stack, live YouTube Music).** The two compilations miss for
different reasons.

- *UB40*: the album search for `UB40 The Very Best of UB40: 1980-2000` answers "No results", with or
  without the `:`. YouTube Music titles the record `The Very Best Of UB40` (`MPREb_rHkYd83bn17`), and
  the trailing `1980-2000` also puts it under `plausibleRecord`'s 0.85 (0.80). The cause is the year
  range at the end of the album title.
- *Whitney Houston*: the fallback already finds and reads `MPREb_6byOIsxbQWd`. That standard edition
  holds neither reported track, and 17 of its 18 rows are `video`, which the fallback skips. Both
  tracks are on the `(Deluxe Edition)` (`MPREb_SDLjCCktue2`), listed only under "Other versions" on
  the album page: `It Isn't…` as a song (`zsH4Eld6q_U`), `I Learned From the Best (Radio Edit)` as a
  video row (`YFVnVuTcz9I`).
- *Video rows stay skipped.* An album page gives a video row the album's audio duration, not the
  video's: `cWl69ZOINfE` reads 279 s on the page and is 264 s, `OiE1Ir0Gnxc` reads 248 s and is 268 s.
  Accepting them would pass the duration check on a number that is not the file's, and would choose
  the clip AC-16 forbids.

**Change:** the album title used for the fallback and for REQ-11 also loses a trailing year range.
"Other versions" is not followed: it would add no match for the reported tracks.

**REQ-10 wording.** A trailing clause counts for `feat.`, `ft.` and `featuring`. `with` counts only
inside brackets, because a bare trailing `with` is part of ordinary titles.

**NFR-6 production check (2026-12-10, AC-19).** Data: `ptor`'s backup of 2026-12-10 01:51, loaded
into a throwaway database (`ptor` itself was stopped and not started). 1025 of 1025 automatically
matched tracks keep the same chosen video: the 0.4.0 scorer and the 0.5.0 scorer agree on every one,
and both agree with the stored choice. Stored candidates carry no album, as in the 0.2.0 check.

**Measurement (AC-12, 2026-12-10).** `bin/npm music run measure-matching`, 16 albums, 226 tracks.

| Scenario | Precision | Recall | tp | fp | fn | tn |
| :-- | :-- | :-- | :-- | :-- | :-- | :-- |
| as searched | 100.0% | 96.8% | 214 | 0 | 7 | 5 |
| song results removed | 100.0% | 91.7% | 99 | 0 | 9 | 118 |

- Misses as searched: Soda Stereo - Té para 3; UB40 - Can't Help Falling in Love; Vomitron - Filtered Blow; Vomitron - Troika; Vomitron - Bradinksy; Vomitron - Korobeyniki; Whitney Houston - My Love Is Your Love.
- Misses with song results removed: Daft Punk - Aerodynamic; Pink Floyd - Time; Pink Floyd - Money; Pink Floyd - Us and Them; Queen - Seaside Rendezvous; Vomitron - Filtered Blow; Vomitron - Troika; Vomitron - Bradinksy; Vomitron - Korobeyniki.
- Over the 13 albums of 0.3.0 alone the output is identical to the one taken before any 0.5.0 edit
  (as searched 100 % / 99.4 %, songs removed 100 % / 93.5 %): no track lost.
- The new fixtures first read 19 "wrong picks" with song results removed. All were the artist's
  official video of the same title and length, chosen identically by the 0.4.0 scorer. They were
  added as acceptable, judged by channel, title and duration, not by listening.
- One corpus test counted any non-`SONG` acceptable result as an official video; it now counts only
  `VIDEO`, so the four re-uploads stay known misses (REQ-14).

**Live pass (2026-12-10).** `searchYoutubeMusic` and `scoreCandidates` over the REQ-14 recording,
the same code the job's matching step runs. No acquisition was run.

| Track | Chosen | Criterion |
| :-- | :-- | :-- |
| It Isn't It Wasn't, It Ain't Never Gonna Be | `IZhd9nU5iqo` | AC-13 holds |
| Kalinka, The Soviet Mind Game | none; the band's videos are returned by no search | AC-14 struck |
| The Earth Dies Screaming, I Learned From the Best | none; `3kiUC_g5jjs` and `AAvWHCGUzBI` are returned by none of the matcher's searches | AC-15 open |
| Filtered Blow, Troika, Bradinksy, Korobeyniki | none | AC-16, partly |
| Sing Our Own Song | `1SEPlc0YPeU`, the record's audio (239 s), not the clip | AC-16, partly |

- **AC-15** stays open instead of struck: YouTube Music does list both videos. A song search that
  adds `Edit` or `Radio Edit` to artist and title returns them, which no step of the matcher does.
  Decided by the user (2026-12-10): that search is not added; both tracks stay hand picks.
- **AC-16** stays open on one clause: `Bradinksy`'s and `Korobeyniki`'s remixes are returned by the
  search but are not among the 5 candidates kept, so they are not listed to the user. Nothing wrong
  is chosen.

