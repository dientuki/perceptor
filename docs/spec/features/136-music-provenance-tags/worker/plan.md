---
title: Music Provenance Tags — worker slice
service: worker
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Music Provenance Tags — `worker` (`worker/plan.md`)

## Scope

The worker does two things for this feature.

- **Measures the source.** On the downloaded input it already probes in `music-convert`, it
  measures codec, bitrate, bitrate mode (MP3 only), bit depth and sample rate, and reports them on
  `musicTrackConverted`.
- **Writes the tags.** In `music-file`, it writes the five `PERCEPTOR_*` tags in each container's
  native form: the four `provenance*` values `api` sends, plus `PERCEPTOR_VERSION` from its own
  image.

It does **not** format the quality string, apply any codec default, build the YouTube URL or the
source path, or decide `ENCODED_AT`. `api` does all of that (`../plan.md` § Contract Freeze).

`services/worker/src/music/write-tags.ts` and `write-tags.spec.ts` carry **uncommitted user
changes** (`capitalizeGenre`). Build on the working tree as it is. Never `git checkout` or reset
those files.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/mp3-bitrate-mode.ts` | New | `readMp3BitrateMode(path)` returns `'CBR' \| 'VBR' \| null` |
| `src/music/mp3-bitrate-mode.spec.ts` | New | byte fixtures |
| `src/music/source-facts.ts` | New | pure `sourceFacts(metadata)`: codec, bitrate kbps, bit depth, sample rate from the probe |
| `src/music/source-facts.spec.ts` | New | probe fixtures |
| `src/jobs/music-convert.job.ts` | Modified | computes source facts from the input probe it already has, and sends them on every outcome |
| `src/api/music-convert-reports.ts` | Modified | `MusicConvertedFacts` and the mutation gain the five arguments |
| `src/api/music-file-reports.ts` | Modified | query selects the four `provenance*` fields |
| `src/music/write-tags.ts` | Modified | `MusicFileTags` gains the four fields; the request gains `version` and sanitized values |
| `python/music_tag.py` | Modified | writes the five tags per container |
| `src/music/write-tags.spec.ts` | Modified | read-back per container |
| `src/jobs/music-convert.job.spec.ts` | Modified | facts are sent and come from the input, not the output |

## Existing code to reuse

- `music-convert.job.ts` `getMetadata(inputPath)` is the one probe of the input. Derive source facts
  from that `metadata`, never a second ffprobe, and never from the converted output's
  `probedFacts`. Reuse `positiveInt` for every number (no `0`, no NaN).
- `src/tags/perceptor-tags.ts` `sanitizeTagValue` applies REQ-5 (control characters, trim, 500
  characters). Apply it to every provenance value before handing them to Python. Do not write a
  second sanitizer.
- `src/version.ts` `perceptorVersion()` is `PERCEPTOR_VERSION` or `dev` (`123` NFR-5).
- `music_tag.py`'s existing `put`/`txxx`/`freeform` helpers and `present()` mean that an omitted or
  empty value is never written. The provenance tags go through the same helpers, in the same pass,
  after every old tag has been cleared.
- `music-file.job.ts`'s packet-hash before/after check stays as it is; it already covers the new
  tags (NFR-2).

## Steps

1. `source-facts.ts`, from the first audio stream:
   - `codec_name` lower case;
   - bitrate: stream `bit_rate`, else format `bit_rate`, in kbps;
   - bit depth: `bits_per_raw_sample`, else `bits_per_sample`, only when > 0;
   - `sample_rate` in Hz.

   Each field is null when absent. Bitrate is reported for lossless too; `api` ignores it there.
2. `mp3-bitrate-mode.ts`, run only when the codec is `mp3`:
   - read the first 64 KiB;
   - skip an ID3v2 tag (the size is synchsafe, bytes 6–9, plus 10, plus 10 more if the footer flag
     is set);
   - find the first MPEG frame sync;
   - look for `Xing` or `VBRI` → `VBR`, or `Info` → `CBR`, at the side-info offset for that frame's
     version and channel mode, or anywhere in the first frame as a fallback;
   - anything else, or any read error → `null`. It never throws.
3. `music-convert.job.ts`: after the probe succeeds, compute `{ sourceCodec, sourceBitrateKbps,
   sourceBitrateMode, sourceBitDepth, sourceSampleRateHz }` once. Pass it on all three outcomes
   (`CONVERTED`, `REMUXED`, `KEPT`). A failure while computing them yields nulls, never a failed
   conversion.
4. `music-convert-reports.ts`: extend `MusicConvertedFacts` and the mutation text with the five
   nullable variables.
5. `music-file-reports.ts`: select `provenanceProvider`, `provenanceSource`, `provenanceEncodedAt`
   and `provenanceSourceQuality`.
6. `write-tags.ts`: add the four fields to `MusicFileTags` (`string | null`). Build a `provenance`
   object in the request: each value through `sanitizeTagValue`, `encodedAt` as ISO 8601 to the
   second with `Z` (the same formatting as `perceptor-tags.ts`), and `version: perceptorVersion()`.
7. `music_tag.py` writes the names exactly `PERCEPTOR_SOURCE`, `PERCEPTOR_PROVIDER`,
   `PERCEPTOR_VERSION`, `PERCEPTOR_ENCODED_AT` and `PERCEPTOR_SOURCE_QUALITY`:
   - Vorbis/FLAC/Opus: a field per name;
   - MP3: a `TXXX` with that description;
   - MP4: `----:com.apple.iTunes:<NAME>`, through `freeform`.

## Contract obligations

Consumes the spec's delta:

- `musicTrackConverted` gains `sourceCodec`, `sourceBitrateKbps`, `sourceBitrateMode` (only `CBR`,
  `VBR` or `null`; never a codec default), `sourceBitDepth` and `sourceSampleRateHz`, all nullable.
  No new refusal. The existing handling stays as it is: `download_gone` abandons, another key is
  logged and stops.
- `MusicFileTags` gains four nullable fields. A null field is omitted, never written as empty.
- No new error is reported. A provenance value that cannot be written is omitted and the filing goes
  on (NFR-1); tagging adds no failure reason.

## Tests

Owed under Article IX:

- `mp3-bitrate-mode.spec.ts`: built buffers with a Xing frame → `VBR`, Info → `CBR`, VBRI → `VBR`,
  no header → `null`, a leading ID3v2 tag with and without footer, a truncated file → `null`,
  non-MP3 bytes → `null`. A misread silently writes the wrong mode into every MP3 of a torrent.
- `source-facts.spec.ts`: a FLAC probe with `bits_per_raw_sample` 24 and 96000; an Opus probe with no
  stream bitrate but a format bitrate; missing fields → null, never `0`.
- `music-convert.job.spec.ts`: for a `CONVERTED` outcome, the reported `sourceCodec` is the input's
  (`mp3`), not the output's (`flac`). For `KEPT` the facts are still sent.
- `write-tags.spec.ts` (already runs the real mutagen over real files): for each of MP3, Opus, FLAC
  and M4A, read back the five names with their exact values, check that a null field is absent (not
  empty), and keep the packet MD5 unchanged.

Not owed: the GraphQL query and mutation text, since a typo there fails loudly at runtime on the
first job.

## Done when

```bash
bin/cli worker npx --no tsc --noEmit
bin/npm worker test -- music
bin/comments worker
```

All green; `write-tags.spec.ts` must have run, not been skipped for a missing python/mutagen, so run
it inside the worker container.
