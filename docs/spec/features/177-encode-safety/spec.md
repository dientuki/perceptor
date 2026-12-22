---
title: Encode Safety
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-22
last_updated: 2026-12-22
status: Approved
services: [api, web, worker]
---

# SPEC: Encode Safety (`spec.md`)

## Context & Goal

A transcode cannot be undone. When it finishes, the worker reports `encodeCompleted` and then
removes the torrent and the download (`services/worker/src/jobs/cleanup-source.ts`). The only
evidence that the new file is good is that `ffmpeg` and `mkvmerge` exited 0 and that the working
file exists (`services/worker/src/ffmpeg/runner.ts`). Nothing compares the result with its source. A
file that ends early, lacks a track or does not decode is filed as `COMPLETED` and its source is
deleted. When the encode replaces a file the library already held, the final `rename` also overwrites
that older, good file. The subtitle remux already refuses to do this: `101` checks its result
(`services/worker/src/subtitles/verify-embed.ts`) before replacing anything.

There is also no way to say "leave this one alone". `032`'s `compression_enabled` turns FFmpeg off for
the whole installation or not at all. A user with one title that encodes badly, or one they want to
keep as released, has to flip the switch for everybody, wait for that job, and flip it back.

Once this ships, an encoded film or episode is checked against its source before it takes its place
in the library. A bad result fails the job with a readable error: the source is still there, and so is
any file the library already held. Any owner can also mark a film or a series "No recodificar", and
its files are then renamed and moved without FFmpeg, as `032` does for the whole installation. The two
halves meet: when a title fails the check again after a retry, the mark is the way to get it into the
library. Pipeline stage touched: **Transcode**, fed by **Register title in DB** (a column) and
**Browse library** (the control on the detail page).

## Requirements

### Functional Requirements

**Checking the output**

- [ ] **REQ-1 (Check before placing)**: Every file FFmpeg produced for a film or an episode must be
      checked before it takes its final name in the library. This includes one whose video was only
      copied. The check is always on and has no setting.
- [ ] **REQ-2 (Tracks)**: The output must hold exactly the video, audio and subtitle tracks the encode
      decided to write, in the same number per type and with the same audio and subtitle languages. A
      track the selection rules dropped on purpose (`011`, `031`, `070`, `102`, `110`, `118`) is not
      missing.
- [ ] **REQ-3 (Duration)**: The video track and each audio track of the output must end where the
      matching source track ends, or at the cut when `098` or `099` trimmed the file, within the
      tolerance of NFR-2. Ends must be read from the tracks' own packets, never from duration tags.
      Subtitle tracks are checked for presence only, since their last cue says nothing about length.
- [ ] **REQ-4 (Readable samples)**: Short stretches at the start, the middle and the end of the output
      must decode, video and every audio track, with no decoding error and at least one decoded frame
      per track in each stretch where the source has data for it.
- [ ] **REQ-5 (Failure)**: If any check fails, or the output cannot be read at all, the job must fail
      with `error.encode.output_invalid`, naming what differed. It must not be retried automatically.
- [ ] **REQ-6 (Nothing lost)**: After such a failure, the source files must be untouched, the rejected
      output must be gone, and a file the library already held for that title must be unchanged, byte
      for byte. The title must not read `COMPLETED` on account of the rejected file.
- [ ] **REQ-7 (Retry)**: Play or Retry on the failed row must encode again from the kept source without
      downloading, as `065` and `095` do for any other encode failure.
- [ ] **REQ-8 (Season packs)**: In a pack, one episode failing the check must not stop or undo the
      others, and its input must survive when the rest of the pack finishes.
- [ ] **REQ-9 (Source that cannot be measured)**: When a source track's end cannot be read from its
      packets, its declared duration must be used. With neither, only that track's duration
      comparison is skipped, and the worker logs it. The other checks still apply.
- [ ] **REQ-10 (Cancellation)**: Stopping, discarding or deleting while the check runs must behave as
      it does during the encode (`047`, `095`, `097`): the check ends, nothing is placed in the library
      and no failure is reported.

**Leaving a title as it is**

- [ ] **REQ-11 (Per-title mark)**: A film and a series must each carry a "No recodificar" mark, off by
      default. Any owner can change it from the title's detail page. It belongs to the title, not to
      each owner, because all owners share one file, as with `contentKind` and `grainMode`. An episode
      reads its series' mark.
