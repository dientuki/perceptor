---
title: Music Album Genre Edit and Retag — worker slice
service: worker
last_updated: 2026-12-08
status: Implemented
---

# PLAN: Music Album Genre Edit and Retag — `worker` (`worker/plan.md`)

## Scope

The worker owns the one write this feature makes: rewriting the tags (and embedded cover) of a
music file already in the library, in place, under Article XII exception 4. It runs a new
`music-retag` job on the existing `music-convert` queue, asks `api` for the item's details, checks
the file, writes, checks the audio, and reports one outcome. It does **not** decide which tracks
are retagged, which genres apply, which tracks are adopted or when the media server is notified:
`api` does all of that and the worker writes exactly what it receives (plus the file's own
`PERCEPTOR_*` values). It never copies, renames or deletes anything under the library.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/queue/types.ts` | Modified | `MUSIC_RETAG_JOB = 'music-retag'`, `MusicRetagJob = { retagItemId: number }` |
| `src/index.ts` | Modified | dispatch `MUSIC_RETAG_JOB` in the existing `musicConvertWorker`; widen its generic |
| `src/api/music-retag-reports.ts` | New | `musicRetagItem`, `musicRetagItemStarted`, `musicRetagItemFinished` |
| `src/jobs/music-retag.job.ts` | New | the handler |
| `src/music/audio-packet-md5.ts` | New | `audioPacketMd5` moved out of `jobs/music-file.job.ts` |
| `src/jobs/music-file.job.ts` | Modified | imports the moved function; no behaviour change |
| `src/music/write-tags.ts` | Modified | `WriteMusicTagsInput.keepProvenance?: boolean`, `keepCoverWhenNone?: boolean` passed to the script |
| `python/music_tag.py` | Modified | honour both flags in all four writers |
| `src/i18n/error-keys.ts` | Modified | `ERROR_MUSIC_RETAG_UNWRITABLE`, `_AUDIO_CHANGED`, `_FAILED` |

## Existing code to reuse

- `src/jobs/music-file.job.ts` — `reportOrGone`/`GoneError` posture for `error.music.download_gone`,
  `isRegularFile`, `audioPacketMd5`, `isInsideRoot` destination guard. Follow its structure; move
  `audioPacketMd5` rather than duplicating it.
- `src/music/write-tags.ts` + `python/music_tag.py` — the only tag writer. `musicTagContainer`
  already refuses an unknown extension (→ `retag_unwritable`).
- `src/music/cover.ts` — `musicCoverSize`, `prepareMusicCover`, `releaseMusicCover`, exactly as the
  filing uses them; a null `coverPath` means "keep".
- `src/jobs/library-tags.job.ts` — the pre-check/post-check posture of exception 3 (check before
  writing, compare after, report a mismatch, never write again).
- `src/api/music-file-reports.ts` — how a service-only query/mutation pair is typed and called;
  `src/api/graphql-client.ts` for the `KeyedError` mapping.
- `src/paths/is-inside-root.ts`.

## Steps

1. Queue type + dispatch in `src/index.ts`; malformed payload → log and return (as `handleMusicFile`).
2. `src/api/music-retag-reports.ts`, retyping `MusicRetagItemDetails` by hand from `../spec.md`.
3. Move `audioPacketMd5` to `src/music/audio-packet-md5.ts`; `music-file.job.ts` imports it.
4. `music_tag.py`: with `keepProvenance`, read every `PERCEPTOR_*` value present (Vorbis fields,
   ID3 `TXXX:PERCEPTOR_*`, MP4 `----:com.apple.iTunes:PERCEPTOR_*`) before the clear and write them
   back verbatim, ignoring the request's `provenance`; with `keepCoverWhenNone` and no `coverPath`,
   keep the existing picture (FLAC `pictures`, Vorbis `METADATA_BLOCK_PICTURE`, ID3 `APIC`, MP4
   `covr`) instead of clearing it. Both flags default off: the filing's behaviour must not change.
5. `write-tags.ts`: pass the two flags through.
6. `handleMusicRetag(job)`:
   - `musicRetagItem(id)` then `musicRetagItemStarted(id)`; `download_gone` → log, return, report
     nothing; any other `KeyedError` → log and stop.
   - `finalPath = join(outputRoot, relativePath)`; outside the root or equal to it →
     `FAILED`/`retag_unwritable`.
   - not present → `MISSING`. Not a regular file, not readable/writable (`access(R_OK|W_OK)`), or
     `audioPacketMd5` fails → `FAILED`/`retag_unwritable`, nothing written.
   - prepare cover (`prepareMusicCover` with `coverSize`); a cover failure means "keep".
   - `writeMusicTags({ path: finalPath, tags, coverPath, keepProvenance: true, keepCoverWhenNone:
     true })`; a write error → `FAILED`/`retag_failed`, log path and stderr tail.
   - `audioPacketMd5` again; different → `FAILED`/`retag_audio_changed`, log the path at error
     level, never write again. Same → `RETAGGED`.
   - always `releaseMusicCover`.
7. No cancellation subscription: an item already writing always finishes (`../plan.md` § Contract
   Freeze). Use a never-aborting `AbortController` signal for the helpers that need one.

## Contract obligations

Consumes `musicRetagItem(id)` → `{ id, outputRoot, relativePath, coverPath, coverSize, tags }`,
`musicRetagItemStarted(id)`, `musicRetagItemFinished(id, outcome: RETAGGED|MISSING|FAILED,
reasonKey)`, and the job `{ retagItemId }` named `music-retag`. Errors it must handle:

- `error.music.download_gone` from any of the three → abandon silently, report nothing;
- any other refusal → log `[music-retag] <id>: api refused … with <key>, stopping` and stop;
- a network failure of `musicRetagItemFinished` → throw so BullMQ retries (the report is idempotent).

It must treat a missing or out-of-range `coverSize` as 500 and log (`138`), and must never send
`retag_interrupted` (that one is `api`'s, from orphan reconciliation). `tags.provenance*` are null
and ignored: provenance always comes from the file.

## Tests

- `src/music/write-tags.spec.ts` (real script, per container mp3/ogg-opus/flac/m4a) —
  `keepProvenance` keeps all five `PERCEPTOR_*` values byte for byte, including `VERSION`, while
  every other tag is rewritten; a file with none gets none; `keepCoverWhenNone` keeps the picture;
  without the flags, the existing "drops on rewrite" tests still pass. Silent failure: provenance or
  art vanishing from the library.
- `src/jobs/music-retag.job.spec.ts` — missing file → `MISSING` with no write; read-only file →
  `retag_unwritable` and the file's bytes unchanged; md5 mismatch → `retag_audio_changed` and one
  write only; `download_gone` → no report; outside-root path refused.
- `src/jobs/music-file.job.spec.ts` — unchanged and passing after the move.

## Done when

```bash
bin/cli worker npx tsc --noEmit
bin/npm worker run test
bin/comments worker
```
