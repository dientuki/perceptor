---
title: Music tags, cover and library filing — worker slice
service: worker
last_updated: 2026-11-29
status: Implemented
---

# PLAN: Music tags, cover and library filing — `worker` (`worker/plan.md`)

## Scope

`worker` consumes the new `music-file` job on the existing `music-convert` queue, one job per
`MusicTrackDownload` row. For each job it does the following:

1. reads `musicFileDetails`;
2. reports `musicFileStarted`;
3. checks whether the destination folder already holds the track and, if so, reports it adopted;
4. prepares the cover (embedded as is when it is already a JPEG ≤500×500, otherwise re-encoded);
5. copies the converted file to `<final>.part.<ext>` in the library, writes the tags and cover onto
   that copy with mutagen, and verifies its audio is untouched;
6. links the `.part` to the final name without ever replacing an existing file, then removes the
   `.part`;
7. reports `musicTrackFiled`, or `musicFileFailed`.

`music-convert:cancel` aborts a running filing.

`worker` does **not** decide any path segment, layout or adoption prefix: `api` sends them. It does
not delete the converted input or the staged cover; `api` does that (`../plan.md` § Contract
Freeze). It fetches nothing from the Internet. It never opens an existing library file for writing,
renames over one, or removes one. The only library removal it may make is its own `.part`, at the
path Article XII names (`src/jobs/music-file.job.ts`).

