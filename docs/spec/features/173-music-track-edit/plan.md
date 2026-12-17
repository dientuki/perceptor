---
title: Edit a music track's title and artists by hand — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-17
status: Implemented
---

# PLAN: Edit a music track's title and artists by hand (`plan.md`)

## Approach

This feature is two existing features joined behind one button. The title is `169`'s
`MusicTrack.titleOverride`, written with `music-readable-names.service.ts`'s rules (`normalized`,
`MAX_TITLE`). The artists are `154`'s track credits (`MusicTrackArtist`, `toMusicTrackArtists`),
with a hand layer on top.

The hand list gets **its own table**, `music_track_artist_overrides`, rather than a flag on
`MusicTrackArtist` rows. `TrackArtistLinksService.link()` deletes and recreates a compilation's
`MusicTrackArtist` rows every time enrichment, registration or the compilation switch calls it,
so a hand row stored there would be lost on the next run. A separate table makes REQ-7 hold by
construction: no catalog path touches it, and "Volver al original" (REQ-6) only deletes rows.

Every reader of "who is this track by" goes through one new pure helper, `track-credits.ts`'s
`effectiveCredits(track)`. It returns the hand entries when there are any and otherwise exactly
what each reader computes today. Each entry carries two names:

- `catalogName`: what matchers use. For an entry that is an artist row this is
  `MusicArtist.name`, never `169`'s override, so `169` REQ-7 still holds.
- `name`: the effective name, for display and tags.

This helper is what stops the readers from drifting apart. They are listed in `api/plan.md`:
the GraphQL mappers, the tag builder, the YouTube payload, "Aparece en"/Artistas, phone rules,
`169`'s Japanese check and table, the artist deletion guard and `168`'s merge.

For "Aparece en" and Artistas (REQ-10), the Prisma filters in `ownership.ts` widen. A compilation's
catalog links count only on tracks with no hand rows. Hand rows count on any owned album.
`findArtist` already scopes the artist page by `listedArtistWhere`, so a hand-chosen artist's page
opens for that owner with no further change.

The artist picker (REQ-3) is one `findMany` with `contains` on `name`, `nameOverride` and
`sortName`. The database collation is `utf8mb4_unicode_ci`, which already ignores case and accents,
so no normalization column is needed. An exact match is sorted first in memory, over at most 21
rows.

The retag reuses `oweRetag(tx, albumIds)` (`src/music-acquisition/owed-retag.ts`), as `169` does.
The busy refusal reuses `MusicRetagService.busyReason` inside `MusicAcquisitionService.lockAlbum`,
exactly as `setMusicReadableNames` does.

Alternative considered: extend `setMusicReadableNames` with per-track artists. Rejected: it
validates artists as "credited by the album" and writes installation-wide artist names, while this
feature picks any artist for one track. Sharing the mutation would mix two sets of rules. The two
mutations share the title column and its normalization, and nothing else.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api`: migration, `track-credits.ts`, mappers, new fields, `musicArtistChoices`, `setMusicTrackDetails`, `schema.gql` | owns the schema; `web` retypes the SDL by hand |
| 2 | `api`: switch every credit reader to `effectiveCredits` (tags, YouTube payload, ownership filters, devices, 169, deletion guard, merge) | independent of `web`, but must land before the manual pass |
| 3 | `web`: types, actions, pencil button, modal with the artist picker | consumes step 1's SDL |
| 4 | `[docs]`: `docs/spec/graphql-contract.md` gains the 173 delta. `[orch]`: constitution 1.22.2, Article XII fourth exception Check (NFR-2) | after the SDL is generated |
| 5 | verify, then the manual pass | needs everything |

`web` (step 3) can start against the frozen delta in parallel with steps 1 and 2. It can only be
verified once step 1 has landed.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of this approval. Things an implementer
will want to change and must not:

- **`MusicTrack.artists` stays the effective list, and keeps returning `[]` for a non-compilation
  track with no hand list.** `web`'s `TrackList` relies on that empty list to fall back to
  `artistCredit`. Filling it for every track would change every album page.
- **`catalogArtists` is filled on every album.** `web` needs it to seed the modal, including for a
  non-compilation track, whose `artists` is empty. On a non-compilation album each entry comes from
  `parseCreditedArtists(creditedArtists)`. An entry is linked to the album artist's row when its name
  equals that row's catalog name, case-insensitively, and is a plain name otherwise. A track with
  no separated credits yields one entry, the album artist. **This was decided in planning; the spec
  did not settle it.**
- **One mutation saves both fields.** `web` must not save the title through
  `setMusicReadableNames` and the artists through a second call. The save is all or nothing.
- **`artists: null` resets and `artists: []` is refused.** `web` sends `null` only from "Volver al
  original".
- **Matching reads the catalog name of the first hand entry**, never its readable name. The
  `music` payload's shape does not change and `music` is not touched.
- **`musicArtistChoices` searches installation-wide.** Do not scope it by `listedArtistWhere`:
  REQ-3 asks for every artist.

If the contract has to change mid-flight, stop, amend `spec.md`, re-approve and re-brief both
services.

## Migrations

One migration, owned by `api`: `<timestamp>_music_track_artist_overrides`.

1. Create `music_track_artist_overrides` (`id`, `trackId` FK → `music_tracks` ON DELETE CASCADE,
   `position INT`, `artistId INT NULL` FK → `music_artists` ON DELETE CASCADE, `name VARCHAR(512)
   NULL`, unique `(trackId, position)`, index `artistId`), utf8mb4 / `utf8mb4_unicode_ci` like
   every table.

No backfill. Reversible by dropping the table, which loses the hand lists and nothing else. Files
already retagged keep the hand artists until their next retag.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A credit reader is missed | the page shows the hand artist but the file is tagged with the catalog one, or a phone rule or "Aparece en" ignores it; no error anywhere | one helper (`effectiveCredits`) and an explicit reader list in `api/plan.md`; a test per reader (NFR-4) |
| A matcher gets the readable name instead of the catalog name | YouTube searches for the romaji and finds nothing | `catalogName` is a separate field of each entry; `music-reports.service.spec.ts` asserts it with a `nameOverride` set |
| `TrackArtistLinksService` rewrites credits and wipes the hand list | silent loss after "Volver a buscar en MusicBrainz" | separate table, which the service never touches; test that `link()` leaves override rows |
| `dropUnheldArtist` deletes a hand-picked artist when its own album is removed | the override row cascades away and the track silently returns to its catalog credit | the guard counts override rows as well (REQ-8); test |
| `168`'s merge leaves an entry pointing to a deleted row, or repeats one | cascade drops the entry, or the same artist shows twice | update `artistId` in the merge transaction, then delete the later duplicates and renumber; test |
| A tracklist replacement updates track rows in place | a hand list stays on a different song | `writeEdition` deletes and recreates tracks, so the cascade clears them; check `155`'s re-read path does the same, and test REQ-8's replacement |
| The picker query is slow on a large artist table | the modal lags | `take: 21`, `contains` on indexed-length VARCHARs, fine at the deployment's scale (memory `deployment-scale`); `web` debounces 250 ms and waits for 2 characters |
| The owed retag is not set for a filed track | the tags keep the old artist forever | the same `filePath not null, fileAdopted false` count as `169`; test |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/comments api
bin/cli api npx prisma migrate status
bin/cli web npx --no -- tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Manual pass on the dev stack. Dev music is filed under `Music-dev`. Use a non-compilation
soundtrack with a filed track, and a second artist registered by another user:

1. AC-1: the pencil shows beside "No es este" for an owner; another user sees no pencil.
2. AC-3: type `nana`. The other user's artist is listed, and the network panel and
   `docker compose logs api --since 2m` show no catalog request.
3. AC-2/AC-4: pick the artist, edit the title and save. The row shows the new title, the catalog
   one smaller under it, and the linked artist. Check `bin/mysql -e 'select * from
   music_track_artist_overrides'`.
