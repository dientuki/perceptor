---
title: Readable music track titles and artist names
spec_version: 0.3.0
author: Juan "Dientuki" Farias
created_at: 2026-12-15
last_updated: 2026-12-15
status: Implemented      # Draft | Approved | Implemented | Superseded
services: [api, web]
---

# SPEC: Readable music track titles and artist names (`spec.md`)

## Context & Goal

A music album's track titles and artist names come from its catalog (`125`, `142`), and some
catalogs only have them in Japanese script. Album 4392 on ptor (*TV Animation "sola" Original Sound
Track: ソウキュウノハテ*, MusicBrainz release `e5892742-0564-40fc-be45-ff576212cb42`) has 43
tracks: 40 titles in katakana only (ソウゲンノカゼ, ワラベウタ…), one with kanji
(`敏感な風景 ~Short size~`), and most tracks credited to 藤間仁 (artist 302). No catalog Perceptor
reads has another spelling, and MusicBrainz's sort name for that artist is the same kanji. The
album page, `/downloads`, the filed tags and the library file names all carry the Japanese script,
which the user cannot read.

What the user wants is the same names in Latin letters: ソウゲンノカゼ as `Sougen no Kaze`. That is
a transliteration (romaji), not a translation. The style the user checked is the one a full-album
video of this soundtrack uses (`https://www.youtube.com/watch?v=Av44Dsq-zaE`): Hepburn spelling,
long vowels written out (`Fuukei`, `Yuukyuu`), words separated, particles in lower case and every
other word capitalized.

This feature adds a "Convertir a legible" button beside the track list's title header whenever a
track title or a credited artist of the album is in Japanese. It proposes every such name in
romaji, the owner reviews and saves, and the saved name becomes the effective one: shown, tagged and
used for the library file and folder names of everything filed afterwards. The catalog name stays
stored underneath for every match. This is the sibling of `144` 0.2.0's hand album title, with the
same split (effective value, catalog value for matching). It touches the Register stage (the track
and artist rows) and the filing and retag of the Transcode stage (`128`, `144`, `154`); the pipeline
table keeps its status.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Japanese name)**: A track title or an artist name is *Japanese* when it holds at
      least one character of the Han (kanji), Hiragana or Katakana scripts, alone or mixed with
      Latin text (`敏感な風景 ~Short size~`). Every other script counts as readable (decided
      2026-12-15). A name is judged on its effective value, so one with a readable name (REQ-4) no
      longer counts.
- [ ] **REQ-2 (The button)**: On the album page, beside the track list's title header, a "Convertir
      a legible" button shows to any owner while at least one track title of the album, or the
      name of at least one artist the album's tracks credit (`154`'s track artists) or the album
      artist, is Japanese. Otherwise no button shows.
