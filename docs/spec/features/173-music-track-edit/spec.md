---
title: Edit a music track's title and artists by hand
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-17
last_updated: 2026-12-17
status: Approved         # Draft | Approved | Implemented | Superseded
services: [api, web, worker]
---

# SPEC: Edit a music track's title and artists by hand (`spec.md`)

## Context & Goal

A music track's title and artists come from its catalog. `144` 0.2.0 lets an owner replace an
album's title, `144` its genres, and `169` its track titles and artist names, but only as a
romaji proposal for Japanese names, through a table that covers the whole album. An owner who
finds one wrong track has no direct way to fix it. Examples: a soundtrack track credited to the
album artist when another composer wrote it, a `(TVsize)` the owner wants written differently, or
a credit the catalog split wrong. Who a track is credited to is worse off. It comes from the
catalog's `creditedArtists`/`artistCredit`, and only a compilation links those names to artist
rows (`154` REQ-11, `TrackArtistLinksService`). Nothing lets an owner say "this track is by that
artist".

This feature adds a pencil button on every track row of the album page, beside `170`'s acquisition
button, for the album's owners. It opens a modal with the track's title and its artists. The title
is the same hand value as `169`'s readable title (`MusicTrack.titleOverride`). The artists are
chosen from the artists already registered in Perceptor, installation-wide. That choice replaces
the track's catalog credits for display, tags, "Aparece en", Mi música → Artistas and phone rules
until the owner resets it. Choosing from artists Perceptor does not hold yet is left for later,
like searching a catalog for one.

The feature touches the Register stage (a new hand override on the track) and the Transcode
stage's filing and retag (`128`, `144`, `154`, `169`), which write whatever tags `api` builds. The
album page ("Browse library") gains the button and the modal. No stage changes status in the
pipeline table.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (The button)**: On the album page, every track row has a pencil button beside `170`'s
      acquisition button, shown to the album's owners only, whatever the track's status. It opens
      the edit modal for that one track.
- [ ] **REQ-2 (The modal)**: The modal shows:
      - the track's title field, holding its effective title (`169` REQ-6), with the catalog title
        under it;
      - its artists, in credit order, as removable chips. The modal opens with the effective
        artists (REQ-5). A catalog credit linked to no artist row shows as a chip with its plain
        name, which the owner can keep or remove;
      - a search field that adds an artist from REQ-3's list, and arrows or drag to reorder the
        chips;
      - a "Volver al original" action when the track has a hand title or hand artists, which resets
        both (REQ-6);
      - Guardar and Cancelar. Nothing is stored until Guardar.
- [ ] **REQ-3 (Artists to choose from)**: The search lists every `MusicArtist` row in the
      installation, for every owner whoever registered it. It matches the typed text,
      case-insensitively and ignoring accents, anywhere in the effective name, the catalog name or
      the sort name. Each result shows the effective name, the disambiguation if any and the photo
      (`130`) if any, at most 20 results, and an exact name match first. It searches only Perceptor's
      own database; nothing is asked of any catalog.
- [ ] **REQ-4 (Saving the title)**: The title is saved with `169` REQ-4's rules: trimmed, 1 to 1024
      characters, and empty or equal to the catalog title removes the hand title. It is the same
      `titleOverride` `169` writes, so each feature shows and resets what the other saved.
- [ ] **REQ-5 (Saving the artists)**: Saving stores the chosen list, 1 to 10 entries, as the track's
      hand artists. Each entry is an artist row, or a plain name kept from the catalog credit (REQ-2).
      From then on the track's effective artists are that list, in that order, for every user:
      - the album, artist and playlist pages, `/downloads` and the YouTube candidate dialog show
        each entry's effective name (`169` REQ-5), linked to its artist page when it is a row;
      - filing and retag write `ARTIST` (the names joined as `154` joins them), `ARTISTS` (one value
        per entry) and the artist MusicBrainz ids (those of the entries that are rows with an MBID,
        none otherwise);
      - `156`'s artist rule for a phone counts a track by its effective artists.
      The list is stored the same way whether or not the album is a compilation.
- [ ] **REQ-6 (Reset)**: "Volver al original" removes the hand title and the hand artists. The
      track reads its catalog title and credits again. For a compilation, the credits go back to
      what `154` REQ-11 links.
