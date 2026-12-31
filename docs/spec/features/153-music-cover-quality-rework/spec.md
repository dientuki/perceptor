---
title: Music Cover Quality and Library Cover Rework
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-09
last_updated: 2026-12-31
status: Implemented              # Draft | Approved | Implemented | Superseded
services: [api, web, worker]
---

# SPEC: Music Cover Quality and Library Cover Rework (`spec.md`)

## Context & Goal

Spec `138` made the side of the embedded music cover a setting (`music_cover_size`, Settings →
Música) but not its JPEG quality. The worker's `services/worker/src/music/cover.ts` re-encodes a
cover with a fixed `-q:v 3` (about quality 90), and only when it has to crop or shrink it: a square
JPEG whose side already fits is embedded byte for byte as it was downloaded. So an Apple Music
cover of 1024 px at quality 90 lands in every track of the album unchanged. Measured on 2026-12-09
on *The Very Best of UB40 1980–2000*: 405 KB of cover per track, about 8 MB of a 20-track album
whose audio is 77 MB. Re-encoding the same picture at quality 75 keeps an SSIM of 0.978 at 1024 px
and saves 25–30 %; there is no way to ask for it.

The second gap is the library already filed. A changed size or quality only reaches tracks filed
afterwards. `144`'s album retag does re-embed the cover at the current size, but it is one album
at a time, from the album page, by an owner, and it rewrites every tag from the current data, not
just the picture. An administrator who lowers the cover size or quality has no way to apply it to
the hundreds of albums already in the library.

This feature adds an installation-wide `music_cover_quality` setting beside `music_cover_size`,
applied to every cover Perceptor embeds (filing, `144`'s retag and the new rework), and makes every
embedded cover go through that re-encode, a fitting JPEG included. It also adds a Settings → Música
button, administrator only, that rewrites **only the embedded cover** of every music file
Perceptor filed, in place, at the current size and quality, through `144`'s retag machinery in a
cover-only mode. Adopted files are never touched. This needs Article XII exception 4 to be widened.
It touches the **Transcode** stage's music filing (cover preparation) and its `music-retag` job,
and **Notify media server** (one notify per album that changed).

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Quality setting)**: An installation-wide `music_cover_quality` setting must exist,
      an integer from 1 to 100 on the usual JPEG quality scale, default **75**, editable by an
      administrator in Settings → Música beside the cover size. Decided 2026-12-09: the default
      changes what is filed from the upgrade on, on purpose.
