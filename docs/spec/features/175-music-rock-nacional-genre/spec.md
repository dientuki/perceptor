---
title: Rock Nacional genre for Argentine rock artists
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-18
last_updated: 2026-12-18
status: Approved         # Draft | Approved | Implemented | Superseded
services: [api]
---

# SPEC: Rock Nacional genre for Argentine rock artists (`spec.md`)

## Context & Goal

In Argentina all Argentine rock is called *rock nacional*, whatever its subgenre. No catalog Perceptor
reads says so. MusicBrainz, Apple Music, Spotify and Discogs file La Renga under *Blues rock* and
*Hard rock*, Attaque 77 under *Punk rock*, Charly García under Apple's Spanish *Rock y Alternativo*.
On `ptor` the genre `Rock Nacional` exists (`music_genres`, id 2235) only because an owner typed it by
hand into twelve albums through `144`'s genre override (`music_album_genre_overrides`). Every other
Argentine rock album lists only the catalog's genres, so "Mi música → Géneros" never groups them and
the files Perceptor writes never carry the genre.

This feature makes the catalog side add it. Whenever Perceptor writes the catalog genres of a music
artist or album whose artist is Argentine (`MusicArtist.country = 'AR'`), and either the artist's or
the album's genres name rock, it also stores `Rock Nacional`. The genre is then listed first wherever
those genres are shown, and filed first in the tags, always keeping its place under
`music_genres_max`. It reaches every place that already reads album and artist genres: the album and
artist pages, the genre view and the `GENRE` tags of files filed afterwards (`128`, `138`, `148`).

The trigger is a write, never a read, and nothing walks the existing library. An album or artist
registered before this ships keeps the genres it has, and no file already filed is retagged. One more
trigger exists from this feature onward. The country of an iTunes or Spotify artist arrives late:
since the linker fix of 2026-12-18 it is copied from MusicBrainz when the artist is first linked. That
moment also applies the rule to the artist and to the albums it already has. The one-time boot pass
that fills the country of artists linked before that fix does not apply it, so the current database is
not corrected. The territory is `api`'s `music/` module: registration, enrichment, the artist merge,
the catalog linker and the artist country pass, plus `music-acquisition/music-file-tags.ts`'s filing
genres and `music/rows.ts`'s genre order. The "Register title in DB" and "Transcode" (music filing) rows
of the root `CLAUDE.md` table each gain one sentence; no pipeline stage is added or removed.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Which genre)**: The genre added is the `MusicGenre` named exactly `Rock Nacional`. An
      installation that has no such row gets it created the first time the rule applies. An existing
      row is reused, never duplicated or renamed.
- [ ] **REQ-2 (What counts as rock)**: A genre counts as rock when its name contains the word `rock`
      as a whole word, ignoring case and accents. Words are separated by anything that is not a letter
      or digit, so `Rock`, `Hard rock`, `Blues rock`, `Punk rock`, `Pop rock`, `Latin rock`, `J-rock`,
      `Rock y Alternativo`, `Alternativa y rock en español` and `Rock and roll` count. `Rockabilly`,
      `Krautrock` and `Rocksteady` do not, because there `rock` is part of a longer word. `Rock Nacional`
      itself never counts as the evidence for adding it.
- [ ] **REQ-3 (Argentine artist)**: The rule applies only when the album's own artist
      (`MusicAlbum.artistId`) has `country = 'AR'` at the moment the genres are written. A track artist
      of a compilation (`154`) and a hand-picked track artist (`173`) are never considered.
- [ ] **REQ-4 (Evidence from album or artist)**: An album receives `Rock Nacional` when its own catalog
      genres, or its artist's genres, contain a rock genre. An artist receives `Rock Nacional` when its
      own genres, or the catalog genres of any of its albums, contain a rock genre.
- [ ] **REQ-5 (Both levels)**: The genre is stored in both places. Each Argentine rock album gets it
      among its catalog genres (`MusicAlbumGenre`), and the artist gets it among its genres
      (`MusicArtistGenre`), each judged by REQ-4.
