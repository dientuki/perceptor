---
title: Music Provenance Tags — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Music Provenance Tags (`plan.md`)

## Approach

Nothing new is built beside what `127`/`128` already have. The feature rides three existing seams.

1. **Facts are captured where they already exist.** The worker's `music-convert` job
   (`services/worker/src/jobs/music-convert.job.ts`) already probes the downloaded input with
   `getMetadata` before deciding anything, for `CONVERTED`, `REMUXED` and `KEPT` alike. The same
   probe yields the source codec, bitrate, bit depth and sample rate. Only the MP3 bitrate mode
   needs a few bytes read from the file (Xing/VBRI vs Info header), because ffprobe does not expose
   it. These facts ride on the existing `musicTrackConverted` report as the five new nullable
   arguments.
2. **`api` keeps the snapshot on `MusicTrackDownload`**, in columns the conversion never
   overwrites. `sourcePath` and `downloadedAt` are written when the source becomes available, not at
   conversion. For a torrent that is `MusicTorrentService`'s scan match (where `relativePath` is
   first set to the file's downloads-root-relative path). For YouTube it is
   `MusicReportsService.downloaded()`. Writing them before the conversion means the conversion's
   overwrite of `relativePath` cannot lose them, with no ordering subtlety in `converted()`.
3. **`api` builds every value, the worker writes it.** `MusicFilingService.tags()` gains the four
   `provenance*` fields of `MusicFileTags`. The provider comes from `MediaSource.kind`
   (`YOUTUBE_MUSIC` → `youtube`, `TORRENT_*` → `torrent`). The source is the watch URL from the row's
   `videoId`, or `sourcePath`. `ENCODED_AT` is `convertedAt` for `CONVERTED`, else `downloadedAt`.
   The quality string is formatted by one pure function. The worker adds `PERCEPTOR_VERSION` from
   `src/version.ts` (`123`) and writes the five tags in `python/music_tag.py`'s existing single
   pass. That pass already strips every previous tag and is already covered by `128`'s
   packet-hash check.

Alternative rejected: having the worker format the quality string at conversion time. It would put
the codec-default table (REQ-3) in the worker, so the stored row would hold only an opaque string.
Keeping raw facts on the row and formatting in `api` means one table, testable in one place.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the widened `musicTrackConverted` and `MusicFileTags`; the worker's new arguments would be rejected by an unknown-argument validation error until the schema has them |
| 2 | `worker` | Sends the new arguments and writes the new fields |
| 3 | `[docs]` | `docs/spec/graphql-contract.md`'s `127`/`128` music sections gain the delta; service `CLAUDE.md`s get a short `136` note |

Steps 1 and 2 may run **in parallel** once this plan is approved, since the contract is frozen.
But the worker must not be deployed against an `api` that lacks step 1. An unknown GraphQL argument
fails the whole `musicTrackConverted` report, and the track would sit in `ENCODING` until the retry
budget ends. The reverse is safe: a new `api` with an old worker gets null source facts (spec error
table, row 2).

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Tempting changes
that must not be made:

- **`sourceBitrateMode` is `String`, not an enum.** `api` maps anything but `CBR`/`VBR` to null and
  accepts the report (spec error table). An enum would turn a worker typo into a failed report and a
  track stuck in `ENCODING`, which is the worse outcome for a decorative tag.
- **The worker sends `null` mode when the file does not declare one, never the codec default.** The
  default table (Opus/Vorbis VBR, AAC/MP3 CBR) lives only in `api`. A worker that "helpfully" sends
  `VBR` for Opus makes the stored fact claim something the file never said.
- **`provenanceSource` arrives already built.** The worker never builds a URL or joins a path. It has
  no downloads-root-relative path and must never write an absolute one (NFR-4).
- **`PERCEPTOR_VERSION` is not in the contract.** The worker reads its own image (`123` NFR-5).
  Adding it to `MusicFileTags` would make `api` claim to know the worker's build.
- **Tag names are exact and upper case** (`PERCEPTOR_SOURCE`, …), the same in all three tag systems
  (REQ-4). There is no `mean` other than `com.apple.iTunes` for MP4.

