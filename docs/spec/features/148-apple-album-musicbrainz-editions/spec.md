---
title: Apple and MusicBrainz Album Union
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-18
status: Implemented
services: [api, web]
---

# SPEC: Apple and MusicBrainz Album Union (`spec.md`)

## Context & Goal

Since `142`, Apple Music is the source of truth for an album, and MusicBrainz only enriches it. An
`ITUNES` album lists only the Apple collections grouped into it as editions (`142` REQ-6, REQ-13),
and MusicBrainz enriches the selected one (`142` REQ-8, REQ-17). MusicBrainz often knows far more
editions of the same record than Apple sells. Avantasia's *Moonglow* (production album 1157) has one
Apple collection and eight MusicBrainz releases, among them a 2-CD edition the user wants. Perceptor
shows one edition and offers no way to reach the other eight. A `SPOTIFY` album (`142` REQ-11) is
worse off: it answers `error.music.edition_unsupported` and has no edition switch at all, even once
enrichment matched it to a MusicBrainz release group.

Two more gaps come from the same rule. First, genres: when MusicBrainz has genres for the release
group, `142` REQ-8 throws away Apple's genre, so a genre Apple gives and MusicBrainz lacks never
reaches the player. Second, enrichment runs once. `MusicAlbum.enrichmentCheckedAt` means an album is
never looked up again, so an album that failed to match (MusicBrainz down, a rule since fixed such
as `142` 0.5.0's artist-name prefix, or data added to MusicBrainz later) stays without release
group, genres or recording ids forever. The only way out today is removing the album and adding it
again.

This feature makes an Apple or Spotify album the union of both catalogs:
- `musicAlbumEditions` returns its own editions plus every release of the matched release group, and
  `setMusicAlbumEdition` can switch to one of those releases. The album keeps its identity, title
  and cover; only its tracks change.
- Enrichment keeps Apple's genre beside MusicBrainz's.
- Any owner can run enrichment again from the album page.

This reverses two choices `142` made on purpose (REQ-8's genre replacement and REQ-13's Apple-only
editions), which is why it is its own feature and not a `142` amendment.

The territory is `api`'s `src/music/music-library.service.ts` (`editions`, `setEdition`,
`switchEdition`) and `src/music/music-enrichment.service.ts`, plus `web`'s album page and its edition
modal (`EditionButton`, `EditionModal`), which already render and switch MusicBrainz editions. No
pipeline stage changes status. This refines the "Register title in DB" row.

## Requirements

### Functional Requirements

#### Editions

- [ ] **REQ-1 (Union of editions)**: For an `ITUNES` or `SPOTIFY` album with a release group
      (`mbid` non-null), `musicAlbumEditions` must return:
      - first, the album's own editions;
      - then every release of that release group, each with `source = MUSICBRAINZ`, `sourceId` and
        `mbid` set to the release MBID, and the same fields `125` returns for a MusicBrainz album
        (title, date, country, format, track count, disambiguation).

      An `ITUNES` album's own editions are `142` REQ-6's. A `SPOTIFY` album's own edition is a single
      row: `source = SPOTIFY`, `sourceId` the album's Spotify id, plus its title, release date and
      track count. An album with no release group lists only its own editions, as today. A `DISCOGS`
      album, and a `SPOTIFY` album with no release group, still answer
      `error.music.edition_unsupported`.
- [ ] **REQ-2 (One selected edition)**: Exactly one edition in the list reads `selected`.
      - When the user switched to a MusicBrainz release (REQ-3), that release is selected and none of
        the album's own editions is.
      - Otherwise the album's own selected edition is. The release enrichment matched
        (`editionMbid`, `142` REQ-8) is in the list but **not** marked selected.
