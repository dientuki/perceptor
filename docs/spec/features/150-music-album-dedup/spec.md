---
title: Music album de-duplication and library normalization
spec_version: 0.5.0
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-18
status: Implemented   # 0.5.0 implemented 2026-12-18; AC-13, AC-16 and AC-21 not verified
services: [api]
---

# SPEC: Music album de-duplication and library normalization (`spec.md`)

## Context & Goal

Since `140`, a followed artist's discography is the union of every linked catalog (MusicBrainz,
iTunes and, with a token, Discogs), and since `142` iTunes is the primary catalog. Two rows are
treated as one album only by `sameAlbum` (`services/api/src/music/catalog/album-match.ts`): an equal
barcode, or an equal normalized title with a year rule that tolerates a later date only on the
non-MusicBrainz side. The "Register title in DB" stage then fills an artist page with repeated
albums. A measurement over the `ptor` installation on 2026-12-09 (1701 albums, 35 artists, tracks
compared by title and by duration within `max(3 s, 2 %)`) found 94 groups of the same album
registered more than once, 98 redundant rows in all: ZZ Top 20, UB40 16, Dream Theater 14, Daft
Punk 13. Of the 101 duplicated pairs, 66 differ only in how the catalogs spell the title
(`Chapusongs` / `Chapusong`, `Find Me` / `Find Me (feat. Kimera Morrell)`, `Awake Demos 1994` /
`Lost Not Forgotten Archives: Awake Demos (1994)`), 18 have equal titles but are kept apart by the
year rule because MusicBrainz, not iTunes, holds the later date (`The Nexus` 2013 / 2012,
`Veridis Quo` 2024 / 2001), and 17 are two rows of the same catalog, which are never merged by
design.

Discogs makes it worse in a different way. Its artist listing (`clients/discogs/client.ts`, role
`Main`, masters and standalone releases, at most 10 pages, oldest first) brought 215 rows into
`ptor`, 135 of them for UB40 alone. 94 have no type: promos, radio shows (`King Biscuit Flower
Hour` ×3), MP3 bootlegs, a guitar course and a split single with other artists. 64 % of its tracks
carry no duration, so they cannot even be compared. UB40 went from 41 albums to 283 the moment it
was linked to Discogs and MusicBrainz.

A third, smaller defect came out of the same investigation: the artist page's Add button on an
album registered from a Spotify link (`source = SPOTIFY`) always fails with
`error.music.catalog_source_disabled`, because the registration path checks that the album's
catalog is enabled and Spotify is never in that list (`music-registration.service.ts`,
`addAlbumByReference`). Once this ships, the same album is one row whatever catalog it came from
and whatever path registered it, Discogs no longer adds albums to a discography, an album already
registered is added by linking it, and the rows already in an installation are normalized once at
boot without wiping anything a user has started.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Same tracklist is the same album)**: Two albums of the same artist from different
      catalogs must be treated as the same album when both have the same number of tracks, at least
      two, and at least 90 % of the positions, in disc and position order, match on both the track
      title and the duration. Two titles match after the existing album-title normalization and
      after dropping a trailing bracketed part (`(Live at Wacken 2015)`, `[Kygo Remix]`,
      `(feat. …)`) and a trailing ` - ` suffix. Two titles that are equal after dropping only the
      trailing bracketed part also match, so a ` - ` inside the title itself
      (`Metropolis - Pt. I: …` against `Metropolis, Pt I: …`) does not tell them apart. Two durations match within `max(3 s, 2 %)`, the
      window `142` already uses for MusicBrainz releases. A track with no duration never matches. This rule
      applies whatever the two release years are.
- [ ] **REQ-2 (Single-track releases)**: A release with exactly one track must match another
      catalog's release only when their album titles are equal under the existing normalization and
      that one track matches as in REQ-1, whatever the two release years are.
- [ ] **REQ-3 (Existing rules kept)**: An equal barcode, and an equal normalized title under the
      existing year rule, must still mean the same album. Two rows from the same catalog must still
      never be the same album (MusicBrainz release groups, iTunes collections and Discogs ids stay
      distinct), and REQ-1 and REQ-2 never join two rows of one catalog. The one exception is
      iTunes (0.4.0): REQ-15 makes two iTunes collections with one tracklist editions of one album,
      and REQ-16 widens the title normalization `142`'s edition grouping reads. MusicBrainz and
      Discogs rows still never join a row of their own catalog.