- [ ] **REQ-7 (Hand wins over the catalog)**: Enrichment (`142`, `148`, `167`'s re-search), the
      metadata and track-artist backfills, `154`'s linking, a discography re-read (`145`) and
      `155`'s tracklist re-read never change or remove a hand artist list or a hand title. They keep
      writing the catalog credits underneath, which a reset (REQ-6) shows again.
- [ ] **REQ-8 (Rows that go away)**: A tracklist replaced by an edition switch (`151`) or by `155`
      replaces the tracks, and their hand values go with them. When `168` merges two artist rows, an
      entry naming the merged row names the survivor, and an entry repeated by the merge is kept
      once. An artist row named by a hand entry counts as held: removing an album (`067`'s rules
      for music) never deletes it, as `154`'s track links already keep a row.
- [ ] **REQ-9 (Matching follows the hand artists)**: While a track has a hand list, the YouTube
      search and scorer (`126`, `139`) use its **first** entry as the track's artist, decided
      2026-12-17: that entry's catalog name (`MusicArtist.name`, never `169`'s readable name, so
      `169` REQ-7 still holds), or the plain name for a plain-name entry. On a compilation it is the
      artist `154` REQ-3 sends; on any other album it is `139` 0.6.0's `trackArtistName`, still null
      when it equals the album artist's catalog name. A save never re-runs a match on its own: it
      applies to the next search, Retry or acquisition. The torrent file match (`131`, `132`,
      `141`) does not read track artists and is unchanged. The hand title never feeds a matcher
      (`169` REQ-7 is unchanged). The queue payload's shape does not change, so `music` is untouched.
- [ ] **REQ-10 ("Aparece en" and Artistas)**: Decided 2026-12-17: an artist named by a hand entry of
      an album the caller owns, other than the album artist, lists that album under its "Aparece en"
      group (with only the tracks that name it) and is listed in the caller's Mi música → Artistas,
      on **any** album, compilation or not. This widens `154` REQ-13/REQ-14, which stay
      compilation-only for catalog links. Wherever a track has a hand list, its hand entries replace
      its catalog links in both places: an artist removed by hand from every track of an owned album
      stops being listed through that album.
- [ ] **REQ-11 (Already filed: tags, and the file's name follows the title)**: Saving or resetting
      a track that holds a filed, not adopted, file sets the album's owed-retag mark (`154`, as
      `169` REQ-9 does), so its tags follow once the album is idle. When the save or reset changes
      the track's effective title, the same pass also renames that file, inside its own folder and
      keeping its extension, to the name filing would give it now: the track-number prefix the file
      already has, then the new title, cleaned by the same rules as every filed name (the films'
      rule plus `#`, and the same length cap). A change of artists alone renames nothing. The
      rename never replaces an existing path: when the target name is taken, or equals the current
      one, the file keeps its name, its tags still follow and nothing is reported as an error. The
      track's stored path follows the rename in the same write that records it, so the album page,
      the device folders (`156`) and the next clean find the file. The album folder and every other
      file are untouched. An adopted file is never touched (`128`). What is filed afterwards uses
      the new title in its name, as before. (Amended in 0.2.0: 0.1.0 kept the name.)
- [ ] **REQ-12 (Same refusals as a hand title)**: Saving or resetting is refused while the album has
      a clean, retag, edition switch or folder rename running, with the refusal `144`'s
      `setMusicAlbumTitle` gives. Opening the modal and searching artists are never refused.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Migration)**: The new table starts empty, with no backfill. No track has hand
      artists until an owner saves some.
- [ ] **NFR-2 (Constitution, Article XII Check)**: The fourth exception's list of owed-retag mark
      writers names `173`'s save and reset. The same PATCH names `169`'s `setMusicReadableNames`,
      which already sets the mark and is missing from that list. No new kind of library write, so
      the exception's text is unchanged.
- [ ] **NFR-2b (Constitution, Article XII, MINOR)**: Article XII's seventh exception, which says
      track file names never change, is widened: one filed, not adopted, track file may be renamed
      inside its own folder, only by an owner's title save or reset, with one `rename` that never
      replaces a path and never crosses filesystems, after checking that the source is a regular
      file and not a link and that source and target resolve inside the album's library folder.
      The fourth exception's Check names `setMusicTrackDetails` as the creator of that rename work.
      This is constitution 1.23.0 (MINOR); NFR-2's PATCH 1.22.2 is already in.
- [ ] **NFR-3 (Search cost)**: REQ-3's search is one database query per request, behind the same
      authentication as every music query. `web` waits 250 ms after the last keystroke and does not
      search under 2 characters.
- [ ] **NFR-4 (Tests where failure is silent)**: Unit tests must cover REQ-5's tags (`ARTIST`,
      `ARTISTS`, artist MBIDs from hand entries, a plain-name entry, a non-compilation album), REQ-7
      (enrichment and `154`'s linking leave a hand list untouched), REQ-8 (`168`'s merge rewrites
      and deduplicates entries, an album removal keeps a hand-named artist row), REQ-11 (the mark is
      set only for a filed, not adopted, track), REQ-9 (the first hand entry's catalog name reaches `artistName`/`trackArtistName`) and REQ-10 (a
      non-compilation album appears under a hand-named artist's "Aparece en" and a removed one
      stops listing), and REQ-11's name rule (the prefix is kept, the characters are cleaned as
      filing cleans them, a taken or equal target keeps the name, an adopted file is never renamed).