- [ ] **REQ-3 (Proposal)**: The button opens a table of every Japanese name of the album, in two
      groups: the tracks (position, catalog title, editable proposed title) and the artists
      (catalog name, editable proposed name), each artist listed once however many tracks credit
      it. The conversion:
      - writes kana in Hepburn romaji, long vowels written out with their vowel (ソウゲン →
        `Sougen`, ユウキュウ → `Yuukyuu`), the long-vowel mark `ー` repeating the previous vowel, a
        small `ッ` doubling the next consonant;
      - writes kanji by their reading, from a Japanese reading dictionary shipped with Perceptor.
        A reading can be wrong, names most of all, which is why the owner reviews every row;
      - for a title, splits words, writes the particles `no`, `ni`, `wo`, `to`, `de`, `ga`, `wa`,
        `he`, `mo` in lower case and capitalizes every other word (ソウゲンノカゼ →
        `Sougen no Kaze`);
      - for an artist, writes a person's name in the catalog's order, each part capitalized
        (藤間仁 → `Touma Hitoshi`, the dictionary's reading);
      - leaves every non-Japanese part as it is (`敏感な風景 ~Short size~` →
        `Binkan na Fuukei ~Short size~`).
      Building the proposal makes no request outside `api`.
- [ ] **REQ-4 (Save)**: Nothing is stored until the owner saves. Saving stores each non-empty row as
      that track's readable title or that artist's readable name (trimmed; titles 1 to 1024
      characters, names 1 to 512); an empty row stores nothing, and a row equal to the catalog value
      removes the readable one.
- [ ] **REQ-5 (An artist's name is the artist's)**: An artist's readable name belongs to the artist
      row, which is one per artist installation-wide (`168`). It applies wherever that artist
      appears, for every user: its page, Mi música, every album and track that credits it. Any
      owner of an album that credits the artist may set or remove it.
- [ ] **REQ-6 (Readable wins for display, tags and files)**: While a track or an artist has a
      readable value, its effective value is that one, for every user: the album and artist pages,
      Mi música, playlists, `/downloads`, the YouTube candidate dialog, and every filing and retag:
      the `TITLE`, `ARTIST`, `ARTISTS` and `ALBUMARTIST` tags and the file and folder names `128`
      builds. A track's artist credit is shown and tagged with each credited artist's effective
      name. The album page shows the catalog value smaller, under the readable one.
- [ ] **REQ-7 (Catalog values for matching)**: The catalog values stay stored (`MusicTrack.title`,
      `MusicArtist.name`) and are what every match uses: the YouTube search and scorer (`126`,
      `139`, track and artist), the torrent ranking and file match (`131`, `132`), `162`'s pairing,
      `150`'s tracklist comparison, `148`'s MusicBrainz match, `129`/`161`'s entry matching,
      `140`'s catalog linking and `168`'s namesake merge. A readable value never makes a match fail
      or succeed. One exception since 0.3.0: `162` REQ-21 compares a disc video's segment titles with
      a track's readable title as well as its catalog one, only to seed the review table that the
      owner confirms by hand.
- [ ] **REQ-8 (Catalog never overwrites it)**: Enrichment (`142`, `148`), the metadata backfill, a
      discography re-read (`145`), `155`'s tracklist re-read and `168`'s merge never change or
      remove a readable value. A tracklist replaced by an edition switch (`151`) or by `155`
      replaces the tracks, and their readable titles go with them. When `168` merges two artist
      rows, the surviving row keeps its own readable name, or takes the other row's when it has
      none.
- [ ] **REQ-9 (Already filed: tags, never paths)**: A file Perceptor already filed keeps its file
      name and its folder: no file or folder is renamed by this feature (constitution Article XII).
      Saving marks for a retag (`154`'s owed-retag mark, which `163` and `168` already use) every
      album that holds a filed track whose effective title or credited artist changed, so their
      tags follow once each album is idle. Only what is filed afterwards gets the readable names in
      its path. As a consequence, a Japanese artist's albums filed before and after the change sit
      under two different artist folders. An adopted file is never touched (`128`).
- [ ] **REQ-10 (Same refusals as a hand album title)**: Saving is refused while the album has a
      clean, retag, edition switch or folder rename running, with the refusal `144`'s
      `setMusicAlbumTitle` gives. Another album of a renamed artist that is busy is not refused: its
      retag waits for it to be idle, as the owed-retag sweep already does. Opening the table is
      never refused.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Offline)**: The conversion runs inside `api` with no network request and no key
      (constitution Article XIII is not involved). The reading dictionary ships in the `api` image.
      `music` and `worker` are unchanged: the filing and the retag already write whatever names
      `api` sends.
- [ ] **NFR-2 (Migration)**: The two new columns are nullable, with no backfill. Nothing has a
      readable value until an owner saves one.
- [ ] **NFR-3 (Tests where failure is silent)**: Unit tests must cover REQ-1's judgement (katakana,
      hiragana, kanji, mixed with Latin, Latin only, Hangul read as readable) and REQ-3's
      conversion over album 4392's 41 Japanese titles, with the spellings of the video above as
      expected values (`ソウゲンノカゼ` → `Sougen no Kaze`, `敏感な風景 ~Short size~` →
      `Binkan na Fuukei ~Short size~`); a title the dictionary reads differently from the video is
      recorded in the test as a known difference, not hidden. They also cover REQ-7 (every matcher
      keeps the catalog values), REQ-6 (filing and retag tags and paths use the effective ones) and
      REQ-9 (the albums marked for a retag after an artist is renamed).

