---
title: Rock Nacional genre for Argentine rock artists — api slice
service: api
last_updated: 2026-12-18
status: Implemented      # Draft | Approved | Implemented
---

# PLAN: Rock Nacional genre for Argentine rock artists — `api` (`api/plan.md`)

## Scope

`api` owns all of it:

- the decision (REQ-2, REQ-3, REQ-4);
- storing `Rock Nacional` on the album and artist catalog genres after each catalog genre write
  (REQ-1, REQ-5, REQ-6, REQ-7, REQ-10);
- listing it first in `MusicAlbum.genres`/`MusicArtist.genres` and in the filed tags (REQ-8), with the
  hand-genre list untouched (REQ-9).

No other service changes. `web` renders the lists in the order received. The worker writes the
`music-file` job's genre list as given. No GraphQL or queue payload shape changes (`../spec.md`
§ GraphQL Contract Delta: None). No schema change, no migration.

Prerequisite: the uncommitted country fix of 2026-12-18 is committed first. That is `artist-country.ts`,
`MusicCatalogLinkService.copyCountry`, `MusicRegistrationService.countryOf` persistence and
`music-artist-country-backfill.service.ts`.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/music/rock-nacional.ts` | New | The genre name constant, the word rule, the decision, the applier and the name-first ordering helper |
| `services/api/src/music/rock-nacional.spec.ts` | New | Decision, applier and ordering tests |
| `services/api/src/music/music-registration.service.ts` | Modified | Call the applier after an album is created, and after an artist row is created |
| `services/api/src/music/music-enrichment.service.ts` | Modified | Call the applier after each of its four album genre writes |
| `services/api/src/music/music-artist-merge.service.ts` | Modified | Call the applier for the survivor after a successful merge |
| `services/api/src/music/music-catalog-link.service.ts` | Modified | `copyCountry` calls the applier for every album of the artist when it stored `AR` |
| `services/api/src/music/rows.ts` | Modified | `genreNames` lists `Rock Nacional` first |
| `services/api/src/music-acquisition/music-file-tags.ts` | Modified | `effectiveFilingGenres` files it first and keeps its place, in the three non-hand branches |
| `services/api/src/music-acquisition/music-file-tags.spec.ts`, `services/api/src/music/rows.spec.ts`, `services/api/src/music/music-catalog-link.service.spec.ts`, `services/api/src/music/music-artist-country-backfill.service.spec.ts` | Modified | Order and late-country tests, and the "backfill applies nothing" guard |
| `services/api/CLAUDE.md` | Modified | One paragraph under "Additional music catalogs" |
| `CLAUDE.md` (root) | Modified | One sentence each in the "Register title in DB" and the music-filing part of "Transcode" |

## Existing code to reuse

- `services/api/src/music/rows.ts` `ensureGenres(prisma, genres)`: creates missing `MusicGenre` rows by
  name and returns `{ genreId, votes }`. The applier gets `Rock Nacional`'s id through it
  (`[{ name: ROCK_NACIONAL, votes: 0 }]`), which satisfies REQ-1 on a fresh install. Do not add a
  second "find or create genre" helper.
- `services/api/src/music/artist-country.ts` `rememberArtistCountry`: the shape to copy for the
  applier. It is a plain function taking `Pick<PrismaService, …>`, not a Nest provider, guarded writes
  only.
- `services/api/src/music/catalog/album-match.ts` `normalizeArtistName` and friends: accent and case
  folding already exist there. Reuse the folding (NFD plus stripping combining marks, lower case) rather
  than writing a third normalizer. If none of the exported helpers splits words the way REQ-2 needs, keep
  the split local but reuse the folding.
- `services/api/src/music-acquisition/music-file-tags.ts` `topGenres`: keep using it for the places
  after `Rock Nacional` (and after the Apple genre), with `max` reduced by the places already taken.
- `services/api/src/music/music-catalog-link.service.ts` `copyCountry`: the one late-country hook
  (REQ-7). `music-artist-country-backfill.service.ts` calls `rememberArtistCountry` directly, not
  `copyCountry`, and must stay that way (NFR-1).

## Steps

1. **`rock-nacional.ts`, pure part.**
   - `ROCK_NACIONAL = 'Rock Nacional'`.
   - `isRockGenre(name)` (REQ-2): fold accents and case, split on `/[^\p{L}\p{N}]+/u`, any word equal to
     `rock`. Names equal to `ROCK_NACIONAL` (folded) return `false`.
   - `isArgentine(country)`: `country === 'AR'`.
   - `withRockNacionalFirst(names)`: moves a `ROCK_NACIONAL` entry to the front, keeps the rest in
     order. It is the one ordering helper for steps 6 and 7.
2. **`rock-nacional.ts`, applier.** `applyRockNacional(prisma, artistId, albums: number[] | 'all')`:
   1. Read the artist's `country` and genre names. Stop unless `isArgentine`.
   2. Read the catalog genre names of the targeted albums (`'all'` means every album with
      `artistId`). Only the album's own artist counts (REQ-3), so a compilation's track artists are
      never looked at.
   3. Get the genre id through `ensureGenres`, but only when at least one link will be written, so
      that a non-Argentine or non-rock registration creates no `Rock Nacional` row.
   4. Album level (REQ-4): add a `MusicAlbumGenre` (`votes: 0`, `fromApple: false`) to every targeted
      album whose own genres or whose artist's genres contain a rock genre.
   5. Artist level (REQ-4, REQ-5): add a `MusicArtistGenre` (`votes: 0`) when the artist's own genres,
      or the catalog genres of **any** of its albums (all of them, not just the targeted ones), contain
      a rock genre.
   6. Writes use `createMany({ skipDuplicates: true })`, so a second call adds nothing (REQ-10).
   7. Never delete. Never touch `music_album_genre_overrides` (REQ-9). Never set a retag mark (NFR-2).
3. **Call sites (REQ-6).** Each call runs after the write has committed, wrapped so that an error is
   logged at `warn` with the artist and album ids and never thrown to the caller (`../plan.md` § Risks):
   - `MusicRegistrationService`, after the album `create` transaction (the `write(ownerArtistId)`
     closure): `(ownerArtistId, [album.id])`.
   - `MusicRegistrationService.ensureArtist`, after `createArtistRow`: `(id, 'all')`. Not
     `track-artist-links.service.ts`'s `createArtistRow` call: it creates rows with no country and no
     genres, so the rule can never fire there. Do not add a call.
   - `MusicEnrichmentService.replaceMatch`, after its transaction; `inheritArtistGenres`, after its
     transaction; `writeMusicBrainz`, after `written` is true; and the empty-genres fill (the
     `needsGenres` branch), when `written` is true. Each passes `(album.artistId, [album.id])`. The
     first three start with `deleteMany({ fromApple: false })`, which also deletes `Rock Nacional`.
     That is why each needs its own call.
   - `MusicArtistMergeService.merge`, after the transaction, only on `merged: true`:
     `(survivorId, 'all')`.
4. **Late country (REQ-7).** In `MusicCatalogLinkService.copyCountry`, when `rememberArtistCountry`
   returned `true` and the country is `AR`, call `applyRockNacional(prisma, artist.id, 'all')` with the
   same swallow-and-warn wrapper. Nothing in `music-artist-country-backfill.service.ts` changes.
5. **Do not call it from** `music-metadata-backfill.service.ts` (`128`), `music-catalog-backfill.service.ts`,
   `music-album-genres.service.ts` (`144`), `music-album-fold.service.ts` (`150`, which moves no catalog
   genres), the edition switch (`148`/`151`, which writes no genres) or any boot pass (NFR-1).
6. **Display order (REQ-8).** In `rows.ts`, `genreNames` returns
   `withRockNacionalFirst(<the current vote order>)`. `toMusicAlbum`'s hand-override branch (`144`)
   keeps the owner's order untouched (REQ-9).
7. **Filing order (REQ-8).** In `effectiveFilingGenres`:
   - The hand branch is unchanged.
   - Every other branch: when `Rock Nacional` is among the candidate rows, it takes the first place, is
     removed from the pool, and `max` shrinks by one.
   - Apple branch: then the Apple genre keeps its place if one is still left, then `topGenres` over the
     rest. With `max` = 1 the result is `['Rock Nacional']`, with `max` = 2 it is
     `['Rock Nacional', <apple>]`.
   - The votes branch and the artist-fallback branch apply the same rule.
8. **Docs.** `services/api/CLAUDE.md` gets one paragraph naming `rock-nacional.ts`, the call sites and
   the "no backfill" rule. The root `CLAUDE.md` gets one sentence each in the "Register title in DB" and
   "Transcode" (music filing) rows, with `175` added to each Specs column.

## Contract obligations

None to other services: `../spec.md` § GraphQL Contract Delta is **None**. `MusicAlbum.genres` and
`MusicArtist.genres` keep type `[String!]!`. Only their order changes, and only by moving
`Rock Nacional` to the front. `schema.gql` must show no diff. If it does, stop and report.

## Tests

Owed under Article IX, since every failure here is silent. Each new file opens with the comment naming
the failure it prevents. Each case is checked to fail when the rule it covers is removed.

- `services/api/src/music/rock-nacional.spec.ts`:
  - **`isRockGenre`, table-driven over REQ-2's names.** It must count `Rock`, `Hard rock`,
    `Rock y Alternativo`, `Alternativa y rock en español`, `J-rock`, `Rock and roll`, `ROCK`, and
    `Rock` with an accent. It must not count `Rockabilly`, `Krautrock`, `Rocksteady`, `Heavy metal`
    or `Rock Nacional`.
  - **The applier, over `music-acquisition/testing/music-prisma.fake.ts`.** That fake already models
    `musicGenre`, `musicAlbumGenre` and `musicArtistGenre`; extend it only if a method is missing. Cases:
    - adds to album and artist for `AR` plus a rock album genre;
    - adds to the album from the artist's rock genre alone;
    - adds to the artist from one rock album among several;
    - adds nothing, and creates no genre row, for `US` or for `AR` with only metal genres;
    - is idempotent on a second call;
    - never deletes an existing genre or touches overrides;
    - creates the genre once on an empty table and reuses an existing `Rock Nacional`.
  - **`withRockNacionalFirst`.**
- `services/api/src/music-acquisition/music-file-tags.spec.ts`: `effectiveFilingGenres` with
  `Rock Nacional` at `music_genres_max` 1, 2 and 3. Cover it in the Apple branch (Apple genre kept
  second), the votes branch and the artist-fallback branch. The hand branch must not reorder or add.
- `services/api/src/music/rows.spec.ts`: `genreNames` puts `Rock Nacional` first despite lower votes,
  and the hand-override list keeps its order.
- `services/api/src/music/music-catalog-link.service.spec.ts`: `copyCountry` storing `AR` applies the
  rule to the artist's albums. Storing `UY`, or finding a country already set (the guarded update
  returns `false`), applies nothing.
- `services/api/src/music/music-artist-country-backfill.service.spec.ts`: the pass filling `AR` writes
  no `MusicAlbumGenre`/`MusicArtistGenre`. This is the NFR-1 guard.
- The call sites in `music-registration.service.ts`, `music-enrichment.service.ts` and
  `music-artist-merge.service.ts` get one case each in their existing specs. The case asserts the
  applier ran after the write: the album ends with `Rock Nacional`, or the applier mock was called with
  the right ids after the genre `createMany`. For the three enrichment paths that delete first, it is
  the only thing that catches a missing call.

Not owed: the docs, and the constant.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit        # exit 0
bin/npm api test                            # all suites pass (the two Redis-backed suites need a real Redis, as ci.yml documents)
bin/comments api                            # comments gate: PASS
```

The `schema.gql` diff is empty. Without the dev stack, use `../plan.md` § Verification's throwaway
container command.