- [ ] **REQ-6 (When it applies)**: The rule runs whenever Perceptor writes the catalog genres of an
      album or of an artist:
      - an artist or album registration, from any catalog and any path (search, Spotify/YouTube links,
        playlists, discography fetch);
      - MusicBrainz enrichment of an album (`125`, `142`), including the genres an album inherits from
        its artist (`142` REQ-22) and an empty album's genres filled from another catalog;
      - "Volver a buscar en MusicBrainz" (`148` REQ-8, `167`), which replaces the album's catalog
        genres;
      - an artist merge (`168`), which moves genres and albums onto the surviving artist.

      The edition switch (`148`, `151`) keeps the album's genres and writes none, and `150`'s album
      fold moves no catalog genres, so neither applies the rule.

      An album whose genres are untouched by a write keeps what it has.
- [ ] **REQ-7 (Country that arrives late)**: When the catalog linker copies a MusicBrainz country onto
      an iTunes or Spotify artist on a new link, and that country is `AR`, the rule runs once for that
      artist and for every album it already has, judged by REQ-4.
- [ ] **REQ-8 (First, and never cut)**: `Rock Nacional` is listed first among an album's or artist's
      genres wherever `api` returns them (`MusicAlbum.genres`, `MusicArtist.genres`). In the filed tags
      it is the first genre and always keeps its place under `music_genres_max`. The Apple genre's
      guaranteed place (`148` REQ-5) still holds after it, and the remaining places go by votes as today.
      With `music_genres_max` = 1 the tag holds `Rock Nacional` alone.
- [ ] **REQ-9 (Hand genres win)**: An album with an owner's hand genre list (`144`,
      `music_album_genre_overrides`) shows and files that list exactly as the owner left it, with
      `Rock Nacional` neither added nor removed. The catalog genres underneath still receive it, so a
      reset to the catalog genres shows it.
- [ ] **REQ-10 (Additive only)**: The rule only adds. It never removes a genre, never removes
      `Rock Nacional` from a row that has it, and adds it at most once per album and once per artist.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No correction of the current database)**: Nothing in this feature walks registered
      artists or albums. No boot pass, no migration and no scheduled task adds the genre to what is
      already stored. The one-time artist country pass (`music_artist_country_backfill_done_at`, linker
      fix of 2026-12-18) fills countries without applying the rule, and so does `128`'s metadata boot
      pass, which rewrites genres of albums registered before it. The only route by which an existing
      album gains the genre is a later write named in REQ-6 or REQ-7.
- [ ] **NFR-2 (No retag)**: No file already filed is retagged because of this feature, and no owed
      retag mark (`154`/`163`) is set by it. A file gets `Rock Nacional` only when it is filed, or when an
      owner's "Actualizar etiquetas" (`144`) or a retag for another reason rewrites its tags after the
      album gained the genre.
- [ ] **NFR-3 (No external request)**: The rule reads only stored genres and the stored country; it
      makes no catalog request of its own.
- [ ] **NFR-4 (Silent failure is a bug)**: An Argentine rock album that is written without
      `Rock Nacional`, or a non-Argentine or non-rock one written with it, raises no error anywhere.
      The rule's decision (REQ-2, REQ-3, REQ-4) and its order in the tags (REQ-8) are therefore owed
      tests that fail when the rule is removed (constitution Article IX).

## GraphQL Contract Delta

None — this feature does not cross the service boundary. `MusicAlbum.genres` and `MusicArtist.genres`
keep their types; only the content and the order of the lists change (REQ-8), and `web` renders them
in the order received. No new operation, argument or error condition. The `music-file` job payload's
genre list is computed by `api` and the worker writes it as given, so the queue payload is unchanged
too.

## Data Model Changes

None. The genre is an ordinary `MusicGenre` row created by name when absent (REQ-1), linked through
the existing `MusicAlbumGenre` and `MusicArtistGenre` tables.

## Acceptance Criteria

