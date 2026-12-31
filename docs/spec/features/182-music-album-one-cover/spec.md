---
title: One cover picture for every track of an album
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-29
last_updated: 2026-12-31
status: Implemented         # Draft | Approved | Implemented | Superseded
services: [api, web, worker]
---

# SPEC: One cover picture for every track of an album (`spec.md`)

## Context & Goal

The tracks of one album must all carry the same embedded cover. Perceptor does not guarantee it and says nothing when it is not so. The
picture is prepared file by file, at the `music_cover_size` and `music_cover_quality` of that moment (`153` REQ-2), so a track filed after
a setting or a cover source changed gets another picture than its siblings. `153`'s library rework can also leave some files of an album
behind: an adopted one (`153` REQ-5), one that could not be written or one that was missing. The failed ones are listed on the album page,
but nothing says that the album now holds two pictures.

That rework can also keep a mix it should end, when an album holds two different artworks. That is a defect of `153`, fixed there (`153` REQ-14),
not here.

It was seen on 2026-12-28 in a player that shows the different covers of a list: the same artwork appeared twice. Two tracks of
_The Very Best of UB40 1980–2000_ embedded a 1020×1020 picture and the other fifteen a 500×500 one. That copy dates from 2026-12-10, the day
`153` was tested on this album (AC-3 to AC-7), and the dev library read on 2026-12-29 has all seventeen at 500×500: the case is a leftover of
those tests, not a fault seen in the library of today. The paths above can still produce it.

This touches the **Transcode** stage's music filing and its `music-retag` job.

## Decisions (2026-12-31)

1. When the settings or the cover source changed, the **new** picture wins: the tracks already filed are retagged to it.
2. The warning is shown **only on the album page**.
3. Albums already mixed are found by a check **an administrator starts with a button**. Nothing reads the library by itself.
4. `api` **stores** which picture each file carries.

## Terms

- **Fingerprint**: the SHA-256 of the bytes of a file's embedded front cover. A file is in one of three states: read with a picture, read
  with no picture, or never read. "No picture" is a value like any other when files are compared. A file never read is not compared.
- **Album picture**: the fingerprint most of the album's filed, non-adopted, read tracks carry. On a tie, the one of the first such track
  by disc and position. When every read track is adopted, the same rule applies to the adopted ones.
- **Mixed album**: an album with at least two different fingerprints among its read tracks, adopted ones included.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (The new picture wins)**: When a track Perceptor files leaves its album with different fingerprints among the filed,
      non-adopted tracks, `api` must mark the album owed a retag, in the name of its earliest owner, served by `154`'s owed-retag sweep
      once the album has no other music work in flight. That retag is `144`'s full album retag, so every such track ends with the picture
      the current settings and cover source give. No user action is needed.
- [ ] **REQ-2 (Only a filing marks)**: Only a filing may cause REQ-1's mark, and at most one retag follows from it. A finished retag, a
      finished library rework and REQ-7's check never mark an album, so a file that cannot be written never causes a repeated retag.
- [ ] **REQ-3 (Fingerprint stored)**: `api` must store the fingerprint of a library music file each time the worker files it, adopts it,
      writes its cover or reads it in REQ-7's check. A track that no longer has a library file has no fingerprint.
- [ ] **REQ-4 (Warn on the album page)**: The page of a mixed album must say so and list the tracks whose fingerprint is not the album
      picture. It must not warn while a retag of that album is owed, queued or running.
- [ ] **REQ-5 (Put right)**: From that warning, an owner must be able to give every filed, non-adopted track the same picture. The action is
      the existing `retagMusicAlbum`, with its refusals. It is offered only when filed, non-adopted tracks differ among
      themselves. When only adopted files differ, REQ-6's text takes its place.
- [ ] **REQ-6 (Adopted files)**: An adopted file is never written (Constitution, Article XII). When one is among the listed tracks, the
      warning must say that Perceptor will not change it.
- [ ] **REQ-7 (Library check)**: An administrator must be able to start, from Settings → Música, a check that reads the fingerprint of every
      track with a library file, adopted ones included and already read ones too. It writes to no file. Settings → Música shows whether it
      is queued, running (files read out of total) or finished, with the files missing and failed. It does not show how many albums are
      mixed (decision 2).
