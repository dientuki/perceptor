---
title: Search Soon After Turning On Automatic Download
spec_version: 0.1.1
author: Juan "Dientuki" Farias
created_at: 2026-12-22
last_updated: 2026-12-22
status: Implemented
services: [api]
---

# SPEC: Search Soon After Turning On Automatic Download (`spec.md`)

## Context & Goal

"Descargar automáticamente" (`109` REQ-15) only marks a film or a series. Nothing is searched until
the nightly sweep, `acquire_movies` (`076`) or `acquire_episodes` (`073`), so a user who turns it on
in the morning waits until that night for a title that could be downloaded right away.

With this feature, turning the switch on also searches for that one title five minutes later, if the
switch is still on. The five minutes are there to undo a mistaken click. The search follows the same
rules as the nightly sweep: it changes when a title is searched, never what may be downloaded. The
nightly sweeps keep running as they do today. No pipeline stage is added.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Search after five minutes)**: When an owner turns the switch on for a film or a
      series, `api` must search for that title alone five minutes later.
- [ ] **REQ-2 (Only if still on)**: Turning the switch off before then must cancel the search.
      Turning it on again must start a new five-minute wait. Saving a switch that is already on
      changes nothing.
- [ ] **REQ-3 (Several owners)**: A title has at most one pending search. If another owner turns the
      switch on during the wait, the first wait stands. The search runs if at least one owner has the
      switch on when it is due, with the preferences of the owners who have it on (`109` REQ-16).
- [ ] **REQ-4 (Same rules, a film)**: A film is searched only if `076` would search it that night:
      nothing downloaded or in flight, and an open release window with its quality floor. Otherwise
      nothing is searched and the nightly sweep takes it when its window opens.
- [ ] **REQ-5 (Same rules, a series)**: Only the episodes `073` would search that night are searched,
      in its order (`073` REQ-14) and with its one-day grace. At most 20 are searched; the nightly
      sweep continues with the rest.
- [ ] **REQ-6 (Disabled installation-wide)**: Nothing is searched when, at the due time, the matching
      task (`acquire_movies` or `acquire_episodes`) or the media type (`045`) is disabled.
- [ ] **REQ-7 (Once)**: The search is not repeated. If it finds nothing or fails, the title stays
      marked and the nightly sweep tries again. The result is logged with the title's id.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Survives a restart)**: A pending search must survive an `api` restart. One that came
      due while `api` was down runs after boot, once the indexer answers, with the wait of `035`
      REQ-13; if the indexer never answers, the search is dropped and the nightly sweep covers it.
- [ ] **NFR-2 (No double download)**: These searches run one at a time and never together with a
      sweep of the same type. Each title's state is read again just before searching, so a title a
      sweep or a person has just acquired is not acquired twice.
- [ ] **NFR-3 (Not a run of the task)**: The search must not be recorded as a run of the scheduled
      task. A recorded run would make `035` REQ-11 believe the nightly sweep already happened.
- [ ] **NFR-4 (The switch never fails for this)**: If the search cannot be scheduled, the switch is
      still saved and the failure is logged.

## GraphQL Contract Delta

None — this feature does not cross the service boundary. `setMovieAutoAcquire` and
`setShowAutoAcquire` keep their arguments, result and errors.

## Data Model Changes

None of its own (`073` 0.2.0 adds `Episode.lastAutoSearchAt`, which this search also writes). The
pending search is not kept in the database.

## Acceptance Criteria

- [ ] **AC-1**: Given a missing film with an open window and an acceptable release, when its owner
      turns the switch on, then its download appears in `/downloads` shortly after five minutes, with
      no manual search.
- [ ] **AC-2**: Given AC-1's film, when the switch is turned off within the five minutes, then no
      search is made. Turned on again, the search comes five minutes after that last change.
- [ ] **AC-3**: Given a film whose window has not opened, when the switch is turned on, then nothing
      is downloaded after five minutes and the switch stays on.
- [ ] **AC-4**: Given an ended series with more than 20 missing episodes, when the switch is turned
      on, then its 20 oldest missing episodes are searched after five minutes and the nightly sweep
      continues from there.
- [ ] **AC-5**: Given `acquire_movies` disabled in Settings, when the switch is turned on for a film,
      then nothing is searched.
- [ ] **AC-6**: Given the switch turned on and `api` restarted two minutes later, then the search
      still happens. If `api` was down when it came due, it happens after boot.
- [ ] **AC-7 (failure path)**: Given the indexer fails during the search, then the error is logged,
      the switch stays on, and the next nightly sweep searches the title.
- [ ] **AC-8**: After AC-1, the Scheduling tab still shows the last nightly run as the last run of
      `acquire_movies`.

## Out of Scope

- **Music.** A new release's switch (`155`) waits for its release day and keeps only its daily task.
- **Showing the wait on the page.** No countdown and no "searched, nothing found" message.
- **A configurable wait.** Five minutes is fixed.
- **Titles already marked.** Only turning the switch on starts a search; the nightly sweep covers
  the titles marked before this feature.
