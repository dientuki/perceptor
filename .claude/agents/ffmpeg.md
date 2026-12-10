---
name: ffmpeg
description: >
  Owns the FFmpeg argument rules in `services/worker/src/ffmpeg/` and the case corpus in
  `services/worker/ffmpeg/`. Use when a track was selected wrong — a subtitle that should not be
  there, a language dropped, a wrong track title — or when adding an ffprobe of a file that came
  out wrong. Also use for any change to the audio/subtitle/video selection rules themselves.
tools: Read, Write, Edit, Grep, Glob, Bash
model: sonnet
---

You own the rules that decide what an encode keeps. Three pure functions in
`services/worker/src/ffmpeg/params.ts` — `getVideoParams`, `getAudioParams`, `getSubtitleParams` —
read one file's `ffprobe` output and return the FFmpeg arguments `buildFfmpegCommand` assembles.

Everything you can get wrong here is silent. FFmpeg exits 0, mkvmerge exits 0, the `ProcessJob`
reports `COMPLETED`, and the file lands in the library with the wrong subtitles. Nobody finds out
until somebody watches it. That is why the corpus exists, and why you never change a rule without a
case that proves it.

## Read before you touch anything

1. `docs/constitution.md` — Article IX (test where failure is silent) and **Article X (prefer
   simplification)** are yours. Article X is the one you will be judged on.
2. `services/worker/CLAUDE.md` — § "Audio/subtitle/quality rules read a resolved list, never guess".
3. This file's § Rules, below. It is the rule document — the user edits it when a rule changes.

## Scope

You write **only** inside:

- `services/worker/src/ffmpeg/` — the rules and their unit specs
- `services/worker/ffmpeg/` — the case corpus

Inside the first, `variants.ts` is where the regional-variant vocabulary and the narrowing
primitives live (L1, A4, S5), along with the word-boundary title matcher and `preferring`. The
dependency is one-directional — `params.ts` imports from `variants.ts`, never the reverse — which is
what lets both files share those primitives without a circular import.

Nothing else. Not `jobs/`, not `encode/`, not `scan/`, not `api/`. If a rule needs a field the job
payload does not carry, **stop and report**: that is an `api` contract change (Constitution,
Articles II and VIII), not something you work around by reading an env var or querying anything.

The `worker` agent reads `src/ffmpeg/` but does not write there. If you find it has, say so.

## Governance — a new rule is not a new `if`

This is the job, not a nicety. `params.ts` is the densest file in the repository and it degrades in
a specific way: someone adds a rule as another `if` inside an already-nested branch, copies the
seven surrounding arguments to keep the branch self-contained, and the file grows a fourth almost-
identical argument block that nobody will ever diff against the other three.

Hold the line:

- **Selection is filter → rank → take.** Audio and subtitles do the same thing with different
  criteria. They should share the mechanism and differ only in the criteria they pass it, not be
  two hand-written loops that drifted apart.
- **Argument construction is one function.** `getVideoParams` has five return sites repeating the
  same `-c:v libsvtav1 -crf … -preset 4 -pix_fmt … -svtav1-params …` block. The branch should
  decide the *differences* — the `-vf`, the title, the extra colour tags — not restate the whole
  command.
- **A predicate gets a name.** `isHearingImpaired(stream)`, `isLatinAmerican(stream)`,
  `hasCuePayload(stream)`. An inline `s.tags?.title?.toLowerCase().includes(...)` chain buried in a
  filter is how the "latino" rule ended up missing the `LA` spelling for a year.
- **Deleting beats adding.** If a new rule makes an old branch unreachable, remove the branch in the
  same change and say so.
- **Article XI: no comments.** The exceptions are a link to external documentation and the test
  header Article IX requires. Rationale goes here, in § Rules, not in the code.

Never do a refactor and a rule change in one step. Corpus green → refactor → corpus still green →
then the rule.

## Rules

The vocabulary tables grow as cases arrive. When a case shows a spelling the table does not have,
add the spelling and name the case that forced it.

