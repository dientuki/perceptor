---
title: Music Cover Size and Genre Count Settings
spec_version: 0.1.2
author: Juan "Dientuki" Farias
created_at: 2026-12-05
last_updated: 2026-12-05
status: Implemented
services: [api, web, worker]
---

# SPEC: Music Cover Size and Genre Count Settings (`spec.md`)

## Context & Goal

Spec `128` made the filing of a music track rewrite all of its tags and embed the album's cover.
Two of the choices it made are constants today. The cover is fetched from the Cover Art Archive
at its `front-500` thumbnail (`services/api/src/music-acquisition/music-cover.service.ts`) and the
worker shrinks it, keeping its aspect ratio, so its longest side is at most 500 px
(`MAX_SIDE` in `services/worker/src/music/cover.ts`). The genres are the album's MusicBrainz genres,
or the artist's when the album has none, sorted by votes and cut at three (`MAX_GENRES` in
`services/api/src/music-acquisition/music-filing.service.ts`). An administrator whose player or
media server prefers a larger cover, a single genre per file, or a longer genre list has no way to
say so.

This feature turns both into installation-wide settings under Settings → Música. The cover becomes
a single side length N: every embedded cover is square (1:1), centre-cropped when the source is not
square, and never enlarged beyond what the source offers. The genre count becomes a choice between
one genre and several, and when several, a maximum. Defaults reproduce today's output (500 px,
several, at most three) so an existing installation sees no change until an administrator edits
them, with one exception: a non-square source cover, which today is embedded with its own aspect
ratio, is now centre-cropped to square.

This touches the **Transcode** stage's music filing (`128`'s `music-file` job, worker) and the
**Register / Download** side only through the cover staging in `api`. Nothing is retroactive: a
track already in the library keeps the cover and genres it was filed with (constitution
Article XII), and an adopted file is never touched, as before.

## Requirements

### Functional Requirements

- [x] **REQ-1 (Cover size setting)**: Must add an installation-wide setting `music_cover_size`, an
      integer number of pixels between 100 and 3000 inclusive, default 500, editable by an
      administrator in Settings → Música.
- [x] **REQ-2 (Square cover)**: Every cover embedded by a filing from this feature on must be
      square. A non-square source is scaled to cover the square and the overflow is cropped equally
      from both sides of its longer dimension (centre crop). No bands are added and the image is
      never stretched.
