---
title: Music acquisition from YouTube Music — Tasks
last_updated: 2026-11-28
status: Done
---

# TASKS: Music acquisition from YouTube Music (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]` task. `music` never converts, tags or files anything: that is `worker`'s
job in M3/M4. `plan.md`'s step 0 is already done: constitution 1.10.0 is ratified and
`.claude/agents/music.md` exists.

## Tasks

### Group 1 — `api`: schema, contract and queue

- [x] **T001** `[api]` Migration and seed (`api/plan.md` step 1):
      - `SourceKind.YOUTUBE_MUSIC`;
      - `MediaSource.musicAlbumId`;
      - `MusicTrack.status`/`youtubeVideoId`/`youtubeChosenByUser`;
      - `MusicAlbum.status`;
      - the `MusicCandidateKind` enum;
      - the `MusicTrackDownload` and `MusicTrackCandidate` models, with the columns in
        `api/plan.md` step 1, `audioContainer` included;
      - the migration `<ts>_music_acquisition`;
      - the seed rows `youtube_cookies`, `youtube_cookies_uploaded_at`, `yt_dlp_version` (empty),
        kept out of `settings.catalog.ts`.

      *Done when:*
      - `git status services/api/prisma/` shows a modified `schema.prisma` and one new migration;
      - `bin/cli api npx prisma migrate status` reports up to date;
      - `bin/mysql -e "select distinct status from music_tracks"` prints only `MISSING` (AC-1);
      - `updateSettings` with `youtube_cookies` is refused with `error.setting.not_editable`.
- [x] **T002** `[api]` `[P]` i18n (`api/plan.md` step 11):
      - an `i18nError.gone(key, params?)` factory over Nest's `GoneException`;
      - the eleven keys in `error-keys.ts`/`messages.en.ts` (5 thrown, 6 stored).

      *Done when:* `bin/cli api npx --no tsc --noEmit` is clean, and `messages.en.spec.ts` (or its
      equivalent) passes with every new key rendered.
- [x] **T003** `[api]` `[P]` Queue producer (`api/plan.md` step 3): the `MUSIC_*` constants and
      types in `src/queue/types.ts`, exactly as in `plan.md` § Contract Freeze, and
      `src/queue/music-queue.service.ts` (`enqueue`, `withdraw`, `publishCancel`) exported from
      `QueueModule`. → T001

      *Done when:* typecheck is clean, and a unit test shows `enqueue` removing an existing
      `music-track-<id>` job before `add` and setting no `attempts`.
- [x] **T004** `[api]` Status derivation (`api/plan.md` step 2): `pipeline-status/music-status.ts`,
      plus `TitleStatusService.recomputeMusicTrack`/`recomputeMusicAlbum` through guarded
      `updateMany`. `TitleStatusModule` stays Prisma-only. → T001

      *Done when:* `music-status.spec.ts` passes, with its Article IX header covering every REQ-1
      case (an in-flight track beats `DOWNLOADED`, `ERROR` only when nothing is in flight, and a
      partial album reads `MISSING`).
- [x] **T005** `[api]` GraphQL surface. Field shapes only, no behaviour yet:
      - the `music-acquisition/entities/*` and `dto/music-candidate.input.ts`;
      - the new fields on `MusicTrack`, `MusicAlbum`, `Download` and `EnvironmentInfo`;
      - `MusicAcquisitionModule` registered in `app.module.ts`, with resolvers declaring every
        operation in the spec's delta, bodies throwing `NotImplementedException`.

      → T001, T002

      *Done when:* after `api` boots, a diff of the regenerated `src/schema.gql` against
      `spec.md` § GraphQL Contract Delta shows every type, field, argument and nullability exactly
      as written, and nothing else. This is the contract freeze consumers build against.
- [x] **T006** `[api]` Triggers and correction (`api/plan.md` steps 4–5):
      - `acquireMusicAlbum`/`Track`/`Artist` under the album-row lock, one live source per album,
        enqueue after commit;
      - `musicTrackCandidates`;
      - `setMusicTrackYoutube` with `youtube-link.ts`, a new `MusicTrackDownload` row, and the old
        one stamped `discardedAt` and cancelled.

      → T003, T004, T005

      *Done when:* `youtube-link.spec.ts` and the trigger and correction cases in
      `music-acquisition.service.spec.ts` pass:
      - a second trigger opens no second source;
      - a correction deletes no file;
      - the errors are `type_disabled`, `not_available`, `invalid_youtube_link` and
        `not_matched_yet`.