4. AC-5: within a minute the owed retag runs. `ffprobe -show_format` on the file shows the new
   `TITLE`/`ARTIST`/`ARTISTS`, and the path is unchanged.
5. AC-10: the artist's page shows the album under "Aparece en" with that track only, and Mi música
   → Artistas lists the artist.
6. AC-11: Retry the track. `docker compose logs music` shows the search with the chosen artist.
7. AC-8: link a phone with an artist rule for that artist; the track lands in its folder.
8. AC-6: "Volver a buscar en MusicBrainz" and "Actualizar discografía" leave the hand values.
9. AC-7: "Volver al original" restores both values and owes a retag; AC-10's listings are gone.
10. AC-9/AC-12: save during a retag, and send `setMusicTrackDetails` by hand with `artists: []`,
    with an unknown `artistId` and as a non-owner. Each is refused and changes nothing.

## Amendment 0.2.0 — the file's name follows the title (spec REQ-11, NFR-2b, AC-13, AC-14)

**Approach.** The rename rides the retag item that already exists, so there is no new queue, job or
mark on the album. `setMusicTrackDetails` sets `MusicTrack.fileRenameOwed` beside `oweRetag` when the
effective title changed on a filed, not adopted, track. When the retag item is claimed, `api` computes
`renameTo` (the file's own number prefix, found with `heldPrefixes`, plus the new title through
`safeSegment`, same folder, same extension) and sends it with the item. The `worker` writes the tags,
verifies the audio hash, then renames, and reports `renamedTo`. `api` stores the new `filePath`,
clears the flag and owes a device rebuild. Rejected alternative: a separate `music-track-rename` job
(a second queue item per track, a second claim/finish protocol, two writes to race the retag).

**Order.** `api` first (migration, name helper, claim, finish, SDL), then `worker`; the `worker`
cannot be checked off before `api` serves `renameTo`. `web` is untouched. The constitution MINOR
(1.23.0) lands with the `api` task that produces the SDL, before the `worker` writes.

**Contract Freeze.** `MusicRetagItemDetails.renameTo` and `musicRetagItemFinished(…, renamedTo)` are
frozen as in spec § Amendment 0.2.0 delta. Do not add a new error key: a refused rename finishes the
item as a success with `renamedTo` null.

**Migration.** One column, `MusicTrack.fileRenameOwed Boolean @default(false)`; no backfill, a track
saved before 0.2.0 never renames.

**Risks (silent).**
- The worker renames, then dies before reporting: `api` still holds the old path and the next claim
  reads the file as missing. Mitigation: when the source is missing and `renameTo` exists as a regular
  file, the worker continues from it and reports `renamedTo` (as the album rename's `done` case does).
- A renamed file leaves a device folder pointing at the old name until its rebuild: `api` owes the
  rebuild in the same call that stores the new path.
- A title that cleans to the current stem, or a taken target, must finish as success with no rename and
  must still clear `fileRenameOwed`, or every later retag recomputes it.
- The track-number prefix may differ from the stem's (a renumbered track): when the stem does not start
  with a held prefix, send no rename.

**Verification.** `bin/npm worker run test` and `bin/cli worker npx --no -- tsc --noEmit` join the api
gate; the manual pass adds AC-13 (title with `:` and `/` on a filed track in `Music-dev`) and AC-14 (a
taken target name, an adopted file).