- [x] **REQ-3 (Never enlarge)**: The embedded cover's side must be `min(N, shorter side of the
      source)`, N being `music_cover_size` at the time the track is filed. A source smaller than N
      is embedded at its own shorter side, square, never upscaled.
- [x] **REQ-4 (Source large enough)**: The cover `api` stages must be large enough for N when the
      Cover Art Archive has one: the smallest of its `250`, `500` and `1200` thumbnails whose side is
      at least N, or the original image when N is above 1200. When that image cannot be fetched
      (missing, too large, not an image, timeout) the next smaller thumbnail is tried, then the
      release group in the same order, as `128` already falls back from release to release group;
      only when every candidate fails is the track filed without a cover. Since 0.1.2, when every
      candidate fails and a smaller cover of the album is still staged, that one is used instead.
- [x] **REQ-5 (Staged cover follows the setting)**: A cover staged for an album before
      `music_cover_size` was raised must not be reused when it is smaller than the new N would need;
      it is fetched again under REQ-4. A staged cover at least as large is reused. Since 0.1.1, a
      staged cover is also reused when every larger tier REQ-4 would try for the new N already failed
      for that album while it was staged (see § Amendments).
- [x] **REQ-6 (Genre count setting)**: Must add an installation-wide setting
      `music_genres_max`, an integer between 1 and 10 inclusive, default 3. The value 1 means
      "one genre"; any value from 2 to 10 means "several, at most this many".
- [x] **REQ-7 (Genre UI)**: Settings → Música must present REQ-6 as a radio with two choices —
      "Un género" and "Varios géneros" — and, only while "Varios géneros" is selected, a number
      input for the maximum, limited to 2–10. Choosing "Un género" saves 1; choosing "Varios
      géneros" saves the number in the input, which starts at 3 when the stored value is 1.
- [x] **REQ-8 (Genres written)**: A filed track's genre list must be the same ordering `128` uses
      today (votes descending, then name), cut at `music_genres_max` as read at the time the track
      is filed. The album's genres are used when it has any, else the artist's, unchanged.
- [x] **REQ-9 (MP3 keeps one genre)**: An MP3 file must keep receiving only the first genre of the
      list, whatever `music_genres_max` is; FLAC, Opus/Ogg and M4A receive the whole list, as they
      do today. The Settings → Música genre control must say so in its help text.
- [x] **REQ-10 (Read once per track)**: Both settings must be read when the track's filing details
      are resolved. Changing either while an album is filing affects only the tracks filed after
      the change; no filed track is re-tagged.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Defaults preserve today)**: The production seed must create both settings with
      their defaults on an installation that lacks them, without touching an existing value. With
      the defaults, a square source cover and a genre list produce the same output as before this
      feature.
- [x] **NFR-2 (Range is enforced by api)**: `api` must refuse an out-of-range or non-integer value
      for either setting and write nothing from that `updateSettings` call; `web`'s input limits are
      a convenience, not the guard.
- [x] **NFR-3 (Worker trusts nothing)**: The worker must treat a missing, non-integer or
      out-of-range `coverSize` as 500 and log it, never fail the filing — the same posture as
      `contentKind` and `compressionResolution`.
- [x] **NFR-4 (Cover failures stay silent)**: A cover that cannot be cropped or resized still files
      the track without a cover and logs it, exactly as `128` does today.
- [x] **NFR-5 (Tests owed)**: The crop/resize arguments (square output, never larger than the
      source, centre crop) and the genre cut (1, the default 3, 10, fewer genres than the maximum)
      need tests: a wrong value here produces a file with a distorted or oversized cover or a wrong
      genre list and no error anywhere (Article IX).

## GraphQL Contract Delta

The two settings travel through the existing generic `settings` / `updateSettings` operations, so
they add no SDL there. The worker needs the side length to crop, so `MusicFileDetails` gains one
field. The genre cut happens in `api` before `MusicFileTags.genres` is returned, so that field is
unchanged in shape.

```graphql
type MusicFileDetails {
  # …existing fields unchanged…

  """Side, in pixels, of the square cover to embed (music_cover_size at resolution time)."""
  coverSize: Int!
}
```

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_cover_size` or `music_genres_max` is not an integer | `BadRequestException`, `error.setting.expected_int` `{ key }` (existing key) | `El valor de {key} tiene que ser un número entero` |
| `music_cover_size` outside 100–3000, or `music_genres_max` outside 1–10 | `BadRequestException`, new key `error.setting.out_of_range` `{ key, min, max }` | `El valor de {key} tiene que estar entre {min} y {max}` |

Consumers:

- **web** — both errors are shown inline on the Settings → Música form through the existing
  setting-error path; nothing is saved, and the form keeps the typed value so the administrator can
  correct it. `error.setting.expected_int` gains its catalog copy in `en`/`es` if it lacks one.
- **worker** — reads `coverSize` in `musicFileDetails`; applies NFR-3 for a bad value. The worker's
  hand copy of `MusicFileDetails` gains the field.
- **music** — unaffected; it never reads `MusicFileDetails`.

## Data Model Changes

None to the Prisma schema. Two new rows in the existing `Setting` key/value table, created by the
production seed:

| Key | Kind | Default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `music_cover_size` | `int`, 100–3000 | `500` | Seeded when absent; existing values untouched |
| `music_genres_max` | `int`, 1–10 | `3` | Seeded when absent; existing values untouched |

## Acceptance Criteria

- [x] **AC-1**: On an installation upgraded to this feature, Settings → Música shows "Tamaño de
      portada" at 500 and "Varios géneros" selected with a maximum of 3.
