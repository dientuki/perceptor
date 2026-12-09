---
title: Split CUE disc images
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-07
last_updated: 2026-12-07
status: Implemented
services: [api, web, worker]
---

# SPEC: Split CUE disc images (`spec.md`)

## Context & Goal

A common way to share a CD rip is a **disc image**: one long FLAC holding the whole disc, with a
`.cue` sheet beside it saying where each track starts. `131-music-torrent-acquisition` REQ-9
refuses such a release: the worker's scan counts the tracks each `.cue` describes
(`services/worker/src/music/cue-sheet.ts`) and `api` fails the whole source with
`error.music.cue_image_unsupported` (`music-acquisition/torrent-match.ts`,
`music-torrent.service.ts`). The user has to find another release, and for some albums the image is
the only lossless one, or the only one with seeders.

After this ships, a completed torrent holding a FLAC image and its `.cue` behaves like a torrent
holding one file per track: with no user step, each track of the album is cut out of the image
without losing audio, converted to the installation's music format, tagged and filed by the
existing stages (`127`, `128`, `136`).

This changes the Scan and Transcode stages for music torrents. It supersedes `131` REQ-9 for FLAC
images only.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (What is split)**: A selected `.flac` file that a `.cue` beside it describes as more
      than one audio track is a disc image and must be split. A `.cue` that describes one track per
      file is not an image and changes nothing.
- [ ] **REQ-2 (Which file the cue means)**: A `.cue` `FILE` entry refers to the file of that name in
      the cue's own folder, ignoring case. When no such file exists, it refers to the `.flac` with
      the same name without its extension (rips often keep `FILE "album.wav"` after encoding to
      FLAC). When several cues describe the same image, one naming it exactly wins over one matched
      by stem, then the first by file name.
- [ ] **REQ-3 (Cut points)**: A track starts at its `INDEX 01` and ends at the next track's
      `INDEX 01`; the last one ends with the file. A pregap (`INDEX 00`) therefore stays at the end
      of the previous track. Audio before the first track's `INDEX 01` (a hidden track) is dropped.
      Entries that are not `TRACK … AUDIO` are never cut into a track.
- [ ] **REQ-4 (Matching)**: Each cue entry must be matched against the album's covered tracks by
      `131` REQ-8's rules, with the duration being the cut's, the track number the cue's `TRACK`
      number, the title the cue's `TITLE`, and the disc number taken from `REM DISCNUMBER`, else from
      the image's folder or file name as `131` REQ-8 reads them. A box with one image per disc
      therefore fills a multi-disc album. Only matched entries produce a file.
- [ ] **REQ-5 (Automatic)**: Splitting starts by itself after the scan. There is no confirmation,
      no new status and no new screen: each track reads `ENCODING` and then `COMPLETED` as a loose
      file does.
- [ ] **REQ-6 (Output)**: With `music_conversion_enabled` on and a lossy `music_format` (Opus, MP3),
      a track is cut and converted from the image in one lossy step. With `music_format` FLAC, or
      with conversion off, it is written as FLAC with exactly the image's samples for that range,
      same sample rate and bit depth. Filing, tags and cover are `128`'s, from the album's
      MusicBrainz data, never from the cue.
- [ ] **REQ-7 (Provenance)**: `PERCEPTOR_SOURCE` must name the image's path inside the release as
      `136` REQ-2 defines, followed by ` [track NN]` with the cue's track number.
      `PERCEPTOR_SOURCE_QUALITY` describes the image.
- [ ] **REQ-8 (Unmatched entries)**: A covered track that no cue entry and no file matched reads
      `error.music.not_in_torrent`, as today. When at least one entry of an image matched nothing
      (bonus tracks not in the chosen edition), the image is listed on the source as unmatched and
      stays on disk until the source is deleted. When nothing matched, the source reads
      `error.music.torrent_no_match`.
- [ ] **REQ-9 (Images still refused)**: An image that is not FLAC (APE, WavPack, WAV, MP3 or any
      other) must keep failing the whole source with `error.music.cue_image_unsupported`, before
      anything is matched. Its message must say that only FLAC images can be split.
- [ ] **REQ-10 (Broken cue)**: A FLAC image whose cue cannot be cut — a track with no `INDEX 01`,
      start points that do not increase, or a start at or past the end of the file — must fail the
      whole source with `error.music.cue_invalid`, with nothing converted or filed. Cut points are
      never guessed.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Sample accuracy)**: Cuts land on the cue's exact position (`MM:SS:FF`, 75 frames per
      second). Consecutive tracks neither repeat nor lose a sample.
- [ ] **NFR-2 (The image outlives its tracks)**: The image is the input of several tracks. It must
      not be deleted, renamed or overwritten while any track still needs it, including a failed one
      that can be retried; the tracks' outputs must never collide with each other. It goes with the
      download folder under `131`'s existing cleanup rule.
- [ ] **NFR-3 (Downloads root only)**: The image is read, and every scratch and converted file is
      written, inside the source's folder in the downloads root (constitution Articles V and XII).
      A `FILE` entry pointing outside that folder is ignored.
- [ ] **NFR-4 (Recovery)**: A worker crash or an `api` restart in the middle of a split recovers as a
      conversion does today (`127`): requeued once, then `error.music.convert_interrupted`.
