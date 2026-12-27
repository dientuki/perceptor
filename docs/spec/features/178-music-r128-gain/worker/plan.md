---
title: Music Loudness Gain — worker slice
service: worker
last_updated: 2026-12-24
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music Loudness Gain — `worker` (`worker/plan.md`)

## Scope

The `worker` measures loudness, writes the track gain while filing, writes the album gain when `api`
asks for it, and keeps both through every retag. It does not decide which albums get an album gain:
`api` does, and sends the whole list of files. `music` and `web` are not touched.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/loudness.ts` | New | Measures one file, or an album as one programme |
| `python/music_tag.py` | Modified | Writes, keeps and replaces loudness tags in the four containers |
| `src/music/write-tags.ts` | Modified | `loudness` and `keepLoudness` inputs; new `writeAlbumGain` |
| `src/jobs/music-file.job.ts` | Modified | Measures the `.part`, passes the gain, reports the outcome |
| `src/jobs/music-retag.job.ts` | Modified | Sends `keepLoudness: true` on a full retag |
| `src/jobs/music-album-gain.job.ts` | New | The album run |
| `src/api/music-file-reports.ts` | Modified | `musicTrackFiled` sends `loudness` |
| `src/api/music-album-gain-reports.ts` | New | The query and the two mutations |
| `src/queue/types.ts`, `src/index.ts` | Modified | The `music-album-gain` job and its dispatch |

No Dockerfile change: FFmpeg and mutagen are already in the image, and `python/` is already copied.

## Existing code to reuse

- `src/ffmpeg/capture.ts` (`runFfmpegCapture`) — spawning, cancellation and `stderr`.
- `src/music/audio-packet-md5.ts` — the check before and after each write.
- `src/music/run-python.ts` through `write-tags.ts` — never a second Python script.
- `path_is_opus` in `music_tag.py` — chooses the tag family by content, which also covers Opus inside
  an `.ogg` (REQ-2).
- `replace_mp3_cover` and its siblings — the model for changing one thing and keeping every other
  tag: `translate=False` and the file's own ID3 version for MP3.
- `src/jobs/music-retag.job.ts` — the pre-checks and the `sendOrStop` flow the album job follows.
- `src/api/deliver-report.ts` — every report.
- `ERROR_MUSIC_RETAG_UNWRITABLE`, `_FAILED` and `_AUDIO_CHANGED`. No new key.

## Steps

1. **`loudness.ts`.** One FFmpeg run over 1..n files, logging at `info`. Per input: `[i:a:0]`, then
   `astats=measure_perchannel=none:measure_overall=Peak_level`, then `aformat` to float, 48 kHz,
   stereo. Then `concat=n=<n>:v=0:a=1` and `ebur128=framelog=quiet`. For one file, skip `aformat` and
   `concat`.
   - Loudness is the `I:` value of the `ebur128` summary. Peak is the highest `Peak level dB` over
     the inputs, as `10^(dB/20)`; `-inf` counts as 0.
   - An `I` of -70.0 or lower means silent. Any other non-finite or missing value, a peak count that
     differs from the number of inputs, or a non-zero exit is a failure.
   - Keep `dualmono` off: a mono file is measured as FFmpeg measures it by default, which is also
     what the acceptance criteria compare with.
   - Return a union of measured (`lufs`, `peak`) and silent; throw on failure. A cancellation throws
     `EncodeCancelledError`.
2. **`music_tag.py`.** One function turns (`lufs`, `peak`, scope) into the tags of the family:
   - Opus: `R128_<SCOPE>_GAIN` = `round((-23 - lufs) * 256)`, as a plain integer.
   - Others: `REPLAYGAIN_<SCOPE>_GAIN` = `-18 - lufs` as `%.2f dB`, and `REPLAYGAIN_<SCOPE>_PEAK` as
     `%.6f`. MP3 uses `TXXX` with those upper-case descriptions; M4A uses the freeform names in lower
     case, as players expect.
   - *Full write*: an optional `loudness` adds the track tags. `keepLoudness` keeps the existing
     loudness tags of both scopes and both families, matched without case, as `keepProvenance` does.
   - *`albumGainOnly` mode*: replace the album tags and keep every other tag and picture as read.
     Running it twice gives the same file tags.
3. **`write-tags.ts`.** Carry the two inputs. Add `writeAlbumGain({ path, lufs, peak }, signal)`.
4. **`music-file.job.ts`.** After the first packet hash and before the tag write, measure the
   `.part`. Outcome `WRITTEN`, `SILENT` or `FAILED`; the last two log the final path and the reason
   and file the track without a gain. `EncodeCancelledError` is rethrown, never read as `FAILED`.
   Every adoption reports `loudness: null` and measures nothing.
5. **`music-retag.job.ts`.** Add `keepLoudness: true` to the full write. The cover-only write already
   keeps every other tag.
6. **`music-album-gain.job.ts`.** Claim and start through `sendOrStop`. Then:
   1. For every file, silent ones included: inside `outputRoot`, a regular file and not a link,
      readable and writable, a known container, and its packet hash.
   2. Measure all the files as one album.
   3. If any of that fails, report `FAILED`, `retag_unwritable`, `written: 0`, having written nothing.
   4. For each file that is not silent, write the album gain and compare the packet hash. Count the
      file in `written` as soon as the write succeeded. A failed write ends the run with
      `retag_failed`, a different hash with `retag_audio_changed`; neither writes again.
   5. Report `WRITTEN` with the count.
7. **Queue and dispatch.** `{ albumGainId }` on `music-convert`, dispatched by name in `src/index.ts`
   beside `music-retag`. A malformed payload is logged and discarded.

## Contract obligations

Consumes the delta in `../spec.md`, retyped by hand:

- `musicTrackFiled(id, relativePath, adopted, loudness)`: `loudness` is `null` exactly when `adopted`
  is true.
- `musicAlbumGain(id)`: `id`, `outputRoot`, `files { trackId relativePath silent }`.
- `musicAlbumGainStarted(id)` and `musicAlbumGainFinished(id, outcome, written, reasonKey)`:
  `reasonKey` only when `FAILED`.

Errors: `error.music.download_gone` from any of the three ends the job silently. Any other keyed
refusal is logged and stops the job. An unkeyed failure is retried by `deliverReport`, as today. A
failed measurement is never sent as `musicFileFailed`.

The delta is read-only. If it is wrong, stop and report.

## Tests

A wrong gain raises no error anywhere, so these run the real FFmpeg and the real mutagen, skipped
with a logged reason when the tools are missing, like `write-tags.spec.ts`. Generate short samples
(a few seconds) so the suite stays fast.

- `loudness.spec.ts` — the Opus header's output gain ignored (rewrite the header with mutagen's
  `OggPage`, AC-8); an album read as an average (one loud and one quiet file, against a joined
  reference); mixed sample rates and mono with stereo; the peak of a mono file lowered by the mix;
  silence and a very short file not read as silent; a missing or unreadable file not failing.
- `write-tags.spec.ts` (extend) — for Opus, Vorbis, MP3, FLAC and M4A: the wrong sign, scale,
  reference level or family; a gain already in the source surviving a filing; a retag that drops
  either gain; an album write that changes any other tag, the picture, the audio packets or the Opus
  header; an album write run twice leaving duplicates.
- `music-file.job.spec.ts` (extend) — a failed or silent measurement blocking the filing (AC-11);
  a cancellation read as a failure or leaving the `.part`; an adopted file measured.
- `music-retag.job.spec.ts` (extend) — a full retag sent without `keepLoudness`.
- `music-album-gain.job.spec.ts` — a real `mkdtemp` tree: a file written although another is
  read-only, missing, a link or outside the root; a silent file written; a second write after a hash
  mismatch; a wrong `written`; a report sent after `download_gone`.

`music-album-gain-reports.ts` and the dispatch need none: they hold no decision.

## Done when

```bash
bin/npm worker run build    # 0 errors
bin/npm worker test         # all suites pass, none of the new ones skipped
bin/comments worker         # passes
```