- [x] **T007** `[api]` Service reports (`api/plan.md` step 7):
      - `music-reports.service.ts` and `music-service.resolver.ts` with the eight service-only
        operations, each rejecting a user principal with `error.auth.unauthenticated`;
      - `gone(download_gone)` for discarded, deleted or superseded rows;
      - the `music_enabled`-off → `PAUSED` branch in `details`;
      - the `blocked` hold;
      - `musicServiceStarted`'s orphan rule (requeue once, `interrupted` at the second).

      → T006

      *Done when:* `music-reports.service.spec.ts` passes. It covers a late report about a
      corrected row, the second orphaning, `blocked` pausing every `QUEUED` row, and
      `relativePath` resolving outside the source folder being refused. Calling
      `musicServiceStarted` with a user JWT fails with `error.auth.unauthenticated` (AC-16, api
      half).
- [x] **T008** `[api]` Row controls and `/downloads` delegation (`api/plan.md` steps 6 and 9):
      - `MusicAcquisitionService` Stop, Start, Delete, Retry and Discard, with every file removal
        through `resolveFromRoot` + `isInsideRoot`;
      - `DownloadsService.downloads()` excludes `YOUTUBE_MUSIC` and appends `downloadsForMusic`;
      - `activeDownloadCount` keys a music title as `music:<albumId>`;
      - `downloadStart`/`Stop`/`Delete` delegate before `findOwnedSource`;
      - `musicTrackDownloadRetry`/`Discard`.

      → T006

      *Done when:*
      - in `downloads.service.spec.ts`, a music row projects with its label and `owned`, and a
        music `downloadDelete` succeeds for its owner;
      - in `music-acquisition.service.spec.ts`, a Delete against a real `mkdtemp` downloads root
        removes exactly the album folder and nothing outside it;
      - `bin/npm api test` passes with no new failures.
- [x] **T009** `[api]` `[P]` YouTube cookies (`api/plan.md` step 8):
      - `netscape-cookies.ts` and its spec;
      - `youtube-cookies.service.ts`;
      - the three `AdminGuard` operations;
      - the cookies served only through `musicTrackDownloadDetails`, never logged.

      → T002, T005

      *Done when:* `netscape-cookies.spec.ts` passes, `setYoutubeCookies` with a non-YouTube file
      returns `error.music.invalid_cookies` and leaves the stored row unchanged, and `settings`
      does not list any of the three rows.
- [x] **T010** `[api]` `music/` and environment (`api/plan.md` steps 10–11):
      - `setMusicAlbumEdition` refuses with `edition_locked` while the album has a source, checked
        inside the transaction that replaces the tracks;
      - a last-owner removal unwinds the album's sources first and deletes nothing if the unwind
        throws;
      - `EnvironmentInfo.ytDlpVersion` comes from `yt_dlp_version`.

      → T008

      *Done when:* specs for both refusals pass, and `environmentInfo { ytDlpVersion }` returns
      `null` before `musicServiceStarted` has stored a version.
- [x] **T011** `[api]` Slice close: every `NotImplementedException` from T005 is gone, the
      `schema.gql` diff still matches the delta, `bin/comments api` is clean, and
      `services/api/CLAUDE.md` gains the `music-acquisition/` module entry and the
      `downloads/` delegation note. → T006, T007, T008, T009, T010

      *Done when:* `bin/cli api npx --no tsc --noEmit`, `bin/npm api test` and `bin/comments api`
      all pass, and `grep -rn NotImplementedException services/api/src/music-acquisition` is
      empty.

### Group 2 — `music`: the new service

T012 and T015–T017 need nothing from `api` and can start at once. T013 needs only T003's
payload, and T014 needs T011's operations.

- [x] **T012** `[music]` `[P]` Scaffold (`music/plan.md` step 1):
      - `services/music/package.json` and `package-lock.json`, with `bullmq`, `ioredis` and
        `youtubei.js` pinned exactly;
      - the tsconfigs and `vitest.config.ts`;
      - a `src/index.ts` that boots and logs;
      - the one yt-dlp path constant in `src/download/run-ytdlp.ts`.

      *Done when:* `services/music/` holds a `package.json` whose `build`, `test` and `dev`
      scripts mirror `worker`'s. It is checked fully once T020 builds it.