- [ ] **REQ-4 (One rule on every registration path)**: Every path that registers an album must reuse
      an existing row of the same artist that REQ-1 to REQ-3 call the same album instead of creating
      a second one: a discography fetch or re-read (`140`, `142`, `145`), an add from search
      (`addMusicAlbum` with a catalog reference), and a Spotify album link (`129` 0.2.0). Reusing
      means the caller is linked to the existing row, and the incoming catalog id is recorded
      against that row (REQ-6). When the incoming album is a MusicBrainz release group and the
      existing row has no MusicBrainz match, that row then takes its match from that release group
      (REQ-14). Where a path did not already match by title before this feature (an add
      by hand, a Spotify link), the title rule of REQ-3 reuses a row only when both hold the same
      number of tracks, or their barcodes are equal, so a deluxe edition or a single added on
      purpose stays its own row. A discography fetch never gives a reused album back to a follower
      who removed it (`145` REQ-6).
- [ ] **REQ-5 (Discogs leaves the discography)**: A discography fetch or re-read must no longer
      register albums from Discogs. Discogs keeps its other roles: music search results, the artist
      catalog link, filling empty fields of an album (`140` REQ-13) and registering an album a user
      adds from a Discogs search result.
- [ ] **REQ-6 (A merged id is remembered)**: When a row is reused for an album another catalog
      offered (REQ-4) or a duplicate row is folded into another (REQ-9), the other catalog's id must
      be recorded against the surviving row, so that any later fetch, re-read or add of that catalog
      id lands on the survivor and never creates a new row.
- [ ] **REQ-7 (Adding a registered album)**: Adding an album by a catalog reference that is already
      registered must link the caller to that row without checking whether its catalog is enabled
      for search, so an album registered from a Spotify link, or from a catalog since turned off,
      can be added from the artist page. A reference that is not registered keeps today's checks and
      errors.
- [ ] **REQ-8 (One-time normalization at boot)**: On the first `api` boot after this feature ships,
      once migrations and the production seed are done, a background pass must normalize the music
      catalog already registered, artist by artist, and record that it finished so it never runs a
      second time. It must not delay `api` reaching healthy. An artist whose pass fails or is
      skipped is logged, nothing is recorded, and the next boot runs the whole pass again; running
      it over artists already normalized must change nothing.
- [ ] **REQ-9 (Fold duplicates)**: The pass must group each artist's rows that REQ-1 to REQ-3 call
      the same album and fold each group into one survivor:
      - two rows that only the title rule of REQ-3 joins are grouped only when they hold the same
        number of tracks or an equal barcode, as on a hand add (REQ-4);
      - the survivor is the one row a user has touched (REQ-11); with none touched, the row of the
        highest-priority catalog under `142` (iTunes, then MusicBrainz, then Spotify, then Discogs),
        then the oldest row;
      - every owner of a folded row becomes an owner of the survivor;
      - every playlist entry match (`129`) pointing at a folded row's track is moved to the
        survivor's track at the same place in playing order (disc, then position), since two
        catalogs may number discs differently;
      - each folded row's catalog id is recorded against the survivor (REQ-6);
      - then the folded rows are deleted;
      - after that, a survivor with no MusicBrainz match whose group held a MusicBrainz row takes
        its match from that row's release group (REQ-14).
- [ ] **REQ-10 (Drop Discogs discography rows)**: The pass must delete every row registered from
      Discogs that no user has touched (REQ-11) and whose every owner follows its artist, which is
      what a discography registration leaves behind. A Discogs row a user touched, or one owned by
      someone who does not follow the artist (an explicit add from search), stays.
- [ ] **REQ-11 (What "touched" means)**: A row is touched when any of its tracks is not `MISSING`
      or holds a file, when it has a media source of any status, when it has a genre override
      (`144`), a retag (`144`) or a clean (`146`), a YouTube video picked by hand on one of its
      tracks (`126`), or when a playlist entry match points at one of its tracks.
