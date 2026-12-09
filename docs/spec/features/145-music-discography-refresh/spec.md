---
title: Music Discography Refresh
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-08
last_updated: 2026-12-08
status: Implemented
services: [api, web]
---

# SPEC: Music Discography Refresh (`spec.md`)

## Context & Goal

Following a music artist reads its discography once. `MusicRegistrationService.syncDiscography`
(`services/api/src/music/music-registration.service.ts`) walks every linked catalog (Apple Music,
MusicBrainz, Discogs), registers each album it does not hold yet, links it to every follower and
stamps `MusicArtist.discographySyncedAt`. After that stamp nothing reads the discography again: the
only callers are the first follow, `resumeIfPending` (the artist page re-runs a sync that never
finished) and the one-time catalog backfill at boot. An album the artist releases next month, or one
already announced as a pre-order, never appears on the artist page and is never offered to anyone.
The only way in is to find it in `/search` and add it by hand, and then it belongs to that one user,
not to every follower.

Re-running the existing sync is not enough on its own, for two reasons. First, the sync links every
album it finds to every follower, the ones already registered included, so a re-read would bring back
an album a follower removed on purpose. Since this session's change on `dev`, `removeAlbum` keeps the
album row while its artist is still followed, which makes this certain rather than likely. Second, an
announced album usually arrives with a partial date (a year, sometimes a month), and the sync never
revisits an album it already holds, so that date would never become a day.

This feature adds three things: an opt-in daily task that re-reads each followed artist about once a
month, spread over the month so the catalogs see a few requests a day rather than all of them at once;
an "Actualizar discografía" button on the artist page that runs the same re-read on demand; and music
albums on `/calendar` (spec `062`), so an announced release shows up on its day. It touches the
"Register title in DB" stage of the root `CLAUDE.md` pipeline table (a refresh registers albums, never
acquires them) and the "Browse library" stage (`/calendar`). No stage changes status.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Scheduled task)**: A scheduled task `refresh_artists` must exist in the registry of
      spec `035`, disabled by default, with a daily default cadence, armed, run and recorded exactly
      like the other tasks (its `schedule_refresh_artists_enabled`/`_cron` Settings rows, the
      Scheduling tab, "Ejecutar ahora", `ScheduledTaskRun`).
