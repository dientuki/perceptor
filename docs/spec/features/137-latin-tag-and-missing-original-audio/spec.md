---
title: Latin-tagged Spanish tracks and encoding without the original audio
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-04
last_updated: 2026-12-05
status: Implemented
services: [api, web, worker]
---

# SPEC: Latin-tagged Spanish tracks and encoding without the original audio (`spec.md`)

## Context & Goal

A real BDRemux multi-audio release (*Pokemon The Movie 2000*, LightEssence) carries its Latin
American Spanish dub as `language=lat` with the title `LAS [DUB] - 2ch`, beside a `language=spa`
`SPA [DUB] - 2ch` Castilian dub, and carries no Japanese audio at all. `lat` is ISO 639-2 for
**Latin**, but release groups use it for "Latin American Spanish". The worker's audio selection
(`services/worker/src/ffmpeg/params.ts`, `findAudioCandidates`/`selectAudioStreams`) keeps a track
only when `normalizeIso3(language)` is in the allowed list, so the `lat` track is dropped before any
of `031`'s variant rules (`services/worker/src/ffmpeg/variants.ts`) runs. A user whose preference is
`es-419` gets only the Castilian dub, titled plain "Español", and never learns the Latin dub was in
the file. Subtitle selection (`selectSubtitleStreams`) has the same gap.

The same file also shows the second problem: with no track in the title's original language,
`selectAudioStreams` throws `error.encode.no_original_audio` (`011` REQ-6) and the encode never
starts, even though the user only wants the Spanish dub. `122` rescues untagged/`und` tracks only.
The rule stays right as a default, since a dub-only release is usually a bad pick. But a user who
knowingly accepts a release without the original audio has no way to say so.

Once this ships, a `lat` track whose title names Latin America (now including `LAS`) is treated as
Spanish, variant `es-419`, for both audio and subtitles, and is written out tagged `spa` and titled
"Latino". Each owner can also tick "Permitir sin audio original" in a film's or series' language
modal ("Cambiar"). While any owner has it on, an encode with no original-language audio goes ahead
with the allowed languages it finds. If none of them is present either, it fails with a new error
and never writes a file with no audio. Pipeline stage touched: **Transcode** (worker), fed by
**Register title in DB** (a per-owner column) and **Browse library** (the modal).

## Requirements

### Functional Requirements

- [x] **REQ-1 (LAS marker)**: `las` must count as a Latin American marker (`es-419`) in a track
      title, beside the existing `latino`, `latin america`, `latinoamerica`, `latin`, `la`, `419`.
      It is matched as a whole word, like the others.