- [ ] **REQ-3 (Switch to a MusicBrainz release)**: `setMusicAlbumEdition(albumId, editionMbid)` on an
      `ITUNES` or `SPOTIFY` album with a release group must accept any release of that release group.
      - **What changes.** The album's tracks become the release's tracks: disc numbers, positions,
        titles, durations, recording MBIDs, ISRCs, artist credits and recording disambiguations.
        Video media are left out, as `125` 0.1.1 does. `editionMbid` and the barcode become the
        release's.
      - **What stays.** The album's `source`, `sourceId`, title, release date, cover and genres are
        unchanged.
      - **No enrichment.** None runs: the tracks already carry MusicBrainz's ids.
      - **YouTube matching.** Track titles are MusicBrainz's from then on, so YouTube matching
        (`126`, `139`) scores them exactly as it scores a `MUSICBRAINZ` album's tracks.
- [ ] **REQ-4 (Switch back)**: Switching from a MusicBrainz release back to one of the album's own
      editions must restore that edition's tracks.
      - An `ITUNES` edition is read from Apple in its storefront, as `142` REQ-13 does.
      - A `SPOTIFY` album's tracks come from a fresh read of its Spotify embed page, the same read
        `142` REQ-11 registers from.

      Enrichment (REQ-7) then runs again, as it does after any Apple edition switch.
- [ ] **REQ-5 (Same guards as any switch)**: Both switches follow every rule an edition switch has
      today:
      - `126` REQ-9: the album's acquisition is unwound first, and `error.music.edition_locked` is
        raised when that is refused;
      - `144` REQ-12: refused while a retag runs;
      - `146`: refused while a clean runs.

      Selecting the edition already selected does nothing.
- [ ] **REQ-6 (Default unchanged)**: Registration, the discography fetch and the Spotify import keep
      choosing the default edition among the album's own editions (`142` REQ-16). A MusicBrainz
      release is only ever selected by a user's switch.

#### Genres

- [ ] **REQ-7 (Genre union)**: When enrichment matches an `ITUNES` album (`142` REQ-8, REQ-17), the
      album's genres must become the release group's genres **plus** Apple's genre of the selected
      edition, once, even when MusicBrainz lists it too. This replaces `142` REQ-8's "replace Apple's
      single genre". The same holds for the genres inherited from the artist's other albums (`142`
      0.4.0 REQ-22 (Inherited genres)): they join Apple's genre instead of replacing it. With neither,
      Apple's genre stays alone, as today. A `SPOTIFY` album has no Apple genre and keeps what
      MusicBrainz or inheritance gives it.
      - **Hand-edited genres.** An owner's override (`144`) still wins, and enrichment never
        overwrites it.
      - **Always in the file.** `138` writes at most `music_genres_max` genres into a filed track,
        ordered by MusicBrainz votes. Apple's genre always takes one of those places, at filing and
        at a retag (`144`). With the default of 3 and Apple's genre not among MusicBrainz's, the file
        gets the 2 MusicBrainz genres with the most votes plus Apple's. When MusicBrainz lists it too,
        nothing is reserved and the plain vote order applies. With `music_genres_max` at 1, the one
        genre is Apple's.

#### Enrichment on request

- [ ] **REQ-8 (Search again)**: Any owner of an `ITUNES` or `SPOTIFY` album must be able to run
      enrichment again for its selected own edition (`reenrichMusicAlbum`).
      - **What it does.** It runs `142` REQ-8, REQ-17, REQ-19, REQ-20 and REQ-23, then REQ-7 above.
      - **Before the search.** It forgets the previous match first: release group, release, and the
        tracks' recording MBIDs, ISRCs and recording disambiguations, unless an equal match is found
        again.
      - **The answer.** It returns the album as it stands afterwards. No match is not an error: the
        album comes back without a release group.
      - **Apple's genre.** For an `ITUNES` album, Apple's genre is read again.
      - **MusicBrainz release selected.** It answers `error.music.enrichment_not_applicable` and
        changes nothing, because that edition's data already comes from MusicBrainz.
      - **Albums from before `142`.** An `ITUNES` album registered by `140` (no Apple editions
        stored, which `142` REQ-14 never enriches on its own) is searched too: the button is the
        user asking for it.