## GraphQL Contract Delta

```graphql
type MusicTrack {
  # `title` now returns the effective title (REQ-6)
  """The catalog's title, whatever the readable title says."""
  catalogTitle: String!
  """True while the track has a readable title (REQ-4)."""
  titleEdited: Boolean!
}

type MusicArtist {
  # `name` now returns the effective name (REQ-5, REQ-6)
  """The catalog's name, whatever the readable name says."""
  catalogName: String!
  """True while the artist has a readable name (REQ-4)."""
  nameEdited: Boolean!
}

type MusicAlbum {
  """REQ-2: a track title or a credited artist's name of this album is Japanese."""
  hasJapaneseNames: Boolean!
}

type MusicReadableTrackProposal {
  trackId: Int!
  discNumber: Int!
  position: Int!
  catalogTitle: String!
  proposedTitle: String!
}

type MusicReadableArtistProposal {
  artistId: Int!
  catalogName: String!
  proposedName: String!
}

type MusicReadableNames {
  tracks: [MusicReadableTrackProposal!]!
  artists: [MusicReadableArtistProposal!]!
}

input MusicReadableTrackInput {
  trackId: Int!
  """Null, empty or equal to the catalog title removes the readable title."""
  title: String
}

input MusicReadableArtistInput {
  artistId: Int!
  """Null, empty or equal to the catalog name removes the readable name."""
  name: String
}

type Query {
  """REQ-3. Only the Japanese names, tracks in disc and position order; both lists empty when none."""
  musicReadableNames(albumId: Int!): MusicReadableNames!
}

type Mutation {
  """REQ-4. Returns the album with its tracks and artists as saved."""
  setMusicReadableNames(
    albumId: Int!
    tracks: [MusicReadableTrackInput!]!
    artists: [MusicReadableArtistInput!]!
  ): MusicAlbum!
}
```

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| The caller does not own the album | existing ownership refusal | its existing copy |
| A `trackId` outside the album | `BadRequestException`, `error.music.track_not_in_album` (**new**), params `{ trackId }` | `Ese tema no es de este álbum; actualizá la página.` |
| An `artistId` that is neither the album artist nor credited by one of its tracks | `BadRequestException`, `error.music.artist_not_in_album` (**new**), params `{ artistId }` | `Ese artista no figura en este álbum; actualizá la página.` |
| A title over 1024 characters or a name over 512 | `BadRequestException`, `error.music.readable_name_too_long` (**new**), params `{ name }` (the catalog value) | `«{name}» quedó demasiado largo.` |
| Saving while the album's clean, retag, edition switch or rename runs (REQ-10) | `144`'s existing refusal for `setMusicAlbumTitle` | its existing copy |

