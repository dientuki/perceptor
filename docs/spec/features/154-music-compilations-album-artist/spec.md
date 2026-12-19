---
title: Music Compilations, Track Artists and "Aparece en"
spec_version: 0.4.0
author: Juan "Dientuki" Farias
created_at: 2026-12-10
last_updated: 2026-12-18
status: Implemented
services: [api, web, worker]
---

# SPEC: Music Compilations, Track Artists and "Aparece en" (`spec.md`)

## Context & Goal

`128-music-library-filing` files a *Various Artists* album under the `music_compilations_folder`
Setting (`Recopilaciones/Album/` in place of `Artist/Album/`) and tags it with album artist
`Various Artists` and `compilation = 1`. The decision is a single test in `api`:
`isVariousArtists(artist.mbid)` in `src/music-acquisition/library-path.ts`, true only when the
album's artist is MusicBrainz's *Various Artists* (`89ad4ac3-39f7-470e-963a-56509c546377`). It is
used twice, by `albumFolder()` for the path and by `buildMusicFileTags()`
(`src/music-acquisition/music-file-tags.ts`) for the `compilation` tag; the album artist tag is the
artist row's name as stored.

Since `142` Apple Music is the primary music catalog, and an album registered from Apple, Discogs or
a Spotify link (`152`) usually has no MusicBrainz artist id. Such an album is never a compilation
today, even when Apple itself says so (`collectionArtistName = "Various Artists"`, already read by
`src/clients/itunes/mappers.ts`) or Discogs credits artist `194` (`Various`). It files under an
artist folder named after whatever the catalog wrote, with no `compilation` tag. The album artist
string is also fixed to the catalog's spelling, while the folder name is already a Setting. The
user's existing library (`~/Music/Recopilaciones`, 48 albums) is consistently tagged
`ALBUMARTIST = Various Artists`, `COMPILATION = 1`, each track carrying its own artist.

Once this ships, whether an album is a compilation is a stored fact of the album, derived from
whichever catalog registered it and correctable by an owner from the album page (the page `152`
opens after a Spotify album link). The album artist written into a compilation's files is an
installation Setting beside the folder name, and changing it, or an album's flag, rewrites the
tags of the files Perceptor already filed through `144`'s retag. Stages touched: "Register title in
DB" (the flag), "Transcode" (filing path and tags).

A compilation's tracks also belong to other artists. *50 First Dates* carries UB40's *Every Breath
You Take* and a track credited to `Seal, Mikey Dread`, yet today a track keeps only its credit text
(`MusicTrack.artistCredit`) and, from MusicBrainz, a list of MBIDs (`artistMbids`); no artist row
is linked to it, so UB40's page and "Mi música → Artistas" (`heldArtistWhere` in
`src/music/ownership.ts`) know nothing about that album, and each filed file has a single `ARTIST`
string (`services/worker/python/music_tag.py`), so a media server cannot find the album by Seal or
by Mikey Dread separately. Once this ships, every artist of a compilation's tracks is an artist in
Perceptor, listed under "Mi música → Artistas" for the album's owners even with nothing else of
theirs, with the album in a "Aparece en" group on their page, and every filed file carries one
`ARTISTS` value per artist (Picard's multi-value convention), beside the unchanged `ARTIST`
display string.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Compilation is an album fact)**: Every music album must carry whether it is a
      compilation. Its value at registration is derived from the catalog that registered it (REQ-2);
      afterwards only an owner's choice (REQ-4) changes it. A re-read (`145`), enrichment (`142`,
      `148`), an edition switch (`151`) or a dedup fold (`150`) never changes it.
