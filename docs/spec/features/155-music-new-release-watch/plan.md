---
title: Music New Release Watch — Implementation Plan
spec_version: 0.1.1
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music New Release Watch (`plan.md`)

## Approach

Discovery is already done. Spec `145`'s `refresh_artists` registers new albums of followed artists,
links them to every follower and keeps their dates current (`preferredReleaseDate`,
`services/api/src/music/release-date.ts`). This feature adds three things on top: a per-owner
check, a read that lists the albums the check applies to, and a sweep that acquires the ticked
albums. No second registration, acquisition or tracklist path is written.

- **The check** is a column on the existing ownership row (`UserMusicAlbum.autoAcquire`,
  `autoAcquireAt`), the same place `109` put `UserMovie`/`UserShow.autoAcquire`. Ticking an album
  the caller does not own goes through the existing `MusicRegistrationService.linkOwners`, which
  is what the first follow and the re-read already use to give an album to a user.
- **"New release"** is one pure function over the stored partial date (`YYYY`, `YYYY-MM`,
  `YYYY-MM-DD`) and today's UTC day. It sits beside `isFullDay` in `release-date.ts`. The carousel
  read, the mutation's guard, `MusicAlbum.isNewRelease` and the sweep's "still inside the window"
  test all call the same function, so the four can never disagree. Days are UTC calendar days, the
  same convention `145`'s calendar uses for `firstReleaseDate` strings.
- **The sweep** `acquire_music` is a thin handler in `scheduler/tasks/`, shaped like
  `refresh-artists.task.ts` and gated by the existing `requiresMusic` flag (`145`). It acquires
  each due album through `MusicAcquisitionService.acquireAlbum(albumId, ownerId, true)`, exactly as
  `downloadMusicAlbum`'s resolver calls it. That is the same `matchFirst` argument, so the `131`
  fallback applies only when the setting is on. All refusals (active torrent, retag, clean, music
  off) are inherited.
- **The fresh tracklist (REQ-8)** reuses `151`'s edition machinery in `MusicLibraryService`: the
  `resolve*Target` readers (MusicBrainz release, Apple collection, Spotify embed) and
  `writeEdition`, under the same `lockAlbum`/`lockEdition`/`assertNotRetagging`/`assertNotCleaning`
  guards. The one change is that the readers can be asked for the album's **current** edition. Today
  they return `null` for it ("choosing the current edition does nothing", `151`). The alternative,
  a separate "re-read tracks" path per catalog, would duplicate three catalog readers. The
  replacement is written only when the album holds nothing: no track with a file, a
  `MusicTrackDownload` or a source. Otherwise the stored tracklist is kept (spec REQ-8, amended
  because `deriveMusicAlbumStatus` reads `MISSING` for a partly held album).
- **`web`** adds one carousel to the home page beside the popular ones, reusing `MediaCarousel` and
  `AlbumCard`. It adds one check component, modelled on `AutoAcquireSwitch` (`109`) and gated by
  `YoutubeNoticeModal` like `AcquireAlbumButton`, because ticking it consents to a YouTube download.
  The same component goes on the album page.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the query, the mutation, the two fields, the capability flag, the task and the seed. |
| 2 | `web` | Consumes `newMusicReleases`, `setMusicAlbumAutoAcquire`, `MusicAlbum.autoAcquire`/`isNewRelease` and `MediaCapabilities.musicAutoAcquireEnabled`. |
| 3 | `docs` | `docs/spec/graphql-contract.md` gains a `155` section once `api` has regenerated `schema.gql`, and the root `CLAUDE.md` "Find release" and "Browse library" rows gain a `155` sentence. |

The contract is frozen by this approval, so `web` may start in parallel with `api`. It can only be
checked against a running `api` once step 1 is done.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will be tempted to change:

- **`newMusicReleases` returns `[MusicAlbum!]!`, not a new type.** The card needs the artist's name
  and id. It reads them through the existing `MusicAlbum.artist` field, not through new flat
  fields.
- **`setMusicAlbumAutoAcquire(…, enabled: false)` on an album the caller does not own is not an
  error.** It answers the album with `autoAcquire: false` and writes nothing, so a double untick
  from two tabs never shows a failure.
- **`autoAcquire` is `false`, never null, for a non-owner.** `isNewRelease` is answered for any
  caller and any album, not only the carousel's.
- **`not_new_release` is a 409, not a 400.** The request was valid when the page rendered, and the
  album left the window since then.
