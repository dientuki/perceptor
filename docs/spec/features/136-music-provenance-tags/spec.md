---
title: Music Provenance Tags
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-04
last_updated: 2026-12-04
status: Implemented
services: [api, worker]
---

# SPEC: Music Provenance Tags (`spec.md`)

## Context & Goal

Every film and episode Perceptor encodes records where it came from. `046` wrote a flat
`PERCEPTOR_SOURCE` into the file, and `123` turned it into a `PERCEPTOR` group holding `SOURCE`,
`VERSION` and `ENCODED_AT`, so someone opening the file in MediaInfo months later can see which
release produced it and which Perceptor build wrote it. A music track filed by `128` carries none of
this. Its tags are the catalog's (title, artist, album, MusicBrainz ids) and nothing else. Nothing
says whether the audio came from a YouTube video (`126`) or from a file inside a torrent (`131`/`132`),
nor what quality that source had before `127` converted it. A FLAC filed from an MP3 V0 torrent looks
exactly like one ripped from a CD.

This feature adds Perceptor's provenance to every track `128` files. The tags hold the source (the
YouTube URL, or the torrent file's path relative to the downloads root, the same rule films use),
the provider (`youtube` or `torrent`), the Perceptor version that wrote the file, when the final
format was produced, and the quality of the source as downloaded (codec plus its exact bitrate, or
VBR, or bit depth and sample rate for lossless). Audio containers have no nested tags like Matroska's,
so each fact is a flat tag with a `PERCEPTOR_` prefix, in the native form of each container: a
Vorbis comment, an ID3v2.3 `TXXX` frame or an iTunes freeform atom.

Two facts are lost today before filing. A torrent track's original path inside the release and the
downloaded file's codec and bitrate are both overwritten by `127`'s `musicTrackConverted`, which
replaces `MusicTrackDownload.relativePath`, `audioCodec` and `audioBitrateKbps` with the converted
file's. So this feature also keeps a snapshot of the source as it was downloaded. The YouTube video id
already survives (`MusicTrackDownload.videoId`).

Stages touched, in the root `CLAUDE.md` table: **Transcode** (the `127` conversion records the source
facts, and the `128` filing writes the tags) and **Detect completion, enqueue** (`api` keeps the
snapshot when a conversion reports). Files already in the library are not touched: Article XII has no
exception for retagging audio files, and the user chose new tracks only.

## Requirements

### Functional Requirements

#### What a filed track carries

- [ ] **REQ-1 (Provenance tags)**: Every track `128` files (not an adoption, REQ-8) must carry these
      Perceptor tags, each omitted when unknown or not applicable (REQ-6):

      | Tag | Value | Example |
      | :-- | :-- | :-- |
      | `PERCEPTOR_SOURCE` | REQ-2 | `https://www.youtube.com/watch?v=dQw4w9WgXcQ` / `Daft Punk - Discovery (2001) [FLAC]/03 - Digital Love.flac` |
      | `PERCEPTOR_PROVIDER` | `youtube` or `torrent`, lower case | `torrent` |
      | `PERCEPTOR_VERSION` | the Perceptor release the filing worker image was built as, exactly as `123` REQ-4 defines it (`dev` on a source build) | `v0.8.0-rc1` |
      | `PERCEPTOR_ENCODED_AT` | REQ-1a, ISO 8601 UTC, whole seconds, `Z` suffix | `2026-12-04T18:04:11Z` |
      | `PERCEPTOR_SOURCE_QUALITY` | REQ-3 | `MP3 320 kbps CBR`, `FLAC 24-bit 96 kHz` |

- [ ] **REQ-1a (When `ENCODED_AT` is)**: Resolved 2026-12-04: `PERCEPTOR_ENCODED_AT` is always written
      when a time is known, at least the download's. It is:
      - the moment `127` finished converting, when the track was `CONVERTED`;
      - the moment the source download finished, when `127` only remuxed (`REMUXED`) or kept (`KEPT`)
        it. For YouTube, that is when `musicTrackDownloaded` was accepted. For a torrent, that is when
        `musicTorrentScanned` matched the file to the track.

      It is omitted only for a track whose download finished before this feature shipped and was not
      converted (REQ-6).