## GraphQL Contract Delta

```graphql
type MusicTrack {
  # `artists` now returns the effective artists: the hand list while one is stored (REQ-5),
  # otherwise exactly what it returns today. Its description drops "Empty for a track of a
  # non-compilation": a hand list fills it on any album.
  # `artistCredit` now returns the hand list's effective names joined as `ARTIST` is written
  # (REQ-5) while one is stored, otherwise the catalog credit as today.

  """True while the track has a hand artist list (REQ-5)."""
  artistsEdited: Boolean!

  """
  The catalog's separated credits, whatever the hand list says (REQ-2, REQ-6). On a compilation,
  `154`'s links. On any other album, each separated credit, linked to the album artist's row when
  its name equals that row's catalog name (case-insensitive), a plain name otherwise. A track with
  no separated credit yields the album artist alone.
  """
  catalogArtists: [MusicTrackArtist!]!
}

type MusicArtist {
  # `appearsOn` keeps its type. Its description becomes "Albums the caller owns, not by this
  # artist, with a track linked to it: a compilation's catalog link (`154`) or a hand entry on any
  # album (REQ-10)."
}

input MusicTrackArtistInput {
  """An artist row. Exactly one of artistId and name is set."""
  artistId: Int
  """A plain name kept from the catalog credit (REQ-2), 1 to 512 characters."""
  name: String
}

type Query {
  """REQ-3. At most 20, exact name match first. Fewer than 2 characters returns an empty list."""
  musicArtistChoices(query: String!): [MusicArtist!]!
}

type Mutation {
  """
  REQ-4, REQ-5, REQ-6. Saves both fields at once. `title` follows setMusicReadableNames: null,
  empty or equal to the catalog title removes the hand title. `artists` null removes the hand list
  (REQ-6); otherwise 1 to 10 entries, stored in the given order.
  """
  setMusicTrackDetails(
    trackId: Int!
    title: String
    artists: [MusicTrackArtistInput!]
  ): MusicTrack!
}
```

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| The caller does not own the track's album | existing ownership refusal | its existing copy |
| The track does not exist | existing `error.music.not_found` | its existing copy |
| `artists` is an empty list, or has more than 10 entries | `BadRequestException`, `error.music.track_artists_count` (**new**) | `Elegí entre 1 y 10 artistas.` |
| An entry with both or neither of `artistId` and `name`, or a `name` empty or over 512 characters | `BadRequestException`, `error.music.track_artist_invalid` (**new**) | `Hay un artista inválido en la lista; actualizá la página.` |
| An `artistId` that names no artist (removed meanwhile) | `BadRequestException`, `error.music.artist_not_found` (**new**), params `{ artistId }` | `Ese artista ya no está en Perceptor; elegí otro.` |
| The same artist row twice | `BadRequestException`, `error.music.track_artist_duplicate` (**new**) | `Ese artista ya está en la lista.` |
| A title over 1024 characters | `169`'s `error.music.readable_name_too_long` | its existing copy |
| Saving while the album's clean, retag, edition switch or rename runs (REQ-12) | `144`'s existing refusal for `setMusicAlbumTitle` | its existing copy |

`web` shows any refusal inside the modal, keeps the fields as edited, and keeps the modal open.
A save is all or nothing: on any refusal, neither the title nor the artists changed. If
`not_found` was the error, the modal closes and the page refreshes.

### Amendment 0.2.0 delta (REQ-11)

```graphql
type MusicRetagItemDetails {
  """
  The track's new path relative to `outputRoot`, same folder and extension, or null to keep the
  name (173 REQ-11). The worker renames after the tags are written.
  """
  renameTo: String
}

type Mutation {
  """
  `renamedTo` is the relative path the file holds when the item finished: the new one after a
  rename, null when the name was kept (173 REQ-11).
  """
  musicRetagItemFinished(id: Int!, outcome: MusicRetagOutcome!, reasonKey: String, renamedTo: String): Boolean!
}
```

