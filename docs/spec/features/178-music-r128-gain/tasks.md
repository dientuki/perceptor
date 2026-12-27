---
title: Music Loudness Gain — Tasks
last_updated: 2026-12-24
status: Done             # Draft | In Progress | Done
---

# TASKS: Music Loudness Gain (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[worker]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation, the constitution amendment, the live pass and the AC walk. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. In Group 2, the `api` and `worker` chains run beside each other. |
| `→ Tnnn` | Blocked by that task. |

`web`, `music` and `infra` are not touched. `105`'s work is uncommitted in the same tree, its
migration included: `178`'s migration comes after it, and `schema.gql` is compared with a copy taken
before T004, not with `HEAD`.

## Tasks

### Group 1 — rules, contract and baseline

- [x] **T001** `[docs]` Through `/constitution`, amend Article XII's fourth exception with a ninth
      case, the album gain `api` starts by itself, which writes only the loudness tags of files
      Perceptor filed. Add its two Check lines (`plan.md` § Order of Work, spec NFR-3), bump the MINOR
      version and add the Changelog row.
      *Done when:* the exception reads "nine cases", `grep -n "writeAlbumGain" docs/constitution.md`
      shows the Check line, and the frontmatter `version` matches the newest Changelog row.
- [x] **T002** `[docs] [P]` Copy the spec's contract delta, rules and error table into a `178` section
      of `docs/spec/graphql-contract.md`.
      *Done when:* the section holds both enums, `MusicAlbumGainFile` with `silent`,
      `MusicAlbumGainDetails`, the query, the two mutations and the `loudness` argument, worded as in
      `spec.md`.
- [x] **T003** `[docs] [P]` Before any code changes, record the `sha256sum` of every file of one
      complete album already filed in the dev music folder, the baseline of AC-7. Read-only.
      Saved as `baseline-ac7.sha256`, from `Music-dev/Recopilaciones/Blackout`.
      *Done when:* the list of hashes is saved outside the library, with the album's name and at
      least one file.

### Group 2 — `api` and `worker` slices

The two chains share only the frozen contract, so they run beside each other. No implementation
starts before T001.

- [x] **T004** `[api]` Schema and migration `music_loudness_gain`; teach the new model and columns to
      `src/music-acquisition/testing/` (`api/plan.md` step 1) → T001, T002, T003.
      *Done when:* `bin/cli api npx prisma migrate status` reports nothing pending, and
      `bin/mysql -e 'show create table music_album_gains'` shows the index on `albumId` and the
      cascading foreign key.
- [x] **T005** `[api]` `owed-gain.ts`, `filed()` storing `loudness` and owing the album gain, the
      `musicTrackFiled` argument, and the resets in `music-clean.service.ts` and `adoptHeld`
      (`api/plan.md` steps 2–4) → T004.
      *Done when:* `owed-gain.spec.ts` and the extended filing, clean and acquisition specs pass, and
      each new case fails when the rule it covers is removed.
- [x] **T006** `[api]` The `music-album-gain` queue job, `MusicAlbumGainService` (sweep, claim,
      started, finished, orphans), its resolver, entity and module registration, and the call on
      worker boot (`api/plan.md` steps 5, 6, 9, 10) → T005.
      *Done when:* `music-album-gain.service.spec.ts` passes every case in `api/plan.md` § Tests, and
      `schema.gql` differs from its copy taken before T004 by exactly the spec's delta.
- [x] **T007** `[api]` `isRetagging` counts an open gain run, `unwindForAlbums` withdraws its job, and
      the fold reads it as busy (`api/plan.md` steps 7–8) → T006.
      *Done when:* specs show an acquisition, a retag and a clean refused with
      `error.music.retag_running` while a run is open, the job withdrawn when the album is removed,
      and an album with an open run not folded.
- [x] **T008** `[api]` Slice gate → T007.
      *Done when:* `bin/cli api npx --no -- tsc --noEmit`, `bin/npm api test` and `bin/comments api`
      all exit 0.
- [x] **T009** `[worker] [P]` `src/music/loudness.ts` with `loudness.spec.ts` against the real FFmpeg
      (`worker/plan.md` step 1) → T001.
      *Done when:* the spec passes, not skipped, with the Opus header gain (AC-8), the album measured
      against a joined reference, the mono peak, silence and the missing file.
- [x] **T010** `[worker] [P]` Loudness tags in `python/music_tag.py` and `write-tags.ts`: the full
      write, `keepLoudness`, and `writeAlbumGain` (`worker/plan.md` steps 2–3) → T001.
      *Done when:* the extended `write-tags.spec.ts` passes, not skipped, for Opus, Ogg Vorbis, MP3,
      FLAC and M4A, with every other tag, the picture and the audio packets unchanged by an album
      write.
- [x] **T011** `[worker]` Measure in `music-file.job.ts`, report `loudness`, and send `keepLoudness`
      from `music-retag.job.ts` (`worker/plan.md` steps 4–5) → T009, T010.
      *Done when:* the extended job specs show a failed (AC-11) and a silent measurement still filing
      the track, a cancellation leaving no `.part`, an adoption reporting `null`, and a full retag
      keeping the gains.
- [x] **T012** `[worker]` `music-album-gain.job.ts`, its reports, the queue type and the dispatch
      (`worker/plan.md` steps 6–7) → T009, T010, T002.
      *Done when:* `music-album-gain.job.spec.ts` passes every case in `worker/plan.md` § Tests, among
      them a read-only file leaving every other file byte-identical.
- [x] **T013** `[worker]` Slice gate → T011, T012.
      *Done when:* `bin/npm worker run build`, `bin/npm worker test` and `bin/comments worker` all
      exit 0, with none of the new tests skipped.

### Group 3 — verification and docs

- [x] **T014** `[docs] [P]` Live pass on the dev stack, successes: `plan.md` § Verification items 1–4
      and 8 (AC-1 to AC-7) → T003, T008, T013.
      *Done when:* each AC has a recorded observation: the tag values, the `ebur128` reading each is
      compared with, and for AC-7 the hashes equal to T003's.
- [x] **T015** `[docs] [P]` Live pass on the dev stack, failures: `plan.md` § Verification items 5–7
      (AC-9, AC-10, AC-12, AC-13) → T008, T013.
      *Done when:* each AC has a recorded observation: the tags, the track status, the log line, and
      for AC-13 the `music_album_gains` row after each `docker kill`.
- [x] **T016** `[docs] [P]` Update the root `CLAUDE.md` pipeline table (Transcode, Notify media
      server), the music sections of `services/api/CLAUDE.md` and `services/worker/CLAUDE.md`, and
      append the measurements to `docs/spec/history.md` → T008, T013.
      *Done when:* each `CLAUDE.md` mentions `178` where it describes music filing and retags,
      `worker`'s no longer calls the retag job the only in-place writer of a library music file, and
      the newest `history.md` entry is `178`'s.
- [x] **T017** `[docs]` Walk the acceptance criteria in `spec.md`: tick each verified box, AC-8 and
      AC-11 from T009's and T011's tests, and record any left open with its blocker. Run
      `/pending-acs`, and set `status: Implemented` on `spec.md`, `plan.md`, `api/plan.md` and
      `worker/plan.md` → T014, T015, T016.
      *Done when:* `bin/pending-acs --check` exits 0 and the four files read `Implemented`.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

Contract problems always land here (Constitution, Article VIII): an agent that finds the GraphQL
delta wrong stops and reports, it does not amend the delta from inside its slice.
