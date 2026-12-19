---
title: Settings → Usage — library size read from disk
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-13
last_updated: 2026-12-13
status: Draft            # Draft | Approved | Implemented | Superseded
services: [api, web]
---

# SPEC: Settings → Usage — library size read from disk (`spec.md`)

## Context & Goal

An administrator has no way to see how big the library really is. The database knows which titles
Perceptor registered, but not what is actually on the disk: files adopted from an earlier library,
files a user removed by hand, or titles a media server holds that Perceptor never delivered. This
feature adds a **Usage** tab to Settings that answers, as a statistic: how many films, series
(and episodes), shorts, albums (and tracks) the library holds and how many GB each takes.

The numbers come from the disk, never from the database, and are computed **each time the page is
queried** — no stored figure, no cache, no scheduled task. What is on the destinations root right
now is what is shown. The scan is read-only: Article XII bars writes and deletions, and this
touches neither. It reads the films, shorts, series and music folders under the destinations root
(`api`'s `src/media-roots/` resolves the root and the `path_movies`, `path_shorts`, `path_shows`
and `path_music` Settings give the folders).

No pipeline stage changes status: this is an administrator-facing read beside "Browse library",
not a stage. The device folders (`path_devices`, `156`) are hardlinks to library files and are
never scanned, so no byte is counted twice.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Usage tab)**: Settings must carry a new **Usage** tab, visible and reachable only by
      an administrator, like the rest of Settings.
- [ ] **REQ-2 (Read from disk, on every visit)**: Opening the tab, and an explicit refresh control on
      it, must trigger a fresh scan of the disk. The result must not be read from the database,
      stored, or reused from an earlier visit.
- [ ] **REQ-3 (Films)**: Must report the number of video files under the films folder and their
      total size. Each video file is one film.
- [ ] **REQ-4 (Shorts)**: Must report the same two figures for the shorts folder.
- [ ] **REQ-5 (Series)**: Must report the number of series — each first-level directory of the
      series folder that holds at least one video file —, the number of episodes — video files
      under the series folder — and the total size.
- [ ] **REQ-6 (Albums)**: Must report the number of albums — each second-level directory
      (`<artist>/<album>`) of the music folder, and of the compilations folder inside it, that
      holds at least one audio file at any depth, so a disc subfolder never makes one album count
      twice —, the number of tracks — audio files under the music folder — and the total size.
      This is independent of the configured `music_library_layout`.
- [ ] **REQ-7 (Total)**: Must report a grand total size, the sum of the four categories.
- [ ] **REQ-8 (Units)**: Sizes must be shown in GB (1 GB = 1024³ bytes, two decimals), and the
      query must return bytes so the unit is a presentation choice of `web`.
- [ ] **REQ-9 (What counts)**: Video files are recognised by extension (`.mkv`, `.mp4`, `.avi`,
      `.m4v`, `.mov`, `.ts`, `.m2ts`, `.wmv`, `.iso`); audio files likewise (`.flac`, `.opus`,
      `.ogg`, `.m4a`, `.mp3`, `.wav`, `.aac`). Sidecars, images, `.nfo`, subtitles and scratch
      files (`.part.*`, `.perceptor-probe`) are neither counted nor weighed.
- [ ] **REQ-10 (Degrades per category)**: A folder that does not exist or cannot be read must make
      only its own category read as unavailable, not fail the page or the other categories.
- [ ] **REQ-11 (Loading and failure states)**: The tab must show a loading state while the scan
      runs, and a retryable error state if the whole query fails.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Read-only)**: The scan must write, rename, create or delete nothing anywhere
      (Constitution, Article XII). It must never follow a symbolic link out of the folder it scans,
      and a hardlinked file reachable from two folders under a scanned root is weighed once per
      path, as it appears.
- [ ] **NFR-2 (Does not stall the API)**: A scan of a large library must not block `api` from
      answering other requests while it runs.
- [ ] **NFR-3 (Concurrent visits)**: Two visits arriving while a scan is in flight must not start a
      second scan of the same folders; they share the in-flight result. A scan that has finished is
      never reused (REQ-2).
- [ ] **NFR-4 (No new setting, no schema)**: No Setting, scheduled task, table or environment
      variable is added.
- [ ] **NFR-5 (Language)**: Tab copy is catalog-driven (`en`/`es`), per `018-ui-i18n`; `api` returns
      numbers, never user-facing text.

