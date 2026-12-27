---
title: One spelling per artist in track credits
spec_version: 0.2.1
author: Juan "Dientuki" Farias
created_at: 2026-12-25
last_updated: 2026-12-25
status: Implemented      # Draft | Approved | Implemented | Superseded
services: [api]
---

# SPEC: One spelling per artist in track credits (`spec.md`)

## Context & Goal

The same artist appears in the library under several spellings, and a player that groups by track
artist, such as Blaster, lists each one as a separate artist. The tags of the 5,941 `.opus` files
under `/mnt/perceptor/Music` were read on 2026-12-25, and each credit was compared with the
`ALBUMARTIST` that carries the same MusicBrainz artist id:

| Difference | Files | Examples (`ARTIST` → `ALBUMARTIST`) |
| :-- | --: | :-- |
| Case, punctuation or a leading "The" | 283 | `DANCE WITH THE DEAD` (69) and `Dance With The Dead` (15) → `Dance With the Dead`; `The Black Eyed Peas` (64) → `Black Eyed Peas`; `The B‐52’s` (35) → `The B-52's`; `Guns N’ Roses` (15) → `Guns N' Roses`; `Offspring` (14), `Prodigy` (10), `SEATBELTS` (14), `Seatbelts` (7), `KRISTINE` (13), `Mancha de Rolando` (11), `Jeremiah Kane` (9), `Blues Brothers` (7) |
| Japanese script | 181 | `シートベルツ` (129) → `The Seatbelts`; `植松伸夫` (23) → `Nobuo Uematsu`; `仲井戸麗市`, `下川みくに`, `結城アイラ`, `河辺千恵子`, `アンティック-珈琲店-` |
| Another name | 15 | `Rhapsody` (10) → `Rhapsody of Fire`; `Scotch Mist` → `Pilot` |

Guests have the same problem with no album of their own to compare with: `Bliss` / `BLiSS` (two
files each, all on Infected Mushroom albums) and `Gunship` / `GUNSHIP`, each pair under one
MusicBrainz id. No file has an artist or album called "Unknown".

The cause is in the "Register title in DB" stage. `TrackArtistLinksService`
(`services/api/src/music/track-artist-links.service.ts`) ties a credit to its artist row only when
the album is a compilation (`154`). On every other album the credit keeps the name as that release
printed it, and `buildMusicFileTags` (`services/api/src/music-acquisition/music-file-tags.ts`)
writes it to `ARTIST` and `ARTISTS`, while `ALBUMARTIST` reads the artist row.

Once this ships, a credit is written and shown with the artist's one name whenever the catalog
says who the artist is and the two names are the same name, or the credit is in Japanese. Files
already in the library are not touched by Perceptor. They are corrected by hand, once, after the
feature is running, as with `178`.

Two look-alikes in the scan are **not** variants. `Powerglove` (MusicBrainz `09deef08-…`) and
`Power Glove` (`e342f708-…`) are two artists. `REBORN` (Infected Mushroom) and `Reborn` (Northern
Kings) are two albums. No album title was found written two ways, so this spec covers artists only.

## Requirements

### Functional Requirements

- [x] **REQ-1 (Who the credit is)**: On every album, compilation or not, a track credit must be
      identified by its catalog id: the artist row holding that MusicBrainz id or that catalog link.
      A credit with no catalog id is identified by name only when exactly one artist row has an
      equal name under the normalization Perceptor already uses to match artists.
- [x] **REQ-2 (Different ids are different artists)**: A credit whose catalog id differs from the id
      an artist row holds in that same catalog must never take that row's name, however alike the
      names are.
- [x] **REQ-3 (When the name is replaced)**: An identified credit must read the artist's effective
      name (`169`: the readable name, else the catalog one) in either of these cases, and must stay
      as printed in every other:
      - the two names are equal under that same normalization, so they differ only in case, accents,
        punctuation or a leading "The";
      - the printed name is Japanese (`169` REQ-1) and the artist's effective name is not.

      `Rhapsody` therefore stays on a Rhapsody of Fire album, and `Scotch Mist` on a Pilot one. A
      name in Latin letters is never replaced by a Japanese one.

      The Japanese case needs a credit the catalog separates by artist, as MusicBrainz and Discogs
      do. Apple writes one line for everybody (`植松伸夫 & …`) with a single artist id, and replacing
      it would drop the other names.
- [x] **REQ-4 (Guests with no artist row)**: A MusicBrainz credit whose artist has no row must read
      the artist's main name in MusicBrainz instead of the name printed on the release, under the
      same two cases as REQ-3. No artist row is created: a guest does not appear in "Mi música →
      Artistas".
- [x] **REQ-5 (Where it applies)**: The resulting name must be the one shown wherever a track's
      credit is shown, and the one written to `ARTIST` and `ARTISTS` by every filing and every
      retag. Joining text (`feat.`, `&`, `, `) and the order of the artists stay as printed.
      `ALBUMARTIST`, the MusicBrainz id tags, titles and file and folder names do not change.
- [x] **REQ-6 (Hand credits win)**: A track whose artists an owner edited by hand (`173`) must keep
      that list exactly. Resetting it returns to the credit as this spec resolves it.
