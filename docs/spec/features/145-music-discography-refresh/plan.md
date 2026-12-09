---
title: Music Discography Refresh — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-08
status: Implemented
---

# PLAN: Music Discography Refresh (`plan.md`)

## Approach

Everything hangs off the sync that already exists:
`MusicRegistrationService.syncDiscography(artistId)` (`services/api/src/music/music-registration.service.ts`).
It already takes the per-artist claim `music:discography:<id>`, nulls `discographySyncedAt` while it
runs, walks the catalogs in priority order (`syncApple`, then `syncSource` for MusicBrainz and
Discogs), registers what is new through `createFollowed`, and stamps `discographySyncedAt` only on a
full success. The scheduled task and the button are two more callers of it. No second sync path is
written.

Three changes inside that sync carry the feature:

1. **Claim split.** `syncDiscography` today takes the claim inside and silently returns `false` when
   it is held. The button must refuse synchronously (REQ-10), and the task must skip without
   counting (REQ-5). The sync is split into "try to claim" and "run with the claim held", the same
   split `074` made for series (`ShowsService.syncCatalogClaimed`). The first follow,
   `resumeIfPending` and the boot backfill keep calling the combined form unchanged.
2. **No re-link of known albums (REQ-6).** Every branch that finds an album the artist already holds
   (`syncGroup`'s existing branch, `syncSummary`'s existing branch, `syncAppleGroup`'s join branch,
   `mergeInto`) currently calls `linkFollowers`. Those calls go. Only `createFollowed`
   (through `createAlbum(..., { followersOf })`) links followers. This is safe for the first sync
   too: `follow()` already links every existing album to the new follower through
   `linkExistingAlbums` before the sync starts, and any album the sync creates goes through
   `createFollowed`. The one behaviour this removes is a sync silently linking a hand-added album to
   other followers, which the spec puts out of scope on purpose.