- [ ] **REQ-2 (Quality applies to every embed)**: Every cover Perceptor embeds in a music file —
      filing (`128`), album retag (`144`) and the cover rework (REQ-5) — must be a JPEG written at
      `music_cover_quality`, at the side `138` already decides (square, centre-cropped, never
      enlarged past the source's shorter side).
- [ ] **REQ-3 (No pass-through)**: A source cover that is already a square JPEG fitting the side
      must be re-encoded at `music_cover_quality` like any other, instead of being embedded as it
      was downloaded. Decided 2026-12-09: the setting always holds, at the cost of one generation
      of JPEG loss.
- [ ] **REQ-4 (Quality is measurable)**: A cover written at quality N must read as quality N ± 2
      by ImageMagick's estimate (`identify -format %Q`), so the setting means what the administrator
      expects from any other JPEG tool.
- [ ] **REQ-5 (Library cover rework)**: An administrator must be able to start, from Settings →
      Música, a rework of the covers of the whole music library. It covers every album that has at
      least one track with a library file filed by Perceptor (`144` REQ-8), and for each such track
      rewrites only its embedded cover. Adopted tracks are skipped and counted, as in `144`.
- [ ] **REQ-6 (Cover only)**: A reworked file must keep every tag it had, `PERCEPTOR_*` included,
      with the same values; only the embedded front cover changes. A file with no embedded cover
      before the rework gets one if a picture source exists (REQ-7).
- [ ] **REQ-7 (Picture source)**: For each album the picture is taken, in order, from: the
      picture already embedded in the album's first reworkable file, when its shorter side is at
      least `music_cover_size`; else the cover `138`/`144` would stage for the album (Cover Art
      Archive, Apple or Spotify, reusing a staged one when it is large enough); else the embedded
      picture whatever its size. With none of the three, the file is left untouched and counted as
      having no cover.
- [ ] **REQ-8 (Per album, visible on the album page)**: The rework is one `144` cover-only retag
      per album, all created when it starts (NFR-3). While an album's cover-only retag is queued or running, the album page
      shows it the way it shows `144`'s retag, marked as a cover update, and `144` REQ-12's refusals
      (another retag, acquisitions, edition switch) apply unchanged.
- [ ] **REQ-9 (Busy albums are skipped, not waited for)**: An album with a track download,
      conversion or filing in flight, or with a retag already queued or running, at the moment the
      rework starts is skipped and counted as busy; the rework never waits for it and never comes
      back to it.
- [ ] **REQ-10 (Progress and outcome)**: Settings → Música must show the latest rework: queued,
      running with albums processed out of total, or finished, with the counts of albums skipped as
      busy and of files reworked, skipped as adopted, missing on disk, without a cover and failed.
      Per-file failures are listed on each album's page through `144`'s outcome list, not in
      Settings.
- [ ] **REQ-11 (One at a time)**: Starting a rework must be refused while another one is queued or
      running.
- [ ] **REQ-12 (Notify the media server)**: Each album with at least one file reworked notifies the
      configured media server once with its library folder, as `144` REQ-11 does. An album with no
      file changed notifies nothing.
- [ ] **REQ-13 (Removal and disable win)**: Removing an album while the rework runs abandons that
      album's items as `144` REQ-13 does. Turning `music_enabled` off does not stop a running
      rework; it only refuses starting a new one.
- [ ] **REQ-14 (One picture per album, 0.2.0)**: The rework must leave every file it rewrites in one
      album with the same embedded picture, byte for byte. The source is chosen once per album, and
      wherever REQ-7 (and `174` REQ-7) says the picture of the album's first reworkable file, it now
      means **the album's largest embedded picture**: the one with the longest shorter side among
      the files Perceptor filed, the first by disc and position on a tie. The first file rewritten in
      the run embeds that choice; each later one takes that file's new picture as it is, with no
      second re-encode. Decided 2026-12-31: a small picture in the first track must not replace a
      larger one held by another.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Article XII amendment)**: Before any implementation, `docs/constitution.md` Article
      XII exception 4 must be widened: besides the album retag an owner asks for, a music file
      Perceptor filed may have **only its embedded cover** rewritten in place through the library
      cover rework an administrator starts from Settings → Música. Same guarantees as exception 4
      (audio never touched, nothing copied, renamed or deleted, adopted files never touched, not
      atomic). The amendment must name the one `api` operation that creates rework work
      (`startMusicCoverRework`, behind `AdminGuard`) and keep `music-retag.job.ts` the only
      in-place writer.
- [ ] **NFR-2 (Same pre- and post-check)**: Every reworked file goes through `144` NFR-2's checks
      (regular, readable, writable, probes as audio, audio packets equal before and after), with
      the same failure keys and the same "never fixed by a further write" rule.
- [ ] **NFR-3 (Queue and pacing)**: Rework items run on the worker's `music-convert` queue
      (concurrency 1), as `144` NFR-3, so they never compete with an encode or a filing. Starting
      the rework enqueues every item of every reworkable album at once, with no priority and no
      pacing: a conversion or filing enqueued afterwards waits behind the whole rework. Decided
      2026-12-10: the rework is rare and started on purpose, so a new download waiting is
      acceptable. Because every album's cover-only retag is queued from the start, `144` REQ-12
      refuses acquisitions and edition switches on every reworked album until its own items finish
      (REQ-8); an album not yet filed, such as one being downloaded, is not part of the rework and
      is never refused.
- [ ] **NFR-4 (Conserve external calls)**: REQ-7's order exists so that a library whose embedded
      covers are already large enough triggers no Cover Art Archive or Apple request at all. Any
      staging that does happen reuses `138`'s on-disk tiers and is at most one fetch chain per
      album.