- [ ] **REQ-12 (What the pass never changes)**: The pass must leave a group unfolded, and log it,
      when two or more of its rows are touched under REQ-11's first two cases (track progress or a
      media source), or when any row of it has acquisition, conversion, filing, retag or clean work
      still in flight. It must also leave it unfolded when folding would lose user state: two or more
      rows hold track progress, a media source, a genre override, a retag or a clean, or a row with
      playlist matches has another track count than the survivor, so its matches have no place to
      move to. A row touched only by playlist matches folds, and its matches move (REQ-9). A group
      left because of work in flight counts as skipped under REQ-8. It must never touch a file under the destinations or downloads root, never
      change a track's status or file fields, and never fold two rows of the same catalog.
- [ ] **REQ-13 (Temporary)**: The pass exists to normalize installations that registered music
      before this feature. It ships in a `v0.9.0` release candidate and is removed, as its own
      change, before the final `v0.9.0` is cut. An installation that goes from a release before
      this feature straight to the final `v0.9.0`, skipping every candidate that carries the pass,
      is never normalized. That is accepted, because during the closed alpha the published `latest`
      tag points at the release candidates.
- [ ] **REQ-14 (A known release group skips the title check)**: When an iTunes or Spotify album has
      a MusicBrainz release group recorded against it (REQ-6), its MusicBrainz enrichment (`142`,
      `148`) must look for its release inside that group only, with no comparison of the album or
      release title, and keep every other check: the same number of tracks and every track inside
      the duration window, then the existing order between several releases. REQ-1 already proved
      the two tracklists equal; the titles are what told them apart in the first place
      (`The Cover Up (Original Motion Picture Soundtrack)` on Spotify against
      `The Cover Up: Original Soundtrack From the Motion Picture` on MusicBrainz). This applies when
      REQ-4 reuses a row, when REQ-9 folds a group, and to "Volver a buscar en MusicBrainz"
      (`148` REQ-8) on such an album. When no release of the group passes, the album keeps no
      match and the outcome is logged, as an enrichment with no match is today. A Discogs album is
      never enriched from MusicBrainz, so a Discogs survivor only keeps the alias.
- [ ] **REQ-15 (Apple collections with one tracklist are one album)** (0.4.0): Two iTunes
      collections registered for the same artist row must be editions of one album (`142` REQ-6, a
      `MusicAlbumEdition` of the album, never a second `MusicAlbum`) when their tracklists are the
      same under REQ-1, whatever their titles and whatever Apple artist each collection names.
      Apple files one record under more than one of its artists (`Cowboy Bebop Tank! The! Best!`
      under Yoko Kanno, `272956503`, and `COWBOY BEBOP Tank! the! Best!` under SEATBELTS,
      `674472463`), so `142`'s edition key, which carries the Apple artist, keeps them apart today.
      This applies on every path REQ-4 lists: before a path creates a row for an iTunes collection,
      it compares the collection's tracks with the stored tracks of every iTunes row of that artist
      with the same track count, and a match adds the collection (with the rest of its `142`
      edition group) as editions of that row instead. The existing row keeps its current edition
      and its tracks; nothing is switched (`151`). REQ-1's duration window is what keeps a DJ mix
      or a live recording apart from its studio album, and AC-13 still holds.