- [ ] **REQ-9 (Search again from the UI)**: The album page of an `ITUNES` or `SPOTIFY` album must
      offer "Volver a buscar en MusicBrainz" to any owner.
      - While it runs, the button is disabled.
      - Afterwards the page shows the album's new release group, genres and editions.
      - An error is shown inline.
      - The button suggests "Actualizar etiquetas" (`144`) when the album has filed tracks, because
        their tags are not rewritten by the search itself.

#### UI

- [ ] **REQ-10 (Edition switch in the UI)**: The album page must show the edition button for an
      `ITUNES` album and for a `SPOTIFY` album with a release group. The edition modal must show the
      catalog of each row (Apple Music, Spotify or MusicBrainz). A switch sends `editionMbid` for a
      `MUSICBRAINZ` row and `editionSourceId` for any other.

- [x] **REQ-11 (Readable edition on the album page)** (0.2.0): `MusicAlbum.editionLabel` must name
      the MusicBrainz release in `editionMbid` in words, and the album page must show it, linked to
      the release, where it showed the MBID. The label is the release's description, its format and
      its country, in that order, joined with ` - ` and with any empty part left out:
      - the description is MusicBrainz's disambiguation with each word capitalized (`limited
        edition` reads `Limited Edition`); with none, the release title when it differs from the
        album's title (compared without case), else nothing;
      - the format reads as MusicBrainz writes it, except `Digital Media`, which reads `Digital`;
      - the country is its English name (`JP` reads `Japan`), `XE` reads `Europe` and `XW` reads
        `Worldwide`; a code with no name stays as written;
      - with nothing to say the label is `null`, and so it is when MusicBrainz cannot be read; the
        page then shows the MBID, as before. A failed read never fails the album query.
      Examples: `Spotify Version - Digital`, `Limited Edition - CD - Europe`, `Deluxe - CD - Japan`.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (MusicBrainz load)**: All MusicBrainz requests go through the existing gate, and no
      boot pass or scheduled task is added.
      - Listing editions costs at most one MusicBrainz request (the release group's releases).
      - A switch to a release costs one (the release itself).
      - A search again costs what one enrichment costs today.
- [ ] **NFR-2 (MusicBrainz unavailable)**:
      - **Listing.** When MusicBrainz does not answer, `musicAlbumEditions` still returns the
        album's own editions and logs the failure. The whole list never fails.
      - **Switch or search again.** When MusicBrainz is unreachable, both fail with
        `error.music.catalog_unavailable` and change nothing.
- [ ] **NFR-3 (One search at a time)**: Two searches of the same album at once, or a search during
      an edition switch, must not interleave their writes. The second search answers
      `error.music.enrichment_in_progress`.
- [ ] **NFR-4 (Existing albums)**: No existing row is rewritten by this feature.
      - **Editions.** Every album enrichment already matched gets the union of editions without
        running anything again, because `mbid` is already stored.
      - **Genres.** An album enriched before this feature keeps its genres until it is searched
        again (REQ-8).

- [x] **NFR-5 (Label cost)** (0.2.0): The label is read from MusicBrainz once per release and
      cached in Redis for 30 days (7 days when MusicBrainz does not know the release). A failed read
      is not cached, and an album page view never reads MusicBrainz twice for one release inside
      that time. The read goes through the existing gate (NFR-1).

## GraphQL Contract Delta

```graphql
type Query {
  """For an ITUNES or SPOTIFY album with a release group, also every MusicBrainz release of it (148 REQ-1)."""
  musicAlbumEditions(albumId: Int!): [MusicEdition!]!
}

