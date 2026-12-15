---
title: Music artist de-duplication
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-14
last_updated: 2026-12-14
status: Approved
services: [api]
---

# SPEC: Music artist de-duplication (`spec.md`)

## Context & Goal

Since `150`, one album is one row whatever catalog or path registered it. Artists have no such
rule. A measurement over the `ptor` installation on 2026-12-14 found five artist names registered
twice, each as one `MUSICBRAINZ` row and one `SPOTIFY` row: Metallica (108 / 109), Carlos Baute
(184 / 183), LeBrock (122 / 123), Nightstop (99 / 286) and Various Artists (205 / 189). For
Metallica, the same user owns *Garage Inc.* under 108 (`MISSING`) and *S&M* under 109
(`COMPLETED`). "Mi música → Artistas", the artist pages and the calendar show two Metallicas, each
with one album.

Two code paths cause it, both in the "Register title in DB" stage. First,
`services/api/src/music-playlists/spotify-album-registrar.ts` resolves an album's artist as the
Apple artist, else the artist of the matched MusicBrainz release group, else the Spotify artist.
When a Spotify album does not match MusicBrainz, and its artist's Spotify id is not linked to any
row, a new `SPOTIFY` artist is created, even though another album of the same artist has already
registered it from MusicBrainz. *Garage Inc.* matched and *S&M* did not. Second,
`services/api/src/music/music-catalog-link.service.ts` later links the new row to other catalogs
by discography overlap (`140`, `142` REQ-22), but it skips a candidate already linked to another
row (`isTaken`, `140` NFR-5). The MusicBrainz Metallica passes the overlap test for row 109, but
it is taken by 108. The skip is silent, and the two rows are never joined. Row 109 was linked to
Discogs only.

Once this ships, an artist is one row. When the linker finds that the catalog artist a row should
link to is already linked to another row of the same name, the two rows are merged. A one-time pass
at boot does the same for the duplicates already registered. A merge moves everything that hangs off
the artist onto one surviving row. Its catalog links move too, so a later link from any of those
catalogs lands on the survivor. Moving an album never moves its library folder. Filed tracks whose
artist identity changed are retagged once, with no user action.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Merge instead of skip)**: When the catalog linker finds exactly one catalog artist
      that passes the overlap test for a row, but that catalog artist is already linked to another
      row, the two rows must be merged if both conditions hold:
      - both names are equal after the normalization the linker already uses;
      - REQ-3's guards do not refuse the pair.

      A refused merge is logged with both row ids and the reason, and nothing changes, as today.
      An ambiguous overlap (more than one passing candidate) stays unlinked and unmerged, as today.
- [ ] **REQ-2 (Survivor)**: The surviving row must be chosen as follows. The first rule that decides
      wins:
      1. the row with an MBID;
      2. the row whose `source` is `MUSICBRAINZ`;
      3. the row with more albums;
      4. the lower id.

      The other row is the merged row, and it no longer exists after the merge.
- [ ] **REQ-3 (Guards)**: A merge must be refused when any of these holds:
      - both rows carry an MBID and the MBIDs differ;
      - the two rows hold catalog links of the same source with different catalog ids. A row holds
        at most one link per source, so they cannot both be kept;
      - either row has music work in flight, as `154`'s idle check defines it (a download, a
        conversion, a filing, a retag or a clean).

      A merge refused for the last reason is retried by the next linker pass or the next boot.
- [ ] **REQ-4 (What moves)**: A merge must move the following onto the survivor, and then delete
      the merged row:
      - every album;
      - every follow (`UserMusicArtist`), as a union: a user who followed either row follows the
        survivor;
      - every catalog link the survivor lacks a link of that source for;
      - every genre, as a union;
      - every compilation track-artist link (`154`);
      - every device rule (`156`). If both rows have a rule for the same device, one remains.

      A logo, photo, country, type, sort name or disambiguation is filled on the survivor only where
      the survivor's is empty. The survivor's own values are never overwritten.
- [ ] **REQ-5 (Later links land on the survivor)**: After a merge, registering any album whose
      artist resolves to one of the merged row's catalog ids, such as a Spotify album link by the
      merged row's Spotify artist id, must reuse the survivor and never create a new row.
- [ ] **REQ-6 (Library untouched)**: A merge must not rename or move any album folder, and must not
      change `libraryFolder` or any track's `filePath`. The folder of an album filed under the
      merged row's name stays where it is (constitution Article XII).
- [ ] **REQ-7 (Retag once)**: After a merge, every album moved from the merged row that has at least
      one track Perceptor filed must be retagged once, with no user action, so its artist tags
      (`ALBUMARTIST`, MusicBrainz artist id) read the survivor's identity:
      - the retag starts when the album has no other music work in flight;
      - it runs in the name of the album's earliest owner, through `144`'s album retag;
      - an adopted file is never touched;
      - an album with no filed track is not retagged.

      This is a new case of constitution Article XII, exception 4, and needs an amendment before
      implementation (see NFR-3).
- [ ] **REQ-8 (Repair at boot)**: A pass at `api` boot must find every pair of artist rows with equal
      normalized names and run REQ-1 on it, with the same survivor rule and guards. It runs detached,
      never delays the health check, and is idempotent: with no duplicate left, it does nothing.
      A pair whose overlap test cannot be run, because the catalog is unreachable or disabled, is
      skipped, logged, and retried on the next boot. It is never merged on name equality alone,
      except for REQ-9.