`api` stores `MusicTrack.filePath` from `renamedTo` when it is set. A rename that fails or is
refused (the target exists, a link, outside the folder) finishes the item as a success with
`renamedTo` null and the tags written; no new error key.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrackArtistOverride` (**new**, `music_track_artist_overrides`) | `id`, `trackId` → `MusicTrack` (cascade), `position Int`, `artistId Int?` → `MusicArtist` (cascade), `name String? @db.VarChar(512)`; unique `(trackId, position)`, index on `artistId`. A track has hand artists exactly while it has rows here | `artistId` or `name`, exactly one set | No |

| `MusicTrack.fileRenameOwed` (**new**, 0.2.0) | `Boolean`; true from a title save or reset on a filed, not adopted, track until the retag item that renames its file finishes | default `false` | No |

`MusicTrack.titleOverride` (`169`) is reused unchanged.

## Acceptance Criteria

- [ ] **AC-1**: As an owner, every track row of an album page shows a pencil button beside the
      acquisition button. Signed in as a user who does not own the album, no row shows it.
- [ ] **AC-2**: On a non-compilation soundtrack whose track 19 is credited to the album artist,
      choosing `Hikaru Nanase` in the modal and saving shows `Hikaru Nanase` linked under track 19.
      `artistsEdited` reads true and `catalogArtists` still lists the catalog credit.
- [ ] **AC-3**: Typing `nana` in the modal's search lists `Hikaru Nanase` even when the artist was
      registered by another user. The browser's network panel and `api`'s log show no request to
      any catalog host.
- [ ] **AC-4**: Changing track 19's title to `Idea (TV Size)` and saving shows it, with `Idea (TVsize)`
      smaller under it, and `titleEdited: true`.
- [ ] **AC-5**: Given track 19 already filed, saving marks the album for a retag. Once the retag
      runs, the file's `TITLE`, `ARTIST` and `ARTISTS` tags read the hand values. When only the
      artists changed, its path is unchanged.
- [ ] **AC-6**: "Actualizar discografía" (`145`) and "Volver a buscar en MusicBrainz" (`148`) leave
      track 19's hand title and artists as saved.
- [ ] **AC-7**: "Volver al original" shows the catalog title and credit again, with `titleEdited`
      and `artistsEdited` false, and marks the album for a retag when the track is filed.
- [ ] **AC-8**: A phone linked with an artist rule for `Hikaru Nanase` (`156`) receives track 19
      after the save, and no longer receives it after a reset when the catalog does not credit
      that artist.
- [ ] **AC-9 (failure)**: Saving while the album's retag runs is refused with `144`'s refusal. The
      modal stays open with its fields as edited, and neither the title nor the artists changed.
- [ ] **AC-10**: After AC-2, `Hikaru Nanase`'s artist page shows the soundtrack under "Aparece en"
      with track 19 only, and the artist is listed in Mi música → Artistas. After a reset that
      leaves no hand entry naming the artist, both are gone again.
- [ ] **AC-11**: After AC-2, Retry on track 19 makes `music` search with `Hikaru Nanase` as the
      track's artist (visible in `music`'s log).
- [ ] **AC-12 (failure)**: `setMusicTrackDetails` sent through GraphQL with `artists: []`, with an
      `artistId` that does not exist, or by a user who does not own the album, is refused with its
      key, and nothing changed.
- [ ] **AC-13**: Given track 19 filed as `19 Idea.opus`, changing its title to `Idea: Opening/TV`
      and saving renames it, once the album is idle, to a name with the unsafe characters cleaned as
      filing cleans them (for example `19 Idea OpeningTV.opus`), in the same folder. The album
      page, the file's `TITLE` tag and the stored path all agree, and a phone folder (`156`) still
      lists it.
- [ ] **AC-14 (failure)**: With a file already named as the target, or an adopted file, saving the
      title keeps the file's name and still rewrites its tags; no file is replaced or lost.

## Out of Scope

- **Choosing an artist Perceptor does not hold yet** (a catalog search, or typing a new name that
  creates an artist row). The list is the artists already registered, as asked ("de momento"). A
  later spec can add catalog search to the same modal.
- **Editing several tracks at once.** One track per modal. `169`'s table remains the bulk path for
  Japanese names.
- **Renaming an album folder, or a file because only the artists changed.** REQ-11 renames a track
  file only for a title change; an album's folder changes only through `144`'s and `171`'s own paths.
- **Editing the album artist.** The album's own artist decides its library folder. Changing it would
  move folders, which needs its own Article XII exception.
- **Editing an artist's name from this modal.** An artist's readable name stays `169`'s, on the
  artist row, for every user.
- **Other track fields** (number, disc, duration, MusicBrainz recording). The catalog decides them.

## Amendments

### 0.2.0 — 2026-12-17

The owner asked that a title change also rename the filed file, keeping the character cleaning.
REQ-11 changes from "tags only" to "tags, and the name follows the title". This needs a widened
Article XII exception (NFR-2b), the `worker` (the retag item gains `renameTo`, the finish report
gains `renamedTo`), AC-13 and AC-14, and a new plan and tasks. The spec is back to Draft until
re-approved (Article VIII); `plan.md`, `api/plan.md`, `web/plan.md` and `tasks.md` need updating and
a `worker/plan.md` is new.
