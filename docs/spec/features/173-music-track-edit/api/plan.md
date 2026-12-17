---
title: Edit a music track's title and artists by hand — api slice
service: api
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Edit a music track's title and artists by hand — `api` (`api/plan.md`)

## Scope

`api` owns everything in this feature except the page:

- the override table and its migration;
- the `effectiveCredits` helper and every credit reader switched to it;
- the `artistsEdited`/`catalogArtists` fields;
- the `musicArtistChoices` query and the `setMusicTrackDetails` mutation;
- the owed retag and the device rebuild after a save;
- `168`'s merge rule and the deletion guard for hand-named artists.

`music` and `worker` are not touched. The YouTube payload keeps its shape, and filing and retag
write whatever tags `api` builds. `web` owns the button and the modal.

Read `../spec.md` (all of it; the contract is frozen) and `../plan.md` first, in particular its
Contract Freeze about `catalogArtists` on a non-compilation album. Writes stay inside
`services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` + `prisma/migrations/<ts>_music_track_artist_overrides/` | Modified / New | model `MusicTrackArtistOverride` as in `../spec.md` § Data Model Changes, under `// Spec 173, Data Model Changes`; back-relations `MusicTrack.artistOverrides`, `MusicArtist.trackArtistOverrides` |
| `src/music/track-credits.ts` | New | pure: `effectiveCredits(track, albumArtist)` and `catalogCredits(track, albumArtist)` → `CreditEntry[]` (`catalogName`, `name`, `artistId`, `artist?`) |
| `src/music/rows.ts` | Modified | `TRACK_ARTISTS_INCLUDE` also selects `album.artist` (id, name, nameOverride, mbid) and `artistOverrides` (position, name, artist with `GENRE_INCLUDE`), ordered by position; `toMusicTrackArtists` and `creditOf` read `effectiveCredits`; new `toCatalogTrackArtists`; `toMusicTrack` maps `artistsEdited` |
| `src/music/entities/music-track.entity.ts` | Modified | `artistsEdited: Boolean!`, `catalogArtists: [MusicTrackArtist!]!`; `artists` description updated per the delta |
| `src/music/entities/music-artist.entity.ts` | Modified | `appearsOn` description per the delta |
| `src/music/music-track.resolver.ts` | Modified | `catalogArtists` resolve field next to `artists` |
| `src/music/dto/music-track-details.input.ts` | New | `MusicTrackArtistInput` |
| `src/music/music-track-details.service.ts` + `music-track-details.resolver.ts` (+ `.spec.ts`) | New | `musicArtistChoices`, `setMusicTrackDetails` |
| `src/music/music.module.ts` | Modified | registers both |
| `src/music/ownership.ts` | Modified | `appearanceArtistWhere` and a new `appearanceTrackWhere(artistId, userId)` (REQ-10) |
| `src/music/music-library.service.ts` | Modified | `appearancesOf` uses the new filter; `dropUnheldArtist` counts override rows; `hasJapaneseNames` includes the hand-named artists |
| `src/music/music-readable-names.service.ts` | Modified | its artist set (`loadAlbum`) includes the album's hand-named artists, so `169`'s table proposes and accepts them |
| `src/music/music-artist-merge.service.ts` | Modified | moves override rows to the survivor, drops the duplicates and renumbers (REQ-8) |
| `src/music-acquisition/music-reports.service.ts` | Modified | `matchingArtist`/`trackArtistFor` take the first effective entry's `catalogName` (REQ-9) |
| `src/music-acquisition/music-file-tags.ts` | Modified | `artist`, `artists`, `artistMbids` from `effectiveCredits` (REQ-5) |
| `src/music-devices/rule-resolution.ts`, `music-device-rebuild.service.ts` | Modified | an artist rule matches a track by its effective artist ids |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_TRACK_ARTISTS_COUNT`, `MUSIC_TRACK_ARTIST_INVALID`, `MUSIC_ARTIST_NOT_FOUND`, `MUSIC_TRACK_ARTIST_DUPLICATE` |
| `src/schema.gql` | Regenerated | — |

## Existing code to reuse

- `src/music/music-readable-names.service.ts`. Reuse its `normalized(value, catalog, max)` and
  `MAX_TITLE`, moved to `readable-names.ts` and exported unchanged, and its `owned()` (ownership via
  `ownedAlbumWhere`, answering `MUSIC_NOT_AVAILABLE`). The save transaction follows the same
  pattern: `acquisition.lockAlbum(tx, albumId)`, then `retags.busyReason(tx, albumId)` →
  `i18nError.conflict(busy)`, then the writes, then the filed-track count and `oweRetag`.
- `src/music/readable-names.ts`: `effectiveArtistName`, `effectiveArtistCredit`,
  `effectiveTrackTitle`, `ArtistNames`. `effectiveCredits` builds its `name` with
  `effectiveArtistName`, and `creditOf` keeps using `effectiveArtistCredit` for the catalog case.
- `src/music/track-artists.ts`: `parseCreditedArtists` (the catalog entries) and the
  `position` + `name.slice(0, 512)` join rule used by `toMusicTrackArtists` and
  `music-file-tags.ts`. Move that join into `track-credits.ts` once, instead of the two copies.
- `src/music-acquisition/owed-retag.ts`'s `oweRetag(tx, albumIds)`.
- `src/music-devices/owe-rebuild.ts`'s `oweDeviceRebuilds(db, { albumIds })`, called after the
  transaction as `168` does (non-fatal, logged), when the effective artist ids changed (AC-8).
- `MediaCapabilitiesService.assertMusicEnabled()` first in both operations.
- `toMusicArtist` from `rows.ts` for the query's results; `GENRE_INCLUDE` for its select.

## Steps

1. **Migration.** Add the model and run `bin/cli api npx prisma migrate dev --name
   music_track_artist_overrides`.
2. **`track-credits.ts`.** `effectiveCredits(track)`:
   - with `artistOverrides` rows: map each, in position order, to `{ artistId, artist, catalogName:
     artist?.name ?? name, name: artist ? effectiveArtistName(artist) : name }`;
   - otherwise, on a compilation: today's `154` join of `creditedArtists` with `trackArtists`;
   - otherwise (non-compilation, no hand list): `[]`, which is what readers get today.

   `catalogCredits(track, albumArtist)` returns the compilation join on a compilation. On any other
   album it returns `parseCreditedArtists` with an entry linked to `albumArtist` when its name equals
   `albumArtist.name` case-insensitively. When there are no entries, it returns `[albumArtist]`
   (`../plan.md` Contract Freeze). Pure: no Prisma; it takes the rows the include loaded.
3. **Mappers.** In `rows.ts`, `toMusicTrackArtists` maps `effectiveCredits` and `creditOf`
   joins its `name`s when there is a hand list (`', '`, as `ARTIST` is written by `154`). Otherwise
   it returns what it returns today. Add `toCatalogTrackArtists` and `artistsEdited` (`artistOverrides`
   non-empty). Every select that feeds these mappers already spreads `TRACK_ARTISTS_INCLUDE`; extend
   that constant only.
4. **`musicArtistChoices(query)`.** `assertMusicEnabled`. Trim the query; under 2 code points,
   return `[]`. Otherwise `findMany({ where: { OR: [name, nameOverride, sortName].contains },
   include: GENRE_INCLUDE, take: 21 })`. Sort an exact match (case-insensitive on name or
   `nameOverride`) first, then by effective name, cut to 20, and map with `toMusicArtist`. No
   ownership filter (REQ-3).
5. **`setMusicTrackDetails(trackId, title, artists)`**, in this order:
   1. `assertMusicEnabled`. Load the track with its album (`MUSIC_NOT_FOUND` when missing). The
      album must be owned (`MUSIC_NOT_AVAILABLE`).
   2. Title: `normalized(title, track.title, MAX_TITLE)`. A title too long →
      `MUSIC_READABLE_NAME_TOO_LONG` with `{ name: track.title }`.
   3. Artists, when not null:
      - the count is 1 to 10 (`MUSIC_TRACK_ARTISTS_COUNT`);
      - each entry has exactly one of `artistId` and `name`, and a trimmed `name` is 1 to 512 code
        points (`MUSIC_TRACK_ARTIST_INVALID`);
      - no `artistId` repeats (`MUSIC_TRACK_ARTIST_DUPLICATE`);
      - every `artistId` exists (`MUSIC_ARTIST_NOT_FOUND`, `{ artistId }`, the first missing one).
   4. One transaction: `lockAlbum`, then `busyReason` → conflict. Write `titleOverride` if it
      changed. When `artists` is null, delete the track's override rows. Otherwise replace them
      (`deleteMany` + `createMany`, positions 0..n-1). If the track has a non-adopted `filePath` and
      either field changed, `oweRetag(tx, [albumId])`. An unchanged value is not a change.
   5. After commit: if the effective artist ids changed, `oweDeviceRebuilds(prisma, { albumIds:
      [albumId] })`, logged on failure. Return the track through the listed-track mapper.
6. **Tags (REQ-5).** In `music-file-tags.ts`, select the override rows and use `effectiveCredits`
   when there is a hand list:
   - `artist` is the joined effective names;
   - `artists` is the list of effective names;
   - `artistMbids` is the hand entries' artist MBIDs, `[]` if none. Do not fall back to the album
     artist's MBID: the hand list replaced it.

   Without a hand list, the current code path is unchanged.
7. **YouTube payload (REQ-9).** In `music-reports.service.ts`, load the override rows with their
   artist and give the first effective entry's `catalogName` to `matchingArtist`, before
   `creditedArtists`. `trackArtistFor`'s null rules are unchanged.
8. **Ownership (REQ-10).** In `ownership.ts`:

   ```ts
   appearanceArtistWhere = { OR: [
     { trackArtists: { some: { track: { artistOverrides: { none: {} },
         album: appearanceAlbumWhere(userId) } } } },
     { trackArtistOverrides: { some: { track: { album: ownedAlbumWhere(userId) } } } },
   ] }
   ```

   `appearancesOf` filters albums by `ownedAlbumWhere` and `artistId: { not }`, with tracks
   matching the same two-branch rule, the first one requiring `album.compilation`. Keep it one
   query.
9. **Devices.** In `rule-resolution.ts`, an artist rule matches when the album artist is the rule's
   artist (unchanged) or any effective entry's `artistId` is. The rebuild's select adds
   `artistOverrides: { select: { artistId: true } }`; a track with hand rows ignores its
   `trackArtists`.
10. **169's check and table.** `hasJapaneseNames` and `music-readable-names.service.ts`'s artist
    set include `artistOverrides.artist` next to `trackArtists.artist`.
11. **Deletion guard (REQ-8).** In `dropUnheldArtist`, the link count adds
    `tx.musicTrackArtistOverride.count({ where: { artistId } })`.
12. **Merge (REQ-8).** In the merge transaction, next to the `musicTrackArtist.updateMany`:
    - point the override rows from `merged.id` to `survivor.id`;
    - for each track that now has the survivor twice, delete the later row and renumber that
      track's rows 0..n-1.

    Do this before `musicArtist.delete`, so the cascade has nothing left to drop.
13. **Errors and SDL.** Add the four keys with their English text, regenerate `schema.gql` and
    compare it with `../spec.md`'s delta.

## Contract obligations

`api` exposes exactly the delta in `../spec.md`, and:

- `MusicTrack.artists` and `artistCredit` are effective wherever a track is returned: album page,
  "Aparece en", playlists, `/downloads`. `artists` stays `[]` for a non-compilation track with no
  hand list.
- `catalogArtists` is never empty on a track whose album has an artist (see the Freeze).
- `musicArtistChoices` never writes and never calls a catalog client.
- Errors: `MUSIC_NOT_AVAILABLE`, `MUSIC_NOT_FOUND`, the four new keys, `169`'s
  `MUSIC_READABLE_NAME_TOO_LONG`, and `busyReason`'s key as a conflict. A refusal writes nothing.

## Tests

Owed under Article IX, each a failure that shows nowhere:

- `src/music/track-credits.spec.ts`:
  - hand rows win over compilation links;
  - a non-compilation track with no hand list gives `[]`;
  - `catalogName` stays the catalog name while `nameOverride` is set;
  - `catalogCredits` covers the album artist match, a plain name, and no entries (the album artist).
- `src/music/music-track-details.service.spec.ts`:
  - every refusal writes nothing, busy included;
  - `artists: null` deletes the rows;
  - a retag is owed only for a filed, non-adopted track, and only when something changed;
  - a device rebuild is owed only when the artist ids changed;
  - `musicArtistChoices` puts the exact match first, returns at most 20, and returns `[]` under 2
    characters.
- `src/music-acquisition/music-file-tags.spec.ts` (extend): with a hand list on a non-compilation,
  `artist`/`artists`/`artistMbids` come from it, and a plain-name entry is kept.
- `src/music-acquisition/music-reports.service.spec.ts` (extend): the first hand entry's catalog
  name reaches `trackArtistName` (non-compilation) and `artistName` (compilation), with
  `nameOverride` set and ignored.
- `src/music/track-artist-links.service.spec.ts` (extend): `link()` leaves override rows.
- `src/music/music-library.service.spec.ts` (extend):
  - `appearancesOf` lists a non-compilation album through a hand row;
  - a compilation track with a hand list no longer lists its catalog link;
  - `dropUnheldArtist` keeps a hand-named artist;
  - an edition switch's `writeEdition` clears the hand rows.
- `src/music-devices/rule-resolution.spec.ts` (extend): an artist rule matches through a hand row
  and ignores a replaced catalog link.
- `src/music/music-artist-merge.service.spec.ts` (extend): override rows move to the survivor, and
  a duplicate is dropped and renumbered.

Not owed: the resolver wiring (`web`'s typecheck against the SDL catches a missing field), and the
`169` check and table additions (a missed artist only means one fewer proposal row, which the owner
sees).

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
```