3. **Dates of known albums (REQ-7).** The same existing-album branches receive the listing's date
   (`MbReleaseGroup.firstReleaseDate`, `CatalogAlbumSummary.firstReleaseDate`, the Apple
   collection's date) and write it through one pure rule, `preferredReleaseDate(stored, incoming)`,
   only when the album's own `source` is the listing's catalog. Dates are the partial strings every
   catalog mapper already produces (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`). No album detail is read for
   this (NFR-1).

The scheduled task is a thin handler in `scheduler/tasks/`, like `refresh-artist-images.task.ts`:
it picks the due artists and calls the claimed sync for each in turn. Music gating does not fit
`ScheduledTaskDefinition.mediaType` (`movie`/`show`, read with `!== 'false'`), because
`music_enabled` is off unless it reads `"true"`. The definition gains a separate optional
`requiresMusic` flag read with `=== 'true'`. The alternative, widening `MediaType` to `music`,
would leak music into `media/`'s dispatch, which music deliberately stays out of (spec `125`).

The calendar joins music in `CalendarService.list` (`services/api/src/calendar/calendar.service.ts`)
as a third block after films and episodes, fed by a new `MusicLibraryService` read. `web` renders
the new kind in the existing `Calendar.tsx`/`CalendarEventContent.tsx` and adds the button to the
existing artist page next to `AcquireArtistButton`, reusing `DiscographyPendingNotice`.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the mutation, the calendar fields, the task and the settings seed. |
| 2 | `web` | Consumes `refreshMusicArtist`, `CalendarEntryKind.ALBUM` and the three new fields. |
| 3 | `docs` | `docs/spec/graphql-contract.md` gains a `145` section once `api` has regenerated `schema.gql`. |

The contract is frozen by this approval, so `web` may start in parallel with `api`. It can only be
checked against a running `api` once step 1 is done.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will be tempted to change:

- **`refreshMusicArtist` returns at once.** It must not await the sync. A sync of a large
  discography takes minutes behind the 1.1 s MusicBrainz gate. The returned `MusicArtist` reads
  `discographyPending: true` because the claimed sync nulls `discographySyncedAt` before the
  mutation returns.
- **`CalendarEntry.mediaId` is `MusicAlbum.id` for `ALBUM`.** There is no `albumId` field. `web`
  routes by `kind`, and to the artist page by `artistId` when `inLibrary` is false.
- **`inLibrary`, `artistId` and `artistName` are null for the other kinds.** They are not `false`/`0`,
  so a film entry never reads as "not owned".
- **The refusal key is new** (`error.music.discography_refresh_in_progress`). It is not
  `error.media.refresh_in_progress`, which names a film or series claim in `web`'s catalog copy.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api` and
`web` (Constitution, Article VIII).

## Migrations

`20261209010000_music_discography_attempted_at` (spec `0.2.0`) adds the nullable
`MusicArtist.discographyAttemptedAt` and copies `discographySyncedAt` into it. The two Settings rows
(`schedule_refresh_artists_enabled` = `false`, `schedule_refresh_artists_cron` = the default
cadence) are added to the production seed (`services/api/prisma/seeds/settings.ts`), which is
create-only and runs on every boot (NFR-2).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A `linkFollowers` call left on an existing-album branch | A re-read silently gives a removed album back; nothing errors, the user just finds it again | Unit test per branch (MusicBrainz, Discogs/iTunes summary, Apple join, cross-catalog merge): a follower without the album stays without it after the sync. Spec AC-4 live |
| Removing those calls breaks the first sync for a fresh follower | A new follower misses albums registered before they followed | `follow()`'s `linkExistingAlbums` already covers it; a test asserts a new follower owns every pre-existing album after `addArtist`, through the real `follow` path |
| String range query on partial dates | `'2027-04'` sorts inside `['2027-03-01', '2027-05-01')`, so a month-only album lands on the calendar with a fake day | The read filters to 10-character dates. A pure `isFullDay` guard is applied before an entry is built, and a test feeds `2027`, `2027-04` and `2027-04-02` |
| `preferredReleaseDate` written from the wrong catalog | A Discogs year overwrites an Apple day on an Apple album; the calendar entry vanishes silently | Only the album's own `source` listing may write (REQ-7). Tests cover less-precise, equal, more-precise and different-same-precision cases |
| Scheduler arms the task while music is off | Daily catalog traffic for a disabled feature; no visible error | `requiresMusic` availability test; `music_enabled` added to `SettingsResolver.updateSettings`' re-arm guard list so flipping it re-arms live (the `045` pattern) |
| Batch size computed after skips | A held claim shrinks the batch, so the 30-day cycle drifts | `F` is read once at the start; a skipped artist is not counted, and the next due artist takes its place (REQ-5) |
| Button refuses but a sync starts anyway (or the reverse) | A check-then-claim race lets two syncs run, doubling catalog calls | The mutation takes the claim itself (`SET NX`) and either runs with it or refuses. There is no separate existence check |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments api
bin/comments web
```

Manual pass (dev stack, `music_enabled` on, dev `path_music` = `Music-dev`):

1. Settings → Scheduling shows `refresh_artists` disabled. Turn music off: the switch locks and
   "Ejecutar ahora" is refused (AC-1).
2. Follow 3 artists, then `bin/mysql -e "update music_artists set discographySyncedAt = now() - interval 40 day"`.
   Run the task by hand: the run reads `SUCCESS` with 1 item, and only the oldest artist's
   `discographySyncedAt` moves (AC-2).
3. Delete one album row of a followed artist
   (`bin/mysql -e "delete from music_albums where id = <id>"`), refresh from the artist page: it
   comes back on the page and in `/music` for every follower, and `/downloads` is unchanged (AC-3).
4. Remove an album from the library, press "Actualizar discografía" and wait: it is still not
   owned and shows its add button (AC-4). Press the button twice quickly: the second press shows the
   in-progress message (AC-6).
5. Set an album's `firstReleaseDate` to its year only, refresh: the day comes back. Set it to a
   later day than the catalog's and a year-only catalog date in a test fixture: unchanged (AC-5,
   covered by unit tests for the second half).
6. As a second user who does not follow the artist: no button. Call the mutation from the
   playground: `error.music.not_available` (AC-7).
7. `/calendar` on the month of an owned album shows it with a link to the album page, and a removed
   album of a followed artist links to the artist page. Turn music off: no album entries, films and
   episodes unchanged (AC-8, AC-9).
8. AC-10 is covered by the task's unit test (one artist's sync throws, the other succeeds, the run
   reads `FAILED` with both counts). It is not reproduced live.