- [ ] **REQ-2 (Source value)**: `PERCEPTOR_SOURCE` must be:
      - for a track downloaded from YouTube: `https://www.youtube.com/watch?v=<videoId>`, built from
        the video id that was actually downloaded. This also applies when an owner picked another
        candidate or pasted a link (`setMusicTrackYoutubeVideo`), and to a track the `131` fallback
        sent to YouTube. A pasted `music.youtube.com` or `youtu.be` link is written in this same form;
      - for a track taken from a torrent: the listing title the release was added under
        (`MediaSource.releaseTitle`, the indexer's title or the magnet's `dn`), then `/`, then the
        path of the audio file inside the release, relative to the torrent's own download folder (so
        it starts with the torrent's root folder, never with Perceptor's `music-torrent/<id>-<token>`
        staging folder) and never absolute. With no listing title it is the path alone, the same
        rule `046` REQ-4/NFR-3 apply to films. A track
        of a torrent shared by several albums (`132`) gets the path of its own file;
      - never a magnet, a `.torrent` URL or an info hash. A magnet can carry tracker URLs, and a
        `.torrent` URL can carry a passkey, which would end up inside every file of the library.
- [ ] **REQ-3 (Source quality)**: `PERCEPTOR_SOURCE_QUALITY` describes the file **as downloaded**,
      before any `127` conversion, never the filed file. Format:
      - lossy with a constant bitrate: `<CODEC> <kbps> kbps CBR` (`MP3 320 kbps CBR`);
      - lossy with a variable bitrate: `<CODEC> VBR <average kbps> kbps` (`MP3 VBR 245 kbps`,
        `Opus VBR 160 kbps`);
      - lossy whose file does not declare its mode takes the codec's default mode (resolved
        2026-12-04). MP3 declares it in the file: a Xing/VBRI header means VBR, an Info or LAME CBR
        header means CBR. An MP3 with neither header is CBR. The defaults for codecs that do not declare it:

        | Codec | Default mode |
        | :-- | :-- |
        | Opus | VBR |
        | Vorbis | VBR |
        | AAC | CBR |
        | MP3 (no header) | CBR |
        | any other lossy codec | no mode written: `<CODEC> <kbps> kbps` |
      - lossless: `<CODEC> <bits>-bit <kHz> kHz` (`FLAC 16-bit 44.1 kHz`, `ALAC 24-bit 96 kHz`). The
        sample rate is written without trailing zeros (`44.1`, `48`, `96`);
      - `<CODEC>` is the display name: `MP3`, `AAC`, `Opus`, `Vorbis`, `FLAC`, `ALAC`, `WAV`; any
        other codec is written upper case as the probe names it;
      - a part that cannot be measured is left out. With no codec, the whole tag is omitted.
- [ ] **REQ-4 (Tag form per container)**: The tags must use each container's native free-text field,
      with the names in REQ-1 written exactly as they are, upper case:
      - Vorbis comments (FLAC, Opus, Ogg Vorbis): a field named `PERCEPTOR_SOURCE` and so on;
      - ID3v2.3 (MP3): one `TXXX` frame per tag, the tag name as its description;
      - MP4/M4A: one iTunes freeform atom per tag, `----:com.apple.iTunes:PERCEPTOR_SOURCE` and so on.

      They are written in the same pass as `128`'s catalog tags, and `128` REQ-7's "every tag the
      downloaded file carried is removed" still applies before they are written.
- [ ] **REQ-5 (Value hygiene)**: Every value goes through `123` REQ-3's sanitizing: control
      characters stripped, trimmed, at most 500 characters, numbers in plain decimal with `.` as the
      separator.
- [ ] **REQ-6 (Absent, never empty)**: As in `123` REQ-2, a tag whose value is unknown is omitted. It
      is never written empty, `unknown` or `0`. A track downloaded or converted before this feature
      shipped, whose source facts were never kept, is filed with the tags that can still be known (for
      a YouTube track, `SOURCE`, `PROVIDER` and `VERSION`) and nothing invented for the rest.

#### Keeping the source facts

- [ ] **REQ-7 (Snapshot before conversion)**: When `127` finishes converting, remuxing or keeping a
      track, `api` must keep, for that download, the source facts as they were before the conversion:
      the torrent file's path inside the release, as REQ-2 writes it (torrent only) and the downloaded file's
      codec, bitrate, bitrate mode, bit depth and sample rate, as the worker measured them on the
      input. A later Retry of the conversion or the filing must not lose or overwrite them with the
      converted file's facts. A new download of the same track (Retry from scratch, another candidate,
      another torrent) replaces them with the new source's.
- [ ] **REQ-8 (Adoption writes nothing)**: A track adopted because the library already holds it
      (`128` REQ-10) is never retagged, so it gets no Perceptor tag, exactly as today.
