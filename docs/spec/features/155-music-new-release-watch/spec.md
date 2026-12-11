---
title: Music New Release Watch
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-10
last_updated: 2026-12-10
status: Implemented
services: [api, web]
---

# SPEC: Music New Release Watch (`spec.md`)

Sketch: [`docs/spec/music/M8-new-release-watch.md`](../../music/M8-new-release-watch.md).

## Context & Goal

Spec `145` already does half of sketch M8. The opt-in daily `refresh_artists` task
(`services/api/src/scheduler/tasks/refresh-artists.task.ts`) re-reads every followed artist about
once a month, `ceil(F / 30)` artists per run (60 followed artists, 2 a day), registering only the
albums it has never seen and links them to every follower. An announced album is registered
with its future date, and `/calendar` shows every album of a followed artist on its release day.
What 145 left out on purpose is the other half: a new release is registered but never acquired.
Its Out of Scope names this as the music counterpart of `073`/`076`.

Today the only way to get a new album is to notice it on the artist page or the calendar and press
Descargar by hand after it is out. This feature adds a "Nuevos lanzamientos" carousel on the home
page (`services/web/src/app/(dashboard)/page.tsx`, beside the existing popular carousels). It lists
the recent and upcoming albums of the artists the user follows. Each album has a "Descargar
automáticamente" check, decided per album by the user, so an album, EP or single is downloaded
only when the user ticks it. A new opt-in daily `acquire_music` task acquires every ticked album
two days after its release day. It takes the same path as the album's Descargar button: YouTube
Music, plus the torrent fallback of `131` when the administrator turned it on. The two days give
YouTube Music time to carry the release.

It touches the "Find release" stage of the root `CLAUDE.md` table, which gains a music entry point
like `073`/`076`. It also touches "Browse library" (the home carousel). Download onward is
unchanged: the sweep calls the existing album acquisition.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (What a new release is)**: An album is a *new release* for a user when it belongs to an
      artist the user follows, or the user owns it, and its stored release date falls in the window.
      The window is any future date, or a full day no more than **30** days in the past (the same
      cycle as 145's re-read, so an album a re-read finds late still shows). The 30 days are a
      constant, not a Setting. A
      partial date (year or year-month) counts while its period has not ended (`2027` until the end
      of 2027, `2026-12` until the end of December 2026). An album with no date is never a new
      release. Every release type counts: album, EP, single, whatever the catalog says.
- [ ] **REQ-2 (Home carousel)**: The home page must show a "Nuevos lanzamientos" carousel with the
      caller's new releases. It is ordered by release date ascending, so recent releases come first and
      the furthest announcement last, with a partial date sorted after the full days of its
      period. Each card shows the cover, the album title, the artist name, the release type, the
      release date at the precision stored (formatted per `096`), and whether it is out or
      upcoming. It also shows the album's status when it is not `MISSING`. It sits below the
      popular series carousel and carries no check (0.2.0). The card links to the album page when the caller owns it, to the
      artist page otherwise. The carousel is not shown while music is off, nor when the caller
      has no new release.
- [ ] **REQ-3 (The check)**: The "Descargar automáticamente" check is per user and per album, off by
      default, and exists only for a new release (REQ-1). Ticking it on an album the caller does
      not own (for example one they removed) makes the caller own it again, then sets the
      check. Unticking it only clears the check, and the caller keeps owning the album. The check is
      shown on the album page while the album is a new release, and nowhere else (0.2.0).
- [ ] **REQ-4 (Check disabled when it cannot fire)**: While the `acquire_music` task is disabled,
      the check must stay usable but carry a hint that automatic downloads are off for this
      installation, the way `109` reports `listImportEnabled`. A user who ticks it still has it
      ticked if an administrator turns the task on later.
- [ ] **REQ-5 (Scheduled task)**: A scheduled task `acquire_music` must exist in the registry of spec
      `035`, disabled by default, with a daily default cadence, armed, run and recorded like the
      other tasks. It is unavailable, never arms and refuses a manual run with
      `error.schedule.task_unavailable` while `music_enabled` does not read `"true"`, exactly as 145
      REQ-2 treats `refresh_artists`.
- [ ] **REQ-6 (Who is due)**: An album is due when all of these hold. At least one owner has its
      check ticked. Its release date is a full day at least **2 days** before the run's date
      (released on the 10th, due from the 12th). That day is still inside REQ-1's window. Its
      status is `MISSING`. A partial date never makes an album due, and REQ-7 of `145` turns it into
      a day when a re-read learns one. An album that a run already acquired is no longer `MISSING`
      and is never acquired again by the task, whatever its download ends in.
- [ ] **REQ-7 (Same acquisition)**: Each due album must be acquired through the same path and with
      the same refusals as its Descargar button (`downloadMusicAlbum`): YouTube Music, with the
      `131` match-first fallback when `music_torrent_fallback_enabled` is on, refused while a
      torrent is active, a retag or a clean runs, or music is off. The acquisition is made in the
      name of the owner who ticked the check earliest. A refused or failed album is counted as
      failed, does not stop the run, and is due again on the next run while REQ-6 still holds.
- [ ] **REQ-8 (Fresh tracklist)**: Before acquiring an album that was registered before its release
      day, the task must read the album's tracklist again from its source catalog. Pre-orders often
      list only some tracks, and the album holds no file yet. If the catalog lists no track, the
      album is skipped, counted as failed, and retried on the next run. When the fresh tracklist
      differs from the stored one, it replaces the stored tracks outright, provided no track of the
      album holds a file, a source or a download, so nothing is lost. An album reads `MISSING` even
      when some of its tracks are held (a track acquired alone, or adopted from the library). For
      such an album the stored tracklist is kept and the album is acquired as it stands.
- [ ] **REQ-9 (Batch)**: A run acquires at most **10** due albums, oldest release day first, so the
      `126` YouTube pacing (5 s between requests, one download at a time) is not flooded. The rest
      wait for the next run. The number is a constant, not a Setting.
- [ ] **REQ-10 (Run outcome)**: A run is recorded `SUCCESS` when every album it tried was acquired,
      `FAILED` with the acquired and failed counts when any failed, and `SUCCESS` with 0 items when
      nothing was due.
- [ ] **REQ-11 (Calendar unchanged)**: `/calendar` keeps showing albums exactly as `145` REQ-11/REQ-12
      define. This feature adds nothing to it.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No external call for the carousel)**: Reading the carousel and ticking the check
      must make no catalog request. Only REQ-8, inside the task, reads a catalog: one tracklist read
      per album acquired.
