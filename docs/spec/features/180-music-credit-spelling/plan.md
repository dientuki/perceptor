---
title: One spelling per artist in track credits — Implementation Plan
spec_version: 0.2.1
last_updated: 2026-12-25
status: Implemented      # Draft | Approved | Implemented
---

# PLAN: One spelling per artist in track credits (`plan.md`)

## Approach

The name is **resolved when it is read**, not rewritten in the database. The printed credit stays in
`MusicTrack.artistCredit` and `creditedArtists`, which is what keeps every matcher unchanged
(REQ-7), makes a later rename take effect by itself, and needs no backfill.

One pure function decides the name of one credit (REQ-1 to REQ-4). It reads a *credit directory*,
the artist rows with their catalog ids, loaded once per request or per tag build. The two places
that already turn a credit into a name call it: `music/rows.ts` for what is shown and
`music-acquisition/music-file-tags.ts` for what is written. Filing and retag both go through
`buildMusicFileTags`, so no other tag path exists.

What is reused:

- `normalizeArtistName` (`music/catalog/album-match.ts`) is the only name comparison. It already
  folds case, accents, punctuation and a leading "The", and keeps `Powerglove` and `Power Glove`
  apart.
- `isJapanese`, `effectiveArtistName` and `effectiveArtistCredit` (`music/readable-names.ts`). The
  last one already replaces names in place and keeps the joining text.
- `track-credits.ts` stays the one place that decides a track's credits, hand rows first (`173`).
- `oweRetag` for REQ-8, called where `169` already calls it.

**Alternatives rejected.**

- *Linking credits on every album* (dropping the `compilation` test in
  `TrackArtistLinksService.run`). It is one line, but `music_track_artists` also feeds "Mi música →
  Artistas", "Aparece en", device rules and artist removal, and the linker creates a row for every
  unknown guest. REQ-4 forbids that.
- *Rewriting the stored credit.* It would change what the YouTube and torrent matchers search for,
  and a later enrichment would write the printed name back.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | The whole feature. The resolver first, then its two consumers, then REQ-8 |
| 2 | orchestrator | Prose of `docs/spec/graphql-contract.md` and the docs |
| 3 | orchestrator | Live pass on the dev stack (`Music-dev`) |
| 4 | user and orchestrator | The one-time correction of the real library, after release |

Nothing runs in parallel: one service, and its steps build on each other.

## Contract Freeze

The delta in `spec.md` is "None" and is frozen. `schema.gql` must not change.

- **`MusicTrack.artists` stays empty on an album that is not a compilation.** Filling it would look
  right from `api`, but `web` draws links from it, which is `154`'s behaviour for compilations.
- **`MusicTrack.catalogArtists` keeps its current value.** It seeds `173`'s edit dialog.
- **`artistCredit` becomes the resolved name.** When it now equals the album artist, `web` hides it
  (`TrackList.tsx`), as it already does for any equal name.

## Migrations

**None.** `creditedArtists` is JSON. Its entries gain an optional `mainName`. An entry without it
means "never read" (NFR-2), so existing rows are valid as they are, and going back to the previous
version ignores the extra key.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Two artists joined by a name | Wrong artist in the tags, no error | A credit with an id is matched by id only. Tests with the `Powerglove` pair and with a namesake holding another id |
| An Apple joint line in Japanese | A guest's name disappears | REQ-3's second case needs a separated credit. Test with a joint line |
| `mainName` dropped on the way | Guests keep two spellings, no error | It crosses four places: mapper, `creditedArtistData`, `parseCreditedArtists`, and the edition switch's stored target. A round-trip test covers them |
| Shown and written names differ | The page says one thing, the file another | Both call the same function. One test compares them for the same track |
| A rename that marks no album | Files keep the old name, no error | Test REQ-8 on an album with no link rows |
| A matcher reading the resolved name | Fewer or wrong matches | `music-reports.service.ts` and the registrars are not touched. Their suites must pass unedited |
| The directory loaded per track | Slow album page | Loaded once per request. The whole-list callers pass it in |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
git diff --stat services/api/src/schema.gql   # only 105's uncommitted changes, none from this feature
```

`105` is uncommitted in this checkout and already changes `schema.gql`: copy the file before step 1
and compare with the copy.

Manual pass on the dev stack, whose library is `Music-dev`:

1. Note the `sha256` of one album filed before the change, start the new version, compare (AC-8,
   first half). Press "Actualizar etiquetas" and read the tags with `opusinfo` (second half).
2. Acquire one track of each: *Driven to Madness* (AC-1), *Cowboy Bebop (Original Soundtrack)*
   (AC-2), "Boss La Rosh" from *Im25* and "LA Beast" from *IM30* (AC-3), "Mercenary" (AC-4, with
   Powerglove registered). Compare the artist count of "Mi música → Artistas" before and after.
3. Edit a track's artists by hand, retag the album, read the tags (AC-7).
4. AC-5 and AC-6 depend on data that may not be at hand. If so, the unit tests are the evidence and
   the criteria are ticked as such.

## After the release: the existing library

Done by hand by the user and the orchestrator, outside the product and never shipped as code:

1. List the affected albums from a fresh read of the tags, as on 2026-12-25.
2. For albums with guests under two spellings (`Im25`, `IM30`, *More Than Just a Name*, *Leather
   Terror*, *Dark Matter*), press "Volver a buscar en MusicBrainz", which stores the main name.
3. Retag the listed albums. Setting `retagOwedAt` / `retagOwedById` on exactly those rows is
   preferred to an external script: `154`'s sweep then runs the normal retag, which checks the audio
   and never touches an adopted file. It writes to the production database, so it needs a dump
   first and the user's explicit go-ahead.
4. Read the tags again and compare.