- [x] **REQ-7 (Matching is unchanged)**: Every match (YouTube, torrent, catalog, playlist) must keep
      using the credit as the catalog printed it, as `169` REQ-7 states.
- [x] **REQ-8 (Renaming an artist)**: Saving or removing an artist's readable name (`169`) must also
      mark for a retag the albums whose filed credits change because of REQ-1, not only
      compilations.
- [x] **REQ-9 (Compilations)**: A compilation keeps `154`'s artist rows and "Aparece en" as they are.
      REQ-2 and REQ-3 decide the name written there too, so `Rhapsody` on a compilation also stays
      as printed.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Existing files)**: Shipping this must rewrite no library file by itself: no boot
      pass, sweep or button, and no retag marked by the upgrade.
- [x] **NFR-2 (Later retags agree)**: Any retag of an album filed before this feature, such as
      "Actualizar etiquetas", must write the names of REQ-3 and REQ-4. When MusicBrainz's main name
      for a guest was never stored, the printed name is kept until the album is read from
      MusicBrainz again.
- [x] **NFR-3 (External calls)**: No request to a catalog may be added. MusicBrainz already returns
      the main name beside the printed one in the release Perceptor reads.
- [x] **NFR-4 (Tests where failure is silent)**: Unit tests must cover: each case of REQ-3 with the
      names in the table above; `Powerglove` / `Power Glove`; a namesake with a different id; a
      credit with no id and two namesakes; a track with two artists and a `feat.`; and a hand
      credit.

## GraphQL Contract Delta

**None.** No operation, type, field or error changes. The credit fields that `web` already reads
return the resolved name, and `MusicTrack.catalogArtists` (`173`) keeps the printed one. `music`
and `worker` keep receiving the same payloads.

## Data Model Changes

No new table or column is expected. MusicBrainz's main name (REQ-4) is stored beside the printed
one in the track's existing list of credited artists (`MusicTrack.creditedArtists`, JSON), where a
missing value means "never read". No backfill.

## Acceptance Criteria

- [x] **AC-1**: Given Dance With the Dead registered under that name, when a track of *Driven to
      Madness* (printed `DANCE WITH THE DEAD`) is filed, then `opusinfo` shows `ARTIST` and
      `ARTISTS` as `Dance With the Dead`, and the album page shows the same.
- [x] **AC-2**: Given *Cowboy Bebop (Original Soundtrack)*, printed `シートベルツ`, when a track is
      filed, then `ARTIST` reads `The Seatbelts`.
- [x] **AC-3**: When *Im25* and *IM30* are filed, then the guest on "Boss La Rosh" and on "LA Beast"
      has the same spelling in both files, and "Mi música → Artistas" gains no artist.
- [x] **AC-4 (must not merge)**: Given an artist row for Powerglove, when F.O.O.L's "Mercenary" is
      filed, then its guest still reads `Power Glove`.
- [x] **AC-5 (must not replace)**: When a track printed `Rhapsody` is filed under Rhapsody of Fire,
      then `ARTIST` reads `Rhapsody`.
- [x] **AC-6 (failure)**: Given a credit with no catalog id and two artist rows with an equal name,
      when the track is filed, then the printed name is written and the filing succeeds.
- [x] **AC-7**: Given a track with hand-edited artists, when its album is retagged, then `ARTIST`
      still reads the hand list.
- [x] **AC-8**: Given an album filed before this feature, when the stack starts with the new
      version, then the `sha256` of its files does not change. When its owner presses "Actualizar
      etiquetas", then its credits read the names of REQ-3 and the audio is unchanged.

## Out of Scope

- **Files already in the library.** They are corrected by hand once this is implemented and running,
  outside the product, as with `178`. That run also has to leave the stored guest names in
  agreement, or a later retag would write `BLiSS` back (NFR-2).
- **Former names and pseudonyms** (`Rhapsody`, `Scotch Mist`). They are what the release credits.
- **A name in another order** (`Yamane Mai` / `Mai Yamane`). It is neither the same name under the
  normalization nor Japanese script. `173` edits it by hand.
- **Japanese credits with no catalog id and no artist row.** That is what remains of `179`. Its three
  examples (`シートベルツ`, `植松伸夫`, `下川みくに`) are covered here.
- **Renaming or merging folders and artist rows.** Folders never move, and `168` merges rows.
- **Album titles.** No title was found written two ways.

## Verification notes

Live pass on the dev stack (`Music-dev`), 2026-12-25. AC-5 and AC-6 are ticked on unit tests
(`credit-names.spec.ts`); no live data for either case was at hand. AC-7 was seen with a hand list of
registered artists. AC-8 used one album: its hash before the upgrade, then an owed retag.

## Amendments

- **0.2.1 (2026-12-25)**: While planning, REQ-3's Japanese case was limited to credits the catalog
  separates by artist. Apple's `artistId` names only the first artist of a joint line.
- **0.2.0 (2026-12-25)**: Rewritten after reading the code and grouping the scan by MusicBrainz id
  instead of by spelling. 0.1.0 proposed an administrator's review of name groups and wrongly
  listed `Powerglove` / `Power Glove` and `REBORN` / `Reborn` as variants. Decided by the user: which
  differences are unified (REQ-3), the catalog's name for guests (REQ-4), and that existing files
  are corrected by hand at the end.