- [x] **T013** `[music]` Copies (`music/plan.md` step 2): `src/queue/types.ts` (the `MUSIC_*` part
      of `api`'s), `graphql-client.ts`, `deliver-report.ts`, `keyed-error.ts`, and
      `lease/music-lease.ts` with its spec, keyed `perceptor:music:lease`. → T003, T012

      *Done when:* `bin/npm music test` runs the copied lease spec green, and a read-through shows
      `src/queue/types.ts` byte-equal to the `MUSIC_*` block of `services/api/src/queue/types.ts`.
- [x] **T014** `[music]` Reports module (`music/plan.md` step 3): `src/api/music-reports.ts`, one
      function per service-only operation with the spec's argument names, each through
      `deliverReport`. → T011, T013

      *Done when:* typecheck is clean, and every GraphQL document in the file names fields and
      arguments that exist in `services/api/src/schema.gql`. Check this by reading the file
      against the schema.
- [x] **T015** `[music]` `[P]` Scorer and corpus (`music/plan.md` step 4):
      - `src/match/score.ts`, with its threshold and tolerance as exported constants;
      - `fixtures/matching/*.json`, at least 30 tracks across albums with remasters, live takes,
        covers and video-only official uploads;
      - `score.spec.ts`;
      - `scripts/measure-matching.ts` plus a `measure-matching` npm script.

      → T012

      *Done when:* `score.spec.ts` passes its three named failure cases, and
      `bin/npm music run measure-matching` prints precision and recall for the current threshold.
- [x] **T016** `[music]` `[P]` Search (`music/plan.md` step 5): `src/match/search.ts` over
      `youtubei.js`, mapped to plain candidates and paced through `src/pacing.ts`. → T012

      *Done when:* typecheck is clean, and a dev run against one known track prints its
      candidates with kinds and durations (log line shown in the report).
- [x] **T017** `[music]` `[P]` Download units (`music/plan.md` steps 6–7): `ytdlp-args.ts`,
      `run-ytdlp.ts` (progress parse and `AbortSignal`), `format-facts.ts`, `classify-failure.ts`
      and `cookies-file.ts`, each with the specs listed in `music/plan.md` § Tests. → T012

      *Done when:* `ytdlp-args.spec.ts`, `format-facts.spec.ts` and `classify-failure.spec.ts`
      pass. The argv spec asserts that no post-processing flag ever appears and that `--cookies` is
      present exactly when cookies are.
- [x] **T018** `[music]` Handler and boot (`music/plan.md` steps 8–10):
      - `jobs/music-track.job.ts`;
      - the `index.ts` boot order: temp clear, lease, version, `musicServiceStarted`, `Worker` at
        concurrency 1, then the `music:cancel` subscriber;
      - the pause after each job;
      - the dev-only `MUSIC_YOUTUBE_STUB=bot-check`.

      → T014, T015, T016, T017, T021

      *Done when:* `music-track.job.spec.ts` passes, covering `download_gone` mid-job, a cancel
      sending no report, and the cookies file removed on failure. With the dev stack up,
      `docker compose logs music` shows lease → announcement acknowledged → `Worker` started, in
      that order.
- [x] **T019** `[music]` `services/music/CLAUDE.md`: layout, queue, boot order, the yt-dlp form
      `infra` used, the stub, and the "never convert" rule. → T018

      *Done when:* `bin/comments music` and `bin/npm music test` pass and the file exists.

### Group 3 — `infra`: wiring the sixth image

- [x] **T020** `[infra]` `services/music/Dockerfile` and `.dockerignore` (`infra/plan.md`
      step 1):
      - four stages on `node:26.13.1-alpine`;
      - no `ffmpeg`;
      - yt-dlp musl executable per `TARGETARCH`, checked with sha256, else the pinned `pip`
        fallback;
      - `PERCEPTOR_VERSION` build-arg.

      Report which yt-dlp form was used. → T012

      *Done when:* `bin/build prod music` succeeds on this host, and `docker run --rm
      perceptor-music:local-prod sh -c 'which ffmpeg; /opt/yt-dlp/yt-dlp --version'` prints no
      ffmpeg path and the pinned version (or `yt-dlp --version` for the fallback).
- [x] **T021** `[infra]` Compose (`infra/plan.md` steps 2–3): the `music` service in
      `docker-compose.yaml`, shaped like `worker`, with the downloads volume only, `tmpfs: /tmp`,
      `replicas: 1`, no ports and no labels, plus the build and dev overlay entries (the dev one
      with `MUSIC_YOUTUBE_STUB`). → T020

      *Done when:* `docker compose -f docker-compose.yaml -f docker-compose.build.yaml config
      --services` lists `music`, `bin/dev -d` brings `music` up, and `docker compose exec music sh
      -c 'mount | grep -c destinations'` prints `0`.
- [x] **T022** `[infra]` `[P]` `bin/` wrappers (`infra/plan.md` step 4): `music` in `bin/dev`,
      `bin/prod`, `bin/build`, `bin/npm` and `bin/install`, plus `install.sh`'s `SERVICE_TOKEN`
      restart line. Check `bin/stop` and change it only if it names services. → T021

      *Done when:* `bin/npm music test` reaches the `music` container, and `bin/build dev`
      builds six images.
- [x] **T023** `[infra]` `[P]` Release workflow (`infra/plan.md` step 5): `music` in both matrices
      with `target: prod`, and the `PERCEPTOR_VERSION` build-arg condition extended. → T020

      *Done when:* the workflow file lints (`docker run --rm -v "$PWD":/repo -w /repo
      rhysd/actionlint`), and both `matrix.service` lists read
      `[web, api, worker, music, torrent, indexer]`.
- [x] **T024** `[infra]` `[P]` Gates (`infra/plan.md` step 6, granted in that plan): add `music` to
      `ALL_SERVICES` in `tools/comments/check.mjs` and `tools/audit/check.mjs`, and to the
      wrapper header lines. → T012

      *Done when:* `bin/comments` and `bin/audit` print a `music` section.

### Group 4 — `web`: the user-facing slice

Everything here depends on T011. The resolvers must exist, not just their shapes.

- [x] **T025** `[web]` Actions and copy (`web/plan.md` steps 1–2):
      - retype every new field and user operation in `src/actions/music.ts`, `downloads.ts`,
        `environment.ts` and the new `youtube-cookies.ts`;
      - the eleven error keys and the new strings in `messages/es.json` and `messages/en.json`.

      → T011

      *Done when:* `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` pass, and
      every key in the spec's two error tables exists in both catalogs.
- [x] **T026** `[web]` `[P]` Terms notice (`web/plan.md` step 3): `lib/youtube-notice.ts` (the
      `perceptor_youtube_notice` cookie) and `YoutubeNoticeModal`. → T025

      *Done when:* typecheck is clean, and the first acquisition in a fresh browser profile shows
      the notice and the second does not (AC-22, checked in T031).
- [x] **T027** `[web]` Album and artist pages (`web/plan.md` steps 4, 6, 7):
      - `AcquireAlbumButton`;
      - `AcquireArtistButton`;
      - `TrackList` status chips, "Descargar tema", "No es este" and error lines;
      - `edition_locked` shown inline in `EditionModal`.

      → T025, T026

      *Done when:* typecheck and lint pass, and on a registered album the button, the chips and
      `N de M` render from live data.
- [x] **T028** `[web]` `[P]` Correction dialog (`web/plan.md` step 5): `TrackCorrectionModal` with
      candidates, a pick, a pasted link, and both errors shown inline. → T025

      *Done when:* typecheck and lint pass, and pasting `https://example.com/x` shows "Ese no es
      un enlace de YouTube válido." with the modal still open.
- [x] **T029** `[web]` `[P]` `/downloads` music rows (`web/plan.md` step 8): the `DownloadRow`
      music branch and `MusicTrackDownloadRow`, with Retry and Discard wired to the music
      mutations. Never map `musicTracks` into `jobs`. → T025

      *Done when:* typecheck and lint pass, and a music row shows `artist — album`, `N de M`, and a
      chevron listing one child per track.
- [x] **T030** `[web]` `[P]` Settings (`web/plan.md` steps 9–10): the admin-only Música tab
      (`MusicPanel`: status, upload, replace, remove, account warning, terms notice,
      `invalid_cookies` inline), and the yt-dlp line in `EnvironmentPanel`. → T025

      *Done when:* typecheck and lint pass, and the tab shows "Sin cookies" on a fresh install.

### Group 5 — verification and docs

- [x] **T031** `[docs]` Live pass, `plan.md` § Verification steps 1–7 and 9, on the dev stack with
      music on. It covers AC-1 to AC-16 and AC-19 to AC-22. Tick each AC that is observed. Record
      any failure in § Blocked with the task it belongs to. → T018, T019, T022, T027, T028, T029,
      T030

      *Done when:* every one of those ACs is ticked or has a Blocked row.
- [x] **T032** `[docs]` AC-18: run `bin/npm music run measure-matching`, choose the threshold and the
      NFR-1 pacing from the numbers, and write them into `spec.md` as an Amendments section with a
      `spec_version` bump. If the threshold changes, the constant change is a follow-up `[music]`
      task added here. → T015, T031

      *Done when:* the spec's Amendments section holds precision, recall, the chosen threshold and
      the pacing, and AC-18 is ticked.
- [x] **T036** `[music]` T032's follow-up: `DURATION_TOLERANCE_RATIO` was moved to 0.03 and then
      reverted to 0.02 once the songs-removed scenario showed two wrong picks at 3 % (spec
      Amendments 0.1.2). → T032

      *Done when:* `score.ts` exports 0.02 again, the measurement reads 100 % / 94.1 % and
      100 % / 87.5 % at 0.85, and `bin/npm music test` and the typecheck pass.
- [ ] **T033** `[docs]` AC-17: after the next RC is cut, check `docker manifest inspect
      ghcr.io/dientuki/perceptor-music:<tag>` and a fresh `install.sh` run. → T023

      *Done when:* AC-17 is ticked. Until then it stays unticked with "blocked on a release" in
      `docs/spec/pending-acs.md`.
- [x] **T034** `[docs]` Propagate:
      - the root `CLAUDE.md` pipeline table: "Find release", "Download" and "Detect completion"
        gain music, and the "Register title" row's "Music has no acquisition status yet; that comes
        in `M2`" is replaced;
      - `services/music/` in the layout block;
      - the topology diagram gains `music`;
      - the `bin/audit`/`bin/comments` rows name `music`;
      - `services/web/CLAUDE.md` gets the music acquisition UI;
      - `docs/spec/graphql-contract.md` gets a `126` section, with the eight service-only
        operations and the queue payload as a second contract;
      - keep `docs/spec/music/M1-music-catalog.md` and `M2-youtube-music-acquisition.md` (the owner
        keeps the sketches as test references), and link M2 to this spec in `docs/spec/music/README.md`;
      - append a `docs/spec/history.md` entry.

      → T031

      *Done when:* `grep -n "comes in \`M2\`" CLAUDE.md` is empty, and `docs/spec/music/README.md` links M2 to this spec.
- [ ] **T035** `[docs]` Tick the remaining acceptance criteria, run `/pending-acs`, and set
      `status: Implemented` on `spec.md`, `plan.md` and the four `<svc>/plan.md` files, and
      `status: Done` here. → T032, T034

      *Done when:* `grep -c "\- \[ \]" spec.md` counts only the ACs listed in
      `docs/spec/pending-acs.md` with a named blocker (AC-17 at most).

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T031 | — | AC-10: the live Delete cancelled the running download before it finished, so the `music` log shows `cancelled`, not an abandoned late report. A hand-sent late `musicTrackDownloaded(50)` was answered `error.music.download_gone`; `music`'s abandon on that answer is covered by `music-track.job.spec.ts` only | A Delete that lands after yt-dlp finished but before its report |
| T031 | — | AC-13: no second user session in the browser pane (Claude does not sign in with a password) | The user signs in as a second user who does not hold the album |
| T031 | — | AC-15: every album in the dev DB that has a download is either shared with `musicb` (Nirvana) or one the user registered; removing one as last owner deletes it from the catalog. The queue-unreachable half needs Redis stopped | The user's go-ahead to remove a test album, and a window to stop Redis |
| T031 | — | AC-16: the second-instance half held live (exit 1, never announced). Only an anonymous `musicServiceStarted` was tried (`error.auth.unauthenticated`); a user JWT needs a session Claude cannot read (httpOnly) | A user JWT from a real sign-in |
| T031 | — | AC-19: needs a real YouTube `cookies.txt` from a Google account | The user uploads one in Settings → Music |
| T031 | — | AC-20: the invalid-file half held live ("The file is not a valid YouTube cookies.txt.", status kept). The non-admin half needs a second user session | The user signs in as a non-admin |
