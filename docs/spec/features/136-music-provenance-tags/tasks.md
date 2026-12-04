---
title: Music Provenance Tags — Tasks
last_updated: 2026-12-04
status: Done
---

# TASKS: Music Provenance Tags (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[web]`, `[music]` or `[infra]` task. Nothing reads these tags back. The `music`
container already reports the video id. The worker image already receives `PERCEPTOR_VERSION`
(`123`).

Cross-service rules that the SDL does not state live in `plan.md` § Contract Freeze:

- the worker sends `null` for a bitrate mode the file does not declare, never a codec default;
- `provenanceSource` arrives already built;
- `PERCEPTOR_VERSION` is the worker's own;
- the tag names are exact and upper case.

`services/worker/src/music/write-tags.ts` and its spec carry uncommitted user changes. Build on
them, never reset them.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 136 — Music provenance tags` section to
      `docs/spec/graphql-contract.md`, after the `128` section:
      - the five nullable `source*` arguments of `musicTrackConverted`;
      - the four nullable `provenance*` fields of `MusicFileTags`;
      - the rule that the mode is `CBR`/`VBR`/`null`, with the codec default applied by `api` only;
      - the rule that an unknown mode is accepted as null.

      Update the existing `musicTrackConverted` line in the `127` section.
      *Done when:* `grep -n "sourceBitrateMode\|provenanceSourceQuality" docs/spec/graphql-contract.md`
      shows both, and the `127` line lists the new arguments.

### Group 1 — `api`: schema and contract

- [x] **T002** `[api]` Add the seven nullable `MusicTrackDownload` columns (`downloadedAt`,
      `sourcePath`, `sourceCodec`, `sourceBitrateKbps`, `sourceBitrateMode`, `sourceBitDepth`,
      `sourceSampleRateHz`) to `prisma/schema.prisma`, with the `music_provenance` migration
      (`api/plan.md` step 1). → T001
      *Done when:* `bin/cli api npx prisma migrate status` reports the database up to date, and
      the migration SQL contains only `ADD COLUMN` statements.
- [x] **T003** `[api]` Write the pure `src/music-acquisition/source-quality.ts`
      (`formatSourceQuality`, `normalizeBitrateMode`) and `source-quality.spec.ts` covering every
      REQ-3 row (`api/plan.md` step 2 and Tests). → T001
      *Done when:* `bin/npm api test -- source-quality` passes, including MP3 null → `CBR`, Opus
      null → `VBR`, `FLAC 24-bit 96 kHz`, `pcm_s16le` → `WAV`, and no codec → `null`.
- [x] **T004** `[api]` Write the pure `src/music-acquisition/provenance.ts` (`musicProvenance`) and
      `provenance.spec.ts` (`api/plan.md` step 3). It takes no `downloadUrl` input. → T003
      *Done when:* `bin/npm api test -- provenance` passes, covering:
      - the torrent path, with no `magnet:`/`tr=`/leading `/`;
      - the YouTube URL, and `null` for an invalid id;
      - `ENCODED_AT` from `convertedAt` vs `downloadedAt` by `conversion`;
      - a pre-feature row with every new column null (AC-8).
- [x] **T005** `[api]` Record the source facts:
      - five nullable args on `musicTrackConverted`, stored in `converted()`'s existing guarded
        `updateMany`, never overwritten by a repeat report;
      - `downloaded()` writes `downloadedAt` and fills a null `videoId` with
        `row.videoId ?? track.youtubeVideoId`;
      - the torrent scan match writes `sourcePath = relativePath` and `downloadedAt`.

      Extend `music-conversion.service.spec.ts`, `music-reports.service.spec.ts` and
      `music-torrent-scan.spec.ts` (`api/plan.md` steps 4–6). → T002, T003
      *Done when:* those three specs pass with the new cases, including "a repeated report with
      different facts does not overwrite them".
- [x] **T006** `[api]` Add the four nullable `provenance*` fields to `MusicFileTags` and fill them in
      `MusicFilingService.tags()` from `musicProvenance`. Widen `details()`'s select; do not add a
      second query. Extend `music-filing.service.spec.ts`. Regenerate `schema.gql`
      (`api/plan.md` steps 7–8). → T004, T005
      *Done when:* `bin/cli api npx --no tsc --noEmit` is clean, `bin/npm api test --
      music-acquisition` passes, `bin/comments api` passes, and `git diff
      services/api/src/schema.gql` shows exactly the spec's SDL delta.

### Group 2 — `worker`

The contract is frozen, so T007 and T008 may be written alongside Group 1. They must not be
**deployed or live-tested** against an `api` without T005 and T006: an unknown argument fails the
report.

- [x] **T007** `[worker] [P]` Measure the source in `music-convert`:
      - `src/music/source-facts.ts` and `src/music/mp3-bitrate-mode.ts`, each with its spec
        (`worker/plan.md` steps 1–2, Tests);
      - `music-convert.job.ts` computes the facts from the **input** probe it already has, for
        `CONVERTED`/`REMUXED`/`KEPT`;
      - `music-convert-reports.ts` sends the five arguments.

      Extend `music-convert.job.spec.ts`. → T001
      *Done when:* `bin/npm worker test -- music` passes. That includes Xing → `VBR`, Info →
      `CBR`, VBRI → `VBR`, none → `null`, an ID3v2-prefixed fixture, and a `CONVERTED` mp3 → flac
      job reporting `sourceCodec: 'mp3'`.
- [x] **T008** `[worker] [P]` Write the five tags at filing:
      - `music-file-reports.ts` selects the four `provenance*` fields;
      - `write-tags.ts` adds them to `MusicFileTags`, sanitizes them with `sanitizeTagValue`, and
        adds `version: perceptorVersion()`;
      - `python/music_tag.py` writes `PERCEPTOR_SOURCE`, `PERCEPTOR_PROVIDER`, `PERCEPTOR_VERSION`,
        `PERCEPTOR_ENCODED_AT` and `PERCEPTOR_SOURCE_QUALITY` as Vorbis fields, ID3 `TXXX` frames
        and `----:com.apple.iTunes:` atoms (`worker/plan.md` steps 5–7).

      Extend `write-tags.spec.ts` with a read-back per container. → T001
      *Done when:* `bin/cli worker npx --no tsc --noEmit` is clean and `bin/comments worker`
      passes. Also, `bin/npm worker test -- write-tags`, run inside the worker container so it is
      not skipped, reads back all five tags from MP3, Opus, FLAC and M4A, shows a null field as
      absent, and the packet MD5 is unchanged.

Implementation notes (T007, T008):

- **No `CONVERTED` MP3 → FLAC test.** Conversion is downward-only, so an MP3 input is always
  `REMUXED` or `KEPT`. "Facts come from the input" is proved with a FLAC 24/96 input converted to
  MP3 (`sourceCodec: 'flac'`). The MP3 `VBR` path is covered by a `KEPT` job and the byte-level
  reader specs.
- **No XML escaping.** `sanitizeTagValue` XML-escapes, which is right for `123`'s Matroska tags and
  wrong for flat audio tags (`S&M` would be written `S&amp;M`). It was split: `cleanTagValue` does
  only what REQ-5 asks, and `sanitizeTagValue` is `cleanTagValue` plus the escape. Provenance uses
  `cleanTagValue`, and a mutagen read-back per container shows `S&M 'Live' <2>` byte for byte.

### Group 3 — verification and docs

- [x] **T009** `[docs]` Live pass on the dev stack, following `plan.md` § Verification, steps 1–7.
      It covers AC-1, AC-2, AC-3, AC-3b, AC-4, AC-5, AC-6, AC-7, AC-8 and AC-9, each run with
      `ffprobe -show_format` or MediaInfo on the filed file. → T006, T007, T008
      *Done when:* each AC has its observed tag output recorded in this task's notes, or is moved to
      `docs/spec/pending-acs.md` with its blocker named.
- [x] **T010** `[docs]` Update the docs. → T006, T007, T008
      - `services/api/CLAUDE.md` § Music filing: the snapshot columns and where each is written,
        `source-quality.ts`/`provenance.ts`, and the `videoId` fill in `downloaded()`;
      - `services/worker/CLAUDE.md` § Music conversion and § Music filing: the source facts come
        from the input probe, the MP3 header reader, and the five tags per container;
      - root `CLAUDE.md`: the Transcode row's `128` sentence gains "and since `136` the `PERCEPTOR_*`
        provenance tags", with `136` added to its spec list;
      - a `docs/spec/history.md` entry.

      *Done when:* `grep -n "136" CLAUDE.md services/api/CLAUDE.md services/worker/CLAUDE.md
      docs/spec/history.md` hits each file.
- [x] **T011** `[docs]` Walk the acceptance criteria in `spec.md`, tick each verified box, and set
      `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and `worker/plan.md`. Then run
      `/pending-acs`. → T009, T010
      *Done when:* `grep -h "^status:" docs/spec/features/136-music-provenance-tags/{spec,plan,api/plan,worker/plan}.md`
      prints `Implemented` four times, and `bin/pending-acs --check` exits 0.