- [x] **REQ-2 (Latin tag read as Latin American Spanish)**: An audio or subtitle track tagged `lat`
      whose title carries a Latin American marker (REQ-1's list) must be treated as `spa` with variant
      `es-419` by every selection rule: candidate filtering, `011`'s original-language check, `031`'s
      variant narrowing and titles, `102`'s subtitle pruning, `110`/`118`'s pairing, and the output
      tag and title.
- [x] **REQ-3 (Latin stays Latin otherwise)**: A track tagged `lat` with no Latin American marker in
      its title must keep meaning Latin and behave exactly as today.
- [x] **REQ-4 (Output tags)**: A track reinterpreted by REQ-2 must be written with `language=spa`
      and the variant title `Latino`, never `lat`.
- [x] **REQ-5 (Per-owner switch)**: Each owner of a film or series must be able to turn "allow
      encoding without the original audio" on or off for that title, from the title's language modal
      (`TitleLanguagesModal`, opened by "Cambiar" in `TitleLanguagesPanel`). It is off by default and
      stored per owner and per title, like `audioMandatory`. An episode reads its series' value.
- [x] **REQ-6 (Effective value)**: The encode job details must carry the effective value: `true` when
      at least one current owner of the film (or of the episode's series) has it on. It is resolved
      when the worker asks for the details, never snapshotted, so a change applies to the next encode
      or retry (Play on a failed row) with no backfill.
- [x] **REQ-7 (Encode without original)**: When the effective value is `true` and no audio track is
      in the original language (after `122`'s identification of untagged tracks has run), the worker
      must not fail with `error.encode.no_original_audio`. It must keep the best track of each allowed
      language present, by the same rules as today.
- [x] **REQ-8 (Nothing allowed either)**: When the effective value is `true` and no audio track is in
      any allowed language, the encode must fail with a new key, `error.encode.no_allowed_audio`, and
      write nothing. A file with no audio is never produced.
- [x] **REQ-9 (Default unchanged)**: With the effective value `false`, a file with no
      original-language audio must fail exactly as today (`no_original_audio`, or
      `original_audio_undetermined` per `122`).
- [x] **REQ-10 (Hint on the failure)**: A download row (and the detail-page panel) whose last error
      is `error.encode.no_original_audio` must tell the user that the title's language modal can allow
      encoding without the original audio.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Migration)**: The new per-owner columns are non-null, `false` by default, with no
      backfill. An existing title behaves as before.
- [x] **NFR-2 (No compression path)**: With compression off (`032`), the file is moved without FFmpeg,
      so no audio rule runs and this feature changes nothing there.
- [x] **NFR-3 (Tests)**: The worker's `lat` reinterpretation and the two new failure/pass paths must
      be covered by cases in `services/worker/ffmpeg/`'s corpus built from this release's real ffprobe
      (Article IX). Each case must fail when its rule is removed.
- [x] **NFR-4 (`la` precedent)**: `las` is also a Spanish article. The risk of a stray title word is
      accepted because `la` is already a marker with the same risk, and markers only resolve a
      variant: they never move a track between languages, except through REQ-2 on a `lat` tag.

## GraphQL Contract Delta

```graphql
type Movie {
  """The caller's own switch (137 REQ-5)."""
  allowMissingOriginalAudio: Boolean!
}

type Show {
  """The caller's own switch (137 REQ-5)."""
  allowMissingOriginalAudio: Boolean!
}

type EncodeJobDetails {
  """True when any owner allows encoding without the original audio (137 REQ-6)."""
  allowMissingOriginalAudio: Boolean!
}

type Mutation {
  setMovieAllowMissingOriginalAudio(movieId: Int!, allow: Boolean!): Boolean!
  setShowAllowMissingOriginalAudio(showId: Int!, allow: Boolean!): Boolean!
}
```

Both mutations follow `setMovieAudioMandatory`/`setShowAudioMandatory`: user principal only, owner
only. The film side checks ownership in the service, the series side in the resolver.

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| Film not owned by the caller | `error.movie.not_found` (existing) | existing copy |
| Series not owned by the caller | `error.show.not_available` (existing) | existing copy |
| Media type disabled (`045`) | existing `assertEnabled` key | existing copy |
| Allowed, but no audio in any allowed language (worker, via `encodeFailed`) | `error.encode.no_allowed_audio` (`{languages}`) | `El archivo no tiene ninguna pista de audio en los idiomas elegidos ({languages})` |

Consumers:

- `web`: the modal checkbox calls the mutation, shows a failed save inline and reverts the checkbox.
  It renders `no_allowed_audio` through the existing `encodeFailed` → `Download.lastError` path,
  like every other `error.encode.*` key, and adds REQ-10's hint to `no_original_audio`.
- `worker`: reads `allowMissingOriginalAudio` from the details. If the field is absent, it defaults to
  `false` and logs, the same as `contentKind`'s posture.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `UserMovie` | add `allowMissingOriginalAudio Boolean` | non-null, `false` | No |
| `UserShow` | add `allowMissingOriginalAudio Boolean` | non-null, `false` | No |

## Acceptance Criteria

- [x] **AC-1**: Given an owner whose audio languages are `es-419` and a film with this release's
      track layout, original language English, when it encodes, then the output holds the
      `lat`/`LAS` track tagged `spa` and titled `Latino …`, and the `spa`/`SPA` track is not kept.
- [x] **AC-2**: Given the same release with the `LAS` track's title changed to `DUB - 2ch` (no
      marker), when it encodes, then the track is not kept as Spanish (REQ-3).
- [x] **AC-3**: Given a subtitle track `language=lat`, title `LAS`, and a user wanting `es-419`
      subtitles, when it encodes, then the track is kept, tagged `spa`, titled `Latino`.
- [x] **AC-4 (failure)**: Given the real release (no Japanese audio, original `ja`) and no owner with
      the switch on, when it encodes, then the row fails with `error.encode.no_original_audio`, and
      the row shows the hint pointing at the language modal.
- [x] **AC-5**: Given the same film, when an owner ticks "Permitir sin audio original" in "Cambiar"
      and presses Play on the failed row, then the encode completes with the Spanish track(s) and no
      Japanese track, and no further `no_original_audio` is reported.
- [x] **AC-6 (failure)**: Given the switch on and an owner whose only audio language is one the file
      lacks (say Korean, with no original either), when it encodes, then it fails with
      `error.encode.no_allowed_audio` naming the languages, and no output file exists in the library.
- [x] **AC-7**: Given two owners of a series, only one with the switch on, when an episode with no
      original audio encodes, then it proceeds. When that owner turns it off and the episode is
      retried, it fails with `no_original_audio`.
- [x] **AC-8 (failure)**: `setMovieAllowMissingOriginalAudio` called by a user who does not own the
      film answers `error.movie.not_found` and writes nothing.
- [ ] **AC-9**: Reopening the modal after a reload shows the saved state. Another owner of the same
      title sees their own value, not the first owner's.

## Out of Scope

- **An installation-wide or per-user default for the switch.** The user decided it lives only on the
  title (REQ-5), so a dub-only release is always an explicit, per-title choice.
- **Other mis-tagged languages.** Only `lat` → `es-419` with a Latin American title marker. Other
  release-group habits (a Castilian dub tagged `spa` with `CAST` in its title, Brazilian Portuguese
  tagged `por` with `BR`) are already handled by `031`'s markers or are separate work.
- **Ranking.** `036`'s release ranking does not learn that `LAS` means Spanish. That is an indexer
  title concern, not a track tag one.
- **Re-encoding files already in the library.** The rules apply to the next encode only.
- **Reading `audioMandatory`.** It stays inert (`039`). This switch is separate and does not revive it.