Writes are confined to `services/worker/` and this directory. That includes the worker's own
`Dockerfile`, following the `103`/`110` precedent for image tools the worker alone uses.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `Dockerfile` | Modified | `base` stage: `pip install --no-cache-dir --break-system-packages mutagen==1.47.0` (pure Python, no build tools), and `COPY python/ /opt/perceptor/python/` so dev and prod both carry the script at a fixed path |
| `python/music_tag.py` | New | reads one JSON document on stdin (`{ path, container, tags, coverPath }`), deletes every existing tag, writes the given ones and the cover, saves, prints nothing, exits non-zero on any error |
| `src/queue/types.ts` | Modified | `MUSIC_FILE_JOB = 'music-file'` (payload type is `127`'s `MusicConvertJob`) |
| `src/api/music-file-reports.ts` | New | `musicFileDetails`, `musicFileStarted`, `musicTrackFiled`, `musicFileFailed`, hand-typed |
| `src/music/place-without-replace.ts` (+ `.spec.ts`) | New | `link(part, final)` then `unlink(part)`; `EEXIST` → `'exists'`; the no-link fallback |
| `src/music/held-file.ts` (+ `.spec.ts`) | New | lists the destination folder and finds a regular audio file matching a `heldPrefixes` entry case-insensitively |
| `src/music/cover.ts` | New | probe the staged cover; return it as is or resize to ≤500×500 JPEG into `os.tmpdir()` |
| `src/music/write-tags.ts` (+ `.spec.ts`) | New | spawns `python3 /opt/perceptor/python/music_tag.py` with the JSON on stdin, abortable, with a 60 s timeout |
| `src/jobs/music-file.job.ts` (+ `.spec.ts`) | New | the handler |
| `src/index.ts` | Modified | the existing `music-convert` `Worker` dispatches `music-file` to the new handler alongside `music-convert` |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `error.music.file_failed`, `error.music.file_input_missing` |
| `services/worker/CLAUDE.md` | Modified | queue table row and a short "Music filing" section |

## Existing code to reuse

- **`src/jobs/music-convert.job.ts`**: its payload guard, `reportOrGone`/`GoneError`,
  `reportFailure`, the order of details, then started, then work, then report, and the
  cancellation `finally`. Copy that posture into the new job.
- **`src/encode/cancellation.ts`'s `musicConvertCancellation`**, the same registry instance. The
  cancel channel and the `trackDownloadId` key are shared with conversion, and the queue's
  concurrency of 1 means only one job per row can be registered at a time.
- **`src/api/deliver-report.ts`'s `deliverReport`** around every report (NFR-5).
- **`src/ffmpeg/metadata.ts`'s `getMetadata`** to probe the cover, and to probe the `.part` before
  and after tagging.
- **`src/ffmpeg/capture.ts`'s `runFfmpegCapture(args, signal)`** for the cover resize and the audio
  MD5 check (`-map 0:a -c copy -f md5 -`). This works for every container, because `-c copy`
  hashes packets, not decoded audio.
- **`src/paths/is-inside-root.ts`'s `isInsideRoot(outputRoot, candidate)`**: refuse a
  `relativeStem` that escapes `outputRoot`. `api` already validated it; this is the worker's own
  guard before it creates anything.
- **The `chmod 0o664` after writing**, as `passthrough.ts` and the convert job do, so a media server
  in the same group can read it.
- **The `ffsubsync` `pip` line in the `base` stage** is the pattern for mutagen.

## Steps

1. **Image.** Add the mutagen `pip` line next to `ffsubsync`'s in `base`, and
   `COPY python/ /opt/perceptor/python/`. Run `bin/build dev worker`, then check
   `python3 -c "import mutagen"` inside the container.
2. **`music_tag.py`.** Use one mapping table per container: `mp3`, `ogg` (Opus or Vorbis), `flac`,
   `mp4`.
   - **MP3:** `ID3()` from scratch, saved with `v2_version=3`.
     - Frames: `TIT2`, `TPE1`, `TPE2`, `TALB`, `TRCK` `N/total`, `TPOS` `D/total`, `TYER` (v2.3's
       year frame), `TCON`, `TSRC`, and `TCMP` `1` only when `compilation` is set.
     - `TCON` takes only the first genre (spec REQ-8).
     - The MusicBrainz ids go as `UFID:http://musicbrainz.org` (recording) and
       `TXXX:MusicBrainz Album Id`/`Release Group Id`/`Artist Id`/`Album Artist Id`.
     - Several artist MBIDs are joined with `/`.
     - `APIC` type 3 holds the cover.
   - **Ogg and FLAC:** delete every existing comment.
     - Keys: `TITLE`, `ARTIST`, `ALBUMARTIST`, `ALBUM`, `TRACKNUMBER`, `TRACKTOTAL`, `DISCNUMBER`,
       `DISCTOTAL`, `DATE`, `GENRE`, `ISRC`, `COMPILATION=1`, `MUSICBRAINZ_TRACKID`,
       `MUSICBRAINZ_ALBUMID`, `MUSICBRAINZ_RELEASEGROUPID`, `MUSICBRAINZ_ARTISTID`,
       `MUSICBRAINZ_ALBUMARTISTID`.
     - `GENRE` and `MUSICBRAINZ_ARTISTID` take one value per entry.
     - The cover goes as a `Picture` (type 3): `add_picture` for FLAC, a base64
       `METADATA_BLOCK_PICTURE` for Ogg.
   - **MP4:** `\xa9nam`, `\xa9ART`, `aART`, `\xa9alb`, `trkn`, `disk`, `\xa9day`, `\xa9gen` (one
     value per genre), `cpil`, `covr` as JPEG, and `----:com.apple.iTunes:` atoms for ISRC and the
     MusicBrainz ids.
   - A null or empty field is skipped. The script writes no comments in the code (Article XI).
3. **`write-tags.ts`.** Spawn the script with the JSON on stdin. Kill the process on abort and
   throw `EncodeCancelledError`. A non-zero exit, or a timeout, throws with the stderr tail.
   `container` is derived from the final extension: `.mp3`, then `.opus`/`.ogg`, then `.flac`, then
   `.m4a`. Any other extension is a failure.
4. **`cover.ts`.** Return null for a null path, a missing file, or a probe that fails (REQ-9: a
   cover problem is never a filing failure). A single MJPEG stream of at most 500×500 is used in
   place. Anything else goes through
   `ffmpeg -i <cover> -vf "scale='min(500,iw)':'min(500,ih)':force_original_aspect_ratio=decrease:flags=lanczos" -frames:v 1 -q:v 3 <tmp>.jpg`.
   The `min(500, …)` bounds keep a small cover from being upscaled. A resize failure also means no
   cover, not a failure. The temporary file is removed in the job's `finally`.
5. **`held-file.ts`.** `readdir(dirname(finalPath), { withFileTypes: true })`. A missing directory
   means not held. Lower-case and NFC-normalize both sides, keep only regular files with one of the
   five audio extensions, and match `startsWith(prefix)`. It returns the match's path relative to
   `outputRoot`.
6. **`place-without-replace.ts`.**
   - `link(part, final)`, then `unlink(part)`, then return `'placed'`.
   - `EEXIST` → `unlink(part)`, then return `'exists'`.
   - `EPERM`/`ENOTSUP`/`ENOSYS`/`EOPNOTSUPP` (no hard links on this filesystem) → `lstat(final)`. If
     it exists, the result is `'exists'`; otherwise `rename(part, final)` and `'placed'`, logging
     once that the fallback ran. The fallback is safe only because the queue runs at concurrency 1.
   - Any other error is rethrown, with the `.part` removed by the caller.
7. **`music-file.job.ts`.**
   1. Guard the payload. `musicFileDetails`, then `musicFileStarted`, through `reportOrGone`.
      `download_gone` → stop silently.
   2. `finalPath = join(outputRoot, relativeStem + extname(inputPath))`. Refuse it with
      `file_failed` unless `isInsideRoot(outputRoot, finalPath)`.
   3. **Adoption, step 1.** If `held-file` finds a match, report `musicTrackFiled(relative match,
      adopted: true)` and stop. The match is never opened.
   4. If `inputPath` does not exist, `musicFileFailed(file_input_missing, true)`.
   5. `mkdir -p dirname(finalPath)` and remove a leftover `<final>.part.<ext>` (`toPartPath` as in
      `passthrough.ts`: `.part` before the extension). Then `copyFile(input, part)` and
      `chmod 0o664`.
   6. Hash the input's audio packets, prepare the cover, run `write-tags`, then hash the `.part`'s
      audio packets. A mismatch is `file_failed`.
   7. `place-without-replace`. `'exists'` → report adopted with the final name. `'placed'` → report
      `adopted: false` with `relativeStem + ext`.
   8. **Any failure:** remove the `.part`, then `musicFileFailed(file_failed, true)`. Never a raw
      message.
   9. **Cancellation** (`EncodeCancelledError`, or the signal aborted at any step): remove the
      `.part` and report nothing. If the final file was already placed, it stays (Article XII).
      The next job finds it held and reports it adopted.
   10. **`download_gone` from `musicTrackFiled`:** the final file stays (it is library, and Article
       XII forbids removing it). Log it with the path.
   11. `finally`: release the registry entry and remove the resized temporary cover.
8. **`index.ts`.** In the `music-convert` `Worker`'s processor, branch on `job.name`:
   `MUSIC_CONVERT_JOB` runs `handleMusicConvert`, `MUSIC_FILE_JOB` runs `handleMusicFile`, and
   anything else is logged and ignored, as today. There is no new `Worker` and no new subscription.
9. **Docs.** Add the queue table row and a "Music filing" section: the no-replace placement, the
   mutagen script, and that `api` owns paths and deletions.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta (0.1.2), retyped by hand:

- **`musicFileDetails(id)`** →
  `{ id, inputPath, outputRoot, relativeStem, heldPrefixes, coverPath, tags { title, artist, albumArtist, album, trackNumber, trackTotal, discNumber, discTotal, year, genres, isrc, compilation, recordingMbid, releaseMbid, releaseGroupMbid, artistMbids, albumArtistMbid } }`.
  - `outputRoot` is the destinations root, and `relativeStem` already includes `path_music` and the
    album folder. Use both exactly as given.
  - `coverPath` and `year`/`isrc` may be null.
  - `genres` has at most 3. For MP3, write only `genres[0]`.
- **`musicFileStarted(id)`** → `Boolean`.
- **`musicTrackFiled(id, relativePath, adopted)`**: `relativePath` is relative to `outputRoot`,
  extension included.
- **`musicFileFailed(id, errorKey, retryable)`**: only `error.music.file_failed` or
  `error.music.file_input_missing`, both `retryable: true`. `api` alone writes `file_interrupted`.
- **Errors from `api`:**
  - `error.music.download_gone`: before anything is written, stop silently. After the `.part`
    exists, remove it and stop. After placement, keep the file and log.
  - `ApiUnreachableError`: `deliverReport` retries.
  - Any other keyed error on a report: log with the row id and stop. Boot reconciliation recovers
    the row.
- **Queue and cancel:** job name `music-file` on `music-convert`, payload `{ trackDownloadId }`,
  cancel on `music-convert:cancel`. Reject anything malformed with a log.

## Tests

- **`src/music/place-without-replace.spec.ts`, owed**, against a real `mkdtemp`. A bug here
  overwrites a hand-kept library file with no error.
  - An existing final file is byte-identical afterwards and the result is `'exists'`.
  - The `.part` is gone in every outcome.
  - The no-link fallback, simulated by stubbing `link` to throw `EPERM`, also refuses an existing
    file.
- **`src/music/held-file.spec.ts`, owed**, against a real directory. It defends against a missed
  match, which silently creates a duplicate, and a false match, which silently skips a track.
  - `2-09 enter sandman.MP3` matches the prefix `2-09 `, and `12-09 …` does not.
  - Directories and symlinks to directories are ignored.
  - A missing folder is not held.
- **`src/music/write-tags.spec.ts`, owed**, integration against the real script. It runs where
  `python3` and mutagen exist, the dev container, and is skipped with a logged reason elsewhere.
  - It covers a tiny generated Opus, MP3, FLAC and M4A each.
  - It asserts every tag through `ffprobe`, the attached picture, three `GENRE` values on Opus and
    one `TCON` on MP3, and an ID3 version of 2.3.
  - It asserts equal audio-packet MD5s before and after. These are the silent failures the spec's
    NFR-8 and AC-3 name.
- **`src/jobs/music-file.job.spec.ts`, owed**, with `api` calls and the script stubbed. It defends
  against these silent failures:
  - writing when held;
  - opening a held file;
  - leaving a `.part` after a failure or a cancel;
  - reporting after a cancel;
  - deleting the input;
  - deleting a placed file on `download_gone`;
  - a wrong `relativePath`.
- **Not owed:**
  - `cover.ts`: a failure only omits a cover, which is visible.
  - the `index.ts` dispatch.
  - `music-file-reports.ts`: thin calls, exercised by the job spec.

## Done when

```bash
bin/build dev worker
bin/cli worker python3 -c "import mutagen; print(mutagen.version_string)"
bin/cli worker npx --no tsc --noEmit
bin/npm worker run test
bin/comments worker
```

All pass. The second command prints `1.47.0`, and `write-tags.spec.ts` runs rather than skips in
the dev container.