## T009 live pass (2026-12-04)

All reads use `ffprobe -show_entries format_tags` or mutagen on the filed file in the dev stack.

| AC | Track (download row) | Observed |
| :-- | :-- | :-- |
| AC-1 | Robot Rock (144), `music_format` mp3, `CONVERTED` | `SOURCE=https://www.youtube.com/watch?v=l4L78W66kCI`, `PROVIDER=youtube`, `VERSION=dev`, `ENCODED_AT=21:19:35Z`, which is `convertedAt` (download at 21:19:23), `SOURCE_QUALITY=Opus VBR 141 kbps`. The output is MP3 at 286 kbps. The ID3 tag is v2.3 with five `TXXX` frames. |
| AC-3b | Robot Rock (radio edit) (143), conversion on, `REMUXED`; Maximum Overdrive (149), conversion off, `REMUXED` | `ENCODED_AT=21:18:07Z`, which is `downloadedAt` (converted at 21:18:08). `Opus VBR 138 kbps` and `Opus VBR 151 kbps`. The AAC row is covered only by `source-quality.spec.ts`. |
| AC-4 | The Call of Ktulu (1365), pasted `https://music.youtube.com/watch?v=VInWrUoBfzo&si=abc` | `SOURCE=https://www.youtube.com/watch?v=VInWrUoBfzo` |
| AC-6 | Master of Puppets (147). The album folder was made read-only, filing failed with `file_failed`, then the folder was restored and Retry run | Filed MP3 carries `SOURCE_QUALITY=Opus VBR 127 kbps`, the input's facts, not the MP3's. |
| AC-7 | Robot Rock (Soulwax remix) (922). A held `02 Held.flac` was placed, then the track was acquired | Adopted (`COMPLETED`, no download row). sha256 `5fa8399f…` before and after. Only `title` and `encoder` tags, no `PERCEPTOR_`. |
| AC-8 | Fuel (148). Filing failed as in AC-6, then `downloadedAt` and all `source*` were nulled before Retry | Filed with `VERSION`, `PROVIDER`, `ENCODED_AT` and `SOURCE`, with no `SOURCE_QUALITY` and no empty tag. |
| AC-9 | — | Partially observed: MP3 and Opus files filed live and read back with all five tags. The packet check passes, since every filing succeeded. FLAC and M4A are read back only by `write-tags.spec.ts`, which runs real mutagen per container. MediaInfo is not in the stack. Left unticked. |
| AC-5 | The Black Mages discography (sources 115–117). The FLAC magnet carries 12 `tr=` trackers and was re-added with `addMagnetToMusicAlbums` after the old downloads and library folder were deleted | All 31 filed `.opus` files read with ffprobe: 0 matches for `magnet`, `tr=`, `announce`, `btih` or the info hash `ff5c3afa…`, and no empty tag. |
| AC-2, AC-3 (torrent half) | same release | All 31 have `PROVIDER=torrent` and `SOURCE=music-torrent/227-36b0d4bb5cc33475/The Black Mages/<release folder>/<file>.flac`, relative to the downloads root with no leading `/` (spec 0.1.2 then dropped the staging folder: new filings write `The Black Mages/<release folder>/<file>.flac`, observed on all 10 files of album 228 re-downloaded after the change, with no staging folder, magnet or tracker in any tag). Spec 0.2.0 then prefixed the listing title: `<listing title>/The Black Mages/<release folder>/<file>.flac`). They read `SOURCE_QUALITY=FLAC 16-bit 44.1 kHz` (16-bit, 44100 Hz, about 1000 kbps measured) and `ENCODED_AT` = `convertedAt` (21:36:01, downloaded 21:34:30). Left unticked: the literal `MP3 320 kbps CBR` (AC-2) and `FLAC 24-bit 96 kHz` filed as MP3 (AC-3) need such a release. Both strings are covered by `source-quality.spec.ts`. |

Fixtures left in the dev library: `Music/Daft Punk/Robot Rock/02 Held.flac`, a 3 s sine wave adopted as
track 922.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
