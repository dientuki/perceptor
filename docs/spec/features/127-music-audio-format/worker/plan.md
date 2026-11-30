---
title: Music audio format and downward-only conversion — worker slice
service: worker
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music audio format and downward-only conversion — `worker` (`worker/plan.md`)

## Scope

`worker` consumes the new `music-convert` queue, one job per `MusicTrackDownload` row. For each job
it does the following:

1. reads `musicConvertDetails` from `api`;
2. probes the downloaded file with `ffprobe`;
3. decides `CONVERTED` / `REMUXED` / `KEPT` (spec REQ-2, REQ-3, REQ-5, REQ-6);
4. writes the final file beside the input under the agreed temporary name and renames it into place;
5. reports the final file's facts with `musicTrackConverted`, or a failure with `musicConvertFailed`.

It listens on `music-convert:cancel` to abort a running conversion.

`worker` does **not** delete the downloaded input file. `api` does that after recording the final
one (`../plan.md` § Contract Freeze). It never writes tags or covers (M4) and never touches the
destinations root. It does not decide which tracks are converted, when, or what a Retry means:
`api` owns all of that. The video encode path, `src/ffmpeg/`'s rules and the `ffmpeg` agent's
corpus are untouched. Music conversion rules live in their own folder, `src/music/`, so they are
not mixed into the video track-selection rules the `ffmpeg` agent owns.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | the copy of `api`'s `MUSIC_CONVERT_QUEUE`/`MUSIC_CONVERT_JOB`/`MusicConvertJob { trackDownloadId }`/`MUSIC_CONVERT_CANCEL_CHANNEL`/`MusicConvertCancelMessage` |
| `src/music/decide-conversion.ts` (+ `.spec.ts`) | New | pure: probe streams + `targetFormat` + `conversionEnabled` → `{ outcome, codec, extension, ffmpegFormat, args }` or `KEPT` |
| `src/music/convert-args.ts` (+ `.spec.ts`) | New | pure: the FFmpeg argv for a remux or a conversion (REQ-4) |
| `src/jobs/music-convert.job.ts` (+ `.spec.ts`) | New | the handler: details → started → probe → decide → run → rename → report; cancellation; `download_gone` |
| `src/api/music-convert-reports.ts` | New | `musicConvertDetails`, `musicConvertStarted`, `musicTrackConverted`, `musicConvertFailed`, hand-typed |
| `src/encode/cancellation.ts` | Modified | generalized into a keyed registry; the existing exports keep working for `encode.job.ts` |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `error.music.convert_failed`, `error.music.convert_unreadable` (and `download_gone` if not present) |
| `src/index.ts` | Modified | a seventh `Worker` on `music-convert` (concurrency 1, constructed after `encodeWorkerStarted`), and a subscription to `music-convert:cancel` |
| `services/worker/CLAUDE.md` | Modified | queue table row and a short section, in the file's own style |

## Existing code to reuse

- `src/ffmpeg/metadata.ts` `getMetadata(path)` is the only probe. Reuse its `KeyedError` on a
  probe failure, mapped to `convert_unreadable`.
- `src/ffmpeg/capture.ts` `runFfmpegCapture(args, signal)` is the abortable spawn: it kills on
  abort and rejects with `EncodeCancelledError`. Do not use `runner.ts`'s `runFfmpeg`, which is the
  video encode with progress, `.working` files and mkvmerge.
- `src/api/deliver-report.ts` `deliverReport(label, send)` wraps every report (NFR-3).
- `src/api/graphql-client.ts` already turns an `extensions.i18n.key` into a `KeyedError`. Recognize
  `error.music.download_gone` by its `key`, as `library-probe.job.ts` does with its own keys.
- `src/encode/cancellation.ts`'s registry pattern (`registerEncode`/`cancelEncode`/
  `releaseEncode`). Turn it into `createCancellationRegistry()` with the existing three functions
  as one instance. The music job gets a second instance. One mechanism, two key spaces
  (Article X).
- The `subtitleEmbedWorker`/`cancelSubscriber` blocks in `src/index.ts` show how a queue `Worker`
  and a pub/sub channel are wired and how a malformed message is discarded with a log.

## Steps

1. **Queue types.** Copy the constants and shapes from `api`'s `src/queue/types.ts` once it lands,
   byte for byte in names (Article VIII).
2. **`decide-conversion.ts`.** Take the first audio stream of the probe. With no audio stream, the
   result is `unreadable`.
   - **Rank by `codec_name`:** lossless (`flac`, `alac`, `pcm_*`, `wavpack`, `ape`, `tta`), then
     efficient lossy (`opus`, `vorbis`, `aac`), then `mp3`. Anything else is `KEPT` as is, with a
     log line naming the codec.
   - **CONVERTED:** conversion is on and the source ranks above the target. Also an `aac` source
     with target `opus` (REQ-5), and a non-FLAC lossless source with target `flac`.
   - **Otherwise the audio is copied** as follows:
     - The standard container is `opus` → `.opus` (Ogg, `-f ogg` but `.opus`), `vorbis` → `.ogg`,
       `aac` → `.m4a` (`-f ipod`), `mp3` → `.mp3`, `flac` → `.flac`.
     - When `format_name` and the extension already match it, the result is `KEPT`, with no file
       written. Otherwise it is `REMUXED`.
   - An unrecognised `targetFormat` reads as `opus`, with a log, the same posture as
     `compressionResolution` (`058`).