- [ ] **REQ-9 (Various Artists)**: Rows named *Various Artists* are merged too, but on name equality
      alone. The linker skips them (commit `2ec1f384`), so no overlap test exists for them. Every
      other rule of this spec applies: the survivor, the guards, what moves, the library and the
      retag.
- [ ] **REQ-10 (Same album under both rows)**: When the merged row and the survivor each hold a row
      for what `150` calls the same album (REQ-1 to REQ-7: shared tracklist or `sameAlbum`), the two
      album rows must be folded into one under `150`'s rules: the same choice of surviving album
      (REQ-9 there), the same refusals (REQ-11 there: both started, both touched, a match that
      cannot be placed, work in flight, two rows of the same catalog) and a `MusicAlbumAlias` for
      the folded catalog id. A refused fold leaves both album rows under the surviving artist,
      logged, and does not block the artist merge. None of the five measured pairs has such a
      case.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Atomic)**: A merge must be one database transaction. A failure leaves both rows
      exactly as they were. A retag mark written in REQ-7 is part of that transaction, so a rolled
      back merge leaves no retag behind.
- [ ] **NFR-2 (No external calls of its own)**: The boot pass must call no catalog beyond what the
      linker's overlap test already calls, through the same request gates (`125`, `140`), and must
      not re-read any discography.
- [x] **NFR-3 (Constitution)**: REQ-7 must be ratified as a new case of Article XII, exception 4,
      through `/constitution`, before `/implement` runs.
- [ ] **NFR-4 (Concurrency)**: A merge must not race a registration that is creating an album under
      either row. Such an album must end up under the survivor or wait for the merge, never on a
      deleted row and never failing with a foreign-key error.
- [ ] **NFR-5 (Logging)**: Every merge must log one line naming the survivor, the merged row, and
      how many albums, follows and links moved. Every refusal must log one line with its reason.

## GraphQL Contract Delta

None. This feature does not cross the service boundary. No operation, type or field changes. A
merged row's id stops resolving, and `musicArtist(id)` answers it as it already answers an unknown
id: `null` for a row the caller cannot see. `web`'s artist page
(`services/web/src/app/(dashboard)/music/artists/[id]/page.tsx`) already calls `notFound()` on a
`null` artist, so a bookmarked link to a merged row shows the not-found page, not an error.

## Data Model Changes

None expected. The merge moves rows between existing relations. The retag reuses the owed-retag
mark already on `MusicAlbum` (`retagOwedAt`/`retagOwedById`), which `154`'s one-minute sweep
retags. The boot pass is idempotent, so it needs no "has run" marker.

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| — | — | — | — |

## Acceptance Criteria

- [x] **AC-1**: On `ptor`, after one boot with this feature, the following query returns no rows:
      `select name, count(*) c from music_artists group by name having c > 1;`
- [x] **AC-2**: After the repair, "Mi música → Artistas" lists one Metallica. Its page shows both
      *Garage Inc.* and *S&M*. `music_artist_catalog_links` for that row holds MUSICBRAINZ
      `65f4f0c5-…`, SPOTIFY `2ye2Wgw4gimLv2eAKyk1NB` and DISCOGS `18839`.
- [ ] **AC-3**: After the repair, the `libraryFolder` of *S&M* and the `filePath` of each of its
      tracks are byte-identical to their values before the merge, and the folder is still on disk at
      that path.
- [ ] **AC-4**: After the repair, once the retag finishes, a filed *S&M* track read with `mutagen`
      or MediaInfo carries the survivor's MusicBrainz artist id. Its audio packets are unchanged.
- [ ] **AC-5**: After the repair, pasting the Spotify link of a Metallica album that does not match
      MusicBrainz registers it under the survivor. `music_artists` gains no row.
- [x] **AC-6 (failure)**: Given two rows with equal names whose MBIDs differ, the boot pass leaves
      both rows untouched and logs one refusal line naming both ids.
- [x] **AC-7 (failure)**: Given a duplicate pair where one row has a track downloading, the boot pass
      does not merge it and logs the refusal. After the download finishes and `api` restarts, the
      pair is merged.
- [x] **AC-8 (failure)**: Given a merge whose transaction fails partway, forced in a test, both
      rows, their albums, follows and links are exactly as before, and no retag is queued.
- [x] **AC-9**: Rows 205 and 189, both named *Various Artists*, are merged into one. Each
      compilation keeps its `compilation` flag and its folder under the compilations folder.

## Out of Scope

- **Why *S&M* did not match MusicBrainz.** That is the registrar's match (`142`), not an artist
  identity problem. It was not reproduced, because the logs for 2026-12-12 are gone. If it is a
  matching defect, it gets its own spec. This feature makes the outcome harmless whatever the cause.
- **Changing the Spotify registrar's artist resolution.** Registration may still create a `SPOTIFY`
  row first. REQ-1 merges it as soon as the linker runs, which is the same place `150` put album
  de-duplication.
- **Renaming album folders to the survivor's name.** The folder never moves after its first filing
  (`128`, Article XII). Only `144` 0.2.0's title change renames a folder.
- **A user-facing merge or split button.** The merge is automatic. No undo is offered, because
  nothing a user owns is lost: albums, follows and files all survive.
- **Two different artists with the same name.** They stay apart, unless the overlap test says they
  are the same, or both are *Various Artists*.
