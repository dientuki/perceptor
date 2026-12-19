---
title: Rock Nacional genre for Argentine rock artists — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-18
status: Implemented      # Draft | Approved | Implemented
---

# PLAN: Rock Nacional genre for Argentine rock artists (`plan.md`)

## Approach

The whole feature lives in `api` and has three parts.

1. **The decision is a pure module.** The word rule (REQ-2), "is this artist Argentine" (REQ-3) and
   "does the album or the artist name rock" (REQ-4) go in one file of pure functions,
   `services/api/src/music/rock-nacional.ts`.
2. **One idempotent applier runs after each catalog genre write.** It sits beside the decision and
   takes Prisma the way `artist-country.ts`'s `rememberArtistCountry` does. Given an artist id and
   either a list of album ids or "every album of the artist", it reads the stored country and the
   stored catalog genres. It then adds the `Rock Nacional` link where REQ-4 says so, through the
   existing `ensureGenres` (`services/api/src/music/rows.ts`), which already creates a `MusicGenre` by
   name when absent (REQ-1). Every catalog genre write named in REQ-6/REQ-7 calls it once, after the
   write.
3. **The order is decided by name where genres are read.** `rows.ts`'s `genreNames` lists `Rock
   Nacional` first (REQ-8, display). `music-acquisition/music-file-tags.ts`'s `effectiveFilingGenres`
   files it first and keeps its place under `music_genres_max` in all three branches: Apple genre,
   album votes and the artist-genre fallback. `144`'s hand-list branch stays untouched (REQ-9).

We rejected three alternatives.

- **Deriving `Rock Nacional` on read, never storing it.** That would correct the current library the
  moment it ships, against NFR-1.
- **Folding it into `ensureGenres`.** That helper sees names but neither the artist's country nor the
  other level's genres. Teaching it both would turn a tiny name-to-row helper into a domain rule used
  by `144`'s hand genres and `128`'s backfill too, which must not apply it.
- **Huge `votes` instead of ordering by name.** It would also make `Rock Nacional` win the genre-index
  sort and the `topGenres` cut for the wrong reason. It would break the day an enrichment rewrites
  votes, and it could not hold the Apple genre's guaranteed second place.

No new Nest provider, module, setting, column or GraphQL field is added (constitution Article X).

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `api` | The uncommitted country fix of 2026-12-18 (linker `copyCountry`, `countryOf` persistence, `music-artist-country-backfill.service.ts`) must be committed first. REQ-7 hooks into `copyCountry`, and NFR-1 relies on the backfill pass not calling it. |
| 1 | `api` | Pure decision module and its tests. Everything else calls it. |
| 2 | `api` | The applier, then its call sites, then the read order. |

Single service, so nothing runs in parallel. Steps 1 and 2 are one agent's work in sequence.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` reads **None** and is frozen as of `status: Approved`.
`MusicAlbum.genres` and `MusicArtist.genres` keep their types. Only their order changes, and `web`
renders them as received.

Things an implementer will be tempted to change and must not:

- **A boot pass or a "repair" call over existing rows.** It looks helpful next to the country backfill
  but violates NFR-1. The applier is called only from the write paths listed in `api/plan.md`, never
  from `music-artist-country-backfill.service.ts`, `music-metadata-backfill.service.ts`,
  `music-catalog-backfill.service.ts` or any `onApplicationBootstrap`.
- **Applying it to hand genres.** `music-album-genres.service.ts` (`144`) also calls `ensureGenres`. It
  must stay unaware of the rule (REQ-9).
- **A retag mark.** Albums that gain the genre must not be marked owed a retag (NFR-2), even though the
  `154`/`163` sweep makes that one line.
- **Making the applier throw into the caller.** A failure is logged and swallowed. See Risks for why
  that is the lesser evil here.

## Migrations

None. `Rock Nacional` is an ordinary `music_genres` row created by name on first use, or reused where
it exists (`ptor` id 2235).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A write path missed, or a later rewrite deletes the row | Enrichment's `replaceMatch`, `inheritArtistGenres` and `writeMusicBrainz` start with `deleteMany({ fromApple: false })`, which removes `Rock Nacional` too. If the applier is not called after that path, the album silently loses or never gets the genre. | Each REQ-6 path calls the applier after its write, and `api/plan.md` lists them all. Tests cover the paths that delete first. |
| The applier runs from a backfill | The current database is corrected with no error anywhere (NFR-1). | The applier is only reachable from the listed write paths. A test asserts the artist country pass leaves genres alone. AC-7 is the live check on `ptor`. |
| Ordering by name drifts between display and filing | The page shows it first and the file does not, or the reverse. | One exported constant for the genre name and one ordering helper, used by both `genreNames` and `effectiveFilingGenres`. The filing order is tested under `music_genres_max` 1 and 3, with and without an Apple genre. |
| The word rule matches too much or too little | `Rockabilly` adds it, or `Rock y Alternativo` doesn't. No error either way. | REQ-2's positive and negative names are a table-driven test of the pure function. |
| The applier throws (database hiccup) | Throwing would fail a registration that already committed, for a cosmetic genre. Swallowing loses the genre silently. | Swallow with a `warn` naming the artist and albums. The next genre write retries it, since the applier is idempotent. Silent but recoverable, and logged. |
| The late country arrives before the album's genres | The linker copies `AR` during enrichment, before `writeMusicBrainz` writes genres. | Both paths call the applier: the linker's (REQ-7) and the genre write's (REQ-6). Whichever runs last sees both facts. Order doesn't matter because the applier only adds. |

## Verification

The `perceptor` dev stack is not always the one running on this host (memory: "measuring without the
dev stack"). With the dev stack up:

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

Without it, use a throwaway container, as CI does:

```bash
docker run --rm --user 1000:1000 -v "$PWD/services/api":/app -w /app -e HOME=/tmp -e NODE_OPTIONS=--experimental-vm-modules node:24.18.0-alpine sh -c 'npx --no tsc --noEmit && npx jest --ci'
```

Manual pass, on the dev stack with `music_enabled` on:

1. **AC-1.** Search *La Renga*, register the artist. The artist page and the albums whose genres name
   rock list `Rock Nacional` first.
2. **AC-2, AC-3.** Download one track of such an album and read its `GENRE` tag (`ffprobe` or
   `mutagen-inspect` inside the worker) with `music_genres_max` at 3, then at 1.
3. **AC-4, AC-5.** Register *Foo Fighters* and *Hermética*. Neither lists `Rock Nacional`.
4. **AC-6.** Paste a Spotify album link of an Argentine band not yet registered. After enrichment links
   the artist and copies `AR`, the album lists `Rock Nacional`.
5. **AC-8.** On an Argentine rock album, set hand genres without `Rock Nacional`, run "Volver a buscar
   en MusicBrainz". The hand list is unchanged. "Restablecer" shows `Rock Nacional` first.
6. **AC-9.** On a fresh `bin/dbreset` database,
   `bin/mysql -e "select count(*) from music_genres where name='Rock Nacional'"` reads 1 after two
   Argentine rock albums.
7. **AC-7.** On `ptor` after upgrading: `select count(*) from music_album_genres where genreId=2235`
   and the same on `music_artist_genres` both read 0 once the boot passes finish.