- [ ] **REQ-9 (Library files already filed)**: Tracks filed before this feature keep the tags they
      have. Nothing walks the library to add the new tags (Article XII, see Out of Scope).

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Tagging never fails a filing)**: A Perceptor tag whose value cannot be computed is
      left out, and the filing goes on. No new failure reason exists because of these tags (`123`
      NFR-3's posture).
- [ ] **NFR-2 (Audio untouched)**: The tags are written in `128`'s existing tagging pass, so `128`
      NFR-2's check that the audio packets are unchanged still covers the file, and the write is still
      the same `.part` and link that never replaces an existing file.
- [ ] **NFR-3 (Readable by stock tools)**: The five tags must show, with their values, in MediaInfo's
      text output and in `ffprobe -show_format` for an MP3, an Opus, a FLAC and an M4A file the
      current worker filed.
- [ ] **NFR-4 (No credential, no private data)**: No value may contain a tracker URL, a passkey, an
      absolute container or host path, or the downloads root itself (REQ-2).
- [ ] **NFR-5 (Tests where failure is silent)**: The quality formatting (REQ-3) and the per-container
      tag names (REQ-4) need tests. A wrong name or a misformatted value would sit in every library
      file with no error anywhere (Article IX).

## GraphQL Contract Delta

Service-only surface between `api` and `worker`. Nothing user-facing changes.

```graphql
# Spec 136, REQ-3 REQ-7. The source as the worker measured it on the downloaded input,
# before converting. Every new argument is nullable: null means "not measured".
type Mutation {
  musicTrackConverted(
    id: Int!
    relativePath: String!
    conversion: String!
    container: String!
    codec: String!
    bitrateKbps: Int
    durationMs: Int
    """Codec of the downloaded input, as ffprobe names it (`mp3`, `opus`, `flac`, `aac`, …)."""
    sourceCodec: String
    """Average bitrate of the downloaded input, kbit/s. Null for a lossless source."""
    sourceBitrateKbps: Int
    """`CBR` or `VBR` when the input declares it; null when it does not (api applies REQ-3's codec default)."""
    sourceBitrateMode: String
    """Bits per sample of a lossless input; null for lossy."""
    sourceBitDepth: Int
    """Sample rate of the input in Hz."""
    sourceSampleRateHz: Int
  ): Boolean!
}

# Spec 136, REQ-1 REQ-2. Read by the worker inside the existing MusicFileDetails.tags.
type MusicFileTags {
  # existing fields unchanged
  """`youtube` or `torrent`; null when the source is unknown (written as PERCEPTOR_PROVIDER)."""
  provenanceProvider: String
  """Already built per REQ-2: a YouTube watch URL or the listing title plus a path inside the torrent's download folder; null = omit."""
  provenanceSource: String
  """When the final format was produced; null = omit (written as PERCEPTOR_ENCODED_AT)."""
  provenanceEncodedAt: DateTime
  """Already formatted per REQ-3; null = omit (written as PERCEPTOR_SOURCE_QUALITY)."""
  provenanceSourceQuality: String
}
```

`PERCEPTOR_VERSION` does not cross the boundary: the worker reads it from its own image, as `123`
NFR-5 already does for films.

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| `musicTrackConverted` with a `sourceBitrateMode` other than `CBR`/`VBR` | none: `api` stores null for the mode and accepts the report | none |
| `musicTrackConverted` from a worker built before this feature (no `source*` arguments) | none: all source facts stay null, the filed file has no `SOURCE_QUALITY` (REQ-6) | none |
| A `provenance*` field the worker cannot write (too long, unencodable) | none: the tag is omitted, the filing goes on (NFR-1) | none |

Consumers: the worker sends the `source*` arguments whenever it measured them and writes each
`provenance*` field that is not null. `web` and `music` are not involved. No existing error changes.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrackDownload` | new `sourcePath` (torrent file inside its download folder, REQ-2/REQ-7) | nullable | No (REQ-6) |
| `MusicTrackDownload` | new `downloadedAt`, set when the source download finished (REQ-1a); a new download of the track replaces it | nullable | No (REQ-6) |
| `MusicTrackDownload` | new `sourceCodec`, `sourceBitrateKbps`, `sourceBitrateMode`, `sourceBitDepth`, `sourceSampleRateHz` (REQ-3/REQ-7) | all nullable | No (REQ-6) |

## Acceptance Criteria

- [x] **AC-1**: Given a track downloaded from YouTube as Opus and converted to MP3 (amended 0.1.1: Opus is never
      converted upward to FLAC), when it is filed,
      then `ffprobe -show_format` on the library file lists `PERCEPTOR_SOURCE` =
      `https://www.youtube.com/watch?v=<the downloaded id>`, `PERCEPTOR_PROVIDER` = `youtube`,
      `PERCEPTOR_VERSION`, `PERCEPTOR_ENCODED_AT`, and a `PERCEPTOR_SOURCE_QUALITY` starting with
      `Opus`, not `MP3`.
- [ ] **AC-2**: Given an album acquired from a torrent of 320 kbps CBR MP3s, with `music_format`
      `opus`, when a track is filed, then its `PERCEPTOR_SOURCE` is the path of that track's `.mp3`
      inside the release prefixed with the listing title (`<listing title>/<root folder>/<file>.mp3`,
      no leading `/`, no downloads root and no staging folder), `PERCEPTOR_PROVIDER` is `torrent` and `PERCEPTOR_SOURCE_QUALITY` is `MP3 320 kbps CBR`.
- [ ] **AC-3**: Given a torrent of 24-bit/96 kHz FLAC filed as MP3, `PERCEPTOR_SOURCE_QUALITY` reads
      `FLAC 24-bit 96 kHz`, and in MP3 it is a `TXXX` frame described `PERCEPTOR_SOURCE_QUALITY`
      (MediaInfo lists it under that name).
- [x] **AC-3b**: Given `music_conversion_enabled` off, so the YouTube Opus is only remuxed, the filed
      `.opus` carries `PERCEPTOR_ENCODED_AT` equal to the moment the download finished, and its
      `PERCEPTOR_SOURCE_QUALITY` reads `Opus VBR <n> kbps`. An AAC source reads `AAC <n> kbps CBR`.
- [x] **AC-4**: Given an owner pastes a `music.youtube.com/watch?v=<id>` link for a track, the filed
      file's `PERCEPTOR_SOURCE` reads `https://www.youtube.com/watch?v=<id>`.
- [x] **AC-5**: Given an album added from a magnet whose URI carries `tr=` trackers, no Perceptor tag
      on any of its filed tracks contains `magnet:`, `tr=`, `announce` or the info hash.
- [x] **AC-6**: Given a track whose filing failed once and is retried after its conversion, the filed
      file carries the source facts of the downloaded input, not the converted file's.
- [x] **AC-7 (failure)**: Given a track already in the library and adopted (`128` REQ-10), the file is
      byte-identical afterwards and carries no `PERCEPTOR_` tag.
- [x] **AC-8 (failure)**: Given a track that was converted before this feature shipped and is filed
      after it, the filing succeeds and the file has no `PERCEPTOR_SOURCE_QUALITY` and no empty
      Perceptor tag, while `PERCEPTOR_PROVIDER` and `PERCEPTOR_VERSION` are present.
- [ ] **AC-9**: The file's audio packets are unchanged by the tagging (`128` NFR-2's check passes),
      and each of MP3, Opus, FLAC and M4A shows the five tags in MediaInfo (NFR-3).