- [ ] **REQ-16 (Wider title normalization)** (0.4.0): The album-title normalization
      (`normalizeAlbumTitle`, which `142`'s edition key reads) must also:
      - unwrap a bracketed part at the start of the title, keeping its text
        (`[COWBOY BEBOP Knockin'on heaven's door] Original Soundtrack…` reads as
        `COWBOY BEBOP Knockin'on heaven's door Original Soundtrack…`);
      - drop an edition marker written between dashes at the end of the title, as it already drops
        one inside brackets (`… FUTURE BLUES -limited edition-`);
      - drop the phrase `original [game | video game | motion picture] soundtrack` wherever it stands,
        and inside brackets keep the rest of the bracketed text instead of dropping the whole part
        (`(Original Motion Picture Soundtrack - Future Blues)` keeps `Future Blues`);
      - read an apostrophe between two letters as a word break, unless what follows is an English
        contraction ending (`s`, `t`, `d`, `m`, `ll`, `re`, `ve`) at the end of the word:
        `Knockin'on` reads as `knockin on`, `Heaven's` still reads as `heavens`.
      With these, the three `Knockin' on Heaven's Door` collections (`489778026`, 18 tracks;
      `1521444530` and `1869537396`, 24 tracks) share one edition key and are one album with three
      editions. Since every matcher that reads `normalizeAlbumTitle` changes with it (`140`'s
      `sameAlbum`, `142`/`148`'s release match, `145`'s re-read, the Apple cover match, REQ-3 here),
      NFR-6 gates this requirement.
- [ ] **REQ-17 (One-time normalization of Apple duplicates at boot)** (0.4.0): On the first `api`
      boot after 0.4.0 ships, a background pass must group each artist's iTunes rows that REQ-15
      (same tracklist) or REQ-16 (one edition key under `142` REQ-6, whatever the track counts)
      call one album, and fold each group into one survivor:
      - REQ-8's rules hold (after migrations and seed, never delaying healthy, artist by artist,
        retried whole on the next boot until it finishes, idempotent), with its own done marker;
      - REQ-11, REQ-12 and NFR-2 to NFR-4 apply as they did to REQ-8's pass, and only iTunes rows
        are ever grouped;
      - the survivor is the one row a user has touched (REQ-11); with none touched, the row whose
        collection `142` REQ-16 would pick as the default edition of the group, then the oldest row;
      - each folded row's collection becomes an edition of the survivor (not an alias), with its
        storefront, title, date and track count;
      - owners and playlist entry matches move as in REQ-9;
      - the folded rows' aliases move to the survivor. A survivor with no MusicBrainz match takes
        the match of a folded row with the same tracklist (REQ-1); any other MusicBrainz match a
        folded row held is recorded as an alias of the survivor (REQ-6);
      - then the folded rows are deleted. The survivor's current edition and tracks never change.
- [ ] **REQ-18 (Temporary)** (0.4.0): REQ-17's pass ships in a release candidate and is removed,
      as its own change, before the next final release is cut, as REQ-13 did for REQ-8's. REQ-15
      and REQ-16 stay.

- [x] **REQ-19 (Connectors in album titles)** (0.5.0): The album-title normalization
      (`normalizeAlbumTitle`) must read an ampersand, and a lone `n` standing between two words of at
      least two letters each (`’n’`, `'N'`, `N'` and `n` once the apostrophes are gone), as the word
      `and`. `No es sólo rock ’n’ roll` (MusicBrainz) and `No Es Solo Rock And Roll` (Spotify) then
      read as one title. An `n` inside initials (`D.N.A.`, `N.Y.C.`) is left alone. Artist names
      normalize as before (`Simon & Garfunkel`, `Guns N’ Roses` unchanged). Every matcher that reads
      `normalizeAlbumTitle` changes with it, as REQ-16 says, so NFR-7 gates this requirement.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No new catalog traffic for matching)**: Deciding REQ-1 and REQ-2 must use only data
      the path already holds: the stored tracks for the pass, and the tracks a registration path
      already reads before it creates a row. Only REQ-14's MusicBrainz match may call a catalog
      during the pass or after a reuse, through the existing MusicBrainz gate, and it reads the
      editions of one known release group instead of searching.
- [ ] **NFR-2 (No race with a discography fetch)**: The pass must hold an artist's discography claim
      (`music:discography:<artistId>`) while it works on that artist, and skip an artist whose
      claim is taken, retrying it on the next boot.
- [ ] **NFR-3 (Atomic per group)**: Folding one group must be all or nothing: a failure leaves every
      row of that group as it was.
- [ ] **NFR-4 (Report)**: The pass must log one line per folded group (survivor id, folded ids,
      sources, owners moved, matches moved), one per Discogs row dropped, one per group left
      unfolded with its reason, and a summary of the three counts per artist, so an administrator
      can review what changed from `docker compose logs api`.
