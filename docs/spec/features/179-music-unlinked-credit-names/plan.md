---
title: Latin names for Japanese guests in track credits — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-26
status: Implemented        # Draft | Approved | Implemented
---

# PLAN: Latin names for Japanese guests in track credits (`plan.md`)

## Approach

`180` already carries a guest's `mainName` from the MusicBrainz mapper to the tags and the page, and
already decides when it replaces the printed credit. This feature changes only **what the mapper
puts in `mainName`**: the result of `latinArtistName`, the function in the same file that names a
registered artist, instead of the raw `artist.name`. That function also learns to put a trailing
`, The` first (REQ-2), which reaches both callers.

Nothing downstream changes. `creditName` (`services/api/src/music/credit-names.ts`) already prefers
the artist row (REQ-4), replaces a Japanese credit only with a name that is not Japanese (REQ-3) and
falls back to the printed one (AC-5).

**Alternative rejected.** Resolving the Latin name when the credit is read, inside `creditName`,
would need the sort name and the type stored on every credit. The mapper has both at hand.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | The whole feature |
| 2 | orchestrator | Docs: root `CLAUDE.md`, `docs/spec/history.md` |
| 3 | orchestrator | Live pass on the dev stack (`Music-dev`) |

Nothing runs in parallel.

## Contract Freeze

The delta in `spec.md` is "None" and is frozen. `schema.gql` must not change.

- **`MusicTrack.catalogArtists` keeps the printed name.** It seeds `173`'s edit dialog.

## Migrations

**None.** `mainName` keeps its place and type in `MusicTrack.creditedArtists`. Stored values stay
until the album is read from MusicBrainz again (NFR-2), and both kinds are valid at once.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A group's sort name is written as it is | `ARTIST=Seatbelts, The`, no error | REQ-2's article rule, with a test |
| MusicBrainz sends no `type` | A person reads `Yamane, Michiru` | Accepted: it is what a registered artist gets today. Pinned by a test |
| A credit in another script gets a Latin name | A Cyrillic credit is rewritten, no error | `creditName` is not touched. Test with a Cyrillic credit |
| Two Cyrillic spellings of one guest that differ only in case | No longer unified, because the main name is now Latin | Accepted: each stays as printed |
| A test passes on a hand-made entry while the release response is mapped differently | Guests stay in Japanese, no error | One test goes from a raw release to the parsed credit, as `180`'s does |

**Known limit, outside this spec: compilations.** `TrackArtistLinksService` creates a row for every
guest of a compilation, named as printed, and the row wins (REQ-4). A Japanese guest there stays in
Japanese until an owner uses "Convertir a legible", whose table does list it (`169`).

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
git diff --stat services/api/src/schema.gql   # empty
```

Manual pass on the dev stack, whose library is `Music-dev`:

1. **Before the change**, file one track with a Japanese guest from an Apple album that is not a
   compilation. *FINAL FANTASY VII ADVENT CHILDREN* has three such guests. Note its `sha256`.
2. Start the new version, press nothing, compare the `sha256` (AC-3).
3. Press "Volver a buscar en MusicBrainz", then "Actualizar etiquetas". Read the tags with `opusinfo`
   and check that the path is the same (AC-2).
4. Note the artist count of "Mi música → Artistas". Register *Castlevania: Symphony of the Night*,
   acquire a track by `山根ミチル`, read the tags and the page, compare the count (AC-1).
5. Register `山根ミチル` from MusicBrainz, set its readable name to `Yamane Michiru`, retag, read the
   tags (AC-4).
6. AC-5 needs a guest whose sort name is Japanese. With none at hand, the unit test is the evidence
   and the criterion is ticked as such.

The three albums in the real library are corrected by their owner after the release, with the
buttons of AC-2 or with `173`.
