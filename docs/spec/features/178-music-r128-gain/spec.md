---
title: Music Loudness Gain
spec_version: 0.3.0
author: Juan "Dientuki" Farias
created_at: 2026-12-24
last_updated: 2026-12-24
status: Implemented      # Draft | Approved | Implemented | Superseded
services: [api, worker]
---

# SPEC: Music Loudness Gain (`spec.md`)

## Context & Goal

Albums are recorded at different levels, so listening to mixed music means reaching for the volume.
In eight songs of the user's library measured on 2026-12-24, the loudest and the quietest were almost
10 dB apart. Every format has a standard answer: a tag that tells a player how much to turn a file up
or down without changing its audio. Opus uses the `R128_TRACK_GAIN` and `R128_ALBUM_GAIN` comments of
RFC 7845; the other formats use the `REPLAYGAIN_*` tags of ReplayGain 2.0. Perceptor writes none of
them. None of the library's 5,941 `.opus` files carried one on 2026-12-24. `128` left loudness tags
out, "a later spec if wanted"; this is that spec.

The first reader is Blaster, the user's own offline player, fed by `156`'s phone sync. Its spec `004`
measures on the phone the songs that lack `R128_TRACK_GAIN`, and skips the ones that carry it.
Measuring here does the work once, on the server, for every player that reads the tags. Blaster
cannot work out an album gain for the songs it skips, so Perceptor writes that one too.

It touches the **Transcode** stage's music filing. The track gain is written by
`services/worker/src/jobs/music-file.job.ts`, on the scratch copy it already tags before placing it.
The album gain is known only once every track of the album is filed, and tracks are filed one at a
time, so it is a second, in-place write on the finished album, started by `api`
(`services/api/src/music-acquisition/`) and done by the `worker` on the `music-convert` queue.
`music-retag.job.ts` is affected as well: a full retag clears every tag except `PERCEPTOR_*` and the
picture, so without a change it would silently drop the gains.

## Decisions

Answered by the user on 2026-12-24:

- **Files already in the library** are left as they are. Only tracks filed from now on get gains.
- **The album gain is written**, only for a complete album whose tracks were all filed by Perceptor.
- **Every format** gets its own tags, not only Opus.
- **Always on**, with no setting.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Track gain at filing)**: Every track Perceptor files must carry its track gain,
      whether its audio was converted, remuxed or kept (`127`).
- [ ] **REQ-2 (Tags per format)**: The tags follow the audio codec, never the file extension:
      - **Opus**: `R128_TRACK_GAIN` and `R128_ALBUM_GAIN`, whole numbers of 1/256 dB relative to
        -23 LUFS (RFC 7845). No `REPLAYGAIN_*` tag is written to an Opus file.
      - **MP3, FLAC, Ogg Vorbis and M4A**: `REPLAYGAIN_TRACK_GAIN` and `REPLAYGAIN_ALBUM_GAIN`, in dB
        relative to -18 LUFS (ReplayGain 2.0), such as `-6.52 dB`, with `REPLAYGAIN_TRACK_PEAK` and
        `REPLAYGAIN_ALBUM_PEAK`, the highest absolute sample value, where 1.0 is full scale. They
        are written as `TXXX` frames in MP3, Vorbis comments in FLAC and Ogg Vorbis, and
        `com.apple.iTunes` freeform atoms in M4A.
- [ ] **REQ-3 (Value)**: The gain must be the reference level minus the integrated loudness by
      EBU R128, measured over the whole track as it plays. For Opus that includes the output gain of
      the file's header.
- [ ] **REQ-4 (The file as filed)**: The loudness must be measured on the audio being filed, not on
      the downloaded source, and a loudness tag the source carried must never be copied.
- [ ] **REQ-5 (Audio and header untouched)**: Only tags are written. The audio packets and the Opus
      header's output gain must stay as they were.