- [ ] **NFR-5 (Tests where failure is silent)**: Tests must fail when:
      - REQ-1 folds two live recordings whose setlist is the same but whose durations differ
        (two concerts of one tour);
      - REQ-1 or REQ-2 folds two rows of the same catalog;
      - a re-read after a fold registers the folded catalog id again as a new row (REQ-6);
      - a fold loses an owner or deletes a playlist entry match instead of moving it;
      - the pass deletes a touched Discogs row, or a Discogs row owned by a non-follower;
      - the pass folds a group in which two rows are touched;
      - a survivor whose title differs from the folded MusicBrainz release group's is left with no
        match (REQ-14), or a known release group lets a release with another track count or a track
        outside the duration window through.
      The year rule's change in direction (REQ-1 ignores years, REQ-3 keeps the old rule for title
      matches) is covered by a case built from `ptor`'s `The Nexus` (MusicBrainz 2013, iTunes 2012).
      Since 0.4.0, tests must also fail when:
      - REQ-15 joins two MusicBrainz rows or two Discogs rows;
      - REQ-15 joins an iTunes album with its DJ mix (AC-13's pair) or a live recording;
      - REQ-15 creates a second row for a collection whose Apple artist differs from the first's;
      - REQ-16 splits a contraction (`Heaven's` reads as `heaven s`, `Don't` as `don t`);
      - REQ-17 groups a non-iTunes row, loses a folded row's MusicBrainz match or alias, or changes
        the survivor's current edition or tracks.
- [ ] **NFR-6 (Measure REQ-16 before it lands)** (0.4.0): Before REQ-16 is implemented, the old and
      the new normalization must be run over a copy of `ptor`'s catalog and of this installation's,
      listing every `142` edition group and every `sameAlbum` pair the change creates or splits. The
      author reviews the list; an unwanted join narrows REQ-16 by amendment, never by a silent
      exception in code.

- [x] **NFR-7 (Measure REQ-19 before it lands)** (0.5.0): NFR-6's measurement, run again for
      REQ-19, over `ptor`'s catalog (read-only), listing every title whose key changes and every
      same-artist pair the change joins or splits (`nfr-6-measurement.md`, § REQ-19).

## GraphQL Contract Delta

None — this feature does not cross the service boundary. The pass runs inside `api` and has no
operation. REQ-4 and REQ-7 change which row `addMusicAlbum` returns and remove one case in which it
answers `error.music.catalog_source_disabled`; its signature and its return type are unchanged:

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `addMusicAlbum` with a reference already registered, whatever its catalog (REQ-7) | none: links the caller and returns the row | — |
| `addMusicAlbum` with an unregistered reference whose catalog is not enabled (unchanged) | `BadRequestException`, `error.music.catalog_source_disabled` | `Ese catálogo no está habilitado en esta instalación.` (existing key, `web` already handles it) |
| `addMusicAlbum` with an unregistered reference that matches a registered row (REQ-4) | none: links the caller and returns the existing row, whose `source`/`sourceId` may differ from the reference | — |

`web` already navigates by the `id` the mutation returns, never by the reference it sent, so the
third row needs no change there.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbumAlias` (new) | `source MusicCatalogSource`, `sourceId String`, `albumId Int` → `MusicAlbum` (cascade on delete), unique on `(source, sourceId)` | not null | No: rows are written by REQ-4 and REQ-9 |
| `MusicAlbum` | relation `aliases MusicAlbumAlias[]` | — | No |
| `Setting` (state, outside the catalog) | `music_album_dedup_done_at`, written once when every artist finished; until then each boot runs the whole pass again, which is idempotent | absent until the pass finishes | No |
| `Setting` (state, outside the catalog, 0.4.0) | `music_album_apple_dedup_done_at`, REQ-17's done marker, same behaviour; left in place and inert once REQ-18 removes the pass | absent until the pass finishes | No |

A catalog id in `MusicAlbumAlias` must never also be the `(source, sourceId)` of a `MusicAlbum` row
or of a `MusicAlbumEdition`. The plan decides how a lookup reads the three together.

## Acceptance Criteria

- [x] **AC-1**: On a copy of the `ptor` database, after the first boot with this feature, UB40's
      artist page no longer lists both `CCCP - Live in Moscow` (iTunes) and `CCCP: Live in Moscow`
      (MusicBrainz), nor both `The Best of UB40, Vol. I` and `The Best of UB40, Volume One`; each
      appears once, and the log shows one fold line for each.
- [x] **AC-2**: On the same copy, Amaranthe's `The Nexus` is one row, the MusicBrainz row 852 that
      holds downloaded tracks, and the log names the iTunes row 1088 as folded into it.
- [x] **AC-3**: On the same copy, no untouched Discogs row whose owners all follow the artist is
      left. `bin/mysql -e "select count(*) from music_albums where source='DISCOGS'"` is far below
      215, and every Discogs row left is touched or owned by a non-follower.
- [x] **AC-4**: On the same copy, the UB40 2009 tour concerts from Discogs
      (`Live At Manchester Arena 05.12.2009`, `Recorded Live At LG Arena, Birmingham 21.12.2009`)
      are not folded into iTunes' `UB40: Live In Birmingham`: they are either dropped as Discogs
      discography rows (REQ-10) or kept apart, never merged on setlist alone.
- [x] **AC-5**: After the pass, pressing "Actualizar discografía" (`145`) on UB40 adds no album
      already folded or dropped: the artist's album count after the re-read equals the count before
      it, plus only albums the catalogs released since.
- [x] **AC-6**: A second boot logs that the normalization already ran and changes no row.
- [x] **AC-7 (failure)**: Given a group in which two rows each hold a downloaded track, the pass
      leaves both rows, and the log names the group and the reason. Given an album whose
      acquisition is in flight, its group is left as it is until a later boot.
- [x] **AC-8 (failure)**: With the MusicBrainz gate answering 503 during the pass, every fold still
      completes. Only REQ-14's match fails, logged, and the survivor keeps the data it had; pressing
      "Volver a buscar en MusicBrainz" later still finds the match inside the recorded release group.
- [x] **AC-9**: On UB40's artist page, the Add button on `The Very Best Of` (row 1428, registered
      from a Spotify link, no owner) adds it and opens its album page instead of answering
      `Ese catálogo no está habilitado en esta instalación.`
- [x] **AC-10**: Adding Daft Punk's `Veridis Quo` from an iTunes search result, when the MusicBrainz
      row exists, returns that existing row (same `id`) and the artist page still shows one
      `Veridis Quo`.
- [x] **AC-11**: Following an artist with Discogs linked and a token set registers no album whose
      `source` is `DISCOGS`.
- [x] **AC-12**: On the same copy, The Protomen's `The Cover Up` is one row, the Spotify row 1738
      (its source is in flight, so the pass may leave the group until a later boot under REQ-12),
      with MusicBrainz row 1760 folded into it; and `Terminator the Second` is one row, the iTunes
      row 1745, with MusicBrainz row 1750 folded into it. Both survivors then carry a MusicBrainz
      `mbid` and ISRCs, which `matchMusicBrainz` could not find by title before this feature.
- [ ] **AC-13**: The Protomen's `Act III: This City Made Us` and `Act III: This City Made Us (DJ Mix)`
      (rows 1743 and 1746, both iTunes) stay two rows: REQ-1 never joins two rows of one catalog.
      Since 0.4.0 they still stay two rows: their durations differ, so REQ-15 does not join them,
      and REQ-17's pass leaves them apart on a copy of `ptor`.
- [x] **AC-14** (0.4.0): On this installation, after the first boot with 0.4.0, The Seatbelts'
      artist page (`/music/artists/990010`) lists `Tank! the! Best!` once. Its album lists both
      collections `1521448872` and `1522249883` as editions and carries the MusicBrainz release group
      `ea45e38c-6882-30e2-b58b-a85945c700b6`, which only folded row 990135 held before.
- [x] **AC-15** (0.4.0): On the same page, `Knockin' on Heaven's Door … Future Blues` is listed
      once, with the three collections `489778026`, `1521444530` and `1869537396` as editions, and
      the log shows one fold line naming the two folded rows among 990126, 990130 and 990139.
- [ ] **AC-16** (0.4.0): Removing The Seatbelts and following it again registers each of those two
      albums once, through the registration path (REQ-15, REQ-16), with no pass involved.
- [x] **AC-17** (0.4.0): Adding `Cowboy Bebop Tank! The! Best!` (`1522249883`) from an iTunes search
      result while the SEATBELTS collection is registered returns that existing row (same `id`) and
      adds no row.
- [x] **AC-18 (failure)** (0.4.0): Given two iTunes rows of one album that each hold a downloaded
      track, REQ-17's pass leaves both and logs the group and the reason. A second boot after the
      pass finished logs that it already ran and changes no row.
- [x] **AC-19** (0.4.0): NFR-6's list for this installation exists and was reviewed before REQ-16
      was implemented (`nfr-6-measurement.md`). `ptor` was not measured: the author skipped it on
      2026-12-17, because measuring it meant starting another installation's database.

- [x] **AC-20** (0.5.0): `normalizeAlbumTitle` gives one key for `No Es Solo Rock And Roll`,
      `No es sólo rock ’n’ roll`, `No es solo rock & roll`, `No Es Solo Rock N Roll` and
      `No es solo rock'n'roll`, and `sameAlbum(…, { withinArtist: true })` matches the Spotify album
      with its MusicBrainz release group; `Rock Masters: Live D.N.A.` keeps `d n a`. Tests fail when
      either connector rule is removed, when the `n` rule accepts single letters, or when the rule
      reaches artist names.
- [ ] **AC-21** (0.5.0): On `ptor`, once a build with REQ-19 runs, the next catalog-link pass of
      artist 172 (`Intoxicados`, Spotify, no MBID) finds MusicBrainz `a60761b5…` held by artist 542
      with one shared album and merges the two rows (`168` REQ-1): one Intoxicados row holds both
      albums, and the album folder on disk does not move.

## Verification (2026-12-09)

AC-1 to AC-6 and AC-9 to AC-13 were observed on a copy of `ptor`'s database (1754 albums) loaded
into an isolated MariaDB, Redis and `api`; AC-9 to AC-11 through the GraphQL mutations `web` calls,
not by clicking in the UI. AC-7 and AC-8 rest on unit tests. The pass left 1477 albums, deleted no
media source and changed no track status.

## Amendments

### 0.2.0 — the survivor takes the MusicBrainz match it folded (2026-12-09)

Found while checking The Protomen on `ptor` after the plan was approved. Two of its duplicates
(`The Cover Up`, `Terminator the Second`) are an iTunes or Spotify row with no `mbid` beside the
MusicBrainz row of the same album: enrichment matches MusicBrainz by title, and the titles are what
differ. 0.1.0's REQ-9 only retried that enrichment, which would fail again for the same reason and
leave the survivor without ISRCs, credits or MusicBrainz editions, with no error. REQ-14 is new;
REQ-4, REQ-9, NFR-1, NFR-5 and AC-8 changed to point at it; AC-12 and AC-13 are new. No contract or
schema change: the release group is the `MUSICBRAINZ` alias REQ-6 already records.

### 0.2.1 — a ` - ` inside a track title, and the pass's skip cases (2026-12-09)

Found while implementing REQ-1: Dream Theater's `Live at Wacken (2015)` pair writes one title
`Metropolis - Pt. I: …` on iTunes and `Metropolis, Pt I: …` on MusicBrainz. Dropping the ` - `
suffix cuts the iTunes title to `Metropolis`, leaving 7 of 8 matches. REQ-1 now also accepts two
titles equal after dropping only the bracketed part. No contract or schema change.

REQ-12 also gained the two cases in which a fold would lose user state, said which touched rows
still fold, and made a group left for work in flight block the done marker, so a later boot retries
it (AC-7).

REQ-4 now limits the title rule on hand adds to equal track counts or barcodes (decided by the
author), since the title normalization drops `(Deluxe Edition)` and `- Single`.

REQ-11 now counts a YouTube video picked by hand: deleting its row would lose the user's choice.

REQ-9 applies REQ-4's track-count or barcode limit to the title rule. Running the pass over a copy
of `ptor` found one fold of that kind: a 3-track `La Grange` single into a 1-track soundtrack
release of the same name.

### 0.3.0 — the boot pass is removed (2026-12-13)

REQ-13 is carried out: `MusicAlbumDedupService`, `album-dedup-plan.ts` and their specs are deleted, and
`MusicModule` no longer provides the service. The pass had already normalized `ptor`. Nothing else
changes: REQ-1 to REQ-7 and REQ-14 (shared tracklist match, aliases, registration paths, Discogs out of
the discography) stay in force. REQ-8 to REQ-12 and their acceptance criteria no longer apply as
running code. The `music_album_dedup_done_at` setting row is left in place and inert.

### 0.4.0 — iTunes collections of one record (2026-12-17)

Found on this installation's The Seatbelts (artist 990010, registered 2026-12-17, after 0.3.0): two
albums are listed more than once, every row from iTunes.

- `Tank! the! Best!` is two rows (990131, collection `1521448872`; 990135, `1522249883`). Both have
  12 tracks with the same titles and durations. Their titles normalize the same, but Apple files
  the first under SEATBELTS (`674472463`) and the second under Yoko Kanno (`272956503`), and `142`'s
  edition key carries the Apple artist.
- `Knockin' on Heaven's Door … Future Blues` is three rows (990126, `489778026`, 18 tracks; 990130,
  `1521444530`, 24 tracks; 990139, `1869537396`, 24 tracks). 990130 and 990139 have one tracklist.
  The three titles normalize to three different keys, because of a leading bracketed part, a
  `-limited edition-` suffix, the soundtrack phrase inside a bracket that also holds `Future Blues`,
  and `Knockin'on` written with no space.

Neither 0.1.0 mechanism applies: REQ-1 never compares two rows of one catalog (REQ-3, and Out of
Scope), and `142` groups editions by title and Apple artist only. The author decided to open that
door for iTunes alone, as editions of one album rather than aliases (REQ-15). MusicBrainz and
Discogs stay closed, for the reasons in Out of Scope. The author also decided that the 18-track
original and the 24-track reissue are one album, which needs a wider title normalization (REQ-16).
Since that normalization feeds every catalog matcher, NFR-6 requires measuring its effect before it
lands. Rows already registered are folded by a new temporary boot pass (REQ-17, REQ-18), Apple rows
only, under 0.1.0's safety rules. REQ-3 and NFR-5 changed; REQ-15 to REQ-18, NFR-6, AC-14 to AC-19
and a done-marker setting are new. No contract change and no schema change beyond the setting row.

### 0.5.0 — `'n'`, `&` and `and` in album titles (2026-12-18)

Found on `ptor`'s Intoxicados: two artist rows. Artist 172 was registered from the Spotify album
`No Es Solo Rock And Roll`, with no MBID, so it got no logo, photo or discography. Its catalog-link
pass ran five times on 2026-12-18 and logged `MUSICBRAINZ not linked, no candidate shares 1 albums`
every time: MusicBrainz titles that release group (`b0652e6a…`, artist `a60761b5…`)
`No es sólo rock ’n’ roll`, which normalized to `… rock n roll` against `… rock and roll`. A
Spotify playlist entry from `Otro Día en el Planeta Tierra` then registered that album by MusicBrainz
and, finding no row with the MBID, created artist 542. `168`'s merge never fires, because it runs
from the linker of the row lacking the link, and that linker fails on the same title. REQ-19 and
NFR-7 are new, AC-20 and AC-21 are new. No contract or schema change. Measured over `ptor` (4186
albums): 100 titles change key, no same-artist pair is joined or split.

## Out of Scope

- **Folding two rows of one catalog**, except iTunes since 0.4.0 (REQ-15, REQ-17). MusicBrainz
  holds real duplicate release groups (`Club` ×2, `Da Funk (Schoolboy remix)` ×2), but most
  same-catalog rows with one tracklist are distinct works (`Discovery` / `Interstella 5555`, a
  remaster, a drumless edition). Telling them apart needs data the catalogs do not give;
  correcting MusicBrainz is the fix. iTunes is different because `142` already models its
  collections of one record as editions of one album, so joining them adds an edition and deletes
  no distinct work. A remaster with the same tracklist becomes an edition, which is what `142`
  already does when its title matches.
- **Joining iTunes collections by a partial tracklist.** Two collections with different track
  counts are one album only through REQ-16's title key, never by comparing part of their tracks.
- **Discogs' 10-page cap.** It no longer matters for the discography (REQ-5), and search reads
  Discogs separately.
- **A UI to review or undo a fold.** The pass logs every change (NFR-4); a fold that should not have
  happened is fixed by removing and re-adding the album.
- **Different spellings of one artist.** This spec folds albums within one artist row; duplicate
  artist rows are not in `ptor` today.
- **Re-running the pass by hand.** It runs once, at boot, and is removed before the final `v0.9.0`
  (REQ-13).