- [ ] **REQ-2 (Music gate)**: The task must be reported `available: false`, must not arm, and must
      refuse a manual run with `error.schedule.task_unavailable` while the `music_enabled` Setting does
      not read the literal `"true"` (music's own idiom, off by default), the same treatment spec `045`
      gives a disabled film or series task. A cron tick while music is off writes no run row.
- [ ] **REQ-3 (Who is due)**: An artist is due when at least one user follows it and its discography
      was last synced more than **30 days** ago, or never finished syncing. Artists nobody follows are
      never read.
- [ ] **REQ-4 (Daily batch)**: Each run must re-read at most `ceil(F / 30)` due artists, minimum 1,
      where `F` is the number of followed artists at the start of the run, oldest last attempt first (an
      artist never attempted counts as oldest), so one whose read fails waits behind the others instead
      of taking the next run's place. With 30 followed artists a run reads 1; with 300, 10. The
      30-day window and the divisor are constants, not Settings.
- [ ] **REQ-5 (Same re-read)**: A re-read, scheduled or manual, must go through the existing
      discography sync and its per-artist claim. An artist whose claim is already held is skipped and
      not counted toward the batch. Artists are read one after another, never in parallel. A re-read
      that fails for one artist does not stop the run; the run is recorded `FAILED` with the failed and
      succeeded counts when any artist failed, `SUCCESS` otherwise.
- [ ] **REQ-6 (Only new albums are linked)**: A re-read must link to the artist's followers only the
      albums it registers for the first time. An album the artist already held must never be linked
      to anyone by a re-read, so an album a follower removed stays removed. The first sync after a
      follow is unchanged: a new follower still receives every album the artist holds.
- [ ] **REQ-7 (Dates of known albums)**: For an album the artist already holds, a re-read must
      replace its release date when the catalog that is the album's source now carries a different
      date or a more precise one (a day where a year or a month was stored). It must change nothing
      else about that album: not its title, tracks, edition, genres, owners or status. A catalog that
      carries a less precise date never overwrites a more precise stored one.
- [ ] **REQ-8 (Future releases)**: An album whose release date is in the future (announced or on
      pre-order in a linked catalog) must be registered like any other album, with its date as the
      catalog gives it. It is never acquired: neither the task nor the button starts a download.
- [ ] **REQ-9 (Manual button)**: The artist page must show an "Actualizar discografía" button to any
      user who follows the artist. Pressing it starts the same re-read for that artist at once and
      returns without waiting for it to finish; the page then shows the existing "discography pending"
      notice until the sync finishes. A non-follower sees no button. The button is not shown while
      music is off, since the page itself is not.
- [ ] **REQ-10 (Manual refusals)**: The button must be refused with
      `error.music.discography_refresh_in_progress` while a sync of that artist holds the claim,
      with `error.music.not_available` for an artist the caller does not follow, and with
      `error.media.type_disabled` while music is off. A refusal starts nothing.
- [ ] **REQ-11 (Albums on the calendar)**: `calendar(from, to)` must also return one entry per music
      album whose release date falls in the range and is a full day, for albums the caller owns and
      for every album of an artist the caller follows (a removed album of a followed artist
      included). An album whose stored date is only a year or a month is never placed on the
      calendar. While music is off, no album entry is returned (dropped, never refused, as `062` does
      for a disabled type).
- [ ] **REQ-12 (Calendar entry)**: An album entry carries the album title, the artist's name, the
      album's status, whether the caller owns it, and the ids `web` needs to link it: the album page
      when the caller owns it, the artist page otherwise. It is coloured by status like every other
      entry.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Catalog budget)**: A re-read of an artist with no new album must read no album detail
      from any catalog: only the discography listings, plus the detail of an album whose date
      REQ-7 replaces if the listing alone does not carry it. The existing per-catalog gates
      (MusicBrainz 1.1 s, iTunes, Discogs) stay the only rate limiting; this feature adds no gate and
      no parallelism.
- [ ] **NFR-2 (Seed)**: The two new Settings rows are created by the production seed on existing
      installations, disabled, with the default cadence, without touching any other row.
- [ ] **NFR-3 (No backfill)**: Nothing is re-read at boot or at upgrade because of this feature. An
      installation that never enables the task keeps today's behaviour, apart from the button and the
      calendar.
- [ ] **NFR-4 (Removal stays removed)**: A test must fail if a re-read links an already-held album to
      a follower (REQ-6), and another if a less precise date overwrites a more precise one (REQ-7).

## GraphQL Contract Delta

```graphql
enum CalendarEntryKind {
  MOVIE
  SHORT
  EPISODES
  ALBUM
}

type CalendarEntry {
  # existing fields unchanged; mediaId is MusicAlbum.id when kind is ALBUM
  """Null unless kind is ALBUM. The album's artist name."""
  artistName: String
  """Null unless kind is ALBUM. MusicArtist.id, for the artist page link."""
  artistId: Int
  """Null unless kind is ALBUM. True when the caller owns the album."""
  inLibrary: Boolean
}

type Mutation {
  """Starts a discography re-read of a followed artist and returns at once (spec 145, REQ-9)."""
  refreshMusicArtist(id: Int!): MusicArtist!
}
```

`refresh_artists` appears in the existing `scheduledTasks` list with no new field. The returned
`MusicArtist` reads `discographyPending: true` once the re-read has started.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| A sync of that artist already holds the claim | `ConflictException`, `error.music.discography_refresh_in_progress` | `Ya se está actualizando la discografía de este artista.` |
| The caller does not follow the artist, or it does not exist | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `music_enabled` is off | `ForbiddenException`, `error.media.type_disabled` (existing, `{ type: 'music' }`) | existing copy |
| Manual run of `refresh_artists` while music is off | `error.schedule.task_unavailable` (existing) | existing copy |