- [ ] **REQ-12 (Effect)**: With the mark on, a job must behave exactly as with `compression_enabled`
      off (`032`): no FFmpeg, the original container and tracks kept, the file renamed and moved to its
      layout-correct destination. A Blu-ray playlist is still assembled first (`100`).
- [ ] **REQ-13 (Combination)**: A file is encoded only when the installation setting is on **and** the
      title's mark is off. The mark cannot force an encode on an installation that has compression off.
- [ ] **REQ-14 (When it applies)**: The mark must be read when the worker starts the job, never stored
      on it. A change therefore applies to queued jobs and to the next retry. It does not affect an
      encode already running or a file already in the library.
- [ ] **REQ-15 (Shown truthfully)**: `/downloads` and the detail page panel must not show an encode
      progress bar for a title that will not be encoded, as they already do when the installation
      setting is off.
- [ ] **REQ-16 (Way out)**: A row whose last error is `error.encode.output_invalid` must tell the user
      they can retry, or mark the title "No recodificar" and retry to keep the original.

**Moving without FFmpeg**

- [ ] **REQ-17 (Copy checked)**: When a file is filed without FFmpeg and has to be copied to another
      filesystem, the copy's size must equal the original's before the original is removed. A mismatch
      fails with the existing `error.encode.move_failed` and keeps the original.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Cost)**: The check must not decode the whole file. Reading track ends may read the
      file's packets, but only the samples of REQ-4 are decoded. The time it adds must be measured on
      one real film and one real episode and recorded in `docs/spec/history.md`.
- [ ] **NFR-2 (Tolerance is measured)**: The starting tolerance is 2 s per track. Before this spec is
      `Implemented`, it must be tried on real encodes covering at least a film, an episode, a trimmed
      file (`098` or `099`), a deinterlaced DVD source and a file whose tracks end apart. If a good
      file is rejected, the number changes here, with the measurement.
- [ ] **NFR-3 (Library safety)**: The check must run on the scratch file the worker already owns
      (`<final>.part.<ext>`) or earlier. No new exception to Constitution Article XII is needed, and
      nothing may be deleted from the library.
- [ ] **NFR-4 (Sample encodes)**: With `ENCODE_SAMPLE_SECONDS` set, the expected end is the sample's,
      so a development encode is not rejected.
- [ ] **NFR-5 (Tests)**: Each rule of REQ-2, REQ-3 and REQ-4 must have a test that fails when that rule
      is removed (Article IX), and so must the order in REQ-1: a rejected output never reaches its
      final name.
- [ ] **NFR-6 (Migration)**: The new columns are non-null and `false` by default, with no backfill.
      Existing titles keep encoding as before.

## GraphQL Contract Delta

```graphql
type Movie {
  """True when this film is filed without re-encoding (177 REQ-11)."""
  skipEncode: Boolean!
}

type Show {
  """True when this series' episodes are filed without re-encoding (177 REQ-11)."""
  skipEncode: Boolean!
}

type Mutation {
  setMovieSkipEncode(movieId: Int!, skipEncode: Boolean!): Movie!
  setShowSkipEncode(showId: Int!, skipEncode: Boolean!): Show!
}
```

Two existing fields keep their name and type and change meaning, from "the installation setting" to
"the installation setting is on and the title is not marked" (REQ-13):

- `EncodeJobDetails.compressionEnabled`: the worker already files without FFmpeg when it is `false`,
  so it needs no new field.
- `Download.compressionEnabled`: `web` already hides the encode progress when it is `false`. Music rows
  keep today's value.

Both mutations take a user principal and are owner-only, like `setMovieGrainMode` and
`setShowGrainMode`.

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| Film not owned by the caller | `error.movie.not_found` (existing) | existing copy |
| Series not owned by the caller | `error.show.not_available` (existing) | existing copy |
| Media type disabled (`045`) | existing `assertEnabled` key | existing copy |
| Output rejected (worker, via `encodeFailed`) | `error.encode.output_invalid` (`{detail}`, new) | `El archivo codificado no coincide con el original y se descartó: {detail}` |
| Copy without FFmpeg has the wrong size (worker, via `encodeFailed`) | `error.encode.move_failed` (`{detail}`, existing) | existing copy |