- [ ] **REQ-6 (Album gain)**: When a filing leaves an album with every track of its tracklist filed
      by Perceptor and measured under this spec, every track of the album must get the album gain.
      Its loudness is the integrated loudness of all the album's tracks measured as one programme,
      not an average of the track gains. The album's discs count as one album.
- [ ] **REQ-7 (Which albums get none)**: An album with a missing track, an adopted track, a track
      filed before this spec or a track whose measurement failed must get no album gain. Its track
      gains stay.
- [ ] **REQ-8 (Silent tracks)**: A track with no audio loud enough to measure must be filed with no
      gain. It counts as measured, so it does not keep the rest of its album from getting the album
      gain, and is itself given none.
- [ ] **REQ-9 (Album gain follows a replacement)**: When a track of an album is replaced and the
      album is complete again under REQ-6, the album gain must be measured and written again on every
      track. Until then the other tracks keep the value they had.
- [ ] **REQ-10 (When the album gain runs)**: `api` must start it by itself, only while the album has
      no other music work in flight. While it runs, the operations a retag refuses today
      (acquisitions, retag, clean, edition switch, title change) must be refused the same way. The
      tracks read `COMPLETED` throughout.
- [ ] **REQ-11 (Retags keep it)**: Every rewrite of a filed track's tags or cover (`144`, `153`,
      `154`, `163`, `168`, `173`, `174`) must keep the loudness tags it already had, with the same
      values. A retag never measures, and adds no gain to a file that has none.
- [ ] **REQ-12 (Adopted files)**: An adopted file must never be measured or written, as in `128`.
- [ ] **REQ-13 (After the album gain)**: A run that wrote at least one file must notify the media
      server once with the album's folder and mark the phones that hold the album for a rebuild, as
      a retag does (`144`, `156`).

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Never blocks filing)**: If a track cannot be measured or gives a value its tag cannot
      hold, it must be filed without the gain, with a worker log line naming the file and the
      reason. A wrong or placeholder gain is never written.
- [ ] **NFR-2 (Cancellation)**: Cancelling a filing must also stop its measurement, leaving no file
      behind.
- [ ] **NFR-3 (Library rules)**: The track gain is written on the filing job's own scratch file
      before placement. The album gain is an in-place write of library files, so Article XII's fourth
      exception must gain a ninth case, and its Check the new writer and the one path that creates
      the work, through `/constitution`, **before any implementation**. The case covers the loudness
      tags only: every other tag and the picture stay as they were read.
- [ ] **NFR-4 (Album write safety)**: Every track of the album must be measured and pass exception
      4's checks before the first file is written; if one fails, no file is written. After each
      write the audio packets are compared, and a mismatch is reported and logged with its path,
      ends the run, and is never "fixed" by a further write.
- [ ] **NFR-5 (Worker crash)**: An album gain interrupted by a worker crash must be started again
      once from the beginning, and fail on the second interruption. Running it twice must leave the
      same tags as running it once.
- [ ] **NFR-6 (Failure is quiet)**: A failed album gain must not change the album's or a track's
      status. It is logged with the album and the reason, and is tried again only after the next
      filing that satisfies REQ-6.
- [ ] **NFR-7 (Cost)**: Measuring took 1.8 s per song on average on one core of the user's laptop.
      Each song is measured at filing and again with its album, on `music-convert`, never beside
      another item of that queue. No external request is made.
- [ ] **NFR-8 (Migration)**: New columns are nullable or defaulted, with no backfill. Tracks already
      filed read as not measured, which is what leaves them out of REQ-6.
- [ ] **NFR-9 (Tests where failure is silent)**: Tests must fail when a gain has the wrong sign,
      scale or reference level for its format, when the Opus header's output gain is ignored, when
      the album gain is an average, when a retag drops a gain, when an incomplete album or one with
      an adopted track gets an album gain, and when the album write touches another tag (Article IX).

## GraphQL Contract Delta

All of it is service-token only. `web` and `music` read and send nothing new.