- [ ] **REQ-2 (Derived from any catalog)**: An album must be registered as a compilation when its
      album artist is the catalog's *Various Artists*: MusicBrainz artist
      `89ad4ac3-39f7-470e-963a-56509c546377`, Apple Music `collectionArtistName` equal to
      `Various Artists`, Discogs artist `194`, or, for an album registered from a Spotify link
      (`152`), the embed page's album-level artist line (`entity.subtitle`, already read by
      `parseEmbedAlbum`) equal to `Various Artists`. Measured 2026-12-10 on
      `open.spotify.com/album/564QhHk9uWBLfCSG1guclu` (*50 First Dates (Love Songs from the Original
      Motion Picture)*): `subtitle` reads `Various Artists` and each `trackList` entry carries its own
      artist (`Wayne Wonder`, `311`, `Seal, Mikey Dread`…). A Spotify link that reuses an album
      already registered keeps that album's flag. A single-artist soundtrack, best-of or live album
      is not a compilation by derivation, whatever its secondary types.
- [ ] **REQ-3 (Folder and tags follow the flag)**: Filing must use the album's stored flag in place
      of today's MusicBrainz-only test: a compilation files under `music_compilations_folder` in every
      layout (`128` REQ-4, unchanged otherwise), and each of its files is tagged with album artist
      equal to `music_compilations_album_artist` (REQ-5) and `compilation = 1`. A non-compilation
      writes no `compilation` tag at all (never `0`) and its artist's name as album artist, as today.
      Each track's own artist tag stays the track's credit, never the album artist string.
- [ ] **REQ-4 (Owner switch)**: Any owner of any album, whatever catalog registered it, must be
      able to mark it as a compilation or unmark it from the album page. The checkbox starts at the
      value REQ-2 derived, so a freshly registered album already shows what it should be. The album
      page is where a Spotify album link lands (`152`), so the user can correct it before acquiring.
- [ ] **REQ-4b (Spotify playability is ignored)**: A track Spotify marks unplayable
      (`trackList[].isPlayable = false`, 9 of 13 on the album above) must be registered and
      acquirable like any other: Spotify's playability says nothing about YouTube or a torrent.
      Only an album-level `isPlayable = false` keeps refusing the link, as today.
- [ ] **REQ-5 (Album artist Setting)**: A new installation-wide Setting,
      `music_compilations_album_artist`, edited in Settings → Música beside "Carpeta de
      recopilaciones", must hold the album artist string written into a compilation's files. Seeded
      `Various Artists`. Non-empty after trim, at most 255 characters, stored trimmed; any other
      character is allowed (it is a tag, not a path).
- [ ] **REQ-6 (Retag on Setting change)**: Saving a different `music_compilations_album_artist`
      must start `144`'s retag for every compilation album that holds at least one file Perceptor
      filed. Saving the same value starts nothing. Adopted files are never touched (`144` REQ-8).
      An album that cannot be retagged at that moment (a retag already running, or a track in
      flight, `144` REQ-12) must be marked as owing a retag and retagged automatically once it is
      idle: when its last in-flight track settles or its running retag finishes. A retag that
      starts for any reason clears the mark; a removed album drops it; saving the Setting again
      while the mark is set leaves one mark, not two, and the retag writes the value current when
      it runs. The mark survives an `api` restart, and a boot pass starts the owed retag of every
      marked album that is idle.