`{detail}` is technical English text from the worker, like the `{stderr}` of `ffmpeg_failed`.

Consumers:

- `web`: adds the control to both detail pages. A failed save is shown inline and the control goes back
  to its stored value. `output_invalid` renders through the existing `Download.lastError` path, on the
  parent row and on a pack's child row, with REQ-16's hint. Both locales get the new copy.
- `worker`: reports `output_invalid` through the existing `encodeFailed`. No query changes.
- `music`: not a consumer.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `Movie` | add `skipEncode Boolean` | non-null, `false` | No |
| `Show` | add `skipEncode Boolean` | non-null, `false` | No |

## Acceptance Criteria

- [x] **AC-1**: Given a normal film, when its encode finishes, then the file is in the library, the
      title reads `COMPLETED`, the download is cleaned up as today, and the worker log shows the check
      passed.
- [x] **AC-2** (failure path): Given an encode whose output is cut short on purpose, when it finishes,
      then the row reads `ERROR` with the `output_invalid` message, the source is still in the
      downloads folder, and the library folder holds neither the file nor a `.part`.
- [x] **AC-3** (failure path): Given an output missing one audio track the encode meant to write, when
      it is checked, then the job fails with `output_invalid` and the detail names the audio tracks.
- [x] **AC-4** (failure path): Given an output with damaged data inside a sampled stretch, when it is
      checked, then the job fails with `output_invalid`.
- [x] **AC-5** (failure path): Given a film that already has a file in the library and a replacement
      whose output is rejected, then `sha256sum` of the library file is the same before and after.
- [x] **AC-6**: Given AC-2's row, when Play is pressed with the cause removed, then the file is encoded
      and filed with no new download.
- [ ] **AC-7**: Given a season pack where one episode is rejected, then the others are `COMPLETED`, and
      the rejected episode's input is still on disk and can be retried on its own.
- [ ] **AC-8**: Given a file trimmed by `098` or `099`, when it is checked, then it passes.
- [x] **AC-9**: Given a film marked "No recodificar" with compression on, when its download finishes,
      then `ffprobe` shows the library file with the source's codecs and tracks, its extension is the
      source's, and the job's `ffmpegCommand` is empty.
- [ ] **AC-10**: Given a series marked "No recodificar", when a season pack finishes, then every episode
      is filed without FFmpeg, while an unmarked title downloaded at the same time is encoded.
- [ ] **AC-11**: Given a queued job, when its title is marked before the worker starts it, then it is
      filed without FFmpeg.
- [x] **AC-12**: Given AC-2's row, then it shows the hint of REQ-16, and marking the title and pressing
      Play files the original.
- [x] **AC-13**: Given a marked title, then its row in `/downloads` shows no encode progress bar, and an
      unmarked title's row still does.
- [ ] **AC-14**: Given a user who does not own the film, when they call `setMovieSkipEncode`, then they
      get `error.movie.not_found` and the value does not change.
- [ ] **AC-15**: Given Stop pressed while the check runs, then the row reads `PAUSED`, nothing is in the
      library, and Play encodes it again.
- [x] **AC-16** (failure path): Given a marked title whose library is on another filesystem and a copy
      that ends with a different size, then the job fails with `move_failed` and the original is still
      in the downloads folder.

## Out of Scope

- **Picture and sound quality.** The check proves the file is complete and readable, not that it looks
  good. A score such as VMAF needs a full decode of both files.
- **Damage outside the samples.** Decoding the whole file would add a full CPU pass to every title. The
  user chose samples on 2026-12-22.
- **A source that arrives broken.** The output is compared with what the source really holds. If the
  release itself ends early, a faithful encode of it passes.
- **Filing the original automatically after a rejection.** The user decides, through REQ-16. Doing it
  silently would put unnormalized files in the library and hide a broken encode rule.
- **Marking a single episode or season.** The series is the unit, as for `grainMode`.
- **Files already in the library.** They have no source left to compare with.
- **Encoding one title when the installation has compression off.** See REQ-13.
- **Notifications.** A rejection shows on the row. Telling the user elsewhere is its own feature.
- **Music.** `music-file` already compares the audio packets before placing a track (`128`).