type Mutation {
  """Exactly one of editionMbid or editionSourceId. editionMbid is accepted for a MUSICBRAINZ album
  and, since 148, for an ITUNES or SPOTIFY album with a release group (REQ-3)."""
  setMusicAlbumEdition(albumId: Int!, editionMbid: String, editionSourceId: String): MusicAlbum!

  """Runs MusicBrainz enrichment again for an ITUNES or SPOTIFY album (148 REQ-8). Any owner."""
  reenrichMusicAlbum(albumId: Int!): MusicAlbum!
}
```

Only `reenrichMusicAlbum` is new SDL. What changes in the existing fields:
- `MusicEdition.source` can now be `SPOTIFY` (the single own edition of a `SPOTIFY` album), and
  `MUSICBRAINZ` inside an `ITUNES` or `SPOTIFY` album's list.
- `MusicAlbum.editionMbid` keeps meaning "the MusicBrainz release this album's data comes from". It
  is set both when enrichment matched an own edition and when the user selected a release.
  `MusicEdition.selected` is the only field that says which edition is selected (REQ-2).

| Condition | GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `musicAlbumEditions`/`setMusicAlbumEdition` on a `DISCOGS` album, or a `SPOTIFY` album with no release group | `BadRequestException`, `error.music.edition_unsupported` (unchanged) | its existing message |
| `setMusicAlbumEdition` with `editionMbid` on an `ITUNES` album with no release group, with a release outside the album's release group or unknown to MusicBrainz, or with `editionSourceId` on a `SPOTIFY` album other than its Spotify id | `BadRequestException`, `error.music.edition_not_in_album` (existing key, new cases) | its existing message |
| `setMusicAlbumEdition` with both or neither argument | `BadRequestException`, `error.music.invalid_catalog_reference` (unchanged) | its existing message |
| A switch, or a search again, with MusicBrainz unreachable | `ServiceUnavailableException`, `error.music.catalog_unavailable` (existing key, new cases) | its existing message |
| Switching a `SPOTIFY` album back when its embed page cannot be read | `ServiceUnavailableException`, `error.music.playlist_unavailable` (existing key, new case) | its existing message |
| `reenrichMusicAlbum` on an album the caller does not own | `NotFoundException`, `error.music.not_available` (existing key) | its existing message |
| `reenrichMusicAlbum` on a `MUSICBRAINZ` or `DISCOGS` album | `BadRequestException`, `error.music.enrichment_unsupported` (**new**) | `Este álbum no se completa desde MusicBrainz.` |
| `reenrichMusicAlbum` while a MusicBrainz release is the selected edition | `BadRequestException`, `error.music.enrichment_not_applicable` (**new**) | `La edición elegida ya viene de MusicBrainz.` |
| `reenrichMusicAlbum` while another search or an edition switch of the album runs | `ConflictException`, `error.music.enrichment_in_progress` (**new**) | `Ya se está buscando este álbum en MusicBrainz.` |
| `setMusicAlbumEdition` while a search of the same album runs | `ConflictException`, `error.music.enrichment_in_progress` (**new**) | same message |
| `reenrichMusicAlbum` on an `ITUNES` album while Apple Music is unreachable (its barcode lookup or its genre read) | `ServiceUnavailableException`, `error.music.catalog_source_unavailable` (existing key, param `source`, new case) | its existing message |
| A track in flight, or a retag or clean running, during a switch | `error.music.edition_locked` and `144`'s and `146`'s keys (unchanged) | their existing messages |

What `web` does with them:
- The edition modal shows every switch error inline and stays open, as it already does.
- The search-again button shows its errors inline beside the button.
- The three new keys get `en` and `es` copy in `services/web/messages/`.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbum` | add `editionSource MusicCatalogSource?`: the catalog of the selected edition; `null` means the album's own source | nullable, no default | no: `null` is today's meaning for every row |
| `MusicAlbumGenre` | must be able to tell Apple's genre apart from MusicBrainz's, so that REQ-7 can reserve its place in the file; the plan decides the column | — | no: an album enriched before this feature has no Apple genre stored until it is searched again (NFR-4) |

The column exists because `editionMbid` alone cannot tell a release the user selected from a
release enrichment only matched (REQ-2).

## Acceptance Criteria

- [ ] **AC-1 (Moonglow editions)**: Given Avantasia's *Moonglow* (`ITUNES`, enriched), when its
      edition modal opens, then it lists 9 editions: the Apple one, selected; then MusicBrainz's 8,
      none selected, with the 2-CD release among them.
