# Notes: YouTube Music matches that fail although a right video exists

Working notes for a future spec (not yet numbered). Source: read-only inspection of the `ptor`
install on 2026-12-09 (`music_tracks`, `music_track_candidates`) plus YouTube oEmbed. Nothing was
run against YouTube from dev; every cause below is a reading of `services/music/src/match/`,
not a measurement. The stored candidates are those of the original automatic run.

## Cases

| # | Track (album) | Track facts | Video the user picked | What the matcher saw |
| :-- | :-- | :-- | :-- | :-- |
| 1 | I Learned From the Best (I Will Always Love You: The Best Of Whitney Houston) | Whitney Houston, 237 s | `AAvWHCGUzBI`, "(Radio Edit)", Whitney Houston - Topic | Never a candidate. Candidates were the original album version 260 s, "HQ2 Radio Mix" 264 s, official video 267 s: all fail duration (window about 9.5 s) |
| 2 | It Isn't It Wasn't, It Ain't Never Gonna Be (same album) | credit Whitney Houston, 290.6 s | `IZhd9nU5iqo`, "(Album Edit) (feat. Whitney Houston)", channel Aretha Franklin, 290 s | Was a candidate, score 0.70, `passed` false: artist 0 |
| 3 | Filtered Blow, Troika (No NES for the Wicked (Reset), Vomitron) | 18.9 s, 45.5 s | `oWXJPoSOs6A`, `sj3sLCsvjnQ`, "Vomitron - Title", channel WeirdcongLP | Were candidates, score 0.85, `passed` false: UPLOAD, artist only in title (0.5) |
| 4 | Kalinka, The Soviet Mind Game (same) | 55.1 s, 50.6 s | `aH6G_IDIuRw`, `KsDheXMrBqs`, channel Vomitron, titles `"X" (Tetris METAL Interpretation) - No NES For The Wicked (Reset)` | Never a candidate (Kalinka: only other artists' Kalinka; Soviet: re-uploads only). Would score about 1 if it were |
| 5 | Bradinksy, Korobeyniki (same) | 70.7 s, 51.9 s | `RtrP3JUaS-o`, `krNeMN6bbrY`, channel Xenysys, `Tetris (X) METAL Remix - Vomitron (...)` | Not matchable by design: third-party channel, `remix` marker, name inside brackets. MusicBrainz title `Bradinksy` is a typo of `Bradinsky` (two letters swapped, outside REQ-4's one-edit rule) |
| 6 | Sing Our Own Song (The Very Best of UB40: 1980-2000) | UB40, 247.4 s | `OiE1Ir0Gnxc`, UB40VEVO clip, 269 s | Was a candidate, score 0.83, `passed` false: VIDEO window `max(3 s, 2 %)` about 5 s, clip is 21.6 s longer (intro/outro). No audio-only candidate near 247 s |
| 7 | The Earth Dies Screaming (same album) | UB40, 278.3 s, status `ERROR` | `3kiUC_g5jjs`, "(Edit)", UB40 - Topic | Never a candidate. Candidates: Ken Boothe version 303 s (0.94, other album), VIDEO 264 s, three re-uploads. Installation holds 25+ versions of this title |

## Causes found

- **C1. Featured artist is thrown away (case 2).** `normalizeTitle` drops `(feat. X)` / `(with X)`
  brackets (`FEAT_PREFIX`), and `channelSimilarity` only compares the channel. A duet credited to
  one artist but published under the other's channel can never pass. The information that would
  pass it is in the title.
- **C2. The right candidate never enters the list (cases 1, 4, 6-audio, 7).** Dominant cause.
  `searchYoutubeMusic` takes one song search and one video search for `"<artist> <title>"`; a
  title with many versions (Earth Dies Screaming, Sing Our Own Song) or tracks that exist only as
  videos (Vomitron) is not surfaced.
- **C3. The album fallback did not rescue cases 1, 6 and 7.** `searchAlbumTracks` should have found
  *I Will Always Love You: The Best Of Whitney Houston* and *The Very Best of UB40: 1980-2000*.
  Both album titles contain `:` and "Best Of". Unverified hypotheses: `plausibleRecord` rejects
  the name; the album search item's `author` is absent or not the artist so `sameArtist` fails;
  `strapline_text_one` is not the plain artist name; the YouTube Music album is titled otherwise.
  For Vomitron the fallback cannot help at all: those tracks are videos, not album songs.
- **C4. Official clip longer than the audio (case 6).** A `VIDEO` from the artist's own channel,
  same title, 8 % longer than the track. Correctly refused by the window; only a manual pick
  resolves it. Do not widen the `VIDEO` window (spec 139 keeps it narrow on purpose).
- **C5. Third-party re-uploads and remixes (cases 3, 5).** Refused by design (spec 126): artist
  only in the title scores 0.5, `remix` is a version marker. No safe automatic rule found.
- **C6. Title typo in the catalog (case 5).** `Bradinksy` against `Bradinsky`: transposition, not
  one edit. REQ-4 would need an adjacent-transposition rule; low value on its own.

## Candidate requirements (not decided)

1. Count a name inside `(feat. …)` / `(with …)` / `ft.` as an accepted artist for `artistScore`,
   without lifting the version-marker veto. Fixture: case 2.
2. When there is no `chosen`, run a second search that adds the album title to the query (video
   and song), merge, rescore. Targets cases 4 and 7. Needs a measurement that it returns the
   expected videos (`scripts/search-track.ts`).
3. Diagnose and fix `searchAlbumTracks` for colon-bearing compilation titles. Targets cases 1, 6
   and possibly 7. One dev run on those two albums decides which hypothesis in C3 holds.
4. Optional: allow an adjacent transposition as one edit in REQ-4's typo rule.
5. Explicit non-goals: widening the `VIDEO`/`UPLOAD` window, accepting re-uploads or remixes from
   other channels (C4, C5).

## Open points

- Confirm C3 by running `search-track.ts` in dev with these tracks, album and duration.
- Confirm the durations of `AAvWHCGUzBI`, `IZhd9nU5iqo`, `3kiUC_g5jjs` (oEmbed gives no duration).
- Each fix must go through `measure-matching` and be recorded in the spec's Amendments (AC-18);
  add cases 1-7 as `fixtures/matching/` entries (`record-matching.ts`).
- Spec numbers 149 and 150 are taken; this one would be 151 or later.