## Migrations

1. `music_provenance` adds seven nullable columns to `music_track_downloads`: `downloadedAt`
   (`DATETIME(3)`), `sourcePath` (`VARCHAR(1000)`, same as `relativePath`), `sourceCodec`
   (`VARCHAR(64)`), `sourceBitrateKbps` (`INT`), `sourceBitrateMode` (`VARCHAR(8)`), `sourceBitDepth`
   (`INT`) and `sourceSampleRateHz` (`INT`).
2. No backfill (spec REQ-6, Data Model). Rows from before the migration stay null and file with the
   tags that can still be known.

Reversibility: dropping the seven columns loses only provenance of tracks not yet filed. Nothing
else reads them.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Worker deployed before `api` | `musicTrackConverted` rejected for an unknown argument, track stuck in `ENCODING` | Order of Work: `api` first. Both ship in one release tag (`PERCEPTOR_TAG` is shared by every image). |
| The torrent `SOURCE` leaks the magnet or a passkey | `downloadUrl` copied by mistake into every library file, with no error anywhere | `sourcePath` is the only torrent input; `api` test asserts a magnet-sourced row yields no `magnet:`/`tr=`/hash (AC-5) |
| `SOURCE` is absolute or includes the downloads root | a host path baked into the library | `sourcePath` is copied from the already root-relative `relativePath`; `api` test asserts no leading `/` |
| A YouTube row's `videoId` is null | when the track's pasted link (`MusicTrack.youtubeVideoId`) was used without a match, `SOURCE` would be silently omitted | `downloaded()` records the video id it handed out (`row.videoId ?? track.youtubeVideoId`, the same expression `details()` uses) on the row when it is null |
| Source facts overwritten by the converted file | tags describe the FLAC that was written rather than the MP3 downloaded, silently | separate `source*` columns that `converted()` writes once and nothing else touches; test on a `CONVERTED` row |
| Wrong tag name in one container | the tag is in the file but no tool shows it, or a second, misspelled name appears | worker test per container reads the file back with mutagen (AC-9, NFR-5) |
| MP3 header misread | `CBR` written for a VBR file | pure reader with byte fixtures for Xing, Info, VBRI and none, plus a leading ID3v2 tag |
| Uncommitted WIP in `services/worker/src/music/write-tags.ts` (`capitalizeGenre`) | an implementer resets the file and drops the user's change | worker plan says to build on the working tree as it is |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- music-acquisition
bin/cli api npx prisma migrate status
bin/cli worker npx --no tsc --noEmit
bin/npm worker test -- music
bin/comments api
bin/comments worker
```

Manual pass (needs `music_enabled` on, one YouTube album and one torrent album):

1. **AC-1, AC-3b.** Acquire a YouTube track with `music_format` `flac` and conversion on, and another
   with conversion off. Then run `bin/cli worker ffprobe -hide_banner -show_format <library file>`
   on each. Check the five tags, `Opus VBR … kbps`, and that `ENCODED_AT` is the conversion time on
   the first file and the download time on the second.
2. **AC-2, AC-3, AC-5.** Acquire an album from a magnet with `tr=` trackers, as MP3 320 and as FLAC
   24/96. Check `SOURCE` (relative path, no root) and the quality, and grep the tags for `magnet`,
   `announce` and the hash.
3. **AC-4.** Paste a `music.youtube.com` link on a track and file it. Check that `SOURCE` is the
   `www.youtube.com` form.
4. **AC-6.** Make the library folder unwritable, let filing fail, restore it, then Retry. The
   quality still names the source codec.
5. **AC-7.** Place a held file and trigger the album. The file is byte-identical (`sha256sum`
   before and after) and has no `PERCEPTOR_` tag.
6. **AC-8.** Null the `source*` columns of a converted, unfiled row with
   `bin/mysql -e 'update music_track_downloads set …'`, then file it. There is no `SOURCE_QUALITY`
   and no empty tag.
7. **AC-9.** Open one MP3, Opus, FLAC and M4A each in MediaInfo. All five tags are listed.