- [ ] **NFR-2 (Seed)**: The two new Settings rows (`schedule_acquire_music_enabled`/`_cron`) are
      created by the production seed on existing installations, disabled, with the default
      cadence, without touching any other row.
- [ ] **NFR-3 (No backfill)**: Every existing album ownership starts unticked. Nothing is acquired
      at boot or upgrade, and an installation that never enables the task acquires nothing it did not
      acquire before.
- [ ] **NFR-4 (Silent failure guard)**: Tests must fail if an unticked album is acquired. They must
      also fail if an album is acquired before release day + 2, if an album older than REQ-1's
      window is acquired, or if a partial date makes an album due (Article IX).

## GraphQL Contract Delta

```graphql
type MusicAlbum {
  # existing fields unchanged
  """The caller's "Descargar automáticamente" check (spec 155, REQ-3). False when the caller does not own the album."""
  autoAcquire: Boolean!
  """True while the album is a new release for the caller (spec 155, REQ-1)."""
  isNewRelease: Boolean!
}

type MediaCapabilities {
  # existing fields unchanged
  """True when the acquire_music task is enabled (spec 155, REQ-4)."""
  musicAutoAcquireEnabled: Boolean!
}

type Query {
  """The caller's new releases, ordered for the home carousel (spec 155, REQ-1 REQ-2). The `artist` field is resolved as today."""
  newMusicReleases: [MusicAlbum!]!
}

type Mutation {
  """Ticks or unticks the caller's automatic download of a new release; ticking owns the album (spec 155, REQ-3)."""
  setMusicAlbumAutoAcquire(albumId: Int!, enabled: Boolean!): MusicAlbum!
}
```