[NEEDS CLARIFICATION: Should a Plex/Jellyfin extras folder (`Extras`, `Featurettes`, `Trailers`, `Behind The Scenes`, `Sample`) inside a film or series folder be excluded from the film/episode counts and sizes, or is every video file under the folder counted as stated in REQ-3/REQ-5?]

## GraphQL Contract Delta

```graphql
type LibraryUsageCategory {
  available: Boolean!
  fileCount: Int!
  sizeBytes: Float!
}

type LibraryUsageSeries {
  available: Boolean!
  seriesCount: Int!
  episodeCount: Int!
  sizeBytes: Float!
}

type LibraryUsageMusic {
  available: Boolean!
  albumCount: Int!
  trackCount: Int!
  sizeBytes: Float!
}

type LibraryUsage {
  movies: LibraryUsageCategory!
  shorts: LibraryUsageCategory!
  shows: LibraryUsageSeries!
  music: LibraryUsageMusic!
  totalSizeBytes: Float!
  scannedAt: DateTime!
}

type Query {
  libraryUsage: LibraryUsage!
}
```

Admin-only (`AdminGuard`, per method as `environmentInfo` does). `sizeBytes` is `Float!` because a
library exceeds GraphQL's 32-bit `Int`. When `available` is `false` the category's counts and size
are `0`; `web` shows "unavailable", never "0 GB". `totalSizeBytes` sums the available categories
only.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Caller is not an administrator | the same forbidden error every admin-only query raises | the existing admin-only message |
| A category folder is missing or unreadable | **no error** — that category returns `available: false` | "Unavailable" in the card (catalog key `settings.usage.unavailable`) |
| The scan as a whole fails unexpectedly | `error.usage.scan_failed` (`i18nError`) | `No se pudo leer el disco. Probá de nuevo.` |

Consumer obligations: `web` adds `errors.usage.scan_failed` to both catalogs and renders it with a
retry control; it treats `available: false` as a state, not an error. `worker` and `music` have no
obligation.

## Data Model Changes

None.

## Acceptance Criteria

- [ ] **AC-1**: Given an administrator, when they open Settings, then a **Usage** tab is listed;
      a non-administrator does not see it and `libraryUsage` answers the forbidden error.
- [ ] **AC-2**: Given a destinations root with 3 film files, 2 short files, 2 series folders
      holding 10 episode files and 4 album folders (two of them with `Disc 1`/`Disc 2`
      subfolders) holding 40 audio files, when the tab is opened, then it shows 3 films, 2 shorts,
      2 series / 10 episodes and 4 albums / 40 tracks.
- [ ] **AC-3**: Given the same root, when the tab is opened, then each size equals the sum of the
      matching files' sizes (`du --apparent-size -b` over those files) within the GB rounding, and
      the total equals the sum of the four.
- [ ] **AC-4**: Given a film is deleted on the host after the tab was first opened, when the
      administrator reloads the tab or presses refresh, then the film count and size drop at once,
      with no database change.
- [ ] **AC-5**: Given the database holds a film that has no file on disk, when the tab is opened,
      then that film is not counted.
- [ ] **AC-6**: Given `.nfo`, `.srt`, `.jpg` and a `.part.mkv` scratch file beside a film, when the
      tab is opened, then none of them adds to the count or the size.
- [ ] **AC-7**: Given the shorts folder does not exist, when the tab is opened, then the Shorts
      card reads "Unavailable", the other three cards and the total render normally, and no error
      is shown.
- [ ] **AC-8**: Given `api` is stopped, when the tab is opened, then a retryable error state is
      shown and pressing retry succeeds once `api` is back.
- [ ] **AC-9**: Given a symbolic link inside the films folder pointing outside the destinations
      root, when the tab is opened, then nothing behind the link is counted.
- [ ] **AC-10**: Given two simultaneous page loads during a scan, when `api`'s log is read, then
      one scan ran; a load after it finished runs a new one.
- [ ] **AC-11**: Given the device folder holds hardlinks to library tracks, when the tab is opened,
      then the music figures do not change.

## Out of Scope

- **Per-user figures.** The disk has no owner; the numbers are installation-wide.
- **Stored history or graphs.** Nothing is persisted (NFR-4); a trend needs a snapshot store and
  a scheduled task, a separate feature.
- **Free space of the volume and the downloads folder.** Only the library is measured, as asked.
- **Per-title sizes or a "largest titles" list.** Only the category totals.
- **Cleaning anything up.** Read-only; Article XII still bars deletion.
- **Counting by the database or the media server.** The point is that disk is the truth.