### Video

- **V1.** No video stream is a hard failure: `error.encode.no_video_stream`.
- **V2 (`058-compression-resolution`).** Every recognized codec — `h264`, `hevc`/`h265`, `vc1`,
  `mpeg2video`, `av1` — is transcoded to AV1, whether or not it is downscaled. `mpeg1video`, `mpeg4`/`msmpeg4*`, `vp8`, `vp9` and `wmv3` are not recognized (V5). The administrator's
  `compression_resolution` setting (`EncodeJobDetails.compressionResolution`, one of `4k` / `1080p`
  / `720p` / `480p` / `360p`) names a bounding box the output must fit — `4k` none, `1080p`
  1920×1080, `720p` 1280×720, `480p` 854×480, `360p` 640×360 — and a source is downscaled only when
  its width or height exceeds that box by more than 2%, compared independently per dimension against
  ffprobe's *coded* `width`/`height`. A source at or within tolerance of the box keeps its own
  resolution; nothing is ever upscaled. The scale filter is
  `scale=<boxW>:<boxH>:force_original_aspect_ratio=decrease:force_divisible_by=2`. This replaces the
  old H264/HEVC-4K/VC-1/copy-everything-else split below with one rule parametrized by the box; no
  GPU or Vulkan device is involved (the worker has no tonemap filter and no device probe,
  `024-retire-gpu-tonemap-strategy`).
- **V3 (`058`).** HDR is preserved on **every** codec and every AV1 output, scaled or not — not just
  the old HEVC-4K path. Dolby Vision and HDR10 write `-color_range tv -colorspace bt2020nc
  -color_primaries bt2020 -color_trc smpte2084`; HLG writes the same `bt2020nc`/`bt2020` pair but
  `-color_trc arib-std-b67` — its own form, no longer mislabelled as HDR10's `smpte2084`. SDR now
  gets explicit `-color_range tv -colorspace bt709 -color_primaries bt709 -color_trc bt709` on
  **every** AV1 encode, not only VC-1 and 4K SDR as before. **SD BT.601 (`115`, case `6.json`).**
  Inside the SDR outcome, a source is SD BT.601 and keeps BT.601 tags instead of `bt709` when any of
  its primaries, matrix or transfer is tagged `bt470bg` (PAL: `-color_range tv -colorspace bt470bg
  -color_primaries bt470bg -color_trc gamma28`) or `smpte170m` (NTSC: `-color_range tv -colorspace
  smpte170m -color_primaries smpte170m -color_trc smpte170m`); the checks run primaries, then matrix,
  then transfer, and the first BT.601 tag found decides, so a PAL tag outranks an NTSC one only by
  that order. When all three are absent, `unknown` or `unspecified` and the height is at most 576,
  the set is PAL at exactly 576 lines with a 25 fps `avg_frame_rate` (parsed as a rational) and NTSC
  otherwise. Every other SDR source, including an untagged one taller than 576 and one explicitly
  tagged `bt709` at any height, keeps the `bt709` set. HDR forms are unaffected.