All green, and `src/schema.gql` matching `../spec.md`'s delta.

## Amendment 0.2.0 — steps for REQ-11 (the file's name follows the title)

Files: `prisma/schema.prisma` and one migration `<ts>_music_track_file_rename_owed`;
`src/music-acquisition/library-path.ts` (+ spec); `music-retag.service.ts` (+ spec);
`music-retag.resolver.ts`; `entities` for `MusicRetagItemDetails`; `music/music-track-details.service.ts`
(+ spec); `src/schema.gql`.

14. Add `MusicTrack.fileRenameOwed Boolean @default(false)` and its migration.
15. In `library-path.ts` add `renamedStem(currentStem, title, layout…)`: returns the new stem, or null
    when no prefix from `heldPrefixes` starts `currentStem`, or the cleaned result equals the current
    stem. It reuses `safeSegment` and the title budget exactly as `trackStem` does, so the character
    cleaning is the filing one.
16. In `music-track-details.service.ts`, inside the existing transaction, set `fileRenameOwed` true
    when the effective title changed and the track has `filePath` and not `fileAdopted`.
17. In `music-retag.service.ts` `claim()`: when `track.fileRenameOwed` and not adopted, compute
    `renameTo` (dir + `renamedStem` + the file's extension) and return it in the details, else null.
    The `MusicRetagItemDetails` entity and the resolver gain `renameTo`.
18. `finished(id, outcome, reasonKey, renamedTo)`: validate `renamedTo` is in the file's own folder
    with the same extension, then in one transaction update `filePath`, clear `fileRenameOwed`, and call
    `oweDeviceRebuilds`. Clear the flag on every non-FAILED outcome, with or without a rename. The
    mutation takes `renamedTo: String` optional.
19. Regenerate `schema.gql`; it must match spec § Amendment 0.2.0 delta.

Tests owed: `library-path.spec.ts` (cleaning of `: / #`, the length cap, prefix kept, equal stem null,
renumbered stem null); `music-retag.service.spec.ts` (claim sends `renameTo` only when owed and not
adopted; finish stores the path, clears the flag and owes a rebuild; a `renamedTo` outside the folder
is ignored); `music-track-details.service.spec.ts` (the flag is set only for a filed, not adopted
track whose title changed). Not owed: the resolver argument wiring.