What `web` does with each: `discography_refresh_in_progress` renders inline under the button and
refreshes the page (the pending notice is already showing); `not_available` and `type_disabled`
render inline (the page is stale). An `ALBUM` entry with an unknown status renders like any other
unknown status (raw string).

## Data Model Changes

One nullable column, `MusicArtist.discographyAttemptedAt`: set every time a discography sync starts,
whatever it ends in. The migration copies `discographySyncedAt` into it for existing rows. The last
successful sync stays `discographySyncedAt`; the release date is the existing
`MusicAlbum.firstReleaseDate`. The two Settings rows are seeded data, not schema (NFR-2).

## Acceptance Criteria

- [x] **AC-1**: With music off, Settings → Scheduling shows `refresh_artists` disabled with its switch
      locked, "Ejecutar ahora" is refused with the task-unavailable message, and no run row is written.
- [x] **AC-2**: With music on, 3 followed artists all synced more than 30 days ago and the task run by
      hand, exactly 1 artist is re-read (the one with the oldest sync), its `discographySyncedAt`
      moves to now, and the run reads `SUCCESS` with 1 item.
- [x] **AC-3**: Given a followed artist whose catalog lists an album Perceptor does not hold, after a
      re-read the album appears on the artist page and is owned by every follower, and nothing is
      queued in `/downloads`.
- [x] **AC-4 (failure path)**: Given a follower who removed one album of a followed artist, after a
      re-read that album is still not in their library and is offered on the artist page with its add
      button.
- [x] **AC-5**: Given an album stored with date `2027`, when the catalog now lists `2027-03-14`, a
      re-read stores `2027-03-14`; given a stored `2027-03-14` and a catalog listing `2027`, the
      stored date is unchanged.
- [x] **AC-6**: On the page of an artist the user follows, pressing "Actualizar discografía" shows
      the discography-pending notice; pressing it again before the sync finishes shows
      `Ya se está actualizando la discografía de este artista.` inline, and only one sync runs.
- [x] **AC-7 (failure path)**: A user who does not follow the artist sees no button; calling
      `refreshMusicArtist` for that artist answers `error.music.not_available` and starts nothing.
- [x] **AC-8**: An owned album dated `2027-03-14` appears on `/calendar` in March 2027 on the 14th,
      linking to its album page; a removed album of a followed artist on the same day appears too,
      linking to the artist page; an album dated only `2027` appears nowhere.
- [x] **AC-9**: With music off, `/calendar` shows no album entry and the films and episodes are
      unchanged.
- [x] **AC-10 (failure path)**: When one artist's catalogs are unreachable during a run that reads
      two, the other artist is still re-read and the run reads `FAILED` naming 1 failed and 1
      succeeded.

Verified 2026-12-08 on a throwaway stack (real iTunes and MusicBrainz, empty media roots). AC-5's
second half (a less precise date never wins) and AC-10 (two artists, one failing) rest on their unit
tests; live runs showed only a single-artist `FAILED`. AC-3 was observed live with one follower.

## Amendments

**0.2.0 (2026-12-08).** The first version ordered the batch by last successful sync. A failed read
leaves that empty, which ranked first, so an artist that always failed took every run. Seen in the
live pass with catalog 502/503 answers. REQ-4 now orders by last attempt.

## Out of Scope

- **Acquiring new releases.** A refresh only registers. Downloading a new album on its release day
  is the music counterpart of `073`/`076` and needs its own spec (windows, quality floor, opt-in per
  owner).
- **Notifications.** Nothing tells a follower that a new album appeared; the artist page and
  `/calendar` are the only signal.
- **Linking a hand-added album to other followers.** An album one follower added from `/search`
  before a re-read stays theirs alone; REQ-6 deliberately links nothing already held.
- **Removing albums the catalog no longer lists.** A re-read never deletes or unlinks anything.
- **Refreshing artist metadata** (name, country, images): images keep their own task
  (`refresh_artist_images`, `130`).
- **A per-artist cadence by activity.** Every followed artist is re-read on the same 30-day cycle;
  weighting active artists more is not needed at this deployment scale.