- **No new key for "the task is off".** `web` reads `musicAutoAcquireEnabled` and shows a hint. The
  mutation still succeeds while the task is disabled (REQ-4).

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api` and
`web` (Constitution, Article VIII).

## Migrations

`<timestamp>_music_album_auto_acquire` adds `user_music_albums.autoAcquire BOOLEAN NOT NULL DEFAULT
false` and `user_music_albums.autoAcquireAt DATETIME(3) NULL`. Every existing row reads unticked,
so no backfill is needed (NFR-3). Rolling back drops two columns that nothing else reads.

The two Settings rows (`schedule_acquire_music_enabled` = `false`, `schedule_acquire_music_cron` =
`0 9 * * *`, one hour after `refresh_artists` so a date it just learned is used the same day) go into
the create-only production seed (`services/api/prisma/seeds/settings.ts`), which runs on every
boot (NFR-2).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| An unticked album acquired | Downloads nobody asked for, with no error anywhere. | The sweep's selection requires `users: { some: { autoAcquire: true } }` in the query itself, not in a post-filter. A task test with one ticked and one unticked album on the same day (NFR-4, AC-3). |
| Off-by-one on "release + 2 days" | Downloads a day early (YouTube may not carry it yet) or a day late. | One pure `isDueRelease(date, today)` with tests at +1 (not due) and +2 (due) (AC-2). The sweep never compares `Date` objects. |
| A partial date read as a day | `'2027-03'` sorts between full days, so a range query treats it as due. | Due-ness is decided by the pure function after the read (the `isFullDay` guard from `145`). A test with `2027`, `2027-03` and a full day. |
| Back catalogue acquired | A user ticks a recent album; a bug in the window makes old ticked rows due forever. | The sweep re-checks `isNewRelease` on every due album (REQ-6), and the mutation refuses a tick outside the window. A test with a ticked album dated 31 days ago. |
| Tracklist replaced on a partly held album | `writeEdition` deletes tracks that hold a file or a download. The library file is orphaned and the status silently drops. | The re-read writes only when no track has a file, a `MusicTrackDownload` or a source, checked inside the same transaction as `writeEdition`. A test with one adopted track: tracks unchanged (spec REQ-8). |
| Re-reading the current edition returns `null` | The `151` shortcut makes the re-read a no-op. AC-9 fails silently: 3 tracks downloaded instead of 11. | The readers take an explicit "current edition" option. A test that a current-edition re-read with a longer catalog tracklist writes the new tracks. |
| The sweep acquires as a user who no longer owns the album | `acquireAlbum`'s ownership check refuses every run, and the album is counted failed forever. | The owner is chosen among the rows with `autoAcquire: true` (earliest `autoAcquireAt`), which are ownership rows by definition. Removing an album deletes its row, and the check with it. |
| `isNewRelease` computed in two places | The carousel shows an album whose tick is then refused. | One function in `release-date.ts`, used by the read, the field, the guard and the sweep. |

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

1. Follow an artist. Set one album's `firstReleaseDate` to 10 days ago, one to next month and leave
   one in 2019 (`bin/mysql -e "update music_albums set firstReleaseDate = '…' where id = …"`). The
   home carousel shows the first two in that order and not the 2019 one (AC-1).
2. Tick the upcoming one: the YouTube notice shows if it was never accepted. Reload: still ticked.
   Settings → Scheduling shows `acquire_music` disabled, and the check carries the "off" hint (AC-8).
3. Enable `acquire_music`. Set the ticked album's date to yesterday and run the task by hand: the
   run reads `SUCCESS` with 0 items. Set it to two days ago and run it again: `/downloads` shows the
   album as one row, and an unticked album of the same day is not queued (AC-2, AC-3).
4. Remove another album of the followed artist. It still shows in the carousel, and ticking it puts
   it back in `/music` (AC-4).
5. Call `setMusicAlbumAutoAcquire` from the playground for the 2019 album: it answers
   `error.music.not_new_release` (AC-6).
6. Store an album as `2027`: it shows with its year and can be ticked, but a run does not acquire it
   (AC-7).
7. Turn music off: no carousel, and `acquire_music` is locked (AC-8).
8. AC-5 (active torrent), AC-9 (3 → 11 tracks) and AC-10 (batch of 10) rest on the task's and the
   library service's unit tests. AC-9 can be reproduced live by deleting tracks of a `MISSING` Apple
   album and letting the run re-read it.