```graphql
"""How the loudness measurement of a filed track ended (178)."""
enum MusicLoudnessOutcome {
  """Measured, and the track gain is in the file."""
  WRITTEN
  """Measured; too quiet for a gain, so none was written (REQ-8)."""
  SILENT
  """Not measured, or a value the tag cannot hold; none was written (NFR-1)."""
  FAILED
}

enum MusicAlbumGainOutcome {
  WRITTEN
  FAILED
}

type MusicAlbumGainFile {
  trackId: Int!
  """Relative to `outputRoot`, extension included."""
  relativePath: String!
  """True: checked and measured with the album, never written (REQ-8)."""
  silent: Boolean!
}

type MusicAlbumGainDetails {
  id: Int!
  """Resolved container path of the destinations root."""
  outputRoot: String!
  """Every track of the album, in playing order."""
  files: [MusicAlbumGainFile!]!
}

type Query {
  musicAlbumGain(id: Int!): MusicAlbumGainDetails!
}

type Mutation {
  musicTrackFiled(
    # …existing arguments unchanged…
    """Null when `adopted` is true. Null otherwise reads as not measured."""
    loudness: MusicLoudnessOutcome
  ): Boolean!

  musicAlbumGainStarted(id: Int!): Boolean!
  """`reasonKey` is set only when FAILED. `written` is the number of files changed."""
  musicAlbumGainFinished(id: Int!, outcome: MusicAlbumGainOutcome!, written: Int!, reasonKey: String): Boolean!
}
```

Rules the SDL cannot express:

- The queue `music-convert` gains a `music-album-gain` job with the payload `{ albumGainId: Int }`.
- `FAILED` can come with `written` above 0, when a later file of the album failed. REQ-13 applies to
  the files that were written.
- Every report is idempotent. A repeated `musicAlbumGainFinished` answers `true` and changes nothing.
- `music-file` reports a filed track once, with its `loudness`. A measurement failure is never a
  `musicFileFailed`.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `musicAlbumGain*` on a run that was deleted; the query or `Started` on one already finished | `GoneException`, `error.music.download_gone` (existing) | none: the worker abandons the item silently |
| `musicAlbumGain*` called without the service token | the existing service-guard refusal | none |
| An acquisition, retag, clean, edition switch or title change while an album gain is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` (existing copy) |
| A file is missing, unreadable, unwritable or cannot be measured | `reasonKey` `error.music.retag_unwritable` (existing), stored and logged | none (NFR-6) |
| Writing the tags failed | `reasonKey` `error.music.retag_failed` (existing), stored and logged | none |
| The audio differs after a write | `reasonKey` `error.music.retag_audio_changed` (existing), stored and logged | none |
| Interrupted by a worker crash twice | `error.music.retag_interrupted` (existing), stored by `api` and logged | none |

What each consumer does with them:

- `worker`: retypes the new types by hand. `download_gone` ends the item with no report. Any other
  refusal is logged and stops the item, as in the retag job.
- `web`: no change. It already shows `retag_running` on every operation listed.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTrack` | `loudness MusicLoudnessOutcome?`: outcome of measuring the file in `filePath`. Reset to null whenever that file is removed or replaced by an adopted one | nullable | No: null means not measured, and REQ-7 leaves those albums out |
| `MusicAlbum` | `gainOwedAt DateTime?`: the album met REQ-6 and its album gain has not started | nullable | No |
| `MusicAlbumGain` (new) | `id`, `albumId` (cascade), `status`, `outcome`, `written`, `reasonKey`, `orphanCount`, `startedAt`, `finishedAt` | `outcome`, `reasonKey`, `startedAt` and `finishedAt` nullable; counters 0 | No |
| `MusicLoudnessOutcome`, `MusicAlbumGainOutcome` (enums) | new | — | No |

No loudness value is stored: the album is measured from its files, and each file holds its own gain.

## Acceptance Criteria

- [x] **AC-1**: Given `music_format` = `opus`, when a track is filed, then `ffprobe` shows
      `R128_TRACK_GAIN` and no `REPLAYGAIN_*` tag in the library file, and its value divided by 256
      is within 0.2 dB of -23 minus the integrated loudness FFmpeg's `ebur128` filter prints for that
      same file.
