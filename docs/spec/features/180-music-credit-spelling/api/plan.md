---
title: One spelling per artist in track credits — api slice
service: api
last_updated: 2026-12-25
status: Implemented      # Draft | Approved | Implemented
---

# PLAN: One spelling per artist in track credits — `api` (`api/plan.md`)

## Scope

Everything. `api` resolves the name of each track credit when it is shown and when tags are built.
`worker`, `music` and `web` are unchanged and receive the same shapes. This slice adds no migration,
no GraphQL change, no boot pass, no sweep and no catalog request.

Writes are confined to `services/api/`. Anything else is a stop-and-report.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/credit-names.ts` | New | The directory type, its loader and the function that names one credit |
| `src/music/catalog/types.ts` | Modified | `CatalogTrackArtist` gains optional `mainName` |
| `src/clients/musicbrainz/mappers.ts` | Modified | `trackCredit` reads `c.artist.name` into `mainName` |
| `src/music/rows.ts` | Modified | `creditedArtistData` keeps `mainName`; `creditOf`, `toMusicTrack` and `toMusicTrackArtists` take the directory |
| `src/music/track-artists.ts` | Modified | `parseCreditedArtists` reads `mainName` |
| `src/music/edition-switch-target.ts` | Modified | `isArtist` accepts an optional `mainName` |
| `src/music/readable-names.ts` | Modified | `effectiveArtistCredit` takes each printed name with its resolved name, instead of ids and a map |
| `src/music/track-credits.ts` | Modified | `effectiveCredits` names a compilation's credits through the new function |
| `src/music-acquisition/music-file-tags.ts` | Modified | `ARTIST` and `ARTISTS` from the new function |
| `src/music/music-library.service.ts` | Modified | Loads the directory once per operation and passes it |
| `src/music-acquisition/music-acquisition.service.ts`, `src/music-playlists/music-playlists.service.ts`, `src/music-playlists/spotify-link.service.ts` | Modified | The other `toMusicTrack` callers, likewise |
| `src/music/music-readable-names.service.ts` | Modified | REQ-8: also marks albums whose credits change |
| `CLAUDE.md` | Modified | "Effective credits" and the `169` paragraph |

## Existing code to reuse

- `normalizeArtistName` (`src/music/catalog/album-match.ts`): the only comparison. Do not write
  another fold.
- `isJapanese`, `effectiveArtistName`, `effectiveArtistCredit` (`src/music/readable-names.ts`).
- `KnownArtist` and the `musicArtist.findMany` of `TrackArtistLinksService.run`: the same select the
  directory needs, plus `nameOverride`.
- `findTrackArtistLink`, `hasHandCredits`, `effectiveCredits` (`src/music/track-credits.ts`).
- `oweRetag` (`src/music-acquisition/owed-retag.ts`): already skips adopted and unfiled tracks.
- `src/music-acquisition/testing/music-prisma.fake.ts` for service specs.

**Do not reuse `resolveTrackArtist` for naming.** When an id is unknown it falls back to the name,
which REQ-2 forbids. It keeps deciding `154`'s links and is not changed.

## Steps

1. **`mainName` round trip.** Add the optional field and carry it through the MusicBrainz mapper,
   `creditedArtistData` (same 512 cut), `parseCreditedArtists` and `isArtist`. The key is omitted
   when absent, so other catalogs' data and existing fixtures stay the same.
2. **`credit-names.ts`.** `loadCreditDirectory(prisma)` reads every artist row once and indexes it.
   The naming function takes a credit entry, its stored link if any, and the directory:
   1. *Identify.* The stored link's artist, unless both sides hold an id of the same catalog and
      they differ. Else, with an MBID or a `sourceId`, the row holding that id (`mbid` or
      `catalogLinks`), and nothing when no row does. Else, with no id at all, the only row whose
      normalized name is equal; two or more give nothing.
   2. *Pick the candidate name.* The row's `effectiveArtistName`; with no row, `mainName`.
   3. *Decide.* The candidate when the two names are equal once normalized. Also when the printed
      name is Japanese, the candidate is not, and the entry's source is MusicBrainz or Discogs.
      Otherwise the printed name.
   A *Various Artists* entry (`isVariousArtistsEntry`) is returned as printed.
3. **Shown names.** `creditOf` drops its early return for a track with no links and uses step 2 for
   each entry, then `effectiveArtistCredit`. Hand credits return first, as today. Make the directory
   a required argument of `toMusicTrack` and `toMusicTrackArtists`, so the compiler finds every
   caller. `artists` stays `[]` on an album that is not a compilation, a compilation entry keeps its
   `artist` link even when its name stays as printed, and `CreditEntry.catalogName` does not change.
   Leave `catalogCredits` as it is.
4. **Written names.** In `buildMusicFileTags`, build `artist` and `artists` from step 2. The hand
   branch, `albumArtist` and the MBID lists do not change. A track with no credited entries keeps
   today's result.
5. **REQ-8.** In `MusicReadableNamesService.save`, find the filed, non-adopted tracks where any
   credit resolves to a different name with the directory before and after the rename, and add their
   albums to `owed`. Read them before opening the transaction. Keep `albumsHoldingFiledWork`: it
   covers `ALBUMARTIST` and the links.
6. **Docs.** `services/api/CLAUDE.md`: how a credit is identified, the two cases, and that links
   still exist only for compilations.

## Contract obligations

None new. `artistCredit` keeps its type and nullability. `src/schema.gql` must come out the same as
the copy taken before the work. Do not edit field descriptions.

## Tests

Every failure here is silent: a wrong name is written with no error (Article IX). Each new file
opens with the failure it prevents.

- `src/music/credit-names.spec.ts` — two artists joined, or one still split. The names in the spec's
  table; `Powerglove` / `Power Glove`; an equal name with another id; no id with one and with two
  namesakes; `Rhapsody`; a Latin name against a Japanese row; an Apple joint line in Japanese;
  `mainName` with `BLiSS`, and without it; a stored link with a conflicting id.
- `src/music/rows.spec.ts` or `rows-track-artists.spec.ts` — the page keeping the printed name:
  a non-compilation, two artists with `feat.`, a hand credit, `artists` still empty.
- `src/music-acquisition/music-file-tags.spec.ts` — the file differing from the page: `ARTIST` and
  `ARTISTS` for the same track equal the shown credit; a compilation; a hand credit.
- `src/clients/musicbrainz/mappers.spec.ts`, `src/music/track-artists.spec.ts`,
  `src/music/edition-switch-target.spec.ts` — `mainName` lost on the way, and a target stored before
  this feature still accepted.
- `src/music/music-readable-names.service.spec.ts` — an album with no links that is not marked after
  a rename; one whose credits do not change that is marked.

Update `src/music/readable-names.spec.ts` to the new argument of `effectiveArtistCredit`, keeping its
cases. No matcher spec may need an edit: if one does, REQ-7 is broken.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit   # 0 errors
bin/npm api test                       # every suite passes
bin/comments api                       # PASS
```
