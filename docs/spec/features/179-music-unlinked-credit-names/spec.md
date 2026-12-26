---
title: Latin names for Japanese guests in track credits
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-24
last_updated: 2026-12-26
status: Implemented          # Draft | Approved | Implemented | Superseded
services: [api]
---

# SPEC: Latin names for Japanese guests in track credits (`spec.md`)

## Context & Goal

`180` writes one name per artist in track credits, and it solved the three examples this spec was
opened for (`シートベルツ`, `植松伸夫`, `下川みくに`): their artist has a row in Perceptor, whose name is
in Latin letters. A guest with no row reads MusicBrainz's main name instead (`180` REQ-4), and for
a Japanese artist that main name is usually Japanese too, so the credit stays in Japanese.

The tags of the 5,941 `.opus` files under `/mnt/perceptor/Music` were read again on 2026-12-26. 38
files still carry a Japanese artist, five artists on three albums, every one with a MusicBrainz id
and none the album artist of anything in the library: `山根ミチル` (33), `河盛慶次` (2), `関戸剛`,
`氷室京介` and `小寺可南子` (1 each). The number is small today, but the owner will keep adding
Japanese music, and every Japanese guest will arrive this way.

Perceptor already knows how to name such an artist. When an artist is registered from MusicBrainz,
`latinArtistName` (`services/api/src/clients/musicbrainz/mappers.ts`) takes the Latin name from its
English alias or its sort name. The credit mapping in the same file (`trackCredit`) does not use that
rule. The release response it reads already carries what is needed, checked on 2026-12-26 against
MusicBrainz for all five: each comes with type `Person` and a Latin sort name (`Yamane, Michiru`;
`Kawamori, Keiji`; `Sekito, Tsuyoshi`; `Himuro, Kyōsuke`; `Kotera, Kanako`). Once this ships, a new
album's guests read `Michiru Yamane` or `Kanako Kotera` with no action from the owner. This touches the "Register title in DB" stage; its status does not change.

## Requirements

### Functional Requirements

- [x] **REQ-1 (Same rule as an artist)**: The main name `180` REQ-4 uses for a MusicBrainz guest with
      no artist row must be the Latin name Perceptor would give that artist when registering it, from
      the data the release response carries. When that data has no Latin name, the main name stays as
      MusicBrainz writes it.
- [x] **REQ-2 (Person and group order)**: A person's sort name is written given name first
      (`Yamane, Michiru` → `Michiru Yamane`). A sort name ending in `, The` is written with the
      article first (`Seatbelts, The` → `The Seatbelts`). Any other sort name is used as it is. The
      article rule applies to artists registered from now on too, so both names keep one rule.
- [x] **REQ-3 (When it replaces)**: The cases in which a printed credit is replaced are those of
      `180` REQ-3, unchanged. A credit in any script other than Japanese is not replaced by a name
      that differs from it.
- [x] **REQ-4 (The artist row wins)**: A guest that has an artist row, or gets one later, must read
      that row's effective name (`169`, `180` REQ-1), not the name of this spec.
- [x] **REQ-5 (Unchanged)**: Hand credits (`173`) win, every match keeps using the printed credit
      (`180` REQ-7), and no artist row is created for a guest.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (External calls)**: No request to a catalog may be added, and no field may be added to
      the ones already sent.
- [x] **NFR-2 (Albums already registered)**: Shipping this must rewrite no file and re-read no album
      by itself. An album registered before keeps its stored main names until it is read from
      MusicBrainz again ("Volver a buscar en MusicBrainz"); any retag after that writes the new ones.
      That button exists only for an Apple or Spotify album on its own edition; an album registered
      from MusicBrainz, or switched to a MusicBrainz edition, keeps the old names, and `173` edits
      them by hand.
- [x] **NFR-3 (Tests where failure is silent)**: Unit tests must cover: a person, a group ending in
      `, The`, a group with any other sort name, a sort name in Japanese, a missing sort name, a
      missing type, a Latin main name left alone, and a Cyrillic credit left as printed.

## GraphQL Contract Delta

**None.** No operation, type, field or error changes. The credit fields `web` already reads return
the resolved name, as in `180`.

## Data Model Changes

**None.** The name is stored where `180` stores it, in `MusicTrack.creditedArtists` (`mainName`).

## Acceptance Criteria

- [x] **AC-1**: Given *Castlevania: Symphony of the Night* registered after this ships, when a track
      credited to `山根ミチル` is filed, then `opusinfo` shows `Michiru Yamane` in `ARTIST` and
      `ARTISTS`, the album page shows the same, and "Mi música → Artistas" gains no artist.
- [x] **AC-2**: Given an Apple album with such a guest, registered and filed before this ships, when its owner presses
      "Volver a buscar en MusicBrainz" and then "Actualizar etiquetas", then its files read
      the guest's Latin name at the same paths.
- [x] **AC-3**: Given the same album, when the stack starts with the new version and nobody presses
      anything, then the `sha256` of its files does not change.
- [x] **AC-4 (the row wins)**: Given an artist row holding the guest's MusicBrainz id with the
      readable name `Yamane Michiru`, when the track is filed, then `ARTIST` reads `Yamane Michiru`.
- [x] **AC-5 (failure)**: Given a guest whose sort name is also in Japanese, when the track is filed,
      then the printed name is written and the filing succeeds.

## Out of Scope

- **Guests MusicBrainz has no Latin name for**, and **Japanese credits from Apple or with no catalog
  id**. The scan found none. An owner can already pick a registered artist by hand (`173`), or
  register the artist and give it a readable name (`169`). A table for typing any guest's name is a
  later spec if these turn up.
- **An automatic romaji.** A kanji reading can be wrong; `169` keeps the owner's review for that.
- **Files already in the library.** AC-2's two buttons, or `173`, correct the three albums by hand.
- **Track and album titles.** `169` and `144`.

## Verification notes

Live pass on the dev stack (`Music-dev`), 2026-12-26.

- AC-1 was seen on *FINAL FANTASY VII ADVENT CHILDREN* (`関戸剛` → `Tsuyoshi Sekito`) instead of
  *Castlevania*: the edition Perceptor picks there has `山根ミチル` as the album artist, not a guest. The
  only new artist row was the album artist's.
- AC-2 and AC-3 used *"Real Folk Blues" for These Days* (Apple), registered before `180`: same
  `sha256` after `api` started with the new code, then `菅野よう子`, `渡辺等`, `今堀恒雄` and `山根麻以` became
  `Yōko Kanno`, `Hitoshi Watanabe`, `Tsuneo Imahori` and `Mai Yamane` at the same path.
- AC-4 used the same file with an artist row for `山根麻以` read as `Yamane Mai`.
- AC-5 is ticked on unit tests: no guest with a Japanese sort name was at hand.

## Amendments

- **0.2.0 (2026-12-26)**: Rewritten after `180`. 0.1.0 extended `169`'s table to credits with no
  artist and stored the name in `MusicTrackArtist`. `180` covers its three examples, and those rows
  exist only on compilations and are recreated when the credits change, so the name would have been
  lost. MusicBrainz already sends a Latin name, so no table, storage or `web` change is needed.