- [ ] **NFR-5 (Existing rows)**: The migration needs no backfill. A source already in
      `cue_image_unsupported` stays as it is; deleting it and adding the release again splits it.
- [ ] **NFR-6 (Encodings)**: A cue is read as UTF-8, else Latin-1, as today. A title garbled by
      another encoding only weakens the title match; the track number and duration still apply.

## GraphQL Contract Delta

```graphql
input MusicCueTrackInput {
  """The cue's TRACK number."""
  number: Int!

  """The cue's TITLE for this track."""
  title: String

  """REM DISCNUMBER of the sheet, when present."""
  discNumber: Int

  """INDEX 01 in CD frames (1/75 s) from the start of the file."""
  startFrame: Int!

  """The next track's INDEX 01; null for the last track (to the end of the file)."""
  endFrame: Int

  """Length of the cut."""
  durationMs: Int!
}

input MusicScannedFileInput {
  # existing fields unchanged, cueTrackCount included

  """
  The cuttable tracks of a FLAC image; null for every other file, and for an image whose cue
  cannot be cut (REQ-10): `cueTrackCount` > 1 with null here.
  """
  cueTracks: [MusicCueTrackInput!]
}

type MusicSegment {
  startFrame: Int!
  endFrame: Int

  """The cue's TRACK number, for the output's name."""
  trackNumber: Int!
}

type MusicConvertDetails {
  # existing fields unchanged

  """Set when `inputPath` is a disc image and only this range is the track."""
  segment: MusicSegment
}
```

`musicTrackConverted` keeps its signature. For a segment, `relativePath` is a new file beside the
image, `conversion` is `CONVERTED` (lossy target) or `REMUXED` (FLAC output), `durationMs` is the
cut's, and the `source*` facts are the image's.

| Condition | Where | Retryable | Message the user sees |
| :-- | :-- | :-- | :-- |
| Image that is not FLAC | `error.music.cue_image_unsupported` on source and tracks | no | `Este torrent trae el disco en un solo archivo que no es FLAC. Solo se pueden separar imágenes FLAC: elegí otro torrent.` |
| FLAC image with a cue that cannot be cut | `error.music.cue_invalid` on source and tracks (new) | no | `El .cue de este torrent está incompleto o no coincide con el audio: elegí otro torrent.` |
| Cutting or converting one track fails | `127`'s existing conversion errors on that track | as `127` | unchanged |

`worker` sends `cueTracks` from the scan and honours `segment` on conversion. `web` only translates
the two keys.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrackDownload` | the segment of its input: start frame, end frame, cue track number | nullable, null = the whole file | No |

## Acceptance Criteria

- [x] **AC-1**: A torrent with one FLAC image and a matching `.cue` of a registered album ends with
      every track `COMPLETED`, one file per track under `path_music`, tagged and with cover, with no
      user action.
- [x] **AC-2**: With `music_format` FLAC, decoding the filed tracks of a pregap-free image and
      concatenating them yields the same samples as decoding the image.
- [x] **AC-3**: A cue with `FILE "album.wav"` beside `album.flac` is split like AC-1.
- [x] **AC-4**: A two-disc release with one image and cue per disc fills both discs with the right
      tracks.
- [x] **AC-5**: A filed track's `PERCEPTOR_SOURCE` ends in the image's path and ` [track NN]`.
- [x] **AC-6**: An image with one bonus track the edition lacks files the others, lists the image as
      unmatched and leaves it on disk.
- [x] **AC-7**: An `.ape` image with its `.cue` fails with the "no es FLAC" message and nothing new
      exists under the destinations root.
- [x] **AC-8**: A FLAC image whose cue has a track with no `INDEX 01` fails with
      `error.music.cue_invalid` and nothing new exists under the destinations root.
- [x] **AC-9**: When one track of an image fails to convert, the others complete, the image is still
      on disk, and retrying that track files it.

## Out of Scope

- **Non-FLAC images** (APE, WavPack, WAV, MP3). Refused as today (REQ-9).
- **Cue sheets embedded in the FLAC's tags** with no `.cue` file. Such a file stays one long file
  that matches no track.
- **A confirmation step or editing cut points by hand.**
- **One image holding more than one album.** Only the covered album's tracks are cut; the rest
  counts as unmatched (REQ-8).
- **Uploads and other non-torrent sources.** Music has none.
- **Rescanning sources that already failed** (NFR-5).

## Amendments

- **0.2.0 (2026-12-09)**: REQ-4's title agreement now also requires the version markers to agree
  (`instrumental`, `live`, `remix`, …). A cue entry titled `Ghost in the Moon (Instrumental Version)`
  no longer agrees with the track `Ghost in the Moon`. Before, a disc of instrumentals with the same
  lengths as the original disc scored against both discs' tracks, was judged ambiguous and matched
  nothing (`error.music.torrent_no_match`). Seen with Avantasia, *Moonglow* CD 2. Covered by one case
  in `torrent-match.spec.ts`.
- **0.3.0 (2026-12-09)**: REQ-3 leaves the next track's pregap at the end of the cut, so a cut can be
  longer than its track by that pregap (6 s for *Moonglow* CD 1, `Maniac`, 272.3 s against 266 s).
  REQ-4 now accepts a cue cut up to 15 s longer than the track beyond the usual duration window, and
  only when its number and title also agree; a shorter cut, or a longer one with no agreement, still
  matches nothing. The cut itself and the contract are unchanged.