`acquire_music` appears in the existing `scheduledTasks` list with no new field.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `enabled: true` on an album that is not a new release for the caller | `ConflictException`, `error.music.not_new_release` | `Este álbum ya no es un lanzamiento nuevo.` |
| The album does not exist, or `enabled: true` on one whose artist the caller neither follows nor owns an album of | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `enabled: false` on an album the caller does not own | none: answers the album with `autoAcquire: false`, writes nothing | — |
| `music_enabled` is off (query or mutation) | `ForbiddenException`, `error.media.type_disabled` (existing, `{ type: 'music' }`) | existing copy |
| Manual run of `acquire_music` while music is off | `error.schedule.task_unavailable` (existing) | existing copy |

What `web` does with each: `not_new_release` is shown inline under the check and the carousel
refreshes, since the album has left the window. `not_available` and `type_disabled` are shown inline,
since the page is stale. The home page does not call `newMusicReleases` while
`MediaCapabilities.musicEnabled` is false, so `type_disabled` there means the setting changed under
an open page.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `UserMusicAlbum` | add `autoAcquire Boolean` | non-null, default `false` | No (default covers every row, NFR-3) |
| `UserMusicAlbum` | add `autoAcquireAt DateTime?`, set when ticked, cleared when unticked (REQ-7's "earliest") | nullable | No |

The two Settings rows are seeded data, not schema (NFR-2).

## Acceptance Criteria

- [x] **AC-1**: Given a followed artist with an album dated 10 days ago, one dated next month and one
      dated 2019, the home carousel shows the first two, recent one first, and not the 2019 album.
- [x] **AC-2**: Ticking "Descargar automáticamente" on an upcoming album dated 2027-03-14 keeps it
      ticked after a reload. With `acquire_music` enabled, a run on 2027-03-15 acquires nothing for
      it. A run on 2027-03-16 queues it in `/downloads` as one album row, owned by the user who
      ticked it.
- [x] **AC-3**: An album of the same artist released the same day but not ticked by anyone is not
      queued by that run.
- [x] **AC-4**: A user who removed an album of a followed artist sees it in the carousel. Ticking it
      puts it back in their library with the check on.
- [x] **AC-5 (failure path)**: With a torrent active on a ticked, due album, the run records `FAILED`
      naming 1 failed, nothing new is queued, and the next run tries it again.
- [x] **AC-6 (failure path)**: Calling `setMusicAlbumAutoAcquire(albumId, true)` for an album dated
      2019 answers `error.music.not_new_release` and writes nothing.
- [x] **AC-7**: An album stored only as `2027` shows in the carousel with its year and can be
      ticked, but no run acquires it until a `refresh_artists` re-read stores a full day.
- [x] **AC-8**: With the task disabled, the check shows the "automatic downloads are off" hint. With
      music off, the home page shows no carousel and Settings → Scheduling shows `acquire_music`
      locked.
- [x] **AC-9**: Given an album registered before release with 3 tracks, whose catalog lists 11
      tracks on release, the run's download has 11 track rows.
- [x] **AC-10**: With 12 due ticked albums, one run acquires the 10 with the oldest release days and
      the next run acquires the other 2.

## Amendments

- **0.2.0 (2026-12-10).** The home carousel moved below the popular series carousel and its cards
  lost the "Descargar automáticamente" check, which stays on the album page. Where AC-4 and AC-7
  tick an album "in the carousel", the user now adds it from the artist page if they do not own it
  and ticks it on the album page.

## Out of Scope

- **Re-reading artists more often near a release.** Discovery stays on 145's monthly cycle. An
  album announced and released between two re-reads appears up to 30 days late, which is why
  REQ-1's window looks back.
- **A per-artist "download everything new" switch.** The user chose a per-album decision. A
  standing per-artist rule would also catch singles that later reappear on their album.
- **Quality windows or a format floor** like `076`. The sweep takes exactly what Descargar takes.
- **Notifications.** The carousel and the calendar remain the only signal.
- **Torrent-first acquisition.** The torrent path is used only through `131`'s fallback, as with
  the button.
- **Ticking an album that is no longer new.** The check is for new releases only. An older album is
  downloaded by hand.