- [ ] **REQ-7 (Retag on switch)**: Changing an album's flag (REQ-4) while it holds at least one file
      Perceptor filed must start `144`'s retag of that album, so `ALBUMARTIST` and `compilation`
      follow the new value. The change is refused, with nothing written, while the album could not be
      retagged (`144` REQ-12's conditions).
- [ ] **REQ-8 (Folder never moves)**: The album folder is fixed at its first filing (`128`), so
      changing the flag or either Setting after a file was filed moves nothing: the existing files and
      later tracks of that album stay in the folder already chosen (Article XII). The album page must
      say so next to the switch when the album already has a filed file.
- [ ] **REQ-9 (Backfill)**: Every album already registered must get its flag once: `true` when its
      artist is MusicBrainz's *Various Artists*, or an Apple or Discogs artist whose stored name is
      exactly `Various Artists` or `Various`; `false` otherwise. The backfill retags nothing.

- [ ] **REQ-10 (Separate track artists)**: Every track of a compilation must record its artists one
      by one, in credit order, each with the name as credited and its catalog id when the catalog
      gave one, taken only from what the catalog itself separates, never guessed from a separator in
      free text:
      - MusicBrainz: the artist credit's entries (name and MBID).
      - Spotify: the embed page's track artist line split on `,` followed by U+00A0, the join
        Spotify writes between its own artists (measured 2026-12-10: `Seal,\u00A0Mikey Dread`,
        `Wyclef Jean,\u00A0Eve`); a comma followed by an ordinary space is part of a name
        (`Earth, Wind & Fire`).
      - Discogs: the track's own artist list, with ids.
      - Apple: the MBIDs `142`'s enrichment stored on the track (`artistMbids`) when MusicBrainz
        matched the album; otherwise the credit text is one artist, unsplit
        (`Calvin Harris & Dua Lipa` stays one), since Apple gives no list and separators such as
        ` x `, ` & ` or ` and ` also occur inside names.
- [ ] **REQ-11 (Every track artist is an artist)**: Each separated artist (REQ-10) must resolve to
      one `MusicArtist`: the row with that catalog id (MBID, or a source id or `140` catalog link),
      else the only row whose name equals it ignoring case, else a new row. A new row is created
      without followers and without a discography fetch (no `125` discography, no `145` re-read);
      it gets `130`'s background image lookup like any new artist. Two names that equal several rows
      create nothing new and link none, rather than guess (logged). The compilation's own album
      artist (`Various Artists`) is never linked as a track artist.
- [ ] **REQ-12 (When links are made)**: Track artists must be linked when a compilation is
      registered, when an album is switched to compilation (REQ-4), and when a compilation's
      tracklist is replaced (`151` edition switch). Switching an album off keeps the links but hides
      the album from REQ-13 and REQ-14. A one-time boot pass links the tracks of every compilation
      already registered (REQ-9's flag) from what the database already holds.
- [ ] **REQ-13 ("Mi música → Artistas")**: An artist must be listed for a user who owns, started or
      not, a compilation with a track linked to that artist (REQ-11), in addition to `125` 0.5.0's
      rule (followed, or owning an album of theirs). With nothing else of UB40, UB40 is listed and
      its page holds only *50 First Dates*.
- [ ] **REQ-14 ("Aparece en" group)**: An artist's page must show, after its own type groups, an
      accordion titled "Aparece en" listing the compilations the caller owns with a track linked to
      that artist, each with the linked tracks named and the album's status, with `125` 0.2.0's
      Bajado/Todo filter. The group is hidden when empty. The album is never duplicated: it stays one
      album, filed once under `music_compilations_folder`, and opening it is the ordinary album page.
- [ ] **REQ-15 (`ARTISTS` tag)**: Every filed or retagged track, compilation or not, must carry one
      `ARTISTS` value per separated artist, in credit order, beside `ARTIST` (since 0.3.0 not the
      full credit text when more than one artist is separated, REQ-16): repeated `ARTISTS` Vorbis comments (FLAC, Opus, Ogg), one ID3v2.3
      `TXXX:ARTISTS` frame joined with `/` (v2.3 has no multi-value), and the MP4 freeform
      `----:com.apple.iTunes:ARTISTS` atom with one value per artist. A track of a non-compilation
      is split by REQ-10's rule but links no artist (REQ-11 is compilation-only). A track whose
      credit is empty writes no `ARTISTS`. Files filed before this spec gain it only through a retag
      (`144`, or REQ-6/REQ-7's automatic ones).

- [ ] **REQ-16 (`ARTIST` carries one value per artist, 0.3.0)**: When a track's separated artists
      (`MusicFileTags.artists`) number two or more, `ARTIST` is written with one value per artist, in
      the same order as `ARTISTS`, instead of the single credit text: repeated `ARTIST` Vorbis
      comments (FLAC, Opus, Ogg), the ID3v2.3 `TPE1` frame as one value only (v2.3 has no multi-value, so a player
      that reads one artist must read the right one): the album artist, or the first separated artist
      when the album is a compilation or has no album artist; `TXXX:ARTISTS` still lists every artist.
      The MP4 `\xa9ART` atom with one value per
      artist. With one separated artist, or none, `ARTIST` stays the credit text exactly as before,
      so a track credited to a single artist and every album-artist fallback are unchanged. The
      credit's joining words (`feat.`, `&`, `,`) are not written in any tag; they remain in the
      catalog credit shown by the web. `173` REQ-5's hand artists follow the same rule, since they
      are the separated list. Files filed earlier gain it only through a retag (`144`).

- [ ] **REQ-17 (Repair the credits the backfill dropped, 0.4.0)**: REQ-9's backfill must never
      keep part of a MusicBrainz credit: a track whose stored artist MBIDs are not all known artist
      rows gets no separated artists from it. A one-time boot pass, after the backfill, finds every
      track whose stored artist MBIDs outnumber its separated artists, reads its album's MusicBrainz
      edition (`editionMbid`) once per album, and replaces the separated artists with that release
      track's credit entries (REQ-10's MusicBrainz rule), only when the release track has the same
      disc and position, the same recording when one is stored, more entries than stored, and every
      stored artist MBID among them. An album it changes is owed a retag (`163`'s mark, served by
      REQ-6's sweep, in the earliest owner's name) when it holds filed, non-adopted tracks, and a
      compilation's track artists are linked again (REQ-11). The pass records that it ran in the
      `music_credited_artists_repair_done_at` setting, only when every release it needed was read; an
      unreadable release leaves the setting absent so the next boot retries. Albums with no
      `editionMbid` are left as they are.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No extra catalog calls)**: Derivation (REQ-2) and the backfill (REQ-9) must use only
      data the registration already fetched or the database already holds. No catalog request is
      added. The one exception is REQ-17's repair (0.4.0): one MusicBrainz release lookup per album it
      needs, through the shared gate, once per installation.
- [ ] **NFR-2 (Worker change limited to the artist tags)**: `worker` keeps writing whatever `albumArtist`
      and `compilation` `MusicFileTags` carries; the `MUSICBRAINZ_ALBUMARTISTID` it writes stays the
      artist row's MBID (none when the album has no MusicBrainz ids, `140`). Its only change is
      writing REQ-15's `ARTISTS` and, since 0.3.0, REQ-16's multi-valued `ARTIST` from
      `MusicFileTags.artists`, which `api` splits; the worker never splits a credit itself and `api`
      sends the same `artist` string as before. No `music` change. The audio-packet check of `128`/`144` still
      applies.
- [ ] **NFR-4 (No catalog calls for linking)**: REQ-10 to REQ-12 must link from data the
      registration already fetched or the database holds. A newly created artist row costs at most
      `130`'s image lookup, never a discography read.
- [ ] **NFR-5 (Removal)**: Removing a compilation (`067`) removes its track links with it; an
      artist row created only for it stays in the database but is then listed nowhere (REQ-13 no
      longer holds), and a later compilation reuses it.
- [ ] **NFR-3 (Multi-owner)**: The flag is shared by every owner of the album, like `144`'s hand
      genres; the switch is not per user.

## GraphQL Contract Delta

```graphql
type MusicAlbum {
  # every existing field unchanged
  """True when the album files as a compilation (REQ-1)."""
  compilation: Boolean!
}

type MusicTrackArtist {
  """The name as credited on this track (REQ-10)."""
  name: String!
  """The linked artist, null when REQ-11 could not resolve one (ambiguous name)."""
  artist: MusicArtist
}

type MusicTrack {
  # every existing field unchanged
  """Separated artists of the track, credit order (REQ-10). Empty for a track of a
  non-compilation or with no credit."""
  artists: [MusicTrackArtist!]!
}

type MusicArtistAppearance {
  album: MusicAlbum!
  """The album's tracks linked to this artist (REQ-14)."""
  tracks: [MusicTrack!]!
}

type MusicArtist {
  # every existing field unchanged
  """Compilations the caller owns with a track linked to this artist (REQ-14)."""
  appearsOn: [MusicArtistAppearance!]!
}

type MusicFileTags {
  # every existing field unchanged
  """One entry per separated artist, credit order (REQ-15). Empty writes no ARTISTS."""
  artists: [String!]!
}

type Mutation {
  """Marks or unmarks an owned album as a compilation (REQ-4). Starts a retag when the album
  holds a filed file (REQ-7). Returns the album."""
  setMusicAlbumCompilation(albumId: ID!, compilation: Boolean!): MusicAlbum!
}
```

`settings`/`updateSettings` gain the key `music_compilations_album_artist` (string, REQ-5); `web`
sends it on every save of the Música tab together with `music_library_layout` and
`music_compilations_folder`. `MusicFileTags` (`worker`'s `musicFileDetails`/`musicRetagDetails`)
gains `artists`, which `worker` must select in both queries; `albumArtist` and `compilation` now
carry REQ-3's values. The `musicArtists` library query and `musicArtist(id)` keep their signatures;
what changes is which artists they answer for (REQ-13), so an artist reachable only through a
compilation no longer answers `error.music.not_available`.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `setMusicAlbumCompilation` while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| `setMusicAlbumCompilation` on an album the caller does not own, or that does not exist | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `setMusicAlbumCompilation` while a retag of the album is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` |
| `setMusicAlbumCompilation` while a track of the album is downloading, converting or being filed | `ConflictException`, `error.music.retag_busy` (existing) | `Hay pistas de este álbum en proceso. Esperá a que terminen para actualizar las etiquetas.` |
| `setMusicAlbumCompilation` while a clean of the album's files is running | `ConflictException`, `error.music.clean_running` (existing; added during implementation, the same condition `144`'s retag already refuses) | the existing `error.music.clean_running` copy |
| `updateSettings` with `music_compilations_album_artist` empty after trim or over 255 characters | `BadRequestException`, new `error.setting.expected_album_artist` | `El valor de {key} tiene que ser un texto de entre 1 y 255 caracteres` |

`web` shows each error inline beside the switch (album page) or the field (Settings), leaving the
switch at its previous value; a `setMusicAlbumCompilation` that returns normally re-renders the
album with its new flag and, when a retag started, `144`'s retag progress.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbum` | `compilation Boolean` (REQ-1) | non-null, default `false` | Yes, REQ-9 |
| `MusicAlbum` | `retagOwedAt DateTime?` — a retag is owed (REQ-6) | nullable, default `null` | No |
| `MusicTrackArtist` (new) | one row per separated artist of a compilation track: track, position, credited name, artist (nullable, REQ-11), cascading with the track and the artist | — | Yes, REQ-12's boot pass |
| `Setting` rows | `music_compilations_album_artist = Various Artists`, via the seed | — | Seed only |

## Acceptance Criteria

- [ ] **AC-1**: Registering an Apple Music *Various Artists* album (e.g. the *Burlesque* soundtrack
      from Apple) and acquiring it files every track under `Music/Recopilaciones/Burlesque/`, each
      with `ALBUMARTIST = Various Artists`, `COMPILATION = 1` and its own track artist (`Cher`,
      `Christina Aguilera`), checked with `ffprobe -show_entries format_tags`.
- [ ] **AC-2**: A single-composer soundtrack registered from Apple (*The Lord of the Rings: The
      Fellowship of the Ring*, Howard Shore) files under `Music/Howard Shore/…`, with no
      `compilation` tag.
- [ ] **AC-3**: Pasting `https://open.spotify.com/album/564QhHk9uWBLfCSG1guclu` opens the album page
      with the compilation checkbox on and all 13 tracks listed, the 9 Spotify cannot play included;
      acquiring it files every track under `Music/Recopilaciones/50 First Dates (…)/` with
      `COMPILATION = 1`. Pasting The Offspring's *Smash* opens with the checkbox off and files under
      `Music/The Offspring/Smash/`.
- [ ] **AC-3b**: A single-composer soundtrack registered with the checkbox off, then switched on
      before acquiring, files under `Recopilaciones/` with `COMPILATION = 1`.
- [ ] **AC-4**: With `music_compilations_album_artist` changed to `Varios` and saved, every filed
      compilation shows a retag running, and once finished its Perceptor-filed files read
      `ALBUMARTIST = Varios`; an adopted file in the same album still reads its old value, and no
      folder moved.
- [ ] **AC-4b**: With a track of a filed compilation still downloading, saving
      `music_compilations_album_artist = Varios` starts no retag for that album; once the track is
      filed, a retag starts on its own and every Perceptor-filed file of the album reads
      `ALBUMARTIST = Varios`. Restarting `api` between the save and the track finishing changes
      nothing.
- [x] **AC-5**: Turning the switch off on a filed compilation retags it: its files lose the
      `compilation` tag and read the artist's name as album artist, still inside
      `Recopilaciones/<Album>/`, and the page shows the "the folder does not move" note.
- [ ] **AC-5b**: With *50 First Dates* owned and nothing else of UB40, Seal or Mikey Dread, "Mi
      música → Artistas" lists all three; UB40's page shows an "Aparece en" group holding only *50
      First Dates* with *Every Breath You Take*, and no Álbumes group. Seal's and Mikey Dread's pages
      both show it with *Lips Like Sugar*. Another user who does not own the album sees none of the
      three.
- [ ] **AC-5c**: A filed track of that album credited `Seal, Mikey Dread` reads `ARTIST = Seal,
      Mikey Dread` and two `ARTISTS` values, `Seal` and `Mikey Dread` (Opus/FLAC, checked with
      `ffprobe` or `metaflac`); as MP3 it reads `TXXX:ARTISTS = Seal/Mikey Dread`. A compilation
      track by *Earth, Wind & Fire* from Spotify keeps one artist and one
      `ARTISTS` value.
- [x] **AC-5d**: Switching *50 First Dates* off hides it from UB40's "Aparece en" and drops UB40
      from "Artistas" (UB40 followed by nobody, no album of theirs); switching it on brings both back.
- [ ] **AC-6**: After the migration, an album registered before this spec whose artist is
      MusicBrainz's *Various Artists* reads `compilation: true`, and no retag was started by it.
- [x] **AC-7** (failure path): Saving Settings → Música with the album artist field blank shows
      `error.setting.expected_album_artist` beside the field and the stored value is unchanged.
- [x] **AC-8** (failure path): Toggling the switch while a track of the album is downloading is
      refused with `error.music.retag_busy`; the switch returns to its previous value and
      `compilation` is unchanged in the database.

**Verification status** (2026-12-10, dev stack, Spotify *50 First Dates*, 5 of 13 tracks filed from
YouTube, the other 8 `no_match`). Ticked live: AC-5, AC-5d (the "drops from Artistas" half seen on
the 12 appearance-only artists, since UB40 owns another album), AC-7, AC-8. Open: AC-1, AC-2, AC-3b
need Apple albums acquired; AC-3 has the checkbox, 13 tracks, folder and `COMPILATION` seen, *Smash*
not tried and 8 tracks unfiled; AC-4 has the retag and unmoved folder seen, no adopted file; AC-4b
has "no retag while busy", the restart and the self-start seen, but the in-flight tracks failed
instead of filing; AC-5b has the listing and Seal's page seen, no second user and UB40 owns another
album; AC-5c has the Opus half seen, MP3 and *Earth, Wind & Fire* only in unit tests; AC-6 needs a
pre-154 *Various Artists* album (the backfill SQL ran against fixtures only).
- [ ] **AC-9** (0.3.0): A track whose catalog credit is `Amaranthe feat. Angela Gossow`, separated
      into `Amaranthe` and `Angela Gossow`, is filed as Opus with two `ARTIST` comments
      (`Amaranthe`, `Angela Gossow`) and the same two `ARTISTS`; the same track as MP3 carries
      `TPE1 = Amaranthe` (the album artist; `TXXX:ARTISTS` holds both) and as M4A two `\xa9ART` values. A media server lists the
      track under both artists and creates no `Amaranthe feat. Angela Gossow` artist. Given a
      track credited to `Seal` alone, `ARTIST` is the one value `Seal`, unchanged. Checked by hand on
      the `Do or Die` file of *Manifest* (Nori showed both artists after its `ARTIST` and `ARTISTS`
      were set this way); the code is not yet written.
- [ ] **AC-10** (0.4.0): On an installation where *Do or Die* (*Manifest*, Amaranthe) stores
      `artistCredit = Amaranthe feat. Angela Gossow`, two artist MBIDs and only `Amaranthe` as
      separated artist, the next boot leaves it separated as `Amaranthe` and `Angela Gossow`, owes
      *Manifest* a retag, and once the sweep runs the file reads both `ARTIST` values (REQ-16). A
      second boot asks MusicBrainz nothing.

## Out of Scope

- **Moving already filed albums.** Article XII has no exception for moving a library file; the
  folder chosen at first filing stays (REQ-8). Reorganising is a manual step.
- **Treating soundtracks as compilations automatically.** The user's own library files single-composer
  soundtracks under `Recopilaciones`, but deriving it from a `Soundtrack` secondary type was
  rejected; the owner switch covers those albums one by one.
- **A per-user album artist or folder.** Both stay installation-wide, like `128`'s Settings.
- **`RELEASETYPE` or other new tags.** The tag set is `128`'s; adding Picard's `RELEASETYPE` is a
  separate change.
- **"Aparece en" for non-compilations.** A *feat.* on a regular album writes `ARTISTS` (REQ-15) but
  links no artist and lists nothing under "Aparece en"; extending it is a separate decision.
- **Following, discography or acquisition for a linked artist.** A row created by REQ-11 is not
  followed and fetches no discography until a user follows it.
- **A compilations view in "Mi música".** Grouping or filtering the album view by compilation is not
  part of this spec.
- **Hand-editing a track's artists.** The split is automatic; correcting it is a later feature.

## Amendments

**0.1.1 (2026-12-10, during implementation).**

- **REQ-4c (YouTube match).** For a track of a compilation, `musicTrackDownloadDetails.artistName`
  is the track's first separated artist, else its credit, else the album artist. Before this, every
  track was searched as `Various Artists` and ended `error.music.no_match` (13 of 13 on *50 First
  Dates*). Other albums are unchanged. The GraphQL shape does not change.
- The error table gained `error.music.clean_running` for `setMusicAlbumCompilation`.

**0.1.2 (2026-12-10, after the live pass).**

- **REQ-4c (album lookup).** `139`'s album lookup required the YouTube album to be filed under the
  track's artist, so it could never answer for a compilation. For a compilation track it now searches
  the album title alone, accepts only a record YouTube files under *Various Artists*, and still
  scores each listed track against the track's own artist. A listed track with no artist of its own
  is ignored. A track YouTube Music lists as unavailable cannot be recovered this way.
- **GraphQL.** `MusicTrackDownloadDetails` gains `compilation: Boolean!`, read by `music`.

**0.2.0 (2026-12-15, after switching a real artist's album to compilation).**

Found on a soundtrack registered under its composer (*DARKER THAN BLACK* under Yoko Kanno), with
most tracks credited to her and a few to other artists, then switched by hand (REQ-4).

- **REQ-11.** The linker skipped any separated artist resolving to the album's own artist row.
  For an album registered under *Various Artists* that changed nothing, since `isVariousArtistsEntry`
  already drops that entry; for a real artist's album switched to compilation it left every track of
  that artist unlinked (15 of 20 here). Only the *Various Artists* entry is now left out, as REQ-11
  says; the album's own artist is linked like any other.
- **REQ-14.** "Aparece en" leaves out the albums whose own artist is the page's artist, so a switched
  album is not listed twice on that page (once in its type group, once under "Aparece en").
- **Album artist shown (new).** A compilation's page shows the `music_compilations_album_artist`
  Setting (REQ-5) as its album artist, in the breadcrumb and under the title, instead of the
  album's artist row; the row itself does not change, so the album stays in that artist's
  discography. GraphQL: `MusicAlbum.compilationArtistName: String`, the Setting (default
  `Various Artists`) for a compilation, null otherwise. The name links to the *Various Artists*
  artist row (MusicBrainz MBID `89ad4ac3-…`, a MusicBrainz catalog link to it, or that exact name)
  when the caller can open that row's page; otherwise it is plain text. GraphQL:
  `MusicAlbum.compilationArtistId: Int`, that row's id, null when the album is not a compilation or
  no such row is reachable.

**0.3.0 (2026-12-18, after a real track made a feature artist).**

*Do or Die* on *Manifest* (Amaranthe) was filed with `ARTIST = Amaranthe feat. Angela Gossow` and
`ARTISTS = Amaranthe`, and Nori listed the track under Amaranthe and also created an artist named
`Amaranthe feat. Angela Gossow` for that one song. A player reads `ARTIST` as the artist and treats a
`feat.` phrase as part of the name. Rewriting the file's `ARTIST` and `ARTISTS` as the two values
`Amaranthe` and `Angela Gossow` (audio packets unchanged, checked by hash) fixed it.

- **REQ-16 (new).** `ARTIST` is written one value per separated artist when there are two or more,
  as `ARTISTS` already was; with fewer it is unchanged. REQ-15 and NFR-2 were reworded to match.
- **MP3.** `TPE1` carries the album artist alone (the first separated artist for a compilation), so a
  player without multi-artist support shows the artist of the disc instead of `A/B` (the user's choice).
- **Worker only.** `api` already sends the split list in `MusicFileTags.artists`, so no GraphQL or
  `api` change is needed and the contract does not move; the writer in
  `services/worker/python/music_tag.py` (Vorbis, ID3 `TPE1`, MP4 `\xa9ART`) is the whole change.
- **Cost.** The `feat.` wording leaves the file tags. It stays in the catalog credit `web` shows.

**0.4.0 (2026-12-18, after a retag undid a hand fix).**

A retag on the live install wrote *Do or Die* back as `ARTIST = Amaranthe feat. Angela Gossow`, with
`ARTISTS = Amaranthe`, although REQ-16 was deployed. The worker was right: `api` sent one artist.
The track predates this spec, so REQ-9's backfill had derived its artists from the stored MBIDs and
kept only those with an artist row; Angela Gossow, followed by nobody, has none and was dropped. On
the live install 375 tracks of 168 albums were cut this way (21 of them filed).

- **REQ-9 / REQ-17.** The backfill no longer keeps part of a credit, and a one-time repair pass
  reads the missing names from each album's MusicBrainz edition (REQ-17), never from the credit text.
- **NFR-1.** The repair is the one catalog request a backfill makes: one per album, once.
- **Files.** Repaired albums with files are owed a retag, so the existing sweep rewrites their tags
  with no user action.