- [ ] **REQ-8 (One check at a time)**: Starting a check must be refused while another is queued or running.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Article XII)**: Before implementation, Article XII's fourth exception must gain a tenth case: the album retag `api` starts by
      itself once a filing left the album's filed tracks with different pictures (REQ-1). Its Check must name the new mark. REQ-5 uses
      a case already listed, and REQ-7 writes nothing.
- [ ] **NFR-2 (Existing files)**: The migration reads no file. Every existing track starts as never read, so an album filed before this
      feature neither warns nor is retagged by REQ-1 on account of those tracks until they are read.
- [ ] **NFR-3 (Read failure)**: Failing to read a picture never fails a filing or a retag. The report says "not read"; `api` then clears the
      stored fingerprint if the file was written, and logs it.
- [ ] **NFR-4 (Check on the queue)**: The check runs on the worker's `music-convert` queue, one item per file, below any conversion, filing
      or retag waiting there. It blocks no acquisition, edition switch or retag.
- [ ] **NFR-5 (Check recovery)**: An item orphaned by a worker crash is requeued once and then counted as failed. A check never stays
      `RUNNING` forever, and an `api` restart derives its state from stored rows. A track removed or cleaned meanwhile counts as missing.
- [ ] **NFR-6 (External changes)**: A file changed by another program keeps its stored fingerprint until it is written or checked again.
- [ ] **NFR-7 (Tests where failure is silent)**: Unit tests must cover the album picture's choice (majority, tie, no picture, never read,
      adopted), REQ-2's no-repeat rule, and the same fingerprint for one picture in all four containers (MP3, Ogg/Opus, FLAC, M4A)
      (Article IX).

## GraphQL Contract Delta

```graphql
"""Since 182. Sent by the worker after it read a file's embedded front cover."""
input MusicFileCoverInput {
  """Lower-case hex SHA-256 of the picture's bytes; null when the file has no picture."""
  sha256: String
}

type MusicAlbumCoverMismatchTrack {
  trackId: Int!
  discNumber: Int!
  position: Int!
  """The effective title (169)."""
  title: String!
  """True when Perceptor adopted the file and will never write it (REQ-6)."""
  adopted: Boolean!
}

type MusicAlbumCoverMismatch {
  """Tracks whose picture is not the album picture, by disc and position. Never empty."""
  tracks: [MusicAlbumCoverMismatchTrack!]!
  """True when filed, non-adopted tracks differ among themselves, so a retag can help (REQ-5)."""
  fixable: Boolean!
}

type MusicAlbum {
  # …existing fields unchanged…
  """Null when the album is not mixed, or while a retag is owed, queued or running (REQ-4)."""
  coverMismatch: MusicAlbumCoverMismatch
}

enum MusicCoverCheckStatus { QUEUED RUNNING COMPLETED }

type MusicCoverCheck {
  id: Int!
  status: MusicCoverCheckStatus!
  total: Int!
  """Items with an outcome: read, missing and failed."""
  processed: Int!
  missing: Int!
  failed: Int!
  startedAt: DateTime!
  finishedAt: DateTime
}

enum MusicCoverCheckOutcome { READ MISSING FAILED }

"""Worker only (service token)."""
type MusicCoverCheckItemDetails {
  id: Int!
  outputRoot: String!
  relativePath: String!
}

type Query {
  """Administrator only. The latest check, null when none ever ran."""
  musicCoverCheck: MusicCoverCheck
  """Worker only (service token). Claims the item, like musicRetagItem."""
  musicCoverCheckItem(id: Int!): MusicCoverCheckItemDetails!
}

type Mutation {
  """Administrator only."""
  startMusicCoverCheck: MusicCoverCheck!
  """Worker only (service token). `cover` is non-null only when `outcome` is READ."""
  musicCoverCheckItemFinished(
    id: Int!
    outcome: MusicCoverCheckOutcome!
    cover: MusicFileCoverInput
  ): Boolean!

  # New optional argument on two existing worker-only mutations. Null reads as "not read".
  musicTrackFiled(…, cover: MusicFileCoverInput): Boolean!
  musicRetagItemFinished(…, cover: MusicFileCoverInput): Boolean!
}
```