3. **`convert-args.ts`.** Every command uses
   `-hide_banner -nostdin -y -i <input> -map 0:a:0 -vn -sn -dn -map_metadata -1 -threads 1`, then
   one of:
   - remux: `-c:a copy -f <fmt>`;
   - FLAC: `-c:a flac -compression_level 8 -f flac`;
   - Opus: `-c:a libopus -b:a 192k -vbr on -ar 48000 -f ogg`;
   - MP3: `-c:a libmp3lame -q:a 0 -f mp3`, plus `-ar 48000` only when the source is above 48 kHz.

   No `-ac`, so the channel count is kept. FLAC keeps the source's sample rate and bit depth
   (`-sample_fmt` only when the source needs it to stay at its depth).

   Metadata is dropped (`-map_metadata -1`). The conversion writes no tags, M4 does. Embedded
   cover streams are dropped by `-map 0:a:0`. The output is the temporary file
   `<input>.convert.part`.
4. **`music-convert.job.ts`.**
   - Get `musicConvertDetails`. A `download_gone` there abandons silently and reports nothing.
   - `musicConvertStarted`.
   - Probe. Any probe failure or no audio stream → `musicConvertFailed(convert_unreadable, true)`.
   - Decide. For `KEPT`, report `musicTrackConverted` with the input file name and the probed
     facts.
   - Otherwise register the cancellation, then `runFfmpegCapture` to the temporary file.
     - A non-zero exit or any write error → remove the temporary file, then
       `musicConvertFailed(convert_failed, true)`.
     - On success, `rename` the temporary file to `<base>.<ext>`, `chmod 0o664` as `passthrough.ts`
       does, probe the final file, and report `musicTrackConverted` with the final name, the
       outcome, `format_name`, `codec_name`, the bitrate in kbps and the duration in ms.
   - **Cancellation:** on `EncodeCancelledError`, remove the temporary file and report nothing.
   - **`download_gone` from any report:** remove the temporary file and the final file this job
     wrote (never the input), then stop.
   - Release the registry entry in `finally`.

   `relativePath` is reported relative to the input's directory, normally just the file name.
5. **`index.ts`.**
   - Add the `music-convert` `Worker` with `concurrency: 1`, after `encodeWorkerStarted` like the
     others. It is its own queue so a conversion never waits behind an hours-long encode (NFR-4).
   - Subscribe the cancel channel: parse `{ trackDownloadId }`, discard a malformed message with a
     log, and abort through the music registry.
6. **Docs.** Add a `services/worker/CLAUDE.md` queue table row and a short "Music conversion"
   section: what decides, the temporary name, and that the input is deleted by `api`, not here.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta (0.1.1), retyped by hand:

- **`musicConvertDetails(id)`** → `{ id, inputPath, targetFormat, conversionEnabled }`. `inputPath`
  is a container path inside the downloads root, so use it as given and never rebuild it.
- **`musicConvertStarted(id)`** → `Boolean`.
- **`musicTrackConverted(id, relativePath, conversion, container, codec, bitrateKbps, durationMs)`**:
  `conversion` is exactly `CONVERTED`/`REMUXED`/`KEPT`. `bitrateKbps` and `durationMs` may be
  `null` when `ffprobe` has none, so send `null`, never `0`.
- **`musicConvertFailed(id, errorKey, retryable)`**: send only `error.music.convert_failed` or
  `error.music.convert_unreadable`, both with `retryable: true`. Never send a raw FFmpeg message.
  `api` alone writes `convert_interrupted` on boot.
- **Errors from `api`:**
  - `error.music.download_gone`: abandon silently, delete what this job wrote, report nothing more.
  - `ApiUnreachableError`: `deliverReport` retries.
  - Any other keyed error on a report: log it with the row id and stop. The row stays
    `convertStartedAt`-set until the next worker boot reconciles it. That is acceptable, because it
    is the same failure mode as a crash.
- **Queue and cancel payload:** `{ trackDownloadId: number }`. Reject anything else with a log.

## Tests

- `src/music/decide-conversion.spec.ts`, **owed** (spec NFR-6, AC-15). The silent failure is a
  library silently re-encoded upward or lossy-to-lossy. The test is table-driven over every source
  codec rank (FLAC, ALAC, PCM, Opus in WebM, Opus in Ogg, Vorbis, AAC in M4A, MP3, unknown) ×
  target (`flac`/`opus`/`mp3`/garbage) × conversion on/off. It asserts the outcome and the
  extension, including `KEPT` versus `REMUXED`.
- `src/music/convert-args.spec.ts`, **owed**. A wrong argv silently produces CBR instead of V0, a
  wrong bitrate, a raised sample rate or a container FFmpeg guesses from the `.part` extension.
  Assert the whole argv per target.
- `src/jobs/music-convert.job.spec.ts`, **owed**, with `api` calls and FFmpeg stubbed. It defends
  against these silent failures:
  - deleting the input;
  - leaving a `.convert.part` after a failure or a cancel;
  - reporting after a cancel;
  - not deleting the output on `download_gone`;
  - reporting a final name with the wrong extension.
- `src/encode/cancellation.spec.ts` (extend): the two registries do not see each other's ids. An
  id collision between a `processJobId` and a `trackDownloadId` would abort the wrong process with
  no error.
- Not owed: the `index.ts` wiring and `music-convert-reports.ts` (thin GraphQL calls, exercised by
  the job spec).

## Done when

```bash
bin/cli worker npx --no tsc --noEmit
bin/npm worker run test
bin/comments worker
bin/cli worker sh -c "ffmpeg -hide_banner -encoders | grep -E 'libmp3lame|libopus|flac'"
```

All pass, and the last command lists all three encoders.