`web` shows a refusal in the table and keeps the rows as edited. A save is all or nothing.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrack` | `titleOverride String? @db.VarChar(1024)`: the readable title | nullable | No |
| `MusicArtist` | `nameOverride String? @db.VarChar(512)`: the readable name | nullable | No |

## Acceptance Criteria

- [ ] **AC-1**: Album 4392's page shows "Convertir a legible" beside the track list's title
      header. An album whose titles and artists are all Latin shows no button.
- [ ] **AC-2**: Pressing it lists 41 tracks, with `ソウゲンノカゼ` proposed as `Sougen no Kaze`,
      `ワラベウタ` as `Warabe Uta` and `敏感な風景 ~Short size~` as `Binkan na Fuukei ~Short size~`,
      and one artist, `藤間仁`, with a romaji proposal. Tracks 42 and 43 and the artist `Ceui` are not
      listed. No request left `api` (its log and the browser's network panel show none to an
      outside host).
- [ ] **AC-3**: After saving, the album page shows `Sougen no Kaze` with `ソウゲンノカゼ` smaller
      under it and the saved artist name on its tracks; `/downloads` and artist 302's page show the
      readable values; the button is gone.
- [ ] **AC-4**: After saving, track 2 reads `title: "Sougen no Kaze"`, `catalogTitle:
      "ソウゲンノカゼ"`, `titleEdited: true`, and the YouTube candidate search for that track
      (`126`) still searches with `ソウゲンノカゼ` and `藤間仁` (visible in `music`'s log).
- [ ] **AC-5**: A track of album 4392 filed after the save has `Sougen no Kaze` in its file name and
      its `TITLE` tag, and the saved artist name in `ARTIST`.
- [ ] **AC-6**: Given a track already filed before the save, the album is marked for a retag; once
      it runs, the file's `TITLE` and `ARTIST` tags read the readable values and its path is
      unchanged.
- [ ] **AC-7**: Emptying a saved row and saving again shows the catalog value again, with
      `titleEdited`/`nameEdited` false, and the button returns.
- [ ] **AC-8**: "Volver a buscar en MusicBrainz" (`148`) and "Actualizar discografía" (`145`) keep
      every readable value.
- [ ] **AC-9 (failure)**: Saving while the album's retag runs is refused with `144`'s refusal, the
      table keeps its rows, and nothing changed.
- [ ] **AC-10 (failure)**: `setMusicReadableNames` sent through GraphQL with a track of another album,
      or an artist the album does not credit, is refused with its key, and nothing changed.

## Out of Scope

- **Translation.** `Sougen no Kaze` is how the title sounds, not what it means. Translating needs an
  external service or a person.
- **Converting without the owner.** Nothing is written until the owner saves: a kanji reading can
  be wrong, and a wrong name would be filed.
- **Renaming files or folders already filed.** Tags only (REQ-9). Renaming filed paths would need a
  new Article XII exception, as `144` 0.2.0 needed one for the album folder; a later spec can add a
  "rename library paths" action once the readable names exist.
- **The album title.** `144` 0.2.0's hand album title already lets an owner replace
  `ソウキュウノハテ`; this button does not propose it.
- **Taking names from elsewhere** (a video description, a MusicBrainz translated tracklisting, the
  artist's sort name). The conversion covers the case without any outside source.
- **Scripts other than Japanese.** Hangul, Cyrillic and the rest count as readable (REQ-1).
- **Using readable values for matching.** Every matcher keeps the catalog values (REQ-7), except
  `162` REQ-21's review seeding (0.3.0).

## Amendments

### 0.2.0 — 2026-12-15 (found by running the converter on real albums)

- REQ-3's example `藤間仁 → Fujima Jin` is `Touma Hitoshi`: the IPADIC reading decides, and the owner's review is what corrects a name.
- REQ-3's particle list also covers `yo`, `dake` and `yori`; a particle that opens a run after Latin text (`Paradeが生まれる` → `Parade ga Umareru`) is lower case; a word starts after a verb, adjective, auxiliary, adverb or adnominal when a kanji is involved, a hiragana → katakana change of two or more characters is a word break, `ー` repeats the previous vowel, a space separates a converted run from adjacent ASCII letters or digits and follows `!`/`?` before a Japanese run, and `、`/`。` are written `, `/`. `. Measured on album 4392's 41 titles: 27 exactly as in the video, the rest differ by word breaks or the video's own errors (pinned in `romaji.spec.ts`).
- Known gap, not fixed: REQ-1 stops counting a converted name, so once every name is converted the button is gone and the table cannot be opened to empty a row (AC-7 as written is reachable only while another name is still Japanese, or through GraphQL). A later spec should keep the button while any override exists.

### 0.3.0 — 2026-12-15 (`162` 0.5.0)

- REQ-7 gains one exception: `162` REQ-21 pins a disc video's segment to a track whose readable
  title equals the segment's title, as it does with the catalog title. The result only seeds
  `162`'s review table, which nothing cuts without the owner's `Cortar`, so a wrong readable title
  can at worst seed a row the owner sees marked. Implemented by `162`, not here.
