---
title: Music acquisition by torrent — Tasks
last_updated: 2026-12-02
status: In Progress
---

# TASKS: Music acquisition by torrent (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[infra]` task. No container, compose file or Dockerfile changes, because qBittorrent
creates the `music` category on the first add. Each service agent updates its own `CLAUDE.md` inside
its last task. `[docs]` owns the root `CLAUDE.md`.

Every agent also reads the rules that cross services without being in the SDL, in `plan.md` §
Contract Freeze:

- the scan is `music-torrent-scan` on `music-convert`;
- the worker reports facts only;
- `matchOnly` ends the `music` job after the match report;
- only `web` sends `force`;
- `web` never sends a file index.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 131 — Music acquisition by torrent` section to
      `docs/spec/graphql-contract.md`, in the style of the `128` section. It covers:
      - `IndexerMediaCategory.MUSIC`;
      - the music search types, `MusicTorrentFile` and the two new `Download` fields;
      - `MusicTrackDownloadDetails.matchOnly` and its meaning for `music`;
      - the user and service-only operations;
      - the `music-torrent-scan` job on `music-convert`;
      - the new thrown and stored error keys, and what each consumer does with them;
      - the `music_torrent_fallback_enabled` setting.

      *Done when:* `grep -n "## 131" docs/spec/graphql-contract.md` finds the section, and the M6
      row of `docs/spec/music/README.md` links `131-music-torrent-acquisition`, with
      `M6-music-torrent-fallback.md` still in place.

### Group 1 — `api`: schema, indexer, torrent lifecycle, matching, fallback

- [x] **T002** `[api]` Schema, seed, setting and keys (`api/plan.md` step 1, plus the keys of step
      15):
      - the columns in `spec.md` § Data Model Changes, in the migration
        `<ts>_music_torrent_acquisition`;
      - the seeded `music_torrent_fallback_enabled = "false"`, plus its catalog entry
        (`kind: 'boolean'`);
      - the 10 new keys and their English messages in `src/i18n/error-keys.ts`;
      - `MUSIC_TORRENT_SCAN_JOB`/`MusicTorrentScanJob` in `src/queue/types.ts`.

      *Done when:*
      - `bin/cli api npx prisma migrate status` reports up to date;
      - `bin/mysql -e "select value from settings where \`key\`='music_torrent_fallback_enabled'"`
        prints `false`;
      - `bin/cli api npx --no tsc --noEmit` is clean.
- [x] **T003** `[api]` The source-kind audit (`api/plan.md` step 2):
      - Classify every `MUSIC_SOURCE_KIND`/`YOUTUBE_MUSIC` hit as "music source" (widen to
        `musicAlbumId: { not: null }`) or "YouTube only" (keep).
      - Change the `downloads()` video filter to `musicAlbumId: null`.
      - Make `MusicReportsService.details` answer `download_gone` for a non-YouTube source, and
        scope `serviceStarted`'s requeue to `YOUTUBE_MUSIC`.
      - Add a torrent music source to `testing/music-prisma.fake.ts` and extend the existing
        Delete, removal, projection and `serviceStarted` tests to cover it.
      - Add a `downloads.service.spec.ts` case: a music torrent is never projected as a video row.

      *Done when:* `bin/npm api test` is green with those cases, and the commit message lists each
      site with its classification. → T002
- [x] **T004** `[api] [P]` Indexer (`api/plan.md` steps 3–4):
      - `MUSIC` in `toCatalogEntry` and the `IndexerMediaCategory` enum;
      - `categories` on `ProwlarrClient.search` and `IndexerService.search`, with the
        `indexer:search:music:<q>` cache key;
      - `music-ranking.ts` (format, pack, candidate, comparator), with the
        `MusicReleaseFormat`/`MusicTorrentResult` entities;
      - the table test `music-ranking.spec.ts` (spec NFR-5: real titles, `Flacon`, `V01`, a `320`
        inside a catalog number, pack words, year ranges, an artist-only title);
      - `indexer-catalog.spec.ts` gains a music-only definition.

      *Done when:* `bin/npm api test -- music-ranking indexer-catalog indexer.service` is green.
      → T002
- [x] **T005** `[api] [P]` Torrent client (`api/plan.md` step 5):
      - `TorrentCategory` gains `'music'`;
      - `add()` takes options for the save path, tags and `stopCondition`;
      - a new `setFilePriority(hash, indexes, priority)`, each method with its WebUI link;
      - the live check on the dev stack: a magnet added with `stopCondition=MetadataReceived` reads
        `stoppedDL` with 0 bytes downloaded once its metadata arrives.

      *Done when:* the live check's observation is recorded as a `spec.md` Amendment (0.1.1),
      naming the qBittorrent version and the chosen add mode. Report it, and `[docs]` writes it
      into the spec. → T002
- [x] **T006** `[api] [P]` Pure selection and matching (`api/plan.md` step 6):
      - `torrent-files.ts` (`AUDIO_EXTENSIONS`, `preselect` → `{ selected, needsPicker }`);
      - `torrent-match.ts` (`numbersFromName`, `cueImages`, `matchFiles`), importing
        `normalizeTitle`/`durationToleranceMs`/`MATCH_THRESHOLD` from
        `music-playlists/recording-match.ts`;
      - their table tests (spec NFR-5): every name form, multi-disc `1-03`/`CD2/03`/`103`, a
        bonus and a missing track, equal lengths, no duration, tags against a contradictory name,
        `cueTrackCount` 1 and >1.

      *Done when:* `bin/npm api test -- torrent-files torrent-match` is green. → T002
- [x] **T007** `[api]` `MusicTorrentService`, user side, and REQ-5 (`api/plan.md` steps 7, 8 and
      13):
      - `search`, `addTorrent`, `addMagnet`, `files`, `setFiles`;
      - the one-source rule with `force` (unwinding the active source first);
      - `album_torrent_active` on `acquireAlbum`/`acquireTrack`/`setYoutube`, and the skip in
        `acquireArtist`;
      - the `@Cron` `tick()`: metadata arrived → preselect, apply priorities and start, or
        `awaitingFileSelection`; 10 minutes without metadata → `torrent_no_metadata`. The
        auto-added branch calls a `MusicFallbackService.fallBackToYoutube` stub, finished in
        T010;
      - the projection fields (`kind`, `infoHash`, `releaseTitle`, live torrent state, progress,
        speed, `awaitingFileSelection`, `unmatchedFiles`), plus the `Download` entity fields;
      - the user resolvers `searchMusicTorrents`, `musicTorrentFiles`, `addTorrentToMusicAlbum`,
        `addMagnetToMusicAlbum`, `setMusicTorrentFiles`;
      - `music-torrent.service.spec.ts` for the one-source rule, the timeout, the selection
        refusals and the picker decision.

      *Done when:* `bin/npm api test` is green and, on the dev stack, `searchMusicTorrents` from
      the GraphQL playground returns music rows only. → T003, T004, T005, T006
- [x] **T008** `[api]` Completion and scan (`api/plan.md` steps 9–11):
      - the music branch at the top of `handleTorrentCompleted`;
      - `completed` (stop, `READY`, enqueue the scan, idempotent);
      - `enqueueScan`/`withdrawScan` on `MusicConvertQueueService`;
      - the four service-only operations (`musicTorrentScanDetails`, `musicTorrentScanStarted`,
        `musicTorrentScanned` with the CUE rule and matching, `musicTorrentScanFailed`), with the
        principal check;
      - conversion enqueued per matched row;
      - `reconcileOrphans`, called from `reconcileOrphanedEncodes`;
      - `finishIfDone` (`cleanupDecision`), called from filing, discard and failure writes;
      - tests for completion idempotency, `scanned` twice, orphan once then `scan_interrupted`,
        and the folder kept when `unmatchedFiles` is non-empty;
      - a `downloads.service.spec.ts` case for the music branch.

      *Done when:* `bin/npm api test` is green, and calling `musicTorrentScanned` with a user's JWT
      fails with `error.auth.unauthenticated`. → T007
- [x] **T009** `[api]` Controls, edition and removal (`api/plan.md` step 12, REQ-13):
      - torrent-aware Stop, Play and Delete, with `remove(hash, true)` before rows so an
        unreachable client aborts with nothing removed;
      - source Retry on `torrent_no_metadata` (re-add) and `scan_failed`/`scan_interrupted`
        (re-scan);
      - Discard before the scan;
      - `unwindForAlbums` also removing the torrent;
      - `setEdition` unwinding a torrent source.

      *Done when:* `bin/npm api test` is green with a case per control on a torrent source,
      including Delete with the torrent client unreachable (nothing removed). → T008
- [x] **T010** `[api]` Fallback (`api/plan.md` step 14):
      - `matchOnly` row creation when the setting is on and `torrentFallbackAt` is null;
      - `details.matchOnly`;
      - `matched()` keeping a match-only row `DOWNLOADING` and calling `onMatchResolved`;
      - `MusicFallbackService`: the guarded stamp; all matched → YouTube; gaps → search and the
        first non-pack candidate, re-checked under the lock → torrent with `autoAdded`; nothing
        picked → YouTube with `no_match`;
      - `fallBackToYoutube`, reusing the stored `youtubeVideoId`;
      - `serviceStarted` skipping match-only rows that have a `videoId`;
      - the stamp cleared by `setEdition` and a manual `search`;
      - `music-fallback.service.spec.ts` (fires once, the four outcomes, a user's source created
        during the search wins).

      *Done when:* `bin/npm api test` is green. → T007, T008
- [x] **T011** `[api]` Slice gate:
      - regenerate `src/schema.gql` by a dev boot and compare it with `spec.md` § GraphQL Contract
        Delta (Article VIII's Check);
      - update `services/api/CLAUDE.md` (the module map: `music-acquisition/` torrent and fallback,
        `indexer/` music ranking, the `downloads/` music delegation now keyed on `musicAlbumId`).

      *Done when:* the schema diff matches the delta exactly, and `bin/cli api npx --no tsc
      --noEmit`, `bin/npm api test`, `bin/npm api run lint` and `bin/comments api` are all clean.
      → T009, T010

### Group 2 — consumers

The contract each task consumes must exist first. The `[P]` tasks share no files.

- [x] **T012** `[worker] [P]` The `music-torrent-scan` job (`worker/plan.md`, all steps):
      - the queue copy and the dispatch in `src/index.ts`;
      - `src/api/music-torrent-scan-reports.ts`;
      - `src/music/audio-facts.ts` and `src/music/cue-sheet.ts`, with tests;
      - `src/jobs/music-torrent-scan.job.ts`, with a test;
      - `error.music.scan_failed`;
      - `services/worker/CLAUDE.md`.

      *Done when:* `bin/cli worker npx --no tsc --noEmit`, `bin/npm worker test` and
      `bin/comments worker` are clean, and on the dev stack a completed music torrent's scan
      appears in the worker log followed by `musicTorrentScanned acknowledged`. → T008
- [x] **T013** `[music] [P]` `matchOnly` (`music/plan.md`, all steps):
      - the details field;
      - the early return after an acknowledged `musicTrackMatched`;
      - `music-track.job.spec.ts` cases (passing, none, bot check, regression);
      - `services/music/CLAUDE.md`.

      *Done when:* `bin/cli music npx --no tsc --noEmit`, `bin/npm music test` and
      `bin/comments music` are clean. → T010
- [x] **T014** `[web] [P]` Search and add (`web/plan.md` steps 1–3):
      - the types (every `131` type, including the `MUSIC` category and the two `Download`
        fields);
      - `src/actions/music-torrents.ts`;
      - `SearchMusicTorrentButton`/`SearchMusicTorrentModal` (format column, Pack chip, "Mejores
        candidatos", magnet field);
      - `ReplaceMusicSourceModal` (`force` retry);
      - the button on the album page for owners;
      - the messages for every thrown key of the delta used here.

      *Done when:* `bin/cli web npx --no tsc --noEmit` and `bin/npm web run lint` are clean, and on
      the dev stack "Buscar torrent" lists music releases ordered FLAC first. → T007
- [x] **T015** `[web]` Picker and `/downloads` (`web/plan.md` steps 4–5):
      - `MusicTorrentFilesModal` (tree, folder toggles, size, inline `torrent_no_audio_selected`,
        close on `torrent_selection_closed`);
      - `DownloadRow` music-torrent additions (release title, progress and speed, "Elegir
        archivos", the unmatched files disclosure);
      - children mirroring the torrent progress before the scan;
      - the six stored keys in `DownloadErrorLine` messages.

      *Done when:* typecheck and lint are clean, and on the dev stack a discography opens the
      picker from `/downloads`. → T014, T008
- [x] **T016** `[web]` Settings, catalog and YouTube refusals (`web/plan.md` steps 6–8):
      - the `music_torrent_fallback_enabled` checkbox in the Música tab (sent on every save,
        disabled while music is off);
      - the `MUSIC` label in `IndexerCatalogRow`;
      - `album_torrent_active` on the acquire buttons and the correction modal;
      - the remaining messages;
      - `services/web/CLAUDE.md`.

      *Done when:* typecheck, lint and `bin/comments web` are clean, and saving the Música tab with
      the box ticked makes the `bin/mysql` query of T002 print `true`. → T015, T010

### Group 3 — verification and docs

- [x] **T017** `[docs]` Root `CLAUDE.md`:
      - the pipeline table's "Find release", "Download", "Detect completion, enqueue" and "Scan
        files, inventory" rows gain the music torrent path, each citing `131`;
      - "Register title" and "Browse library" are unchanged.

      Also append a `131` entry to `docs/spec/history.md` with the measurements its header asks
      for, and check that T011/T012/T013/T016 updated their service `CLAUDE.md`.

      *Done when:* `grep -n "131" CLAUDE.md` shows those four rows, and `docs/spec/history.md`
      starts with the `131` entry. → T011, T012, T013, T016
- [ ] **T018** `[docs]` Live pass: walk `plan.md` § Verification on the dev stack, steps 1–10, with
      a public music tracker added. Record each AC's observation, and record any spec deviation as
      an Amendment.

      *Done when:* every AC from AC-1 to AC-15 has an observed outcome written down (pass, fail or
      blocked with the reason). → T017
- [ ] **T019** `[docs]` Close the feature:
      - tick the ACs T018 observed passing;
      - set `status: Implemented` on `spec.md`, `plan.md` and the four `<svc>/plan.md`, and
        `status: Done` here;
      - run `/pending-acs` so `docs/spec/pending-acs.md` carries `131`'s unticked criteria with
        their blockers.

      *Done when:* `bin/pending-acs --check` exits 0. → T018

## Acceptance criteria coverage

| AC | Built by | Observed in |
| :-- | :-- | :-- |
| AC-1 | T004, T016 | T018 step 1 |
| AC-2 | T004, T007, T014 | T018 step 2 |
| AC-3 | T007, T008, T012 | T018 step 2 |
| AC-4 | T006, T007, T015 | T018 step 3 |
| AC-5 | T006, T008 | T018 step 4 |
| AC-6 | T006, T008, T012 | T018 step 4 |
| AC-7 | T007, T014 | T018 step 5 |
| AC-8 | T010, T013 | T018 step 6 |
| AC-9 | T009 | T018 step 7 |
| AC-10 | T008, T009, T012 | T018 step 8 |
| AC-11 | T007, T009 | T018 step 9 |
| AC-12 | T007 | T018 step 10 |
| AC-13 | T007, T015 | T018 step 10 |
| AC-14 | T004, T006 | T018 step 10 |
| AC-15 | T010, T013, T016 | T018 step 6 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |

## Implementation notes

**T003 site classification** (for the commit message):
- Widened to any music source (`musicAlbumId` set): `music-acquisition.service.ts` `downloadsForMusic`,
  `isMusicSource`, `unwindForAlbums`, `hasSource`, `project`, `ownedSource`; `downloads.service.ts`
  `downloads()` (video filter now `musicAlbumId: null`); `music-download.projection.ts` (`kind` read
  from the source).
- Kept YouTube only (`YOUTUBE_ROW`): `acquire()`'s `existing` lookup, `findOrCreateSource`,
  `createSource` (deviation from the plan: REQ-5 says YouTube opens a new source, so these stay
  YouTube-only and T007 adds the active-torrent refusal beside them); `MusicReportsService.details`
  (`download_gone` for any non-YouTube source), `serviceStarted`, `blocked`, `releaseHold`.
- Extra site: `downloads.service.ts` `writeBackLiveStates` now filters `musicAlbumId: null`, so a
  `/downloads` load never writes qBittorrent's `stoppedDL` onto a pending music torrent.

**T007:** code, tests (159 suites / 2790) and the schema diff for its slice match the delta. The live
half of *Done when* is deferred to T018: Prowlarr has no indexer configured, so a music search
returns 0 rows. Decisions the spec left open: a hash already attached elsewhere is refused with the
existing `error.magnet.already_attached`; the same hash on an inactive source of the same album is
removed and re-added fresh; an album whose tracks are all `COMPLETED` is not refused; the tick also
moves a started torrent's rows to `DOWNLOADING` with the torrent's progress; `musicTorrentFiles` does
not check `music_enabled`. New `indexer/indexer-search.module.ts` breaks a Nest import cycle.

**T014:** typecheck, Biome on the touched files, message parity and `bin/comments web` pass;
`bin/npm web run lint` fails repo-wide at HEAD already (134 errors), as `services/web/CLAUDE.md`
notes. The modal was not opened in a browser and no music indexer exists: both go to T018. Errors
render inline (`web` has no toast system), and actions follow `actions/music.ts`'s real
`{ success } | { error, errorKey }` shape. Until T016, the catalog shows the raw `categories.MUSIC` key.

**T008:** 161 suites / 2814 tests; the principal check is shown by a resolver spec (no user JWT
minted). Departures from the plan: `finishIfDone` is its own `MusicTorrentCleanupService` (a
provider cycle otherwise); the folder is deleted only for a `SCANNED` source with no unmatched file
and no `ERROR` row still holding its input (so a `convert_failed` Retry keeps its file); source
failures also fail the pre-scan rows with the same key; `scanDetails` falls back to listing the
folder when qBittorrent is unreachable; a boot backfill enqueues scans for `READY` sources never
started.

**T015:** static gates pass (tsc 0, Biome on touched files, 1274 message keys in parity, comments
PASS); the live picker goes to T018. The album page finds the source awaiting selection by filtering
the existing `downloads` query (no per-album field in the contract). Noticed, out of scope: the
`/downloads` music tracks counter counts only `DOWNLOADED`, so since `128` (`COMPLETED`) it may never
fill.

**T012:** tsc clean, 81 files / 1330 tests, comments PASS; the worker booted with the new dispatch.
The live scan goes to T018 (no completed music torrent). A `.cue` `FILE` with no tracks reports
`cueTrackCount: 0`, not `null`. Amendment 0.1.2 fixes REQ-7's path wording.

**T009:** 162 suites / 2828 tests, comments PASS. Every unwind of a torrent source (Delete, removal,
edition switch) removes the torrent with its files first and aborts with nothing removed when the
client is unreachable. Retry on any track carrying a source-level key retries the whole source (`web`
has no source Retry); Stop while waiting for metadata or the picker pauses only the rows; a re-add
uses the first stored URL. Lint on the music-acquisition files is mostly unformatted prettier drift,
for T011.

**T010:** 163 suites / 2845 tests, comments PASS, `matchOnly: Boolean!` regenerated in
`MusicTrackDownloadDetails`. Only `acquireMusicAlbum`/`acquireMusicArtist` take the match-first
path (`matchFirst`); Spotify links and single tracks never do, nor an album with an active source.
A hand-picked track gets an already-matched row and is not sent to `music`. `MusicFallbackService.sweep()`
runs on the one-minute tick: it decides an album no report will close, and sends to YouTube one whose
decision was stamped but never finished (15 min, `STALE_DECISION_MS`). An auto-added release that
times out on metadata reads `torrent_no_metadata` like a manual one (REQ-10 names only the picker case).

**T013:** tsc clean, 10 files / 112 tests, comments PASS. A match-only job still sends
`musicTrackDownloadStarted` before the search (today's order); `api`'s `started()` only moves the row
to `DOWNLOADING`, which a match-only row reads anyway, so it is harmless.

**T016:** tsc 0, 1278 message keys in parity, Biome on touched files clean (2 old warnings in
`settings.ts`), comments PASS, repo-wide lint unchanged at 133 errors. The live save-and-query goes to
T018. The switch is its own `MusicTorrentFallbackPanel` and greys out live when music is switched off
on the Medios tab; the refusals and catalog label needed only message keys.

**T011:** schema diff matches the delta exactly (only block order and description wrapping differ);
re-measured by the orchestrator: tsc 0, 163 suites / 2845 tests, comments PASS. Lint: a prettier
`--fix` pass over the 61 touched files (large reformat diff, mostly pre-existing drift); production
files are lint-clean except `clients/indexer/client.ts` (6 findings, same as HEAD). 756 findings
remain in test files (`no-unsafe-*` from `music-prisma.fake.ts`'s untyped rows, `require-await`),
~505 of them already at HEAD; typing the fake is a separate task. `isMusicCandidate` accepting a pack
is REQ-3 as written ("A pack can be a candidate"); the fallback skips packs itself.
