---
title: Music Loudness Gain — Implementation Plan
spec_version: 0.3.0
last_updated: 2026-12-24
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music Loudness Gain (`plan.md`)

## Approach

Two writes, at two moments, sharing one measuring module and one tag writer.

**Track gain.** The filing job already copies the track to a `.part`, tags it and compares its audio
packets. It gains one measurement on that `.part`, and the gain goes into the same tag write. `api`
learns the outcome through one new argument of `musicTrackFiled`.

**Album gain.** When a filing completes an album, `api` stamps `MusicAlbum.gainOwedAt` in the
transaction that records the file. A one-minute sweep, the shape of `MusicOwedRetagService`, starts a
`MusicAlbumGain` run once the album is idle. The run is **one job for the whole album**, because the
loudness has to be measured over all its files at once and nothing may be written until all pass.

What is reused:

- `python/music_tag.py` and `write-tags.ts` stay the only tag writer. The script decides between R128
  and ReplayGain, since it already tells Opus from Vorbis by content (`path_is_opus`).
- `audioPacketMd5`, `runFfmpegCapture`, `sendOrStop` and `deliverReport` in the `worker`.
- `MusicAcquisitionService.isRetagging` in `api`. Every operation REQ-10 lists already goes through
  it, directly or by `assertNotRetagging`/`MusicRetagService.busyReason`. Making it count an open
  gain run as well refuses them all with `retag_running`, with no new check at any caller.

**Alternatives rejected.** Making the album gain a kind of `MusicAlbumRetag` was rejected: a retag is
one job per track, and its progress shows on the album page, which the spec leaves out. Working the
album loudness out from stored per-track values was rejected because EBU R128 gates over the whole
programme, so an average is wrong (REQ-6).

### Measured on 2026-12-24

Synthetic audio, FFmpeg 9.1 from the published worker image, in a throwaway container:

- `concat` + `ebur128` over 80 files of 4 minutes took 1 min 53 s and 90 MB of memory.
- An Opus header gain of -6 dB lowered the reading from -8.4 to -14.4 LUFS, so FFmpeg applies it.
- A silent file, or one shorter than the first gating block, reads exactly `-70.0`.
- Upmixing a mono file to stereo keeps its loudness but lowers its peak by about 3 dB. The peak is
  therefore read from each file with `astats`, before any conversion.
- A missing input makes FFmpeg exit non-zero.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | orchestrator | Amend Article XII through `/constitution` (NFR-3). Nothing is implemented before it |
| 2 | orchestrator | Copy the contract delta into `docs/spec/graphql-contract.md` |
| 3 | `api` | Migration, contract, eligibility, sweep, run |
| 3 | `worker` | Measuring, tag writer, filing change, album job |
| 4 | orchestrator | Live pass with both slices, then the docs |

The two slices of step 3 can run **in parallel**: the contract is frozen, and each has its own tests.
They ship together, under one `PERCEPTOR_TAG`.

The amendment of step 1: exception 4 gains a ninth case, the album gain `api` starts by itself, which
writes only the loudness tags of files Perceptor filed. Its Check gains two lines: runs are created
only by `MusicAlbumGainService`'s sweep, for an album marked by a filing, and `writeAlbumGain` is
called outside tests only in `music-album-gain.job.ts`.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. What an implementer
will want to change and must not:

- **`loudness` is nullable.** Null is not an error. It reads as "not measured", which is right for an
  adopted file.
- **The loudness value is not reported.** Only the outcome is. `api` has no use for the number.
- **`silent` files are still listed.** The worker checks and measures them with the album, and skips
  them only when writing.
- **`FAILED` with `written` above 0 is legal.** `api` must still notify and mark the phones.
- **Refusals say `retag_running`.** A new key would need `web`, which is not in this feature.

## Migrations

One migration, owned by `api`:

1. `music_loudness_gain`: `MusicTrack.loudness` and `MusicAlbum.gainOwedAt`, both nullable, the
   `music_album_gains` table and the two enums.
2. Backfill: none, on purpose. Null is what keeps albums filed before this spec out of REQ-6.

Reversibility: dropping the columns and the table loses no user data. Files already written keep
their tags, which an older version keeps until a full retag clears them.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Wrong sign, scale or reference level | Files play at the wrong level; no error | Tests against real files for all five formats, compared with an independent `ebur128` reading |
| A retag drops the gains | Songs lose the gain after any title or cover edit; no error | `keepLoudness` in the retag job, tested on every format |
| `loudness` survives a clean or an adoption | An album with an unmeasured or adopted track gets an album gain | Reset in the same write that changes `filePath`, at the two places that do; each tested |
| The filing measures but `api` never stamps the album | No album gain, ever; nothing logged | Eligibility is a pure helper with its own tests; the run's creation is logged |
| Album peak read after the mix to stereo | Mono songs may clip in players that trust the peak | Peak per file, before conversion |
| FFmpeg's summary changes format | Every measurement fails; songs are filed without gains | The parser fails closed, the log names the file, and a test runs the real FFmpeg |
| An open run survives a worker crash | The album refuses every operation for good | `reconcileOrphans` on worker boot, one retry, then failed |
| Album removed or folded while a run is open | A job writes to files the album no longer owns | Withdrawn in `unwindForAlbums`; the fold reads an open run as busy |
| A crash in the middle of a tag write | One damaged file, no copy | The risk exception 4 already accepts; the packets are compared after each write |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm worker run build
bin/npm worker test
bin/comments api
bin/comments worker
```

The six commands are independent and can run at the same time. Then the live pass, on the dev stack,
whose music goes to `Music-dev`:

1. Set the format to Opus, acquire a short album and wait up to 3 minutes. Read the tags with
   `ffprobe` and compare them with `ebur128` (AC-1, AC-3, AC-4).
2. "Actualizar etiquetas", then "Rehacer portadas de la biblioteca", and read the tags again (AC-6).
3. Replace one track with another video (AC-5).
4. File one track each as MP3 and FLAC, and an M4A with conversion off (AC-2).
5. An album with a track in `ERROR`, and one with an adopted track (AC-9).
6. Upload a silent file as one track of an album (AC-10).
7. Stop the `worker`, make one file of a complete album read-only and start it again (AC-12). Then
   `docker kill` the `worker` during a run, once and twice (AC-13).
8. `sha256sum` of an album filed before the upgrade, before and after it, then "Actualizar
   etiquetas" (AC-7).

AC-8 and AC-11 are proven by the worker's tests.