`startMusicCoverCheck` with no library music file creates a check that is already `COMPLETED`, with `total: 0`. It is not an error.
`musicCoverCheckItemFinished` is idempotent: a second report of the same item returns `true` and changes nothing.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `startMusicCoverCheck` while one is queued or running | `ConflictException`, `error.music.cover_check_running` (new) | `Ya se están revisando las portadas de la biblioteca.` |
| `startMusicCoverCheck` while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| `startMusicCoverCheck` or `musicCoverCheck` by a non-administrator | `AdminGuard`'s existing refusal | `web` never offers it |
| `musicCoverCheckItem` or `musicCoverCheckItemFinished` for an item or track that no longer exists, or a claim of a finished item | the refusal `musicRetagItem` gives today | none: the worker abandons the item silently |
| The three service-only operations without the service token | the existing service guard's refusal | none |
| REQ-5's action refused | `retagMusicAlbum`'s existing errors | their existing messages |

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrack` | add `coverSha256` String (Char 64): the fingerprint; null with a non-null `coverReadAt` means "no picture" | nullable | No (NFR-2) |
| `MusicTrack` | add `coverReadAt` DateTime: when it was last read; null means never read | nullable | No (NFR-2) |
| `MusicCoverCheck` (new) | `status`, `total`, `requestedById`, `startedAt`, `finishedAt` | — | No |
| `MusicCoverCheckItem` (new) | `checkId` (cascade), `trackId` Int with no foreign key, so a removed track still counts as missing, `outcome` nullable, `startedAt` nullable, `orphanCount` default 0 | — | No |

REQ-1's mark is the existing `MusicAlbum.retagOwedAt` / `retagOwedById`.

## Acceptance Criteria

- [ ] **AC-1**: Given an album whose filed tracks were all filed after this feature, when `music_cover_size` is changed and one more track is
      filed, then within two minutes of the album being idle a retag runs by itself, and the pictures extracted from all its files have one
      `sha256sum`, at the new size.
- [ ] **AC-2** (failure): Given an album as in AC-1 with one file made unwritable for the worker, when AC-1's steps run, then the page warns
      and names that track, and ten minutes later no further retag was created. Once it is writable, the warning's action leaves one picture
      and no warning.
- [ ] **AC-3**: Given an album whose adopted track carries another picture, when the check has finished, then the warning names it and says
      Perceptor will not change it, offers no action if the other tracks agree, and the file's `sha256sum` never changes.
- [ ] **AC-4**: Given an album filed before this feature and mixed by hand, when its page is opened, then there is no warning. When an
      administrator runs the check, then the warning appears, and the `sha256sum` and modification time of every library file are unchanged.
- [ ] **AC-5** (failure): Given a check running, when an administrator starts another, then it is refused with `Ya se están revisando las
      portadas de la biblioteca.` and the first one goes on.
- [ ] **AC-6** (failure): Given a check running, when the `worker` container is killed and started again, then the check reaches `COMPLETED`.
- [ ] **AC-7**: Given an album with one track without a picture and the rest with the same one, when the check has finished, then the warning
      names only that track.

**Verification status (2026-12-31)**: implemented, none of AC-1 to AC-7 observed. The user chose to close without the live pass.
Unit tests cover the album picture's choice, the stored-fingerprint rules, the no-repeat rule, one hash across the four containers, the
check job and the priority. Neither web piece was seen in a browser.

## Out of Scope

- **Pictures that look alike across albums.** Two albums may share an artwork; this is about one album.
- **Copies outside the library that are not brought up to date**, such as a player's own copy of a folder. Delivery to devices is `156`.
- **A count or list of mixed albums in Settings.** Decided 2026-12-31: the warning lives on the album page only.
- **A check that runs by itself**, at boot or on a schedule. Decided 2026-12-31: an administrator starts it.
- **Repairing every mixed album at once.** `153`'s library rework already covers the whole library.
- **`153`'s rework leaving two artworks in one album.** Decided 2026-12-31: fixed in `153` (REQ-14, v0.2.0), and independent of this spec.