- [ ] **NFR-5 (Crash recovery)**: An item orphaned by a worker crash follows `144` NFR-4 (requeued
      once, then `error.music.retag_interrupted`). The rework itself never stays `RUNNING` forever:
      it reads `COMPLETED` once every album's cover-only retag has finished, and an `api` restart
      re-derives that from the retag rows rather than from anything held in memory.
- [ ] **NFR-6 (Bad setting value)**: The worker treats a missing or out-of-range quality as 75 and
      logs, as `138` NFR-3 does for the size.
- [ ] **NFR-7 (Tests where failure is silent)**: Unit tests must cover REQ-3 (a fitting JPEG is
      re-encoded), REQ-4 (quality within ± 2 at 50, 75 and 95), REQ-6 in all four containers (MP3,
      Ogg/Opus, FLAC, M4A: every tag byte-equal except the picture), REQ-7's source order, the
      no-cover outcome leaving the file's hash unchanged, and that a rework item is never created
      for an adopted track (Article IX).

## GraphQL Contract Delta

`music_cover_quality` travels through the existing generic `settings` / `updateSettings`
operations (`int`, 1–100, default `75`), like `138`'s two settings, with no SDL there. Everything
else:

```graphql
enum MusicRetagOutcome { RETAGGED MISSING FAILED NO_COVER }   # NO_COVER is new

enum MusicCoverReworkStatus { QUEUED RUNNING COMPLETED }

type MusicCoverRework {
  id: Int!
  status: MusicCoverReworkStatus!
  albumsTotal: Int!
  albumsProcessed: Int!
  albumsSkippedBusy: Int!
  reworked: Int!
  skippedAdopted: Int!
  missing: Int!
  noCover: Int!
  failed: Int!
  startedAt: DateTime!
  finishedAt: DateTime
}

type MusicAlbumRetag {
  # …existing fields unchanged…
  """True for a cover-only retag created by the library cover rework (REQ-8)."""
  coverOnly: Boolean!
  """Files left untouched because no picture source existed (REQ-7)."""
  noCover: Int!
}

type MusicFileDetails {
  # …existing fields unchanged…
  """JPEG quality, 1–100, of the cover to embed (music_cover_quality at resolution time)."""
  coverQuality: Int!
}

type MusicRetagItemDetails {
  # …existing fields unchanged…
  coverQuality: Int!
  """True: write only the cover; `tags` is ignored and every existing tag is kept (REQ-6).
  For a cover-only item `coverPath` is always null; the worker asks for one with
  `stageMusicRetagCover` only when it needs it (REQ-7)."""
  coverOnly: Boolean!
}

type Query {
  """Administrator only. The latest rework, null when none ever ran."""
  musicCoverRework: MusicCoverRework
}

type Mutation {
  """Administrator only."""
  startMusicCoverRework: MusicCoverRework!

  """Worker only (service token). Stages the album's catalog cover for a claimed cover-only
  item and returns its path, or null when the album has no catalog cover or it cannot be
  fetched."""
  stageMusicRetagCover(id: Int!): String
}
```

Cross-service rules not in the SDL:

- `startMusicCoverRework` and `musicCoverRework` are behind `AdminGuard` and call
  `assertMusicEnabled` (the query does not: an administrator can read the last outcome with music
  off).
- `startMusicCoverRework` with no reworkable album finishes immediately as `COMPLETED` with every
  count 0.
- REQ-7's order is applied by the worker, the only side that can read the embedded picture: in a
  cover-only item it uses the embedded picture when its shorter side is at least `coverSize`, else
  the path `stageMusicRetagCover` returns, else the embedded picture at any size, else reports
  `NO_COVER`. It calls `stageMusicRetagCover` only when the embedded picture is missing or too
  small. Decided 2026-12-10: on demand, never up front, so an already-large library makes no
  external request (NFR-4).
