---
title: Music tags, cover and library filing — Tasks
last_updated: 2026-11-30
status: Done
---

# TASKS: Music tags, cover and library filing (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[infra]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[music]` task: the `music` container is untouched. The worker image change (mutagen and
the Python script's fixed path) is `[infra]` because it is a `services/*/Dockerfile` edit, although
`worker/plan.md` lists it in the worker's file table. The script itself (`services/worker/python/`)
stays `[worker]`.

Rules that cross services without being in the SDL live in `plan.md` § Contract Freeze, which
every agent reads:

- the job is `music-file` on the existing `music-convert` queue;
- the worker never deletes the converted input or the staged cover;
- the worker never computes a path;
- placement never replaces an existing file.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 128 — Music library filing` section to
      `docs/spec/graphql-contract.md`, in the style of the `127` section. It covers:
      - the three settings keys and the `folder_name` validation;
      - `COMPLETED` as a new value of the music status strings;
      - `MusicTrack.libraryPath` (admin-only host path) and `artistCredit`;
      - `MusicFileDetails`/`MusicFileTags` and the four service-only operations;
      - the `music-file` job on `music-convert` and the shared cancel channel;
      - the four new error keys and what each consumer does with them.

      *Done when:* `grep -n "128" docs/spec/graphql-contract.md` finds the section, and the `M4`
      row of `docs/spec/music/README.md` links the spec, with `M4-music-library-filing.md` still in
      place.

### Group 1 — `api`: schema, contract, naming and filing

- [x] **T002** `[api]` Schema, seed and settings (`api/plan.md` steps 1–2):
      - the columns in `spec.md` § Data Model Changes and the migration
        `<ts>_music_library_filing`;
      - the three seeded settings;
      - `path_music`, `music_library_layout` (`MUSIC_LIBRARY_LAYOUTS`) and
        `music_compilations_folder` in `settings.catalog.ts`;
      - the new `folder_name` kind, validated in `settings.service.ts` with
        `error.setting.expected_folder_name` (`{ key }`);
      - the four new keys in `src/i18n/error-keys.ts`;
      - `settings.service.spec.ts` extended.

      *Done when:*
      - `git status services/api/prisma/` shows `schema.prisma` modified and one new migration;
      - `bin/cli api npx prisma migrate status` is up to date;
      - `bin/npm api run test -- settings` passes, including a refusal of `a/b`, `..` and `" x"`;
      - `settings` returns the three defaults after `bin/dbreset`.
- [x] **T003** `[api] [P]` MusicBrainz credits and genre votes (step 3):
      - the release lookup's `inc` gains `artist-credits`;
      - `MbTrack` gains `artistCredit`/`artistMbids`, and genres map to `{ name, votes }`;
      - registration, the discography fetch and `setEdition` write credits, MBIDs and votes;
      - new albums are stamped `metadataBackfilledAt`;
      - the `client.spec.ts` fixtures gain `artist-credit` and `count`.

      → T002

      *Done when:* `bin/npm api run test -- musicbrainz music-registration` passes, and registering
      a Various Artists album in the dev stack leaves non-null `artistCredit` rows and non-zero
      `votes` (`bin/mysql -e "select artistCredit from music_tracks limit 3; select votes from music_album_genres limit 3"`).

      *Status:* tests verified. The live Various Artists registration is left to T019: the agent had
      no user token and MusicBrainz answered 503.
- [x] **T004** `[api] [P]` `src/music-acquisition/library-path.ts`, pure, with `library-path.spec.ts`
      (step 4): `safeSegment`, `albumFolder`, `trackStem`, `heldPrefixes`, and the table-driven test
      the plan lists.

      → T002

      *Done when:* `bin/npm api run test -- library-path` passes, covering every case in
      `api/plan.md` § Tests. That includes `AC/DC` → `ACDC`, `S&M` kept, `2-09 Enter Sandman` for
      `perceptor` multi-disc, `Disc 2/09 - Enter Sandman` for `disc_folders`, and a
      `Recopilaciones/…` folder for the Various Artists MBID.
- [x] **T005** `[api]` `MusicLibraryPathsService` (step 5): `folderFor`, `fixFolder`, `heldFile` and
      `hostPath`, reading the library only through `MediaRootsService`. Add
      `music-library-paths.service.spec.ts` against a real `mkdtemp`.

      → T004

      *Done when:* `bin/npm api run test -- music-library-paths` passes. It must cover:
      - case-insensitive reuse of `Daft Punk/Discovery`;
      - a held `.mp3` found for an Opus target;
      - an outside-pointing symlink refused;
      - a missing folder read as not held.
- [x] **T006** `[api] [P]` Status (step 10). `deriveMusicTrackStatus` takes the track's `filePath`
      first. `musicDownloadRowStatus` reads a row with `filedAt` set as `COMPLETED`.
      `deriveMusicAlbumStatus` gains `COMPLETED`. `writeMusicTrackStatus` selects `filePath`.

      → T002

      *Done when:* `bin/npm api run test -- music-status` passes with the new cases: `filePath`
      wins over every download row, and an album reads `COMPLETED` only when all its tracks do.
- [x] **T007** `[api] [P]` Queue and cover (steps 7 and 11). `MUSIC_FILE_JOB` goes in
      `src/queue/types.ts`. `MusicConvertQueueService` gains `enqueueFiling` (job id
      `music-file-<id>`) and `withdrawFiling`. Add `MusicCoverService`: `stage`, which fetches
      `release/<edition>/front-500` then the release group's (10 s timeout, `image/*` under 5 MB,
      `.perceptor/music-cover/<albumId>.jpg`), and `drop`.

      → T002

      *Done when:*
      - `bin/npm api run test -- music-convert-queue` passes with a `music-file` case;
      - in the dev stack, staging a known album's cover writes the file under the downloads root;
      - an album with no cover returns null with one log line.
- [x] **T008** `[api]` `MusicFilingService` (step 8, and step 9's first two bullets):
      - `details`/`started`/`filed`/`failed`;
      - the two entities and the four resolver operations, under `127`'s service guard;
      - deleting the input and the staged cover;
      - the once-per-album media-server notification;
      - `reconcileOrphans`, hooked into `ProcessJobsService.reconcileOrphanedEncodes`;
      - NFR-9's `backfill` on bootstrap;
      - `MusicConversionService.converted()` enqueuing the filing;
      - `music-filing.service.spec.ts`.

      → T003, T005, T006, T007

      *Done when:*
      - `bin/npm api run test -- music-filing music-conversion` passes with the plan's cases;
      - `schema.gql` gains exactly `spec.md`'s `MusicFileDetails`, `MusicFileTags`,
        `musicFileDetails` and the three mutations;
      - calling `musicFileDetails` with a user token answers `error.auth.unauthenticated`.
- [x] **T009** `[api]` Acquisition (step 6, and step 9's last two bullets):
      - adoption before `acquire()` in the three acquire entry points;
      - `retry` routing `file_failed`/`file_interrupted` to a new `retryFiling`;
      - every stop path (`discard`, `delete`/`unwind`/`unwindForAlbums`, `setYoutube`'s
        supersede) withdrawing or cancelling a pending filing;
      - `music-acquisition.service.spec.ts` extended.

      → T008

      *Done when:* `bin/npm api run test -- music-acquisition` passes. A held track gets no download
      row, Retry with `file_failed` enqueues `music-file` and creates no download row, and Discard
      during a filing publishes `music-convert:cancel`.
- [x] **T010** `[api] [P]` `MusicMetadataBackfillService` (step 12, NFR-6) and its spec.

      → T003

      *Done when:* `bin/npm api run test -- music-metadata-backfill` passes. It checks that a
      stamped album is skipped, that an album whose lookup failed stays unstamped, and that an
      artist is re-read only when its votes are all 0.
- [x] **T011** `[api] [P]` Track fields (step 13): `MusicTrack.artistCredit`, and the admin-only
      `libraryPath` `@ResolveField` through `MusicLibraryPathsService.hostPath`.

      → T003, T005

      *Done when:*
      - `schema.gql` gains the two fields;
      - in the dev stack, `musicAlbum { tracks { libraryPath artistCredit } }` returns a host path
        for an admin and null for a regular user on a filed track;
      - `bin/cli api npx --no tsc --noEmit` passes.

### Group 2 — consumers and the worker image

Every `[worker]` and `[web]` task consumes the contract Group 1 produces. Each depends on the `api`
task that produces its slice, so none races a resolver it calls.

- [x] **T012** `[infra] [P]` Worker image. In `services/worker/Dockerfile`'s `base` stage, add
      `pip install --no-cache-dir --break-system-packages mutagen==1.47.0` next to the `ffsubsync`
      line, and `COPY python/ /opt/perceptor/python/`. Create the empty `services/worker/python/`
      folder with a `.gitkeep` so the `COPY` succeeds before T014 adds the script.

      *Done when:* `bin/build dev worker` and `bin/build prod worker` succeed, and
      `bin/cli worker python3 -c "import mutagen; print(mutagen.version_string)"` prints `1.47.0`.
- [x] **T013** `[worker] [P]` Placement and detection (`worker/plan.md` steps 5–6, and the
      contract plumbing):
      - `MUSIC_FILE_JOB` in `src/queue/types.ts`;
      - `src/api/music-file-reports.ts`;
      - `error.music.file_failed` and `error.music.file_input_missing` in `src/i18n/`;
      - `src/music/held-file.ts` and `src/music/place-without-replace.ts`, with their specs against
        a real temporary directory.

      → T008

      *Done when:* `bin/npm worker run test -- held-file place-without-replace` passes. It must show
      that an existing final file is byte-identical afterwards with the result `'exists'`, that the
      `EPERM` fallback also refuses an existing file, and that the `.part` is gone in every outcome.
- [x] **T014** `[worker] [P]` Tag writer (steps 2–3): `services/worker/python/music_tag.py` (remove
      T012's `.gitkeep`), `src/music/write-tags.ts`, and the integration spec over generated Opus,
      MP3, FLAC and M4A samples.

      → T012

      *Done when:* `bin/npm worker run test -- write-tags` runs, not skipped, in the dev container
      and passes. It must assert:
      - every `MusicFileTags` field through `ffprobe`;
      - an attached cover on all four containers;
      - three `GENRE` values on Opus and one `TCON` on MP3;
      - ID3v2.3;
      - equal audio-packet MD5s before and after.
- [x] **T015** `[worker]` The job (steps 4, 7, 8): `src/music/cover.ts`, `src/jobs/music-file.job.ts`
      and its spec, and the `music-file` branch in the `music-convert` `Worker` in `src/index.ts`.

      → T013, T014, T008

      *Done when:*
      - `bin/npm worker run test -- music-file` passes with the plan's silent-failure cases;
      - `bin/cli worker npx --no tsc --noEmit` and `bin/comments worker` pass;
      - in the dev stack, a converted track lands in the library and reads `COMPLETED`.

      *Status:* tests, typecheck and comments verified. The live filing failed for all 22 backfilled
      rows with `EACCES … mkdir '/media/library/Music'`: the host library root is
      `jellyfin:perceptor` (setgid, group-writable) and the worker runs as 1000:1000 without group
      1001, so it cannot create a new top folder. The rows read `ERROR`/`file_failed`, nothing was
      written. A hand run of the same pipeline on a real converted file (cover resize, mutagen tags,
      equal audio MD5, placement then `exists`) passed. The live check moves to T019.
- [x] **T016** `[web] [P]` Settings: `path_music` in `MediaManagerPanel` under the music switch; the
      layout `Select` (example path per option) and the compilations folder input with the NFR-7
      hint on the Música tab; the three keys in `actions/settings.ts`; and their `en`/`es` strings,
      including `error.setting.expected_folder_name`.

      → T002

      *Done when:*
      - `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` pass;
      - in the dev stack the three fields save and reload;
      - saving `a/b` shows `El valor de … tiene que ser un nombre de carpeta válido, sin barras`.

      *Status:* code, typecheck and `bin/comments web` verified. `bin/npm web run lint` fails with
      133 errors with and without this change (pre-existing; biome schema 2.2.0 vs CLI 2.6.x). The
      browser save/reload and the `a/b` error are left to T019's live pass.
- [x] **T017** `[web] [P]` Album page and errors: `artistCredit`/`libraryPath` in `actions/music.ts`
      and `types/music.ts`; `TrackList`'s credit line and admin path line; the three filing error
      strings in `en`/`es`.

      → T011

      *Done when:* lint and typecheck pass. On a Various Artists album the credit shows under each
      title, an admin sees the host path and a regular user does not, and a `file_failed` track
      shows its Spanish error with Retry in `/downloads`.

### Group 3 — verification and docs

- [x] **T018** `[docs]` Update the docs:
      - root `CLAUDE.md`: in the pipeline table, the music part of "Transcode" and "Notify media
        server" gains filing, tags, cover, `COMPLETED` and adoption; the "Register title" row's
        `COMPLETED left to M4` wording changes accordingly; `128` is added to the spec refs;
      - `services/api/CLAUDE.md`: a "Music filing" paragraph (guard, job name, who deletes what,
        adoption, the two boot passes);
      - `services/worker/CLAUDE.md`: the queue table row and a "Music filing" section;
      - `services/web/CLAUDE.md`: one line;
      - `docs/spec/history.md`: an entry re-measured with the commands at its top.

      → T009, T010, T015, T016, T017

      *Done when:* `grep -n "128" CLAUDE.md services/*/CLAUDE.md docs/spec/history.md` finds each
      place, and `bin/comments` passes.
- [x] **T019** `[docs]` Live pass, in `plan.md` § Verification's order (NFR-9/AC-16 first, on a
      database that still holds `127`'s converted tracks). Tick each AC-1…AC-16 that was observed,
      and record the blocker for any that was not. Set `status: Implemented` on `spec.md`,
      `plan.md` and the three `<svc>/plan.md`, and `status: Done` here. Run `/pending-acs`.

      → T018

      *Done when:*
      - every AC is ticked or listed in `docs/spec/pending-acs.md` with its blocker;
      - `bin/pending-acs --check` exits 0;
      - the five feature files read `Implemented`.

## Acceptance criteria coverage

| AC | Reached by |
| :-- | :-- |
| AC-1, AC-10 | T002, T016 |
| AC-2, AC-3, AC-4, AC-5, AC-6, AC-7 | T004, T008, T014, T015 |
| AC-8 | T005, T009 |
| AC-9, AC-11 | T008, T013, T015 |
| AC-12 | T008 |
| AC-13 | T007, T015 |
| AC-14 | T009 (existing removal unchanged; never touches `filePath`) |
| AC-15 | T014, then T019's manual VLC/Rhythmbox pass |
| AC-16 | T010, T008 (NFR-9) |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