- [ ] **AC-2 (Switch to the 2-CD)**: When the user switches *Moonglow* to the 2-CD release, then:
      - the album page shows two discs with MusicBrainz's track titles;
      - the title and the Apple cover are unchanged;
      - in the modal the release reads selected and the Apple edition does not;
      - `select source, sourceId, editionMbid, editionSource from music_albums where id = <id>`
        shows `ITUNES`, the Apple id, the release MBID and `MUSICBRAINZ`.
- [ ] **AC-3 (Switch back)**: When the user switches it back to the Apple edition, then the 12 Apple
      tracks return with Apple's titles, `editionSource` is `NULL`, enrichment again stores the
      matched release in `editionMbid`, and the Apple edition reads selected.
- [ ] **AC-4 (Spotify album)**: Given an album registered from a Spotify album link that enrichment
      matched, the album page shows the edition button. The modal lists its Spotify edition,
      selected, plus the release group's MusicBrainz releases.
- [ ] **AC-5 (Genre union)**: Given an `ITUNES` album whose Apple genre is not among its release
      group's MusicBrainz genres, after enrichment (registration or a search again) its genres are
      the MusicBrainz ones plus Apple's. With `music_genres_max` at 3 and more than 3 MusicBrainz
      genres, a filed track's genre tag holds the top 2 MusicBrainz genres plus Apple's.
- [ ] **AC-6 (Search again finds it)**: Given the album registered from Spotify's *ZZ Top's Greatest
      Hits* before `142` 0.5.0 (production album 1156, `mbid` `NULL`, `enrichmentCheckedAt` set),
      when an owner presses "Volver a buscar en MusicBrainz" on an `api` carrying `142` 0.5.0, then
      the album gets a release group, genres and recording ids, and its tracks show ISRCs.
- [ ] **AC-7 (Locked)**: Given *Moonglow* with a track downloading, a switch to a MusicBrainz
      release follows `126` REQ-9 exactly as an Apple edition switch does.
- [ ] **AC-8 (Failure: foreign release)**: `setMusicAlbumEdition` on *Moonglow* with the MBID of a
      release of another release group answers `error.music.edition_not_in_album`. The album's
      tracks and `editionMbid` are unchanged.
- [ ] **AC-9 (Failure: MusicBrainz down)**: With MusicBrainz unreachable:
      - *Moonglow*'s modal still lists the Apple edition;
      - a switch to a release answers `error.music.catalog_unavailable` and changes nothing;
      - so does "Volver a buscar en MusicBrainz", and the album keeps its previous match.
- [ ] **AC-10 (Failure: not applicable)**: With *Moonglow* switched to the 2-CD release,
      `reenrichMusicAlbum` answers `error.music.enrichment_not_applicable`. On a `MUSICBRAINZ`
      album it answers `error.music.enrichment_unsupported`.
- [ ] **AC-11 (No release group)**: An `ITUNES` album that enrichment did not match lists only its
      Apple editions, and `setMusicAlbumEdition` with any `editionMbid` answers
      `error.music.edition_not_in_album`.

### Manual pass (2026-12-09, dev stack, `api` restarted so the process ran the repo's code)

Dev has no *Moonglow* and no `SPOTIFY` album, so the criteria named after them were exercised on
an equivalent album and stay unticked. *Ghostlights* (album 615, `ITUNES`, enriched) and
*Breaking the Fourth Wall* (album 640, `ITUNES`, no release group) stood in.