- [ ] **AC-2**: With `music_cover_size` at 1000, an album whose Cover Art Archive front is at least
      1200 px is filed; `ffprobe` of the embedded picture in any of its tracks reports 1000×1000.
- [ ] **AC-3**: With `music_cover_size` at 1000, an album whose only available cover is 600×600 is
      filed; the embedded picture is 600×600, not 1000×1000.
- [ ] **AC-4**: An album whose cover is 1200×1000 is filed with `music_cover_size` at 500; the
      embedded picture is 500×500 and shows the centre of the original (the left and right edges
      cropped), with no black bands.
- [ ] **AC-5**: With "Un género" selected, a FLAC track of an album with three MusicBrainz genres
      is filed; `metaflac --list` shows exactly one `GENRE` entry, the most voted one.
- [ ] **AC-6**: With "Varios géneros" and a maximum of 5, a FLAC track of an album with seven
      genres carries five `GENRE` entries in vote order; an MP3 track of the same album carries
      one `TCON` value.
- [x] **AC-7**: Selecting "Un género" hides the maximum input; selecting "Varios géneros" shows it
      with 3 when the stored value was 1.
- [x] **AC-8 (failure)**: Saving `music_cover_size` = 50 (or sending `updateSettings` with
      `music_genres_max` = 11) is refused with "El valor de … tiene que estar entre … y …"; reloading
      Settings shows the previous values, and no other setting in the same save was written.
- [ ] **AC-9 (failure)**: With `music_cover_size` at 1500 and the Cover Art Archive original
      unreachable, an album is filed with the `1200` thumbnail, cropped square at 1200×1200; with
      every candidate unreachable, its tracks are filed without a cover and `api`'s log names the
      misses.
- [ ] **AC-10**: Raising `music_cover_size` from 500 to 1000 while an album's cover is already
      staged makes the next filed track of that album carry a 1000 px cover (re-fetched), not the
      staged 500 px one.
- [ ] **AC-11**: A track filed before a settings change keeps its cover and genres after the change
      (byte-identical file).

## Amendments

- **0.1.1 (2026-12-05).** REQ-5 applied literally refetched the whole REQ-4 chain on every track of
  an album whose needed image could not be fetched (for example an original over the 5 MiB cap at
  N = 1500): the staged `1200` was smaller than N needs, so each track repeated the same Cover Art
  Archive requests, including the failing download. `api` now remembers, per album and for as long
  as the album's cover stays staged, the largest tier it tried and found missing; a later track
  whose needed tier is at most that one reuses the staged cover. The memory is in-process, cleared
  with the staged cover (`drop`) and lost on an `api` restart, which only costs one extra chain.
  Raising N above what was tried still fetches again (AC-10 unchanged). No contract change.
- **0.1.2 (2026-12-05).** With a `500` cover staged, N raised to 1000 and every Cover Art Archive
  candidate failing, the track was filed without a cover although a smaller one was on disk. Now the
  largest staged cover below the needed tier is used in that case (and the miss is remembered as in
  0.1.1); a track is filed without a cover only when nothing is fetched and nothing is staged. No
  contract change.

## Out of Scope

- **Re-tagging the library.** Changing either setting never rewrites a track already filed; a
  migration in the shape of `123`'s "Migrar etiquetas" is its own spec and needs an Article XII
  look.
- **Several genres in MP3.** ID3v2.3 has no standard multi-value genre; the separators players use
  (`/`, `;`) are conventions that split genre names like "Drum / Bass". Deliberately kept at one.
- **A cover file in the album folder (`cover.jpg`/`folder.jpg`).** Perceptor embeds the cover only;
  writing a sidecar image is a separate decision.
- **Per-user or per-album overrides.** Both settings are installation-wide; the library is shared.
- **Cover format or quality choice.** The cover stays JPEG at the quality `128` chose.
- **Other cover sources** (fanart.tv album covers, embedded art from a torrent). Only the Cover Art
  Archive, as today.