- `stageMusicRetagCover` reuses a cover already staged for the album (`138`'s tiers) when it is
  large enough, so the album's other items cost no further fetch; a fetch that fails returns
  null, never an error, and the worker goes on with REQ-7's next source. It is behind the
  service-token guard, like `musicRetagItem`.
- With `coverOnly: true` the worker writes no tag but the front cover and keeps every other tag
  byte for byte; `NO_COVER` writes nothing and requires no `reasonKey`.
- `stageMusicRetagCover` on an item that no longer exists answers `error.music.download_gone`,
  which the worker takes as "abandon", as it does for the other retag reports.
- `musicRetagItemFinished` accepts `NO_COVER` with the same idempotency as the other outcomes.
- The worker treats a missing or out-of-range `coverQuality` as 75 and logs (NFR-6).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_cover_quality` is not an integer | `BadRequestException`, `error.setting.expected_int` `{ key }` (existing) | `El valor de {key} tiene que ser un número entero` |
| `music_cover_quality` outside 1–100 | `BadRequestException`, `error.setting.out_of_range` `{ key, min, max }` (existing) | `El valor de {key} tiene que estar entre {min} y {max}` |
| `startMusicCoverRework` or `musicCoverRework` by a non-administrator | `ForbiddenException` (existing `AdminGuard` refusal) | existing copy |
| `startMusicCoverRework` while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| `startMusicCoverRework` while a rework is queued or running | `ConflictException`, new `error.music.cover_rework_running` | `Ya se están rehaciendo las portadas de la biblioteca.` |
| An acquisition, edition switch or `retagMusicAlbum` on an album whose cover-only retag is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` |
| Item outcome `NO_COVER` | no `reasonKey`; counted in `noCover` | `Sin portada disponible; el archivo no se tocó.` (outcome label) |
| `stageMusicRetagCover` on a deleted item | `error.music.download_gone` (existing) | none: the worker abandons the item silently |

What each consumer does with them:

- `web`: Settings → Música gains the quality input (setting errors inline, as for `138`) and a
  "Rehacer portadas de la biblioteca" button behind a confirmation stating that it rewrites the
  cover of every file Perceptor filed and skips adopted files. `cover_rework_running` shows as a notice beside the button, which stays disabled
  while the latest rework is `QUEUED`/`RUNNING`; while it is `QUEUED`/`RUNNING` the status block
  refreshes every 4 s, as `144`'s album retag status does, and stops once it is `COMPLETED`
  (decided 2026-12-10).
  The album page labels a `coverOnly` retag "Actualizando portada" and shows `noCover` in its
  outcome.
- `worker`: hand copies of `MusicFileDetails` and `MusicRetagItemDetails` gain the new fields;
  `NO_COVER` is a new outcome it may report; it calls `stageMusicRetagCover` only for a
  cover-only item whose embedded picture is missing or too small; `download_gone` keeps abandoning silently.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `Setting` (row) | `music_cover_quality` seeded | default `75` | Seeded by the production seed on upgrade |
| `MusicCoverRework` (new) | `id`, `status`, album and file counters, `requestedById`, `startedAt`, `finishedAt` | `finishedAt` nullable | No |
| `MusicAlbumRetag` | `coverOnly Boolean`, `noCover Int`, `coverReworkId Int?` (FK, set null on delete) | `false` / `0` / null | No: existing rows are full retags |
| `MusicRetagOutcome` (enum) | add `NO_COVER` | — | No |

## Acceptance Criteria

- [x] **AC-1**: Given `music_cover_quality` = 75 and `music_cover_size` = 1200, when an Apple album
      whose source cover is a 1024 px quality-90 JPEG is filed, then each track's embedded picture
      is 1024×1024 and `identify -format %Q` on it prints a value from 73 to 77.
      *Observed 2026-12-10 on the dev stack: all 17 filed tracks of _The Very Best of UB40 1980–2000_ embed a 1020×1020 picture of quality 75 with size 1200. The source was a Cover Art Archive JPEG of that side, not an Apple one of 1024 px.*
- [x] **AC-2**: Given a fresh upgrade, Settings → Música shows "Calidad de la portada" = 75; setting
      it to 101 or `abc` is refused inline and the stored value stays 75.
      *Observed 2026-12-10 on the dev stack: the field reads 75; 101 is refused inline by the number input and the stored value stays 75. `abc` cannot be typed into that input; the server-side refusal of both is covered by `settings.service.spec.ts`.*
- [x] **AC-3**: Given the UB40 album filed with 405 KB covers and the settings at 500 px / 75, when
      an administrator presses "Rehacer portadas de la biblioteca", then Settings → Música shows the
      rework running and then finished; each of the 20 files embeds a 500×500 picture of quality
      73–77; every tag but the picture is identical to before (`ffprobe -show_entries
      format_tags:stream_tags` diff empty); the audio decodes to the same `ffmpeg -f md5` as before;
      and the album folder shrinks by about 6 MB.
      *Observed 2026-12-10 on the dev stack: 15 files went to 500×500, quality 75, with an empty tag diff and identical audio MD5; the folder shrank by 4.2 MB. 17 tracks were filed rather than 20 (3 had no YouTube match) and the old covers were 295 KB, not 405 KB.*
- [x] **AC-4**: Given the rework of AC-3 with outbound network blocked from `api`, then it still
      reworks every file (the embedded 1024 px picture is large enough) and no Cover Art Archive or
      Apple request is logged.
      *Observed 2026-12-10 on the dev stack: with `coverartarchive.org` blocked inside `api`, every file with a large enough embedded picture was reworked and the only fetch attempt logged was for the file whose picture had been removed.*
- [x] **AC-5**: Given an album with one adopted track and two filed ones, when the rework runs, then
      the adopted file's `sha256sum` is unchanged and the outcome counts it as skipped as adopted.
      *Observed 2026-12-10 on the dev stack: the track marked adopted kept its bytes and was counted as skipped.*
- [x] **AC-6** (failure): Given a filed file with no embedded picture, an album with no catalog
      cover and network blocked, when the rework reaches it, then the file's `sha256sum` is
      unchanged and the album's outcome shows it under "sin portada".
      *Observed 2026-12-10 on the dev stack: a file with its picture removed, with the cover source blocked, kept its `sha256sum` and was counted as without a cover.*
- [x] **AC-7** (failure): Given a filed file made read-only (`chmod 444`), when the rework reaches
      it, then the album page lists it as failed with "No se pudo escribir el archivo." and its
      `sha256sum` is unchanged; the rest of the library is reworked.
      *Observed 2026-12-10 on the dev stack: the `chmod 444` file is listed as "The file could not be written.", its `sha256sum` unchanged; the rest were reworked.*
- [x] **AC-8** (failure): Given an album with a track `DOWNLOADING` when the rework starts, then
      it is counted as busy and none of its files change; while another album's cover-only retag
      is queued or running, a torrent add for that album is refused with "Ya se están actualizando las
      etiquetas de este álbum.".
      *Observed 2026-12-10 on the dev stack: with a track set to `DOWNLOADING` in the database, the album was counted as busy and no file changed; while another run was queued, a magnet add answered "The tags of this album are already being updated.".*
- [x] **AC-9** (failure): Pressing the button again while a rework runs is refused with "Ya se están
      rehaciendo las portadas de la biblioteca."; a non-administrator calling
      `startMusicCoverRework` is refused and nothing is created.
      *Observed 2026-12-10 on the dev stack: a second press was refused with "The library covers are already being redone.". A call with the service token, a non-administrator principal, was refused and created nothing; a signed-in non-admin user is covered by the resolver test only.*
- [x] **AC-10** (failure): Given the worker killed mid-item and `api` restarted mid-rework, then the
      item is retried once and the rework finishes; it never stays `RUNNING`.
      *Observed 2026-12-10 on the dev stack: the worker was killed mid-item and `api` restarted; the item ran once more (`orphanCount` 1) and the rework read `COMPLETED`.*
- [ ] **AC-13**: Given the rework of AC-3 running and a new album downloaded meanwhile, then the
      new album's tracks read `ENCODING` until the rework's queued items are done, and are then
      converted and filed normally; nothing is refused for that album.
      *Not verified 2026-12-10: the manual pass downloaded a single album, as asked, so no second download ran during a rework.*
- [x] **AC-11**: Each album with a reworked file notifies the media server once with its folder; an
      album skipped as busy or with nothing changed sends none.
      *Observed 2026-12-10 on the dev stack: one notify per run that changed a file, none for the run that skipped the busy album.*
- [x] **AC-12**: `grep` over `services/*/src` shows `startMusicCoverRework` the only new operation
      creating retag items, behind `AdminGuard`, and `music-retag.job.ts` still the only in-place
      writer of a library music file (NFR-1's Article XII check).
      *Checked 2026-12-10 by `grep`: retag items are created only by the owner's retag and `startMusicCoverRework`; `music-retag.job.ts` is the only in-place writer.*
- [ ] **AC-14** (0.2.0): Given an album whose files embed two different artworks, both at least
      `music_cover_size`, when the rework finishes, then the pictures extracted from all its
      non-adopted files have one `sha256sum`.
      *Not verified 2026-12-31: no manual pass, the user declined a rework that rewrites every cover of the dev library. Covered by unit tests, and byte equality in the four containers by `cover.spec.ts`.*
- [ ] **AC-15** (0.2.0): Given `music_cover_size` = 1000, no catalog cover reachable, and an album whose
      first track embeds a 300 px picture and another track a 1000 px one, when the rework finishes,
      then every non-adopted file embeds the 1000 px artwork.
      *Not verified 2026-12-31: no manual pass, for the same reason as AC-14. Covered by unit tests only.*

## Out of Scope

- **Cover-only retag of a single album from its page.** `144`'s album retag already re-embeds the
  cover (with this spec, at the new quality) alongside the tags; a second album button adds nothing.
- **A full library retag (all tags).** Decided 2026-12-09: the library button rewrites only the
  cover. Rewriting every tag library-wide remains its own spec.
- **Formats other than JPEG** (PNG, WebP covers). Players' support for WebP in ID3/MP4 is uneven;
  JPEG stays the only embedded format.
- **Cancelling a running rework.** It is per-album and resumable; an administrator can wait for it.
  A cancel button would need its own state and is not worth it at this library size.
- **Cover files beside the tracks** (`cover.jpg`, `folder.jpg`). Perceptor never writes them; the
  media server reads the embedded picture.
- **Adopted files.** Never touched, as in `128` and `144`.
- **Video posters or any non-music artwork.**

## Amendments

### 0.2.0 (2026-12-31, one picture per album)

Found while writing `182-music-album-one-cover`, by reading the code; not seen in a library.

**Why.** REQ-7 takes the picture from the album's first reworkable file, but `chooseCover`
(`services/worker/src/jobs/music-retag.job.ts`) reads the embedded picture of the file it is
rewriting. Two files of one album holding different artworks, both at least `music_cover_size`,
each keep their own, so the album is still mixed after the rework.

**What changes.** REQ-14, AC-14, AC-15 and two fields on an existing worker-only type. `api` and
`worker`; `web`, the schema and Article XII are unchanged (the rework still writes only the cover of
files Perceptor filed). 0.2.0 was implemented on 2026-12-31; AC-14 and AC-15 were not verified live.

```graphql
type MusicRetagItemDetails {
  # …existing fields unchanged…
  """
  Cover-only items: path, relative to outputRoot, of a file of the album this same run already
  rewrote. Its embedded picture is written as it is (REQ-14). Null for the first file of the run
  and for any item that is not cover-only.
  """
  coverCopyFrom: String
  """
  Cover-only items: paths, relative to outputRoot, of every file of the album Perceptor filed, this
  one included, by disc and position. The worker takes the largest embedded picture among them when
  it has nothing to copy (REQ-14). Empty for an item that is not cover-only.
  """
  coverCandidates: [String!]!
}
```

It adds no error. The worker decides in this order:

1. `coverCopyFrom`'s picture, as it is. When its value is unrecognised or its picture cannot be read,
   the worker logs it and goes on.
2. The largest picture among `coverCandidates`, when its shorter side is at least `coverSize`.
3. The path `stageMusicRetagCover` returns, called only now (NFR-4).
4. The largest picture among `coverCandidates`, at any size.
5. `NO_COVER`.

A candidate that is missing or cannot be read is logged and skipped. When `coverCandidates` is
missing or unrecognised, the worker logs it and uses the item's own file alone. Unit tests must cover
two files with different source pictures ending with equal bytes, and a small first picture losing to
a larger one (Article IX).