| AC | Observed | Left open because |
| :-- | :-- | :-- |
| AC-1 | 615 lists 10 editions: 2 Apple + 8 MusicBrainz, each row labelled with its catalog, exactly one selected (Apple) | Moonglow is not in dev |
| AC-2 | Switching 615 to the 2×CD gave `ITUNES`, the Apple id, the release MBID, `MUSICBRAINZ`; discs 1 and 2 with 13 and 11 tracks; title and Apple cover unchanged; the modal read only that release as current | Moonglow is not in dev |
| AC-3 | Switching back left `editionSource` `NULL`, Apple's tracks, and enrichment stored the release again | Moonglow is not in dev |
| AC-4 | not reached | dev has no `SPOTIFY` album with a release group |
| AC-5 | After a search again, 615 and 640 kept one flagged row for Apple's genre (`Metal`), not duplicated where MusicBrainz lists it too | the "genre absent from MusicBrainz" case and the filed-tag cut were not run against a real file; the cut is covered by `music-file-tags.spec.ts` |
| AC-6 | not reached | dev has no `SPOTIFY` album with `mbid` `NULL`; production album 1156 needs a build carrying `142` 0.5.0 and `148` |
| AC-7 | not reached | needs a track downloading, which writes to the library shared with production |
| AC-8 | not reached | no way to send a foreign MBID from the UI, and the session cookie is not usable from a script; covered by the fault-injected cases in `music-library.service.spec.ts` |
| AC-9 | not reached | MusicBrainz was not blocked from `api` |
| AC-10 | With the 2×CD selected, "Search again" showed `La edición elegida ya viene de MusicBrainz.` inline and the claim stayed released | the `MUSICBRAINZ` album half (`enrichment_unsupported`) was not run |
| AC-11 | 640 lists only its Apple edition. A search again on it ended without error, stamped the check and wrote no release group | `setMusicAlbumEdition` with an `editionMbid` on it was not sent |

Found on the way: a first run used an `api` process started before the last edits (the watcher
does not restart on a compile error), so every result above was repeated after `docker compose
restart api`.

- [x] **AC-12** (0.2.0): `editionLabel` gives `Limited Edition - CD - Europe` for a release with
      disambiguation `limited edition`, format `CD` and country `XE`, `Spotify Version - Digital`
      for `Spotify version` and `Digital Media`, and `Digital` for a digital release with neither
      description nor a different title; it has no dangling separator and is `null` with nothing to
      say. Tests fail when a rule is removed (`edition-label.spec.ts`).
- [x] **AC-13** (0.2.0): A second view of the same album reads MusicBrainz zero times; a release
      MusicBrainz does not know is cached shorter; an unreachable MusicBrainz answers `null`,
      caches nothing and does not fail the query (`music-edition-label.service.spec.ts`).
- [ ] **AC-14** (0.2.0): On the album page of *The Nexus* (`ptor`), the Edition line reads the
      label and links to the release; with MusicBrainz stopped and the cache empty it reads the MBID.

## Out of Scope

- **Rewriting tags automatically.** A search again or an edition switch changes rows only. Filed
  files get the new genres and ids through `144`'s "Actualizar etiquetas", which REQ-9 suggests.
- **Adding MusicBrainz releases to the discography.** Releases are editions of an album already
  registered, never albums of their own. The discography union is `140` REQ-12 and `145`.
- **Moving files already in the library.** A switch changes tracks the way an edition switch always
  has. Files already filed are neither renamed nor moved (constitution Article XII). A 2-CD layout
  may file new tracks under different names (`128`), as switching a MusicBrainz album already does.
- **Cover from the Cover Art Archive for a selected release.** The album keeps Apple's cover (`142`
  REQ-10) whatever edition is selected.
- **Searching every album again in bulk.** No boot pass or scheduled task re-enriches existing
  albums (NFR-4). A search again is per album and on request.

## Amendments

### Spec 164 (2026-12-13)

- **ISRC removed (2026-12-13, spec `164`).** `164` supersedes every passage of this spec that reads, stores, exposes or writes an ISRC: `MusicTrack.isrcs` and the ISRC tag no longer exist, and the matching acceptance criteria no longer apply.

### 0.2.0 — a readable edition on the album page (2026-12-18)

The album page showed `Edition: e1854686-7d21-4bbd-ac1c-97d84b73f0cb`, which says nothing, while
the edition modal already shows each release as description, format and country. The page had only
the id, and the three facts exist only in MusicBrainz. REQ-11 adds `MusicAlbum.editionLabel`, a
field resolver (no column, no migration) with a 30-day Redis cache (NFR-5), after the author chose
it over reading the release list on every page view. REQ-11, NFR-5, AC-12 to AC-14 are new. The
contract gains one nullable `String` field; it breaks nothing.