## Out of Scope

- **Retagging the existing library.** Adding these tags to tracks filed earlier is a write to library
  files that Article XII does not allow. `123`'s exception 3 covers only the Matroska `Tags` element of
  a `.mkv`. A migration would need its own spec and an amendment, and the user chose new tracks only.
- **A nested `PERCEPTOR` group.** ID3, Vorbis comments and MP4 atoms have no nested tags, so the flat
  `PERCEPTOR_` names are the portable form. `123`'s grouped layout stays Matroska-only.
- **Encode parameters of the conversion** (`127`'s target format, bitrate, `audioConversion`). The
  filed file's own format already says what it is. Only the source's quality is recorded.
- **Showing provenance in `web`.** Nothing reads these tags back, the same as `123`. Showing the
  source on the album page would be its own change.
- **Adopted tracks** (REQ-8) and **tracks of a CUE image**, which `131` refuses before filing.

## Amendments

- **0.1.1 (2026-12-04).** AC-1 said "converted to FLAC", but `127`'s conversion is downward-only, so
  an Opus source is never turned into FLAC. It now says MP3, which was observed. No requirement or
  contract change.
- **0.1.2 (2026-12-04).** REQ-2 said a torrent `SOURCE` is relative to the downloads root. Read
  literally that kept Perceptor's internal staging folder (`music-torrent/<id>-<token>/`) in every
  tag, while films (`046`) write the path relative to the torrent's own folder, starting with the
  release name. REQ-2, REQ-7, AC-2 and the `sourcePath` column now say the films' rule. No contract
  change; files filed before this keep the longer path.
- **0.2.0 (2026-12-04).** A torrent's root folder is often not the name it was found under (the
  Black Mages discography is listed as `(Arrangement / …) [CD] The Black Mages - Discography (3
  releases) … FLAC (tracks .cue) lossless` and unpacks into `The Black Mages/`), and the owner traces
  a file back by that listing title. REQ-2 now prefixes the stored `MediaSource.releaseTitle` and a
  `/` to the path; the title may itself contain `/`. No schema or contract change: `api` composes the
  value in `MusicFileTags.provenanceSource`, the worker writes it as before.