- [x] **AC-2**: Given one track filed as MP3, one as FLAC and one as M4A, then `ffprobe` shows
      `REPLAYGAIN_TRACK_GAIN` and `REPLAYGAIN_TRACK_PEAK` and no `R128_*` tag in each, and each gain
      is within 0.2 dB of -18 minus the loudness `ebur128` prints for that file.
- [x] **AC-3**: Given a loud and a quiet track, when both are filed, then the loud one has the lower
      gain.
- [x] **AC-4**: Given an Opus album acquired whole, when its last track is filed, then within 3
      minutes every file carries the same `R128_ALBUM_GAIN`, within 0.2 dB of -23 minus the loudness
      `ebur128` prints for all the tracks joined with FFmpeg's `concat` filter, and its other tags
      and picture are unchanged.
- [x] **AC-5**: Given a complete album with an album gain, when one track is replaced by another
      video, then once it is filed every file carries one same, newly measured `R128_ALBUM_GAIN`.
- [x] **AC-6**: Given a file with both gains, when an owner uses "Actualizar etiquetas", and then an
      administrator uses "Rehacer portadas de la biblioteca", then both gains have the same values
      after each.
- [x] **AC-7**: Given an album filed before this spec, when the stack is upgraded and restarted, then
      no file of it changes (`sha256sum`). When an owner then uses "Actualizar etiquetas", no
      loudness tag appears.
- [x] **AC-8**: `bin/npm worker run test` passes a test with an Opus file whose header has a non-zero
      output gain, and the written gain accounts for it.
- [x] **AC-9** (failure): Given an album with one track in `ERROR`, or one adopted track, when the
      others are filed, then they carry a track gain and no album gain, and the adopted file's
      `sha256sum` is unchanged.
- [x] **AC-10** (failure): Given a silent track in an album, when the album is filed, then that track
      reads `COMPLETED` with its other tags and no loudness tag, the worker log says why, and the
      other tracks carry the album gain.
- [x] **AC-11** (failure): Given a track whose measurement fails, when it is filed, then it reads
      `COMPLETED` with no loudness tag, the worker log says why, and its album gets no album gain.
- [x] **AC-12** (failure): Given a complete album with one file made read-only before the album gain
      runs, then no file of the album changes, the log names that file, and every track still reads
      `COMPLETED`.
- [x] **AC-13** (failure): Given `docker kill` on the `worker` during an album gain, when it boots,
      then the run starts again and AC-4 holds. Killed again on the same run, it ends as failed and
      the album can be retagged.

**Verification status** (2026-12-24, dev stack): every criterion seen holding. AC-1 and AC-3 to AC-6
on real YouTube downloads. For AC-2, AC-10 and AC-13 the downloaded file was replaced by synthetic
audio while the `worker` was stopped, so conversion and filing ran as usual. AC-8 and AC-11 by the
`worker` tests. AC-13's two halves were seen on two separate runs.

## Out of Scope

- **Files already in the library.** No pass, no button, and a retag adds nothing. Blaster measures
  those songs. One consequence: replacing a single track of an old album gives that track a track
  gain and the album no album gain.
- **Changing the volume of the audio.** Nothing is re-encoded or normalised; the tag is advice to the
  player.
- **Making players use the gain.** Blaster applies it in its own later spec (`010` in its roadmap).
  Jellyfin and Plex are not changed.
- **Writing the gain into the Opus header.** Every player would obey it, wanted or not, and it would
  hide the original level.
- **Showing the gain or its progress in `web`.** The work takes seconds per album and needs no
  decision from the user.
- **Avoiding a second phone transfer.** The album gain changes files that may already have been sent,
  so a phone may receive a new album's songs twice. Holding the sync until the gain is written would
  make every new song wait for its whole album.
- **Films and episodes.** Music only.