- [ ] **AC-1**: Given an installation with `music_enabled` on and a MusicBrainz artist from Argentina
      whose release groups carry `rock` (e.g. *La Renga*, `Blues rock`/`Hard rock`), when it is
      registered from search, then its artist page lists `Rock Nacional` first among the artist's
      genres, and each album whose genres or whose artist's genres name rock lists it first as well.
- [ ] **AC-2**: Given an Argentine rock album registered after this ships, when one of its tracks is
      downloaded and filed with `music_genres_max` = 3, then the file's `GENRE` tag starts with
      `Rock Nacional`. For an Apple album, the Apple genre is still among the three.
- [ ] **AC-3**: Given `music_genres_max` = 1, when such a track is filed, then its `GENRE` tag is
      exactly `Rock Nacional`.
- [ ] **AC-4 (failure path, not Argentine)**: Given a rock artist whose country is not `AR` (e.g.
      *Foo Fighters*, `US`), when it and an album are registered, then neither lists `Rock Nacional`.
- [ ] **AC-5 (failure path, not rock)**: Given an Argentine artist whose genres and album genres name no
      rock (e.g. *Hermética*, `Heavy metal`/`Thrash metal`), when an album is registered, then it does
      not list `Rock Nacional`. `Rockabilly` alone does not count either.
- [ ] **AC-6 (late country)**: Given a Spotify album link of an Argentine rock band whose artist row is
      created with no country, when the linker later links the artist to MusicBrainz and copies `AR`,
      then the artist and that album list `Rock Nacional`.
- [ ] **AC-7 (no correction)**: Given `ptor` after the upgrade, when the api boots and the artist country
      pass fills `AR` for Soda Stereo, Los Fabulosos Cadillacs, Divididos and Charly García, then the
      catalog genres (`music_album_genres`, `music_artist_genres`) of those artists and their albums are
      unchanged. `select count(*) from music_album_genres where genreId = 2235` and the same count on
      `music_artist_genres` read 0, as before the upgrade.
- [ ] **AC-8 (hand genres)**: Given an Argentine rock album with a hand genre list that does not
      contain `Rock Nacional`, when an owner runs "Volver a buscar en MusicBrainz" on it (writing catalog
      genres), then the album page still shows the hand list unchanged. After "Restablecer" it shows
      `Rock Nacional` first.
- [ ] **AC-9 (fresh install)**: Given a database with no `Rock Nacional` genre, when the first Argentine
      rock album is registered, then exactly one `music_genres` row named `Rock Nacional` exists
      afterwards, and a second such album reuses it.
- [ ] **AC-10**: The `api` test suite includes cases for REQ-2's word rule (positive and negative
      names), REQ-3/REQ-4's decision and REQ-8's order under `music_genres_max` 1 and 3 with and without
      an Apple genre. Each fails when the rule is removed.

## Out of Scope

- **Correcting what is already stored.** No backfill of genres for registered artists or albums, and no
  retag of filed files (NFR-1, NFR-2). The user asked for the rule to apply from now on only. An owner
  who wants it on an existing album can still use `144`'s hand genres or "Actualizar etiquetas" after
  a later genre write.
- **A setting or other countries.** There is no switch, no per-user preference and no mapping for other
  countries' national rock labels (*rock en español*, *rock chileno*…). A general country → genre table
  would be a separate spec with its own use cases (constitution Article X).
- **Inferring the country.** An artist with no stored country (Bersuit Vergarabat and Intoxicados row
  172 on `ptor` today) is not Argentine for this rule. Filling countries is the linker's and
  MusicBrainz's job, not this feature's.
- **The genre index order.** "Mi música → Géneros" keeps listing genres as it does today. REQ-8's
  "first" applies inside each album's and artist's own genre list, not to the list of all genres.
- **Track artists and compilations.** Only the album's own artist decides (REQ-3). A compilation's
  album artist is *Various Artists*, which has no country, so a compilation never gets the genre from
  this rule.
- **`Lovers rock`.** It is a reggae style whose name contains the word `rock`, so it counts under
  REQ-2. The word rule is accepted as it is rather than adding an exception list, because no Argentine
  artist on `ptor` carries it.