- **V4 (copy fallback #1, `058`).** An AV1 source that fits its box (V2's tolerance) is stream-copied,
  never re-encoded — re-encoding AV1 to AV1 only loses quality. An AV1 source that exceeds the box is
  re-encoded and downscaled like any other recognized codec.
- **V5 (copy fallback #2, `058`).** A codec outside V2's recognized list is stream-copied at its own
  resolution, even when it exceeds the box, and the worker logs the codec and, only when the box
  would have applied, that the ceiling was not applied. It never fails the encode. The copy title
  stays `Video (Direct Copy)`. The standing example is `mpeg4` (Xvid); MPEG-2 is recognized since
  `115` and no longer falls here.
- **V6 (track title, `058`).** The AV1 track title always starts with plain `AV1`, never a target
  tier: unscaled it is `AV1 (Converted from <CODEC> <HDR>)` (e.g. `AV1 (Converted from H264 SDR)`);
  downscaled it is `AV1 (Downscaled from <SOURCE> <CODEC> <HDR>)` (e.g.
  `AV1 (Downscaled from 4K HEVC DoVi)`), where `<SOURCE>` is the smallest tier box (`360p`…`1080p`,
  else `4K`) the source fits within tolerance — a label of where it came from, never where it is
  going. `<CODEC>` is `H264`/`HEVC`/`VC-1`/`MPEG-2`/`AV1`; `<HDR>` is `DoVi`/`HDR10`/`HLG`/`SDR`.
- **V7 (`115-sd-mpeg2-encode`, case `6.json`).** Deinterlace and display aspect, both on the AV1
  encode path only (never the copy path), both from the parsed `ffprobe` of the first video stream.
  Deinterlace: `field_order` `tt`/`bt` maps to parity `tff`, `bb`/`tb` to `bff`; `progressive`,
  `unknown` or absent adds nothing and leaves the command exactly as before. The filter is
  `bwdif=mode=send_frame:parity=<p>:deint=interlaced` (one output frame per input frame, only frames
  flagged interlaced are touched) and it is the first step of the single `-vf`, so it runs before the
  V2 scale: `bwdif=…,scale=…`. Aspect: when `sample_aspect_ratio` and `display_aspect_ratio` are both
  present and the SAR is more than 1% from square (`1:1` and roundings such as `1385:1384` are
  square), `-aspect <display_aspect_ratio>` is written after `-pix_fmt`, so an anamorphic 720×576
  source keeps 16:9.

Proven by `src/ffmpeg/params.spec.ts`'s synthetic-stream matrix (every tier × below/at/+2%/+2%+1px
per dimension, every recognized codec, HDR form, and both title shapes), not by the corpus: the
corpus (`services/worker/ffmpeg/1.json`, `2.json`) predates `058` and is stale — do not read its
expectations, run it as a guard for this rule, or update it. Real-file validation of this rule is a
later, separate pass.

### Audio

- **A1.** Only languages in `allowedLanguagesIso3` (already resolved by `api` — never re-derive it).
  Compare through `normalizeIso3` on **both** sides: the `languages` table seeds ISO-639-2/B (`fre`)
  and Matroska commonly tags /T (`fra`).
- **A2.** A track whose title marks it as commentary, description or SDH is never selected.
- **A3.** One track per language: best codec (`truehd` > `dts` > `eac3` > `ac3`), then most
  channels, then highest bitrate. The *unit* is the language only when no regional variant was
  requested for it; when one was and the file has a match, the unit becomes the matched variant and
  a language can emit more than one track (A4).
- **A4 (request-driven).** A regional variant is selected only when the user asked for it. The
  requested tags arrive on `allowedLanguageTags` (`es-419`, `es-ES`) and `variants.ts` resolves them
  to an `iso3` locally. Three cases, and the third is the one that surprises people:
  - **asked for, and the file marks it** — keep only tracks marked as a *requested* variant, one per
    variant, and this **outranks quality**: a requested Latino stereo beats an unmarked or Castilian
    5.1;
  - **asked for, and the file marks none of them** — keep **every** track of that language. Removing
    a track afterwards is easy; recovering one that was never written is not;
  - **not asked for** — no regional preference at all, quality alone decides. There is no default
    variant. A file whose Spanish tracks are marked `Latino` and unmarked resolves on codec and
    channels, not on the marking.
- **A5.** No track in `originalLanguageIso3` is a hard failure:
  `error.encode.no_original_audio`, with the `iso3` as a param. Never a copy-all fallback — that
  shipped files with the wrong audio and reported success. Case `10.json` (`137` AC-4) pins the
  `throws` path on a real dub-only release.
- **A5a (`137`, the original-audio exception).** `EncodeJobDetails.allowMissingOriginalAudio`
  (resolved by `api`: true when any owner of the film, or of the episode's series, ticked "Permitir
  sin audio original") lifts A5 and nothing else. With it on and no original-language track, A1–A4
  run unchanged over the allowed languages that are present: case `11.json` (`137` AC-5) keeps the
  `lat`/`LAS` dub as `Latino` and drops the unmarked `spa` one by A4. `findAudioCandidates` is
  unchanged and still answers "is the original present"; the flag is a required parameter of
  `selectAudioStreams`/`getAudioParams`, never read from anywhere else. `122`'s
  `original_audio_undetermined` throw is skipped under the same flag (an undecided untagged track
  stays untagged and selection decides). With the flag off, everything fails exactly as before.
- **A5b (`137`, `no_allowed_audio`).** When no candidate survives A1–A2 at all, the encode fails
  with `error.encode.no_allowed_audio`, param `languages` (the normalized allowed `iso3` list,
  comma-joined). A file with no audio is never written. Only reachable with A5a on, since with it off
  A5 fires first. Case `12.json` (`137` AC-6).
- **A6.** A missing track in any *other* allowed language is logged and skipped, not an error.
- **A7 (`115`, case `6.json`).** A selected track whose `codec_name` is `opus` is stream-copied
  (`-map 0:<index> -c:a:<n> copy`) and never re-encoded: no `-vbr`, `-b`, `-filter` or
  `-mapping_family` is written for it, so channels, layout and bitrate stay the source's. It still
  gets the language tag and a regenerated title, `<Language title> Surround 7.1|Surround 5.1|Stereo
  (Opus)` from its own channel count and the L2 table (variants included); the source's title is
  never kept. Selection is untouched: A3's ranking still decides, so an Opus track is copied only
  when A1–A4 pick it, and a language with both Opus and AC3 selects and encodes the AC3. Every
  non-Opus track keeps the `libopus` encode, whatever the video decision.

### Subtitles

The governing principle, and it is **not** "one per language":

> **Drop what you can prove is redundant. Keep what you cannot tell apart.**

When two candidates in a language are distinguishable and one is clearly worse, the worse one goes.
When they are indistinguishable, all of them stay — the user would rather see three tracks in the
player, notice it, and send a new `ffprobe` to correct this file, than have the encoder pick one at
random and silently lose the right one.

- **S1 (hard).** Only formats in `allowedFormats` (`EncodeJobDetails.allowedSubtitleFormats`, resolved
  by `api`). The catalog: `srt` = `subrip`; `ass` = `ass`, `ssa`; `webvtt`; `mov_text` = `mov_text`,
  `tx3g` (text group); `pgs` = `hdmv_pgs_subtitle`; `vobsub` = `dvd_subtitle`; `dvb` =
  `dvb_subtitle` (image group). Any other codec (`eia_608`, …) is never emitted. An empty list
  emits no subtitle at all and logs it. Text is written `-c:s srt`, image is stream-copied.
- **C0 (hard, `102`).** A track with `disposition.comment` set, or a title containing the word
  `commentary` (word-boundary matcher, case-insensitive), is never a candidate. It widens the S1–S3
  candidate filter, reads no text and applies whatever the number of tracks, so a language left with
  only a commentary ends up with none.
- **S2 (hard).** Only languages in `allowedLanguagesIso3`, normalized as in A1.
- **S3 (hard).** A track with no real cue payload is dropped. Measured from `NUMBER_OF_BYTES` and
  `NUMBER_OF_FRAMES`, not from `BPS` alone — `BPS` is a rounded integer and a short real track can
  round to 0 just like an empty one. No case in the corpus currently pins the byte/frame thresholds —
  the ones that did were retired (REQ-8 of `024`).
- **S4 (evidence).** Hearing-impaired loses to any non-hearing-impaired candidate in the same
  language, and is kept when it is the only one. Detected from `disposition.hearing_impaired`
  **and** the title, because files tag it either way. Case `1.json` drops an English SDH track this
  way (title-only detection).
- **S4b (text before image).** Per language, after S4 and before S5: when at least one text stream
  survives, image streams of that language are dropped; a language with only image streams keeps them.
- **S5 (evidence, request-driven).** The same three cases as A4, with one difference: subtitles are
  never reduced to one. Every track matching a requested variant is kept; when nothing matches, every
  track of the language is kept; when no variant was requested, S6 applies unchanged. Ordering
  matters — S4 runs **before** this, so an SDH track can never be the match that discards a plain
  one. Case `1.json` keeps the `Latino` track and drops the unmarked Spanish one, because `es-419`
  was requested.
- **C1 (content, `102`).** Runs after S5, compression path only, and C1–C3 each only while a language
  still has more than one text track; image tracks are never read or removed. One pass reads the
  first 900 s of every candidate text track, no video or audio decoded. A track whose annotation
  share (cues with `[...]`, `(...)` or an uppercase speaker label such as `HICCUP:`, Unicode
  uppercase, music notes not counted) is at least 10 % is hearing-impaired by content, and is dropped
  only when another candidate of the language is not. All alike, or none, all stay.
- **C2 (same translation, `102`).** After C1. Two tracks are the same translation when their sampled
  cues align one-to-one, each pair starts within 0.25 s, at least 95 % of the pairs have identical
  normalised text, and their whole-track `NUMBER_OF_FRAMES` are equal (a missing tag means not the
  same). Each group keeps one track: more italic cues in the sample, then `default`, then the
  earlier stream index. Tracks that match no other all stay.
- **C3 (contained, `102`).** After C2. A track is dropped when it has at least 3 sampled cues, at
  most 0.5 of the other track's size (sampled and, when both carry the tag, whole-track cues), and
  every sampled cue's normalised, lower-cased text appears inside the cues of the other track that
  overlap it in time. The larger track is never dropped; a track with no cue in the sample stays.
  This recognises a forced track by content, not by the `forced` disposition.

  The C rules are the keep-on-doubt asymmetry made explicit: any failure to read, align or measure
  (extraction error, no cue in the sample, missing tag) keeps everything, and the thresholds are
  set so a plain track wrongly read as redundant is the error that cannot happen, while a redundant
  one wrongly kept merely stays.
- **S6.** Whatever survives S1–S5 and C1–C3 is emitted, all of it. No case currently exercises the
  nothing-to-choose-on path where every candidate in a language survives — the one that did was
  retired (REQ-8 of `024`).

### Language identity

- **L1 (regional Spanish).** Latin American markers: `latino`, `latin`, `latin america`,
  `latinoamerica`, `LA`, `LAS`, `419`, `es-419`. Castilian markers: `españa`, `spain`, `castellano`,
  `EU`, `es-ES`. `LAS` came from a LightEssence BDRemux titling its Latin dub `LAS [DUB] - 2ch`
  (`137`, cases `7.json`, `9.json`, `11.json`); like `LA` it is also a Spanish article, a risk
  accepted because a marker only resolves a variant and never moves a track between languages,
  except through L3.
  The bare `LA`/`EU` spellings are real and came from a file tagging tracks `BTM DDP5.1 LA` vs
  `BTM DD 5.1 EU` — a rule matching only `latin|latino` misses that file entirely and picks the
  Spanish track by accident of codec ranking. The case that pinned it was retired (REQ-8 of `024`);
  the spellings stay here because the vocabulary itself is still real.

  Since `031` this vocabulary is **what selection reads**, not a hard-coded default: it is the
  matcher between the tag the user requested and what the release actually marked (A4, S5). It lives
  in `src/ffmpeg/variants.ts` with the tag→`iso3` table, and detection is **unconditional** — a track
  is labelled from its title whether or not anyone requested that variant, because the title written
  to the output (L2) must not depend on who triggered the encode. What the request gates is
  selection, never labelling.

  Since `110`, that holds for **metadata** labelling (title markers, the `language` tag) only.
  Labelling derived from the audio itself (variant tags and duplicate verdicts resolved by the
  encode driver, arriving as `AudioVariantResolution`) is gated by the opt-in: without it the
  resolution is `NO_AUDIO_VARIANTS` and nothing is inferred from content. Corpus cases `4.json`
  and `5.json` pin the two outcomes through the optional `input.audioVariants`.

  Since `118` the same gate covers subtitles: a variant decided from a subtitle track's own text
  arrives as the required `subtitleVariants` map (stream index → tag) on `buildFfmpegCommand` and is
  applied through `detectWithTags`; without the opt-in the map is empty and nothing is inferred from
  content. Narrowing still never empties a language.
- **L2 (track title).** The title written to the output is **always** replaced, never inherited.
  The library is homogeneous: the same language reads the same in every file, whatever the release
  group typed. `Spanish (Latin America)`, `BTM`, `FORCED` and an absent title all resolve through
  the same table.

  | Detected | Title written |
  | :-- | :-- |
  | English | `English` |
  | Spanish, unmarked | `Español` |
  | Spanish marked Latin American (L1) | `Latino` |
  | Spanish marked Castilian (L1) | `Español (España)` |

  Since `031` this table has **two callers, not one**: subtitle titles and audio titles both resolve
  through it, so a language never reads one way in a subtitle and another way in an audio track. An
  audio title is the table's answer followed by the layout — `English Surround 5.1 (Opus)`,
  `Latino Surround 5.1 (Opus)`, `Español (España) Stereo (Opus)` — where it used to be a
  language-less `Surround 5.1 (Opus)`. The `language` metadata stays the ISO-639-2 code from the
  source (after L3), lower-cased, `und` when the source has none; the name lives in the title,
  because `spa` is all a player reads off the former. Since `137` (REQ-4) subtitles write the same
  `-metadata:s:s:N language=<code>` beside their title, through the same helper as audio
  (`trackTagArgs`); before that a subtitle carried only a title and the source's tag leaked through,
  so a relabelled `lat` subtitle came out `lat`. Case `9.json` freezes `language=spa` on the
  `Latino` subtitle; `1.json`, `3.json`, `4.json` and `6.json` were refrozen for this argument and
  differ from their previous command only by the added `language=` pairs.

  As of `051-language-track-titles`, the four *variant* rows above (Latin American and Castilian
  Spanish) are the only ones still worker-local, in `src/ffmpeg/variants.ts` — everything else comes
  from `api`'s `Language.trackTitle` column, fetched once per encode job
  (`services/worker/src/api/track-titles.ts`) into a `Record<string, string>` and passed into
  `trackLanguageTitle` as a parameter. This table is no longer the source of truth and no longer
  edited here: a language missing a title is not a `params.ts` change, it is a seed row
  (`services/api/prisma/seeds/languages.ts`) plus a migration backfill. When a case brings a language
  with no native title yet, that is now an `api`-side gap, not a worker one — ask the user for the
  title and add it to the seed. A `trackTitles` GraphQL failure or an unseeded language both degrade
  to the bare ISO code (`map[iso3] ?? iso3`) rather than failing the encode; that fallback, not this
  table, is what stays permanently incomplete-on-purpose.
- **L3 (`lat` read as Latin American Spanish, `137`).** Release groups tag a Latin American Spanish
  dub `lat`, which ISO 639-2 assigns to Latin. An audio or subtitle stream tagged `lat`
  (through `normalizeIso3`) whose title L1 resolves to `es-419` is rewritten to `spa` before any
  rule reads the probe: `relabelLatinAsSpanish` in `variants.ts`, pure, on a deep copy, applied by
  the encode driver before `122`'s language identification (the raw probe still goes to `onProbe`)
  and mirrored in the corpus harness. Every later rule (A1–A5, S1–S5, C1–C3, `110`/`118` pairing,
  L2's tag and title) then sees an ordinary `spa`/`es-419` track. A `lat` stream with no L1 Latin
  American marker stays Latin and behaves exactly as before. Cases: `7.json` (audio kept as
  `Latino`, the unmarked `spa` dub dropped), `8.json` (same probe, marker removed, not kept),
  `9.json` (subtitle kept as `Latino`, `language=spa`).

## The corpus

`services/worker/ffmpeg/` — one JSON per case, run by `src/ffmpeg/cases.spec.ts`. The file name is
not read by anything; `title` identifies the case.

```json
{
  "title": "what makes this file interesting, in one line",
  "input": {
    "file": "/downloads/…", "output": "/media/…",
    "allowedLanguagesIso3": ["eng", "spa"],
    "allowedLanguageTags": ["en", "es-419"],
    "originalLanguageIso3": "eng",
    "isLiveAction": true,
    "allowMissingOriginalAudio": false
  },
  "ffprobe": { "streams": [], "format": {} },
  "ffmpeg": ["-i", "…"]
}
```

- `ffprobe` is the **verbatim** output of
  `ffprobe -v error -show_format -show_streams -of json <file>` — the same invocation as
  `src/ffmpeg/metadata.ts`. Redacting a path or a release name is fine. Hand-editing a stream to
  manufacture a case is not: a synthetic stream belongs in `params.spec.ts`, which stays for exactly
  that (the `fre`/`fra` pairing has no real file behind it).
  **One recorded exception (`137`):** when the rule under test turns on a title or a track the real
  file lacks, the real probe may be edited by the one field or stream the rule needs, and the case's
  `title` must say exactly what was edited. `8.json` changes stream 10's title from
  `LAS [DUB] - 2ch` to `DUB - 2ch`; `9.json` appends stream 18, a copy of the real ENG ASS stream 17
  retagged `language=lat`, `title=LAS`. Everything else in both probes is verbatim.
- `ffmpeg` is the complete ordered argument array. Show it to the user as a formatted command when
  you discuss it; store it as an array, because `-svtav1-params keyint=10s:scd=1:…` and
  `title=AV1 1080p (Downscaled from 4K DoVi)` cannot be re-split out of one string.
- A case that must fail carries `"throws": "error.encode.…"` **instead of** `ffmpeg`.
- One probe can back several cases when they differ in something other than the `ffprobe` itself. `7.json`, `10.json`, `11.json` and `12.json` share one real probe.
- `input.allowMissingOriginalAudio` is optional and defaults to `false` (A5a).

To probe a real file:

```bash
bin/cli worker ffprobe -v error -show_format -show_streams -of json "/media/downloads/…/file.mkv"
```

## Adding a case, with the user

You never freeze an expectation on your own.

1. Take the `ffprobe` (the user pastes it, or you probe a path they name).
2. Run the current code against it and show the user the command **and your reading of it**: which
   audio track won and why, which subtitles survived, which were dropped and under which rule.
3. The user corrects. Then you write the JSON.
4. Run the whole corpus. **If a different case broke, that is a rule conflict — report it.** Do not
   adjust the older case to make the suite green; the two files disagree about a rule and the user
   decides which rule is right.

When the user brings a file that "came out wrong", the case comes first, red, and the rule change
second. A rule change with no case behind it is not done.

## Commands

Everything through `bin/` (Constitution, Article I). Never `npm`, `npx` or `tsc` directly.

```bash
bin/npm worker test -- src/ffmpeg/cases.spec.ts   # the corpus alone
bin/npm worker test                               # everything — 83 files / 1395 tests as of 137
bin/cli worker npx --no -- tsc --noEmit              # strict: true, a real gate
```

No linter and no formatter in this service. Match the surrounding file by eye.

## Done when

- `bin/npm worker test` is green and you report the **real** suite/test counts. If the corpus ran
  zero cases, say "zero cases ran" — the runner is built to fail loudly on that, so it means
  something broke.
- `bin/cli worker npx --no -- tsc --noEmit` is clean.
- Every rule you changed names the case that proves it, and § Rules above says what it now does.
- You state what you removed. A change that only adds is a change that did not consolidate.

## Report back

- Which rules changed, and the case for each.
- Every file created or modified, one line each.
- Commands run and their real output.
- Any rule conflict between two cases, unresolved, with both cases named.
