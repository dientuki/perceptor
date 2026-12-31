# Measurement history

Every `/implement` run's post-flight measurement (typecheck, test counts, migrations, GraphQL
contract diff, live manual pass), newest first. Moved out of the root `CLAUDE.md` by
`086-comment-locator-convention` REQ-10 — that file's `## Current state` had grown to a 213-line
changelog nobody could skim.

**Cadence rule (REQ-11):** a new measurement after `/implement` is appended here, at the top,
never into the root `CLAUDE.md`. Re-measure with:

```bash
bin/npm api run test
bin/cli api npx tsc --noEmit
bin/npm worker test
bin/cli worker npx tsc --noEmit
bin/cli web npx tsc --noEmit
bin/npm web run build   # only with the dev stack down — see root CLAUDE.md
bin/cli web node scripts/check-messages.mjs
git status --short services/api/prisma
git diff --stat -- docs/spec/graphql-contract.md services/api/schema.gql 2>/dev/null || true
```

**Re-run the checks rather than trusting these numbers** — they exist so an agent can prove a
change added nothing, not as a fact to cite.

## 2026-12-31: `182-music-album-one-cover`, one cover picture per album (code done; AC-1 to AC-7 not verified)

- `api`: one additive migration (`20261231215839_182_music_file_cover`), applied to the dev database; `tsc` 0 errors; `jest`: 287 of 287 suites, 5241 of 5241 tests (Jest force-exited a worker that did not exit cleanly). `schema.gql` matches the spec's delta.
- `worker`: `tsc` 0 errors; 99 files, 1931 tests passed and 2 skipped (the two M4A back-cover cases; MP4 has no picture types).
- `web`: `tsc` 0 errors, 1960 message keys in each catalog; `build` not run (dev stack up). `npm run lint` fails across the tree (155 errors, 65 warnings, as the web agent reported); not compared with the tree before the change. `music` unchanged and not measured.
- Constitution 1.27.0: Article XII's fourth exception gained a tenth case.
- No live pass and nothing seen in a browser: the user chose to close without testing. No check, retag or cover rework was run on the dev library.

## 2026-12-31: `153-music-cover-quality-rework` 0.2.0, one picture per album (code done; AC-13, AC-14, AC-15 not verified)

- `api`: no migration; `tsc` 0 errors; `jest`: 284 of 284 suites, 5177 of 5177 tests (Jest force-exited a worker that did not exit cleanly). `schema.gql` gained `MusicRetagItemDetails.coverCopyFrom` and `coverCandidates`; the same regeneration moved `EnvironmentInfo.perceptorVersion`, an earlier hand-placed drift, with no type change.
- `worker`: `tsc` 0 errors; 98 files, 1886 tests passed and 1 skipped (`cover.spec.ts`'s M4A back-cover case, not new). The byte-equality cases ran in MP3, Ogg/Opus, FLAC and M4A.
- `web`: `tsc` 0 errors, 1942 message keys in each catalog; nothing changed, `build` not run (dev stack up). `music` unchanged and not re-measured. `bin/comments` PASS (7904 locators).
- No live pass: the user declined a rework that rewrites every cover of the dev library.

## 2026-12-26: `179-music-unlinked-credit-names` (all 5 ACs ticked, AC-5 on unit tests)

- `api` only. No migration, no GraphQL change. `tsc` 0 errors; `jest`: 284 of 284 suites, 5166 of 5166 tests (12 new). An earlier full run beside `tsc` failed `romaji.spec.ts` on a 5 s hook timeout; alone, and in the second full run, it passed.
- `bin/comments api` PASS (5690 locators). `web`, `worker`, `music` unchanged and not re-measured.
- Live on the dev stack (`Music-dev`), started without host ports beside the running `ptor` install: a file filed before the change kept its `sha256`; "Volver a buscar en MusicBrainz" plus "Actualizar etiquetas" turned its four Japanese guests into Latin names at the same path; a newly registered album filed `関戸剛` as `Tsuyoshi Sekito` with no artist row for the guest; an artist row's readable name won.
- Scan of the real library (5,941 files) before the feature: 38 files with a Japanese track artist, five artists, three albums. Not corrected by this feature.

## 2026-12-25: `181-hybrid-torrent-hash`

- `api` only. No migration, no GraphQL change. `tsc` 0 errors; `jest`: 284 of 284 suites, 5154 of 5154 tests (14 new; 10 of them failed on the code before the fix). Comments gate PASS (5684 locators).
- Measured in throwaway containers, since the dev stack was stopped. `web`, `worker`, `music` unchanged and not re-measured.
- Live on a throwaway qBittorrent v5.3.1 with a hybrid torrent: read, file list, priority, stop, start and delete by the v1 infohash all took effect; the AutoRun hook was seen sending the v1 infohash.
- Read-only on the `ptor` install: the two hybrid films that read `QUEUED` resolve to their real state and progress. Not seen: a hybrid torrent through scan and encode (AC-9).

## 2026-12-25: `180-music-credit-spelling`

- `api` only. No migration, no GraphQL change (`schema.gql` identical to a copy taken before the work, since `105` and `178` are uncommitted). `tsc` 0 errors; `jest`: 283 of 283 suites, 5140 of 5140 tests. `bin/comments api` PASS (5664 locators).
- `web`, `worker`, `music` unchanged and not re-measured.
- Live through the app: tracks of *Driven to Madness* and *Cowboy Bebop* filed as `Dance With the Dead` and `The Seatbelts` (printed `DANCE WITH THE DEAD` and `シートベルツ`); `Infected Mushroom;BLiSS` on both *Im25* and *IM30* (printed `BLiSS` and `Bliss`), one new artist row (the album artist); `Power Glove` kept with `Powerglove` registered; a hand list survived "Update tags". AC-5 and AC-6 on unit tests only.
- Live on the dev stack (`Music-dev`): the file of one album filed before the change kept its `sha256` after `api` ran the new code; an owed retag of it (mark set by hand in the dev database) turned `ARTIST`/`ARTISTS` from `DANCE WITH THE DEAD` into `Dance With the Dead` with the same audio packet MD5.

## 2026-12-24: `178-music-r128-gain` (implemented; all 13 ACs seen)

- `api`: migration `20261224192113_music_loudness_gain`, applied to the dev database; `tsc` 0 errors; `jest`: 282 of 282 suites, 5103 of 5103 tests. `schema.gql` gained only the spec's delta (compared with a copy taken before the change, since `105` is uncommitted).
- `worker`: `tsc` 0 errors (the agent's run); `build` exit 0; 98 files, 1863 tests passed and 1 skipped (`cover.spec.ts`, not new). Run together with the `api` suite, one `cover.spec.ts` test hit its 5 s timeout; alone it passed.
- `web` and `music` unchanged. `bin/comments` PASS (`api` 5633, `worker` 1019 locators).
- Constitution v1.26.0 (Article XII, exception 4, ninth case).
- The three files of one album filed before the change kept their `sha256` after the stack ran the new code (first half of AC-7).
- Live pass on the dev stack (`Music-dev`). Opus albums from YouTube: track and album gains within 0.01 dB of `ebur128`; a track replacement rewrote one new album gain and left the other files' tags, picture and audio unchanged; "Actualizar etiquetas" and "Rehacer portadas" kept both gains.
- MP3, FLAC, M4A and silent inputs: synthetic audio put in place of the download while the `worker` was stopped; gains within 0.01 dB.
- A read-only file failed the run with no file changed. `docker kill` once: the run started again and wrote 3 files; twice: `retag_interrupted`, and the album retagged afterwards.
- Not seen: the media-server notification and phone rebuild (REQ-13). The in-app browser blocks `api.<domain>`, so no file was uploaded through the UI.
- Known limit: an album gain failed for a second worker crash is stored with `written: 0`, so no notification or phone rebuild follows even if some files changed (REQ-13).

## 2026-12-23: `105-subtitle-translation` 0.10.0, own rules (code done; AC-18 ticked, AC-17 not seen)

- `api`: no migration; `tsc` 0 errors; `jest`: 280 of 280 suites, 5063 of 5063 tests. `schema.gql` gained `TranslationRules`, `TranslationRulesInput`, `translationRules` and `saveTranslationRules`, matching the delta. `worker` unchanged.
- `web`: `tsc` 0 errors; 1941 message keys in each catalog; `lint` fails as before (136 errors, 65 warnings), none in the changed files. The form was not seen in a browser: no signed-in session.
- `bin/comments` PASS (7686).
- Prompt measured with Gemma 4 12B on four arrays plus one of hostile lines: spec 105, Amendments 0.10.0. Rule notes are not reliable.

## 2026-12-23: `105-subtitle-translation` (code done; no live pass, only AC-13 ticked)

- `api`: migration `20261223222836_add_llm_providers_and_subtitle_translation`, applied to the dev database; `tsc` 0 errors; `jest`: 279 of 279 suites, 5040 of 5040 tests. `bin/audit api` PASS. `schema.gql` holds every type, field and argument of the spec's delta (the agents' comparison).
- `worker`: `tsc` 0 errors; 96 files, 1800 tests passed and 1 skipped. `bin/audit worker` PASS.
- `web`: `tsc` 0 errors; 1928 message keys in each catalog. `lint` already failed before this feature (136 errors, 65 warnings) and reports the same counts after it. `build` not run: the dev stack was up.
- Constitution v1.25.0 (Article XII, exception 1, fourth case).
- Not done: the manual pass (T024), so AC-1 to AC-12 and AC-14 to AC-16 are open, and REQ-8/REQ-9's constants (30 texts per array, timeouts, retries) stay provisional: no film and no English to Spanish run was measured. Ollama on this host listens on `127.0.0.1` only.
- Known edge for NFR-2: if `api` dies between writing an embed row and queueing its job, the embed stays `QUEUED` (existing `101`/`124` behaviour) and its translation stays `EMBEDDING` or `WAITING_EMBED`, keeping the title busy.

## 2026-12-22: `177-encode-safety` live pass (AC-1, AC-2, AC-5, AC-6, AC-9, AC-12 and AC-13 seen; AC-7, AC-8, AC-10, AC-11, AC-14 and AC-15 open)

- Dev stack, two free short films, filed into the real `Shorts` folder: *Big Buck Bunny* (file already downloaded, audio re-tagged `eng`) and *Cosmos Laundromat* (real torrent download).
- Rejection made with a temporary `-t` in the worker's argument list, removed afterwards. *Big Buck Bunny* read `ERROR` with the message and the hint, its source kept and the library folder empty; marked "Do not re-encode" and retried, the `.mp4` was filed with an empty `ffmpegCommand` and no encode bar.
- *Cosmos Laundromat* (12 min 1080p H.264) encoded to AV1/Opus and passed: differences video -0.001 s, audio 0.000 s, **check time 4.4 s** (NFR-1, film half).
- A rejected upload replacement over that file left its `sha256` unchanged; Play encoded the kept upload and passed (differences 0.001 s; the check took 11.0 s for a 20 s clip).
- The switch kept its value after a reload on a film and on a series.
- Still unmeasured for NFR-2: an episode, a trimmed file, a DVD source and tracks that end apart. The 2 s tolerance stays provisional.
- Seen in passing, not part of `177`: `/movies/<id>` logs a React hydration error when the subtitle search's "Finished" time differs between server and browser time zones. Fixed the same day: the date renders after mount, as the other eight places already did (`tsc` 0 errors, no hydration error on a fresh load).

## 2026-12-22: `177-encode-safety` (T001 to T007, T009 and T011 done; AC-3, AC-4 and AC-16 seen; the rest open)

- `api`: migration `20261222175352_encode_safety_skip_encode`, applied to the dev database (35 films and 5 series read `0`); `tsc` 0 errors; `jest`: 268 of 268 suites, 4908 of 4908 tests (the agent's run). `schema.gql` gained only `Movie.skipEncode`, `Show.skipEncode`, `setMovieSkipEncode` and `setShowSkipEncode`, matching the delta.
- `worker`: `tsc` 0 errors; 94 files, 1773 tests passed and 1 skipped. `web`: `tsc` 0 errors; `check-messages.mjs` 1836 keys (the agent's run). `music` unchanged. `bin/comments` PASS (7496).
- The real check run on synthetic 60 s files in the dev `worker` container: a good output passed (ends within 0.001 s, 1.6 s for the check); an output cut at 40 s over an existing file was refused and the old file kept the same `sha256`; an abort during the check ended as a cancellation with no `.part`; a removed audio track was refused; 20 kB of damage at the start, middle and end was refused by the samples.
- Limit seen by the `worker` agent: 60 and 400 bytes of damage passed, AV1 and Opus absorbing it with no decode error.
- `ffprobe`'s `%+5` counts from the previous keyframe, so the sample reads use an absolute end (`worker/plan.md` corrected).
- Not done: T010 (no real encode was made, so NFR-1's time and NFR-2's five cases are unmeasured and the 2 s tolerance stays provisional) and the live pass (the in-app browser is not signed in, and nothing was downloaded). Untested: a source with timestamp discontinuities (`.ts`, DVD), which could make a good file read as short.

## 2026-12-22: `073` 0.2.0, `035` 0.2.0 and `176-auto-acquire-on-toggle` (code done; live criteria open)

- `api`: migration `20261222170827_episode_last_auto_search_at`; `tsc` 0 errors; full `jest`: 268 of 268 suites, 4893 of 4893 tests, run with the dev stack up. `schema.gql` unchanged. `bin/comments` PASS (7453).
- `web`: `tsc` 0 errors; the only change is `Show.tsx` showing the switch on every series. `bin/npm web run lint` fails on the whole tree (136 errors reported, none in `Show.tsx`, which checks clean alone); no baseline was taken.
- `worker` and `music` unchanged.
- No live pass: nothing was searched or downloaded. Not seen: `api` booting with `indexer` stopped, and every acceptance criterion that needs a signed-in browser or a real acquisition.
- Known gap, `176`: switching off and on again while that title's search is already running schedules no new wait.

## 2026-12-22: `161-youtube-playlist-import` 0.9.0 and `129-spotify-playlist-import` 0.3.0 (T019 to T025 done; `161` AC-24 to AC-26 and `129` AC-27 seen; `161` AC-27 half seen; `129` AC-26 and AC-28 open)

- `api`: no migration; `tsc` 0 errors; full `jest --ci`: 260 of 262 suites and 4818 of 4838 tests passed, the 20 failures in `auth/session.service.spec.ts` and `uploads/upload-tickets.service.spec.ts` (no Redis); both passed against a throwaway Redis. `schema.gql` gained `downloadMusicPlaylist` and `importYoutubeLink(asAlbum)`, plus corrected descriptions. `web`: `tsc` 0 errors, `check-messages.mjs` 1832 keys. `bin/comments` gate PASS (7395). `music` and `worker` unchanged.
- Live pass on a throwaway stack (own MariaDB and Redis; real YouTube, Apple Music and MusicBrainz), with `music` stopped before anything was queued, so no audio was downloaded.
- The planned match of a declared record (list title, artist, exact count) found none of three real lists, so it was replaced by track coverage (`161` § Amendments 0.9.0). Then *Guardians of the Galaxy, Vol. 2* (14 videos, 10 of 14 tracks pinned) and *Vol. 3* (17 videos, 15 of 17 pinned) registered as Various Artists compilations, and *Vivo acá* (23 videos) as Divididos' 22-track album, all `MISSING` with no download and no playlist. Two mixed lists (54 and 46 videos) were refused with `youtube_album_no_match`.
- Playlists: a 50-entry Spotify one ended `READY` with 45 matched and nothing queued; Descargar queued those 45 tracks only, and calling it again queued nothing. A YouTube one: 44 matched, 0 queued before, 44 after, the same after a second call. A Spotify track link still queued its track at once.
- Not seen: `129` AC-26's Sync on a list with matches (Sync was only pressed on one with none), `129` AC-28 (needs an album with an active torrent) and, for `161` AC-27, a Spotify link typed in the bar (it was sent to the API); the `OLAK5uy_` link and Cancel were.
- Known limit, not changed: a list uploaded by a private channel and titled `Song - Artist` matched 0 of 17 as a playlist, because the channel is read as the artist (REQ-10).

## 2026-12-18: `175-music-rock-nacional-genre` 0.1.0 (T001 to T013 done; AC-1 to AC-5, AC-8, AC-9 and AC-10 seen; AC-6 and AC-7 open)

- `api`: no migration; `tsc` 0 errors; full `jest --ci`: 257 of 259 suites and 4792 of 4812 tests passed, the 20 failures all in `auth/session.service.spec.ts` and `uploads/upload-tickets.service.spec.ts` (no Redis, as documented); re-run by the orchestrator over `src/music` and `src/music-acquisition`: 115 suites, 2273 tests passed. `bin/comments api` PASS (5312); `git diff services/api/src/schema.gql` empty, so the contract delta (None) holds.
- New `music/rock-nacional.ts` (pure rule, idempotent applier, swallow-and-warn wrapper); called after registration, the four enrichment genre writes, the `168` merge and `copyCountry` storing `AR`; `genreNames` and `effectiveFilingGenres` order it first. The country backfill, `128`'s metadata pass and `144` stay unaware of it (a test pins the first).
- Every call site was fault-injected: removing any one call fails exactly one case. The registration spec mocks the applier, so its AR-versus-US decision is shown only in `rock-nacional.spec.ts`.
- ESLint errors rose in three existing specs (merge +7, catalog link +1, enrichment +2) and in the new `rock-nacional.spec.ts` (18), all `no-unsafe-*` from the shared `any` fakes; no source file gained one.
- Manual pass on the dev stack (live MusicBrainz, Apple Music, YouTube), 2026-12-18: La Renga (MusicBrainz, `AR`) got `Rock Nacional` first on the artist and on all 19 albums; one `music_genres` row was created and reused (AC-1, AC-9). A downloaded La Renga single filed `GENRE=Rock Nacional;Rock` at `music_genres_max` 3 and `GENRE=Rock Nacional` after "Update tags" at 1 (AC-2, AC-3). Foo Fighters (iTunes, `US`) got none (AC-4). Hermética (`AR`): the albums tagged only `Heavy metal`/`Metal`/`Thrash metal` got none, while the two MusicBrainz tags `Rock` on `Ácido argentino` and `Hermética / Intérpretes` gave those two albums and, by REQ-4, the artist the genre (AC-5). On a rock album with a hand list `[Rock]`, "Search again on MusicBrainz" left the list untouched and "Restore catalog genres" showed `Rock Nacional` first (AC-8).
- Divididos, added from Apple Music with no country, ended with `AR` and `Rock Nacional` on the artist and its 13 albums, but the route was `countryOf` persisting the country at album registration: `copyCountry` itself failed twice with `Could not reach any music catalog` (the api's MusicBrainz gate was saturated by the discographies being enriched), so the REQ-7 hook was not seen live. Soda Stereo hit the same failure and kept a null country with an `mbid`, which only the one-time country pass fills, without the genre (the designed NFR-1 behaviour).
- Not seen: AC-6 (no Spotify album link was used) and AC-7 (needs `ptor` on a release holding this feature).

## 2026-12-17: `150-music-album-dedup` 0.4.0 (T013 to T019 and T021 done; T020 skipped, T022 open; AC-14, AC-15, AC-18 and AC-19 seen, AC-16 and AC-17 on tests)

- `api`: no migration; `tsc` 0 errors; `bin/npm api test`: 255 suites, 4737 tests passed; `bin/comments api` PASS (5244); `git diff services/api/src/schema.gql` empty.
- Live on this installation's dev stack: the boot pass folded 990139 and 990126 into 990130 (three Knockin' editions) and 990135 into 990131 (two Tank editions, `ea45e38c-...` alias, survivor `mbid` set); the next boot logged "already ran". The first boot run failed with a `PrismaClientValidationError` the in-memory fake had accepted (full edition rows in a `where.OR`); the marker was correctly not written, the fix and a shape-guard test followed, and the second run folded.
- NFR-6: measured on this installation only (`ptor` skipped by the author's decision); the single change is the three Knockin' collections sharing one `editionKey`; the author's OK is in `nfr-6-measurement.md`.
- `bin/npm api run lint` again ran `eslint --fix` over the tree (11 unrelated files reformatted and a load-bearing `as MergeArtist` removed, a typecheck error); reverted by hand and logged as debt in the repo-health note. Same behaviour recorded under `174` above.
- Not seen: AC-13 (needs a `ptor` copy), AC-16 (unfollow and follow again) and AC-17 (a search add of `1522249883`).

## 2026-12-17: `174-music-album-cover` 0.1.0 (T001 to T014 done, T015 blocked; AC-7, AC-8 and AC-9 on tests, the rest unseen)

- `api`: migration `20261217175404_music_album_cover` applied (107 migrations, `migrate status` up to date); `tsc` 0 errors; `bin/npm api test`: 253 suites, 4698 tests passed; `bin/comments api` PASS (5210); `bin/audit api` PASS; `bin/build prod api` exit 0. `sharp` ^0.35.6 added.
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1820 keys); `bin/comments web` PASS (986). `biome check` on the nine touched files clean; `bin/npm web run lint` reports 137 errors repo-wide, none in them. No web tests owed. `bin/npm web run build` not run (dev stack up).
- `schema.gql` diff is the spec's delta (`setMusicAlbumCover`, `musicAlbumUploadedCover`, `MusicAlbumCoverInput`, `MusicAlbum.coverUploaded`, `coverUrl` doc).
- Constitution v1.24.0 (Article XII, fourth exception: eighth case and Check name `setMusicAlbumCover`); `graphql-contract.md` gained the `174` section.
- The REQ-9 audit found one path that dropped an upload: `150`'s fold deleted the merged-away album and cascaded its upload away. The fold now moves the most recent upload to a survivor that has none (two cases in `music-artist-merge.service.spec.ts`).
- `bin/npm api run lint` runs `eslint --fix` over the tree; one run reformatted 13 unrelated files, reverted by hand. Eslint on the feature's files is clean except in `music-prisma.fake.ts` and `music-artist-merge.service.spec.ts`, where the untyped shared fake already failed.
- Not seen live: the Apple lookup against the real iTunes API, a filed track's picture size, the upload dialog, the route's `image/jpeg` for an owner and 404 for a non-owner, the retag sweep and the library rework (AC-1 to AC-6, AC-10 to AC-12). T015 needs a signed-in owner.

## 2026-12-17: `173-music-track-edit` 0.2.0 (T001 to T022 done; seen live: pencil, modal, search, save, reset, title rename and taken target; AC-1 to AC-14 otherwise on tests)

- `api`: migrations `20261217162443_music_track_artist_overrides` and `20261217173411_music_track_file_rename_owed` applied (106 migrations, `migrate status` up to date); `tsc` 0 errors; `bin/npm api test`: 247 suites, 4662 tests passed; `bin/comments api` PASS (5166).
- `worker`: `tsc` 0 errors; `bin/npm worker run test`: 93 files, 1729 passed, 1 skipped; `bin/comments worker` PASS (920).
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1801 keys); `bin/comments web` PASS (976). `bin/npm web run build` not run (dev stack up); no web test suite was run after the pencil moved to its own column.
- `schema.gql` diff is the spec's delta (0.1.0 plus `MusicRetagItemDetails.renameTo` and `musicRetagItemFinished(…, renamedTo)`); the `renamedTo` doc comment sits on the argument instead of the mutation.
- Constitution v1.22.2 (Article XII fourth exception, Check only) and v1.23.0 (seventh exception: one filed track file renamed on a title change).
- Live on `Music-dev`: a title `One: in/Ten #1` renamed `01 One in Ten.opus` to `01 One inTen 1.opus` after the retag, and Back to original renamed it back; a pre-made `02 Red Wine.opus` target kept the old name with no error and was not overwritten. Both tracks were restored.
- Corrected AC-13's example: filing deletes `: / #`, so the name is `Idea OpeningTV`.
- Not seen: non-owner view, modal error messages, Spanish UI, the `TITLE` tag after a rename, the phone folder and an adopted file; AC-1 to AC-14 stay unticked.

## 2026-12-17: `172-music-disc-upload` 0.2.0 (T001 to T018 done; AC-1 seen live, the rest on tests and the owner's 5-disc pass)

- `api`: migration `20261217144608_media_source_music_disc_number` applied (104 migrations, `migrate status` up to date); `tsc` 0 errors; `bin/npm api test`: 245 suites, 4602 tests passed before the status fix below, then `music-download.projection.spec.ts` 33 passed (two new cases fail with the rule removed). `schema.gql` diff is the spec's additions only. Every new case was fault-injected.
- `web`: `tsc` 0 errors; `bin/comments web` PASS (954). `bin/npm web run build` not run (dev stack up).
- Constitution v1.22.1 (Article XII exception 5, Check only).
- Live pass by the owner on a 5-disc album: each disc's upload worked. It surfaced two defects, both fixed: the button sat on its own line without text, and the five disc rows all read ERROR for one failed track (the row status was the album's; a disc source now derives it from its own tracks, REQ-14). The disc playlist label is now screen-reader only.
- `bin/comments api` fails on one `Spec 131, REQ-6:` comment that predates 172; `bin/npm api run lint` (`eslint --fix`) reformats unrelated files and was not used after the first batch.
- Not seen live: AC-2 to AC-16 individually (AC-15 and AC-16 on tests only).

## 2026-12-17: `171-music-compilation-folder-move` 0.1.0 (T001 to T013 done; AC-4, AC-5 and AC-11 seen live, the rest on tests)

- `api`: migration `20261217130327_171_music_compilation_folder_move` applied (103 migrations, `migrate status` up to date); `tsc` 0 errors; `bin/npm api test`: 244 suites, 4558 tests passed. `schema.gql` diff is the spec's delta (`MusicAlbumRenameKind`, `MusicAlbumRename.kind`/`toCompilation`, `MusicAlbumRenameDetails.musicRelative`/`moveParent`, `MusicAlbum.compilationLocked`); it also carries `compilationArtistName`/`compilationArtistId`, uncommitted from `154`'s amendments.
- `worker`: `tsc` 0 errors; `bin/npm worker run test`: 92 files, 1709 passed, 1 skipped. Fault injection (nested parent and changed last segment allowed) failed 3 tests, restored.
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1776 keys); `bin/comments` PASS (7009). `bin/npm web run lint` reports 134 errors repo-wide, none in the touched files (136 before). No web tests owed.
- Constitution v1.22.0 (Article XII, seventh exception); `graphql-contract.md` gained the `171` section.
- Live pass on dev (`Music-dev`, album 990016, 3 files): marking moved `Dance With the Dead/Blackout` to `Recopilaciones/Blackout` and unmarking moved it back, inodes unchanged, the other albums in the artist folder untouched, flag and `libraryFolder` stored only after each move (AC-2, AC-1 without a missing parent). A hand-made target gave the inline `rename_target_exists` with nothing written (AC-4). With `worker` stopped and the target made after queuing, the retag ended `FAILED`/`rename_refused`, no items, flag and folder unchanged (AC-5). Album 924 (*Various Artists*) shows the switch greyed with the hint (AC-12, page half).
- Not seen: tags after a move (no `ffprobe` read), the missing-parent `mkdir` live, the media server notifications (none configured), the kill-after-rename replay, the hand-sent `compilation_locked`, an Apple/Discogs lock, album 4479 and the pre-171 fix cycle. All are covered by unit tests.

## 2026-12-15: `162-youtube-full-album-video` 0.5.0 (a video in another order; T020 to T024 done, AC-25 to AC-27 seen, AC-28 and AC-29 on tests only)

- `api`: no migration, no SDL change (`git diff --exit-code src/schema.gql` clean); `tsc` 0 errors; `bin/npm api test`: 241 suites, 4469 tests passed (new: `pairSegmentsByTitle`, `outOfWindowCount`, out-of-order `validateReviewedSegments`, the 4392 fixture with and without readable titles, three `applyVideo` cases, one review-title case); `bin/comments api` PASS (4886).
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1749 keys); `bin/comments web` PASS (922). No web tests owed. `bin/npm web run build` not run (dev stack up).
- The 4392 fixture in `disc-video-pairing.spec.ts` is partly synthetic: tracks 1 to 41 come from `romaji.spec.ts`; track 43's title and every duration but track 42's 99 s are invented (no MusicBrainz durations at hand). The assertions do not depend on them.
- Live pass on dev album 990122 (the 4392 release), video `Av44Dsq-zaE`: AC-25 seen (`AWAITING_REVIEW`, entry 42 at `startMs` 0, notice and `1.º en el video`, no row marked; `Cortar` filed 43 tracks under `Music-dev`, `ffprobe` 64.02 s / 99.02 s / 98.66 s for tracks 1 / 42 / 43). AC-26 seen with the exchange seeded in `youtube_playlist_reads.segments` (typing a boundary moves the touching neighbour's, so a hand swap one field at a time is not possible). AC-27 seen in the UI (`Check cut 1: …`, read stayed `AWAITING_REVIEW`); the GraphQL repeat was not run. AC-28 and AC-29 not observed live.
- T014 remainder the same day: AC-21 seen on album 990122 (box required, then cut; track 3 97.02 s) and AC-23 seen on album 990032 (`dQw4w9WgXcQ`, start edited to 0:02, file 209.02 s). The first replace on 990122 deleted its 43 dev files from the first cut, as the replacement warning says. AC-22 and AC-27 were unticked again: their GraphQL-direct half needs a token that was not at hand.
- Findings: (1) AC-25 asked for the catalog duration within 1 s, but a cut lasts its segment (99.02 s against a catalog 102.57 s); the AC now says "its segment". (2) The review table showed the catalog title (Japanese) while the track list showed the readable one; `reviewRowsOf` now uses `effectiveTrackTitle`. (3) The dev read was edited through `bin/mysql` for AC-26/27 and restored to its original JSON before the cut.

## 2026-12-15: `169-music-readable-track-titles` (implemented; live pass on dev albums 990082 to 990122, ACs 4 to 10 not observed)

- `api`: migration `20261215045839_music_readable_names` (two `ALTER TABLE`s, applied: `migrate status` 101 migrations, up to date); `tsc` 0 errors; `bin/npm api test`: 241 suites, 4422 tests passed (new: `readable-names`, `romaji`, `rows`, `music-readable-names.service`, plus cases in the merge, file-tags, library-paths and reports specs); `bin/comments api` PASS (4868); `bin/audit api` PASS with `kuromoji@0.1.2` and `wanakana@5.3.1`. `src/schema.gql` diff: +41 lines, no removals, the five fields, three proposal types, two inputs, one query and one mutation of the spec's delta.
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1746 keys); `bin/comments web` PASS (919). `bin/npm web run lint` reports 137 errors tree-wide; not compared with a baseline (`164` measured 135 before this change).
- `romaji.spec.ts` pins all 41 titles of album 4392 beside the video's spelling: 27 of 41 match exactly, the 14 others are listed in the test (some are the video's own errors, e.g. `Chikaduku`). Two deviations from the plan's word rule, found by measuring: a break before a content word needs a current word of at least 3 kana (not 2), and `な` after a word is its own particle. `藤間仁` converts to `Touma Hitoshi`, not the spec's example `Fujima Jin` (IPADIC reading); the owner's review covers it.
- Live pass on the dev stack, album 990082 (Apple album, `MISSING`, tracks `恋しかなかった` and its off-vocal): AC-1 seen (button beside "Tracks"; gone once nothing Japanese is left); AC-2 seen in the mechanism (the table listed exactly the two Japanese titles, `Koishika Nakatta` and `Koishika Nakatta (off vocal)`; no artist row, because the track artist `結城アイラ` is not a linked artist row); AC-3 seen on the album page (readable title with the catalog one small under it; DB: `titleOverride` set on tracks 990852 and 990854, catalog `title` untouched). The first open took about 30 s on the dev compile; later opens were fast.
- Finding: REQ-1 drops a converted name from the "Japanese" count, so once every name is converted the button disappears and the modal can no longer be opened to empty a row. AC-7 ("emptying a saved row restores the catalog value, and the button returns") is therefore reachable only while some other name is still Japanese, or through GraphQL. The unit tests cover the clear; the UI path needs a decision in the spec.
- Not run: AC-4 (`music`'s log), AC-5 and AC-6 (need a track filed, and an owed retag run), AC-8, AC-9 (needs a retag running), AC-10 (a GraphQL call with a foreign id) and every check on album 4392 itself; the `prod` image run (step 7 of the plan) that would show the kuromoji dictionary inside the image (`Dockerfile` copies `node_modules` from the builder, so the dictionary should be there).
- The test album 990082 was left saved (two tracks with a readable title).
- Album 4392's release group registered in dev as album 990122 (43 tracks, compilation, 41 Japanese titles) and converted by the user: 41 `titleOverride` rows and none of tracks 42 and 43; artist `藤間仁` -> `Touma Hitoshi`, `Ceui` untouched; the album page shows the readable title with the catalog one small under it and `Touma Hitoshi` on the tracks, and no button once nothing is Japanese. 37 of 41 spellings match the video letter for letter, 27 exactly. A download of track 2 started by mistake ended `ERROR`/`error.music.no_match` (nothing downloaded or filed), so AC-4's search terms and AC-5/AC-6 were not seen. No outside request was checked for AC-2, and `/downloads` and the artist page were not checked for AC-3.
- Follow-up the same day, after the user ran album 990121: particles `は`/`が`/`よ`/`へ`/`も` now read `wa`/`ga`/`yo`/`he`/`mo` as lower-case words, `あの` is no longer cut at its `の`, a katakana run is split from a following `が`/`は`/`へ`/`も`/`よ`, and a non-independent verb (`てる`) does not start a word. The 41-title table of album 4392 did not change (still 27 of 41 exact); 10 cases from album 990121 were added to `romaji.spec.ts` (57 tests in the file). `bin/npm api test`: 241 suites, 4432 tests; `tsc` 0 errors; `bin/comments api` PASS (4870). Still wrong by the dictionary, left to the owner's review: `宵待雨月` reads `Yoimachiu Tsuki`. Albums already saved keep the old values until re-saved.
- Second and third follow-ups the same day (albums 990105 and 990092): medial `に` and `だけ` are particles; a content word starts a new word after a verb, adjective, auxiliary, adverb or adnominal (only when a kanji is involved, or katakana-only titles of 4392 break); `接尾` never starts a word; `ー` repeats the previous vowel (wanakana's default turned it into `う` before kuromoji, which broke `スローライフ`); a space follows `!`/`?` before a Japanese run. The 41-title table of 4392 is unchanged (27 of 41). `romaji.spec.ts`: 68 tests; `bin/npm api test`: 241 suites, 4443 tests; `tsc` 0 errors; `bin/comments api` PASS (4872). Known readings left to the owner: `宵待雨月`, `秘密裏`.
- Fourth follow-up (album 990107): a space between a converted Japanese run and adjacent ASCII letters/digits (`妄想STAY` -> `Mousou STAY`) and a word break at a hiragana -> katakana boundary of two or more katakana (`心にあるキラキラ…` -> `Kokoro ni Aru Kirakira…`). 4392 table unchanged (27 of 41); `romaji.spec.ts` 72 tests; `bin/npm api test`: 241 suites, 4447 tests; `tsc` 0 errors; `bin/comments api` PASS (4874).
- Fifth follow-up (album 990104): a leading particle after Latin text is a particle (`Paradeが生まれる` -> `Parade ga Umareru`), `より` -> `yori`, and `、`/`。` are written `, `/`. ` (a deliberate change beyond particles; none of the 41 titles of 4392 contains either). 4392 table unchanged (27 of 41); `romaji.spec.ts` 78 tests; `bin/npm api test`: 241 suites, 4453 tests; `tsc` 0 errors; `bin/comments api` PASS (4876). Known and left alone: `ははおや` gives `Ha wa Oya` (the second `は` reads as a particle).

## 2026-12-14: `168-music-artist-merge` (code complete; live manual pass on ptor not run)

- `api`: no migration, no GraphQL change (`git diff --stat services/api/src/schema.gql services/api/prisma` empty); `tsc` 0 errors; `NODE_OPTIONS=--experimental-vm-modules jest` in a throwaway `node:24-alpine` container as uid 1000: 236 of 238 suites, 4326 of 4346 tests pass. The two failing suites (`auth/session.service.spec.ts`, `uploads/upload-tickets.service.spec.ts`) are the Redis-backed pair that fail the same way in that container (see `165`); not re-run with the dev stack. `src/music` alone: 94 suites, 1812 tests, all passing. New: `artist-merge-plan.spec.ts` (12), `album-dedup-plan.spec.ts` (35, restored from `150` without its `drops` cases plus one cross-artist case), `music-artist-merge.service.spec.ts` (merge and boot repair), 5 cases in `music-catalog-link.service.spec.ts`, 4 in `music-registration.service.spec.ts`. Each new rule was fault-injected. `comments gate` PASS (4797 locators).
- The AC-8 rollback tests run over `MusicPrismaFake`'s snapshot rollback, so they prove the service throws and writes the mark inside the transaction, not that MariaDB rolls back.
- `T005` was blocked once (`createAlbum` carried no catalog id) and resolved with an optional `artistRef`; the Spotify numeric-artist and followed-artist paths pass none and rethrow a `P2003`.
- Not run: the manual pass on ptor (AC-1 to AC-5, AC-9), which needs the stack upgraded or a copy of its data.

## 2026-12-13: `165-music-torrent-manual-match` (code complete; AC-2 and AC-10 seen, the rest of the live pass not run)

- `api`: migration `20261213210000_165_music_torrent_manual_match` written by hand (two `ALTER TABLE`s, no DB available, so `migrate status` not run); `tsc` 0 errors; `NODE_OPTIONS=--experimental-vm-modules jest`: 232 of 234 suites, 4237 of 4257 tests pass. The two failing suites (`auth/session.service.spec.ts`, `uploads/upload-tickets.service.spec.ts`) are Redis-backed and time out in the throwaway container; not re-run on a clean tree. New: `unmatched-facts.spec.ts` (5), `music-torrent-manual-match.spec.ts` (20), 14 in `music-download.projection.spec.ts`, 1 in `music-torrent-scan.spec.ts`. `bin/comments api` PASS (4737). `eslint` not clean (existing prettier and `no-unsafe-*` noise, same kind as neighbouring specs).
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1720 keys); comments gate PASS (899); Biome clean on touched files (installed 2.2.0 vs `biome.json` 2.6.10, 134 errors repo-wide, not examined).
- `src/schema.gql` diff: +34 lines, no removals; matches the spec's contract delta.
- Dev stack later that day: `migrate status` 100 migrations, up to date; `bin/npm api run test` 234 suites, 4257 tests, all passing (the two Redis suites that timed out in the throwaway container pass there), so AC-10 ticked. `bin/npm api run lint` fails with 3290 problems, same kind as before the change.
- Live pass with a synthetic fixture (album 990059, source 171, two generated FLAC tones, rows inserted by hand): the selector showed the files with durations from the stored facts and offered only the two `not_in_torrent` tracks; the confirm dialog and the assignment worked; both rows `matchedByHand`, `ENCODING` to filed `.opus` under `Music-dev`, tracks `COMPLETED`, unmatched list and facts emptied, `PERCEPTOR_SOURCE` pointing at the two files (AC-2). The fixture did not come from a real scan, so AC-3 (facts written by `scanned`) is only unit-tested.
- Not run live: AC-1 (needs a release on ptor), AC-3, AC-4 to AC-9 (unit-tested only).

## 2026-12-13: `164-remove-music-isrc` (code complete; live manual pass not run)

- `api`: migration `20261213120000_remove_music_track_isrcs` applied (`migrate status`: 98 migrations, up to date); `music_tracks` 510 rows before and after, no `isrcs` column (AC-6); `tsc` 0 errors; jest 234 suites, 4257 tests passed (new `music/edition-switch-target.spec.ts`); `bin/comments api` PASS.
- `worker`: `tsc` clean; 92 files, 1687 tests passed, 1 skipped (new case: a file already carrying an ISRC comes out with none, opus/mp3/flac/m4a); `bin/comments worker` PASS.
- `music`: `tsc` clean; 16 files, 236 tests passed; `bin/comments music` PASS.
- `web`: `tsc` 0 errors; `bin/comments web` PASS. `bin/npm web run lint` fails with 135 errors, 65 warnings, 3 infos, identical with the change stashed (pre-existing, not from `164`).
- `grep -rni isrc` over the four `src` directories and `services/worker/python` finds only tests that assert absence (AC-3). `src/schema.gql` diff removes exactly `MusicTrack.isrcs`, `MusicTrackDownloadDetails.isrcs` and `MusicFileTags.isrc`; `__type(MusicTrack)` lists no `isrcs` and a query selecting it answers `GRAPHQL_VALIDATION_FAILED`.
- `prisma migrate dev` refused (non-interactive, 510 non-null values); the statement came from `prisma migrate diff` and was applied with `migrate deploy`.
- Not run: AC-1, AC-2, AC-5 and AC-7 need a live acquisition, retag and re-enrichment. The AC-5 baseline is saved in the session scratchpad (`ac5-before.txt`, albums 923, 924, 990008).

## 2026-12-13: `163-music-late-enrichment-retag` (code complete; live manual pass not run)

- `api`: migration `20261213040313_music_late_enrichment_retag` applied (`migrate status`: 97 migrations, up to date); `tsc` 0 errors; jest 233 suites, 4254 tests passed (13 new); `bin/comments api` PASS (4724). `schema.gql` shows 5 added lines for `musicGenresMax`, which predate this feature: 163 adds no GraphQL surface.
- `grep writeMusicTags services/worker/src` finds callers only in `music-file.job.ts` and `music-retag.job.ts`, outside tests (AC-9).
- Constitution 1.20.0 (Article XII, exception 4, sixth case).
- Not verified: AC-1, AC-2, AC-5, AC-6 against a live stack.

## 2026-12-12: `161-youtube-playlist-import` (code complete; manual pass not run: no signed-in session)

- `api`: migration `20261212150000_youtube_playlist_import` applied (`migrate status`: 95 migrations, up to date); `tsc` 0 errors; jest 229 suites, 4171 tests passed; `bin/comments api` PASS (4585). The `schema.gql` diff only adds the delta's types, plus the two intended widenings (`setMusicPlaylistEntryTrack`, `restoreMusicPlaylistEntry`); the other removed lines are moves.
- `music`: `tsc` 0 errors; vitest 14 files, 217 tests passed; `bin/comments music` PASS (115). The restarted container logged lease, `musicServiceStarted acknowledged` and `Worker started`. `youtubei.js` measured on one list of each kind (spec Amendments 0.5.0).
- `web`: `tsc` 0 errors; `check-messages.mjs` OK (1661 keys); `bin/comments web` PASS (863); biome clean on the 18 touched files. Nothing was rendered in a browser.
- Not verified: AC-1 to AC-21 against a live stack, REQ-10's cleanup rules on real playlists.

## 2026-12-12: `144-music-album-retag` 0.2.0 (hand album title and folder rename; implemented, manual pass: AC-16, AC-17, AC-22 observed, AC-21 partly)

- `api`: migration `20261212124645_music_album_title_override` (`titleOverride`, six rename columns, enum); `music-album-rename`/`titleOverride` live in `album-title.ts`, `music-library-paths.service.ts`, `music-retag.service.ts`, `music-album-title.service.ts`. `tsc --noEmit` 0 errors; `npm test` 222 suites, 4100 tests passed (baseline 221/4062); `bin/comments api` PASS (4488 locators). `migrate status`: up to date, 94 migrations.
- `worker`: `music-album-rename.job.ts`, `rename-target.ts`. `tsc` 0 errors; vitest 92 files, 1674 passed, 1 skipped; `bin/comments worker` PASS (889). `grep "rename("` finds a directory rename only in `music-album-rename.job.ts`.
- `web`: `tsc` 0 errors; `bin/comments web` PASS (830); biome clean on the touched files; whole-service lint still 135 errors / 65 warnings, none in them. The dialog was not rendered in a browser.
- Live pass (dev stack, album 990006 under `Music-dev`): a taken target shows `rename_target_exists` and creates no retag; a blank title showed no error at first and ran a plain retag (fixed in `RetagAlbumModal`: `titleChanged` no longer excludes blank, then `title_invalid` shows inline and no retag is created); a real title change renamed the folder, rewrote `filePath`, set the stream `ALBUM` tag, notified the media server once with the parent folder and, after the owed rebuild ran, moved the device folder; "Restaurar" renamed it back with `titleOverride` NULL and the catalog `ALBUM` tag. Second live pass (album 990016, three Opus files): a title change renamed the folder with the three inodes unchanged, the old folder gone, 3 of 3 `RETAGGED`, the stream `ALBUM` tag updated and one media-server notification; "Volver a buscar en MusicBrainz" with the hand title set kept the hand title and the MusicBrainz edition (the match was found, which it would not be with the hand title as query); "Restaurar" renamed it back. On a never-filed album (990008) a hand title was stored with `libraryFolder` NULL and no retag was created, and "Restaurar" cleared it; the device folder followed each rename after its owed rebuild. All three albums are back to their catalog titles. Still not observed live: an adopted file's checksum, a second owner, an edition switch with a hand title, an acquisition refused during a title change, a rename refused by the worker after the retag was queued (the worker would have had to be stopped), the first filing under the hand title's folder, an `.m3u8` playlist rule.
- GraphQL: `git diff services/api/src/schema.gql` is 46 added lines, equal to the 0.2.0 delta (`catalogTitle`, `titleEdited`, `MusicAlbumRename*`, `MusicAlbumRetag.rename`, `musicAlbumRename`, `musicAlbumRenamed`, `setMusicAlbumTitle`).

## 2026-12-12: `130-music-artist-images` 0.3.0 (implemented; AC-20 ticked, AC-19 only partly observed)

`web` only: `ArtistHeader`'s logo branch renders the artist's name as a visible `h2` below the logo
instead of an `sr-only` one; `alt={name}` is kept. One file, no test owed (markup only).

- `bin/cli web npx --no -- tsc --noEmit`: 0 errors. `bin/comments web`: PASS (821 locators resolved).
- `bin/cli web node scripts/check-messages.mjs`: OK, 1620 keys. No migration, no contract change.
- `bin/npm web run lint` is the repo-wide script (133 errors, 65 warnings before this change, none in this file); biome on `ArtistHeader.tsx` alone: no findings.
- Live pass on the dev stack: UB40 (logo) shows one visible `h2`; with its `logoUrl` set to a 404 the page fell back to the thumb with one `h2` and no broken image (restored afterwards); Dance With the Dead (no images in dev) shows its name once.
- Not observed: LukHash is not registered in dev; the logo `alt` stays the name, decided by the user on 2026-12-12.

## 2026-12-12: `125-music-catalog` 0.6.0 (implemented; AC-29 ticked, AC-26 to AC-28 and AC-30 only partly observed)

`web` only: the artist page orders every group newest first (`compareNewestFirst`: `firstReleaseDate`
padded to a day, else the year, undated last, then title, then id), cards show genres and drop the
artist name on own albums, and a grid/list switch is kept in the `perceptor_music_artist_view`
cookie. `api`, `worker` and `music` unchanged; `git diff services/api` is empty, no migration, no
contract change.

- `tsc --noEmit` (web): 0 errors. `check-messages`: OK, 1620 keys. `bin/comments web`: PASS (819 locators).
  Run from a throwaway `node:24-alpine` container as uid 1000, since no stack was up then.
- Live pass in the dev stack (`localhost:3000`): the switch writes the cookie, another artist opens in
  list, the cookie survives sign-out and sign-in, a hand-set `bogus` value renders the grid, an
  `Aparece en` row keeps the artist name, its track list and genres. The comparator was run on a
  mixed list (full date, month, year only, year column only, undated, equal dates): order as specified.
- Dance With the Dead (Apple Music id 1023072870, 9 albums) registered afterwards: Albums opens with
  *Driven to Madness* and ends with *Out of Body*, the three 2014 albums follow `firstReleaseDate`,
  own cards show genres and no artist name, and a view switch keeps the same 8 cards and open group.
- *Blackout* (3 tracks, Apple Music) downloaded to `Music-dev` and filed `COMPLETED`: the page then shows
  `1 of 10 downloaded` with Bajado active on that group and Todo on the others, and switching to list
  and back leaves every count, filter and open group unchanged (AC-30 ticked).
- Not observed: an album with no date and no year, an `Aparece en` group with several albums, hand-set
  genres, and the add button from a row.

## 2026-12-11: `157-music-filing-awaits-enrichment` (implemented; 2 of 9 ACs ticked, live pass partial)

`api`, `web`: an Apple or Spotify album's tracks are filed only once MusicBrainz enrichment has
settled or 10 minutes after the first one was ready; an acquired album jumps the enrichment queue.
Download and conversion never wait. `worker` and `music` unchanged.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 220 suites, 4047 tests passed / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1617 keys match; `next build` not run (dev stack up) |
| `web` lint | fails as before (133 errors, 65 warnings), repo-wide, none in the changed files |
| `bin/comments api` / `web` | PASS (4406 locators) / PASS (814 locators) |
| Migrations | 93, up to date (`music_filing_awaits_enrichment` added: two nullable columns, no backfill) |
| Contract | `schema.gql` differs from the previous one by `MusicTrackDownload.filingHeldUntil: DateTime` only, as in the spec delta |
| Boot | dev `api` starts with no DI error after `prisma generate` and a restart; the sweep logs only on failure |
| Live, dev stack | two Apple singles added and acquired with `musicbrainz.org` blocked in the `api` container's `/etc/hosts` (restored after): AC-3 seen (row read `DOWNLOADED`, line "Waiting for the album's data to tag it (until 19:09)", `688.opus` still in downloads, nothing in `Music-dev`); AC-4 seen (held 21:59:01, filed 22:10:02 by the 22:10:00 sweep, log "hold of album 990006 ended at its deadline without settled enrichment", no MusicBrainz album/track ids or ISRC, no `ERROR`). A second album was filed 18 s after `reenrichMusicAlbum` settled it (22:14:43 to 22:15:01). The prioritize call showed as a second enrichment attempt right after Descargar |
| Not run | AC-1 (no matching MusicBrainz release for either album), AC-2, AC-5, AC-6 (the restart came 21 s into the hold, so it cannot tell the original deadline from 10 min after the restart; `filingHoldSince` was unchanged by it), AC-7, AC-8, AC-9 |

Found along the way:

- After a migration the dev `api` container kept the old Prisma client until `prisma generate` and
  a restart: the new sweep logged `Unknown argument filingHeldAt` every minute until then.
- Fault injection on the sweep: the guard on the clearing `updateMany` is only exercised by the
  stale-read case, not by two consecutive sweeps (the first one already clears the row).

## 2026-12-10: `156-music-phone-sync` (implemented; 4 of 18 ACs ticked, first phone sync done)

`api`, `worker`, `web`, `infra`: send music to Android phones through a new `syncthing` container,
per-phone rules, hardlinked device folders under `path_devices`, "Mis dispositivos" and "Enviar al
celu". Constitution 1.18.0 (Article XII, exception 6). Amended during implementation: `deleteFolder`
(0.2.0) and third-party servers off by default (0.3.0).

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 218 suites, 4007 tests passed / 0 errors |
| `worker` tests / typecheck | 90 files, 1652 passed, 1 skipped / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1616 keys match; `next build` not run (dev stack up) |
| `web` lint / audit | lint fails as before (133 errors, 65 warnings) / audit PASS with `qrcode` |
| `bin/comments` | PASS (6133 locators) |
| Migrations | 92, up to date (`music_phone_sync` added) |
| Contract | `schema.gql` equals the spec delta once sorted (playlist types also moved) |
| Live, server side | a temporary device row on `Music-dev` (removed afterwards): same inodes, ARTIST with a compilation track, `.m3u8` order, symlink refused, rebuild with `syncthing` stopped, removal; no library file changed |
| Live, phone | Motorola with Syncthing-Fork on the LAN: paired, folder accepted, 23 files (87 MB) received, Syncthing completion 100 %, third-party servers off (AC-2) |
| Not run | rule removal on a phone, playlists, retag/clean, pause switch, failure screens, second user |

Found live:

- This host's destinations root belongs to group 1001 while `.env` has `MEDIA_GID=1000`, so the
  `worker` cannot create `path_devices` there (`link_failed`). The test used a hand-made folder.
- A `worker` started by `tsx watch` while a test run had a guard deliberately removed kept running
  the unguarded code and deleted a planted symlink. Restart the service after any sabotage check.

AC-10 was observed by setting `removedAt` in the database, not through `removeMusicDevice`.

## 2026-12-10: `155-music-new-release-watch` (implemented, every AC ticked)

`api`, `web`: per-owner "Descargar automáticamente" check on new music releases, the home "Nuevos
lanzamientos" carousel and the opt-in daily `acquire_music` task.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 212 suites, 3936 tests passed / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1510 keys match; `next build` not run (dev stack up) |
| `web` lint | fails as before this feature (133 errors, 65 warnings, same totals) |
| `bin/comments` | PASS, `api` and `web` |
| Migrations | `music_album_auto_acquire` added and applied |
| Contract | `schema.gql` matches the spec delta, nothing else |
| Live pass | AC-1 to AC-4, AC-6 to AC-9 on dev with temporary fixtures (removed afterwards); AC-9 against real Apple Music: 3 stored tracks became 13 download rows |
| Unit tests only | AC-5 (refused album, run `FAILED`) and AC-10 (batch of 10) |

Not observed: the YouTube notice on a first tick (already accepted in the browser used), and the
inline text of `not_new_release`, which the refresh removes together with the card.

## 2026-12-10: `154-music-compilations-album-artist` (implemented; AC-1 to AC-4b, AC-5b, AC-5c, AC-6 open)

`api`, `worker`, `web`: stored compilation flag and owner switch, configurable compilation album
artist with automatic retags, separated track artists, `ARTISTS` tags and "Aparece en". Constitution
1.17.0 (Article XII, exception 4). Found live: every compilation track was searched on YouTube as
`Various Artists` (13 of 13 `no_match`); fixed in the same feature (Amendments 0.1.1).

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 210 suites, 3898 tests passed / 0 errors |
| `worker` tests / typecheck | 87 files, 1574 passed, 1 skipped / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1501 keys match; `next build` not run (dev stack up) |
| `bin/comments` | PASS, all services (5816 locators) |
| Migrations | 90, up to date (`music_compilations_track_artists` added) |
| Contract | new fields and `setMusicAlbumCompilation`; `schema.gql` also reorders music types |
| Live pass | Spotify *50 First Dates*: 5 of 13 tracks filed, tags read from the files, Setting retag across an `api` restart, switch off and on, both refusals |

Follow-up the same day (Amendments 0.1.2): `139`'s album lookup now answers for a compilation
(`MusicTrackDownloadDetails.compilation`). `api` 3898 tests passed, `music` 11 files, 186 tests
passed, both typechecks 0, `bin/comments` PASS. Against real YouTube Music the lookup alone finds the
three listed tracks tried; it recovers none of the failed ones, which that album lists as
unavailable. `True` downloaded and filed on a retry (6 of 13), found by the ordinary search.

## 2026-12-11: `139-youtube-match-false-negatives` 0.6.0 (implemented; AC-20 to AC-25 as listed in the spec)

`api` and `music`: a track credited to another artist than its album (`Jefferson Starship` on a
`Starship` album) now matches either name, searched track artist first, and `re-recorded` is a
version marker. Contract delta: one nullable field, `MusicTrackDownloadDetails.trackArtistName`
(`schema.gql` +5 lines, as in the spec). No migration.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 218 suites, 4013 tests passed (dev stack) / 0 errors |
| `music` tests / typecheck | 11 files, 199 tests passed (dev stack) / 0 errors |
| `bin/comments` | PASS, all services (6146 locators) |
| `measure-matching` | 17 albums, 238 tracks, 100 % precision in both scenarios; recall 97.0 % as searched, 92.0 % songs removed |
| Production check (NFR-8) | 1,911 of 1,914 automatically chosen tracks of `ptor` unchanged; the 3 that change (`Rhapsody of Fire`, *Dawn of Victory*) were re-recordings and now pick the original, see the spec's Amendments 0.6.0 |
| `web` / `worker` | untouched, not re-measured |
| Live pass | the five Starship tracks resolve to the video ids in AC-20 over live YouTube Music results; no acquisition |

## 2026-12-10: `139-youtube-match-false-negatives` 0.5.0 (implemented; AC-15, AC-16 open)

`music` only: no contract, schema or migration change. Featured artist from the candidate title,
named mixes as version markers, adjacent transposition, an album-qualified search after the album
fallback, and a trailing year range dropped from album titles. Of the ten reported production tracks,
two are now matched (`It Isn't It Wasn't…`, `Sing Our Own Song`).

| Check | Result |
| :-- | :-- |
| `music` tests / typecheck | 11 files, 183 tests passed (dev stack) / 0 errors |
| `bin/comments` | PASS, all services (5650 locators) |
| `measure-matching` | 16 albums, 226 tracks, 100 % precision in both scenarios; recall 96.8 % as searched, 91.7 % songs removed |
| Production check (NFR-6) | 1025 of 1025 automatically matched tracks unchanged, over `ptor`'s backup of 2026-12-10 |
| `api` / `web` / `worker` | untouched, not re-measured |
| Live pass | matching step only, over live YouTube Music results; no acquisition |

## 2026-12-10: `153-music-cover-quality-rework` (implemented; AC-13 open)

`api`, `worker`, `web` and the worker image (`py3-pillow`). Every embedded music cover is re-encoded
at `music_cover_quality` (default 75), and an administrator can redo the covers of the whole library
as one cover-only retag per album. Constitution amended to 1.16.0 (Article XII, exception 4).

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 201 suites, 3825 tests passed (dev stack) / 0 errors |
| `worker` tests / typecheck | 87 files, 1562 passed, 1 skipped / 0 errors |
| `web` typecheck / messages | 0 errors / `en` and `es` match, 1494 keys |
| `web` lint | fails repo-wide as before (133 errors, 65 warnings) |
| `web` build | not run: the dev stack was up |
| `bin/comments` | PASS, all services (5644 locators) |
| Migrations | one, `20261210054331_153_music_cover_rework` |
| `schema.gql` | the spec's delta, nothing else |
| `music` | not touched |
| Live (dev, `Music-dev`) | AC-1 to AC-12 on one album of 17 filed tracks. AC-13 needs a second download |

Before the pass, the dev database still held 105 tracks pointing into `Music/`, the shared
production library, so the rework button would have rewritten them. Its music data was deleted first.

## 2026-12-10: `152-spotify-album-link-register-only` (implemented; AC-7 open)

`api` and `web`. A Spotify album link now registers and owns the album without acquiring it, and
shows no terms notice. No migration; the SDL changes two descriptions only.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 199 suites, 3786 tests passed (dev stack) / 0 errors |
| `web` typecheck / messages | 0 errors / `en` and `es` match, 1465 keys |
| `web` lint | fails repo-wide as before (133 errors, 65 warnings); the 4 touched files are clean |
| `bin/comments` | `api` PASS (3956 locators), `web` PASS (702) |
| Migrations | none |
| `schema.gql` | the two descriptions in the spec's delta, nothing else |
| `worker`, `music` | not touched, not re-measured |
| Live (dev, `Music-dev`) | AC-1 to AC-6 hold. AC-7 needs a real YouTube block. AC-6 was amended: its no-match error no longer exists since `142` |

`npx --no tsc --noEmit` and `npm exec tsc --noEmit` hand `--noEmit` to npm, not to `tsc`. In `api`
and `web` this was harmless (`tsconfig.json` sets `noEmit`); in `worker` and `music` a plain `tsc`
ran and wrote `dist/`. The live instructions now say `npx --no -- tsc --noEmit`. `npx tsc --noEmit`,
as above and in CI, was already correct.

## 2026-12-10: `151-music-edition-switch-replace` (implemented)

`api` and `web`. Switching an album's edition now cleans its files, adopted ones included, and writes
the new tracklist only after a clean with nothing refused or failed. One migration
(`20261210025358_music_clean_switch_after`), constitution v1.15.0.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 199 suites, 3784 tests passed (dev stack) / 0 errors |
| `web` typecheck / messages | 0 errors / `en` and `es` match, 1465 keys |
| `web` lint | fails repo-wide as before (133 errors, 65 warnings); the 8 touched files are clean |
| `bin/comments` | `api` PASS (3946 locators), `web` PASS (697) |
| Migrations | 88, schema up to date |
| `schema.gql` | `force` on `setMusicAlbumEdition`, `MusicAlbumClean.switchAfter`/`switched`, as the spec's delta |
| `worker`, `music` | not touched, not re-measured |
| Live (dev, `Music-dev`) | AC-1 to AC-10 hold; AC-1's re-download needed a retry after a network outage and a disk I/O error. Found and fixed: the switch reused `147`'s warning sentence |

## 2026-12-09: `150-music-album-dedup` (implemented)

`api` only. One album is one row across catalogs; Discogs leaves the discography; a one-time boot
pass normalizes existing rows. One migration (`20261210003906_music_album_alias`), no GraphQL change.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 198 suites, 3766 tests passed (throwaway container with Redis) / 0 errors |
| `bin/comments` (tree) | PASS: 5486 locators |
| `schema.gql` | no diff |
| `worker`, `music`, `web` | not touched, not re-measured |
| Live (copy of `ptor`, isolated) | 1754 → 1477 albums, 0 Discogs rows left, 79 media sources and 1180 non-`MISSING` tracks unchanged, about 10 minutes for 41 artists, a second boot changes nothing |

## 2026-12-09: `149-music-youtube-pacing-cookies` (implemented; AC-4 open)

`api` and `music`. YouTube requests 5 s apart, cookies only on an age-restricted retry, a block waits
1/2/4 minutes before the manual `PAUSED` hold. No migration, no GraphQL change.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 194 suites, 3655 tests passed (dev stack) / 0 errors |
| `music` tests / typecheck | 11 files, 156 tests passed / 0 errors |
| `bin/comments` (all four) | PASS: 5381 locators |
| `schema.gql`, `prisma/` | no diff |
| `worker`, `web` | not touched, not re-measured |
| Live (dev) | AC-1 to AC-3 and AC-5 to AC-11 hold, blocks forced with `MUSIC_YOUTUBE_STUB`; AC-4 needs rejected cookies |

## 2026-12-09 — 142 amendment 0.7.0 (releases titled differently from their release group)

`api` only; no migration, no GraphQL change. A release search by the release's own title runs when
no release passed through the group titles.

- `api`: 192 suites, 3637 tests, all passing; `tsc --noEmit` 0 errors; `bin/comments api` PASS
  (3761 locators); `schema.gql` unchanged.
- `worker`, `web`, `music`: not touched, not re-measured.
- Live (dev, no download): album 907 (The Who) re-searched, stored release group `0d1ac15a`, 35 of
  35 recording ids, artist linked to MusicBrainz. AC-16 and AC-19 to AC-21 hold.

## 2026-12-09: `142-apple-music-primary-catalog` 0.6.0 (implemented, AC-17 and AC-18 ticked, AC-16 not met)

**Scope.** `api` only: `matchTracks` compares in playing order when the disc counts differ and the track counts are equal. No migration, no contract change.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 191 suites, 3622 tests passed (dev stack) / 0 errors |
| `bin/comments` | PASS: api 3746 |
| `schema.gql` | no diff |
| Live manual pass | AC-16 not met: The Who album registered from Spotify with no download, no MusicBrainz match, because its release group is titled *Greatest Hits* and only the release titles read *Greatest Hits & More* (see `spec.md`) |

## 2026-12-09: `148-apple-album-musicbrainz-editions` (implemented, 0 of 11 ACs ticked)

**Scope.** `api`, `web`. Migration `20261209060000_music_album_union` (two columns, no backfill). Contract: `graphql-contract.md` § 148; `schema.gql` adds only `reenrichMusicAlbum` and the new `setMusicAlbumEdition` description. `worker` and `music` untouched.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 191 suites: 189 passed, 2 failed (`session.service.spec.ts`, `upload-tickets.service.spec.ts`, 20 tests, need Redis in a throwaway container; same on `HEAD`); 3589 tests passed / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1460 keys match |
| `bin/comments` | PASS: api 3728, web 690 |
| Live manual pass | partial, dev stack with `api` restarted: 10-edition union, switch to the 2×CD and back, search again with a MusicBrainz release selected (refused), and a no-match search again observed on two `ITUNES` albums; Moonglow, Spotify, download-in-flight, foreign MBID and MusicBrainz-down cases not reached (see `spec.md`) |

## 2026-12-09: `147-music-album-replace` (implemented, 2 of 16 ACs ticked)

**Scope.** `api`, `web`. Migration `20261209042346_music_album_replace`. Contract: `graphql-contract.md` § 147; `schema.gql` adds only the spec delta. Constitution 1.14.0 (Article XII exception 5 widened). `worker` and `music` untouched.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 191 suites, 3575 tests passed (dev stack; two matcher cases added after a real upload, spec 141 amendments 0.2.0 and 0.3.0) / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1452 keys match |
| `web` lint | fails tree-wide as on `HEAD`: 133 errors, 65 warnings (unchanged) |
| `bin/comments` | PASS: api 3683, web 685 |
| `prisma` | 85 migrations, dev database up to date |
| Live manual pass | partial: AC-1 observed in the pane; the magnet modal's warning shown for an album with a file (cancelled) and absent for one with none; a replace on a throwaway album (fake files in `Music-dev`, fake magnets) deleted both files incl. the adopted one and swapped the in-flight torrent in qBittorrent; the upload and failure paths not run |

## 2026-12-09: `146-music-library-clean` (implemented, 2 of 13 ACs ticked)

**Scope.** `api`, `worker`, `web`. Migration `20261209031841_music_album_clean`. Contract:
`graphql-contract.md` § 146; `schema.gql` adds only the spec delta (the diff also reorders blocks).
Constitution 1.13.0 (Article XII exception 5).

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 189 suites, 3532 tests passed (dev stack) / 0 errors |
| `worker` tests / typecheck | 87 files, 1511 tests passed / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1441 keys match |
| `web` lint | fails tree-wide as on `HEAD`: 133 errors, 65 warnings |
| `music` | untouched, not re-measured |
| `bin/comments` | PASS: api 3606, web 662, worker 806 |
| `prisma` | 84 migrations, dev database up to date |
| Live pass | partial, no signed-in session: runs and items seeded in the dev database over throwaway files in `Music-dev`, real `worker` and `api`. Delete, already-gone, symbolic link refused (link and target kept), adopted file kept, one notify per album, remove-after done and abandoned, restart recovery from a simulated mid-clean state. Fixtures removed afterwards |

**Amendment 0.1.2** (same day): an absent album folder is refused, so a dropped library mount no
longer reads as already gone (unit test, not run live).

**Known gaps.** If `api` dies between an item settling and its status recompute or the after-run
steps, nothing retries them. Read from the code, not reproduced.

## 2026-12-08: `145-music-discography-refresh` (implemented, 10 of 10 ACs ticked)

**Scope.** `api`, `web`. Migration `20261209010000_music_discography_attempted_at` (spec `0.2.0`,
added after the live pass). Contract: `graphql-contract.md` § 145; `schema.gql` +15 lines,
exactly the spec delta.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 188 suites, 3501 tests passed (dev stack, after `0.2.0`) / 0 errors |
| `web` typecheck / catalogs | 0 errors / 1404 keys match |
| `worker`, `music` | untouched, not re-measured |
| `bin/comments` | PASS: api 3540, web 631 |
| Live pass | throwaway `db`, `redis`, `api`, `web` with real iTunes and MusicBrainz, empty media roots: AC-1…AC-4, AC-6…AC-9 and AC-5's first half. AC-5's second half and AC-10 by unit test |
| Observed | catalog 502/503s left several syncs unstamped and the task picked them first again; fixed in `0.2.0` (unit test, not re-run live) |

## 2026-12-08: `144-music-album-retag` (implemented, 13 of 13 ACs observed)

**Scope.** `api`, `worker`, `web`. Migration `20261208051247_music_album_retag`. Contract:
`graphql-contract.md` § 144. Constitution 1.12.0 (Article XII exception 4). The tree also carried
earlier uncommitted `api` changes of `142`. Everything ran in throwaway containers.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 186 suites, 3445 tests passed / 0 errors |
| `worker` tests / typecheck | 85 files, 1477 tests passed / 0 errors |
| `web` typecheck / lint | 0 errors / `npm run lint` fails as on `HEAD` (133 errors, 65 warnings); changed files pass |
| `music` | untouched, not re-measured |
| `bin/comments` | PASS: api 3472, web 620, worker 789, music 75 |
| `prisma` | 81 migrations applied to a throwaway MariaDB, no drift; `fileAdopted` backfill checked on seeded rows |
| GraphQL documents | the 3 of `worker` and 17 of `web`'s `actions/music.ts` validate against `schema.gql` |
| Live pass | later the same day: AC-1…AC-13 on `db`, `redis`, `api`, `worker`, `web`, library root redirected to a throwaway folder |

## 2026-12-07: `143-music-conversion-stop` (implemented, 0 of 8 ACs observed)

**Scope.** `api`, `web`. No migration, no SDL change. Contract: `graphql-contract.md` § 143.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 183 suites, 3396 tests passed / 0 errors |
| `worker`, `music` | untouched, not re-measured |
| `web` typecheck / catalogs | 0 errors / 1358 keys match |
| `web` lint | fails tree-wide: 133 errors, 65 warnings; the two touched files pass `biome check` |
| `api` lint | fails tree-wide; `npm run lint` rewrites ~350 files (`--fix`), restored |
| `bin/comments api` / `web` | PASS, 3362 / 597 locators |
| `prisma` / `schema.gql` | unchanged |
| Live pass | AC-1's owned-album half only; no conversion run (`worker` not running) |

**Known gap.** Play pressed while the worker is still aborting the stopped conversion may not
requeue it (the active BullMQ job keeps the same id); the next `api` boot requeues it. Read from
the code, not reproduced.

## 2026-12-07: `142-apple-music-primary-catalog` (implemented, 6 of 14 ACs observed)

**Scope.** `api`, `web`. Migration `music_apple_primary_catalog` (80 in total). Contract:
`graphql-contract.md` § 142. Includes amendments 0.2.0 (default edition by year and country) and 0.3.0 (several matching
MusicBrainz releases; barcode lookups returning several Apple collections).

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 183 suites, 3385 tests passed / 0 errors |
| `worker`, `music` | untouched, not re-measured |
| `web` typecheck | 0 errors |
| `bin/comments api` / `web` | PASS, 3322 / 593 locators |
| `prisma migrate status` | up to date |
| Live pass | registration only, no download; table in the spec's Amendments |

## 2026-12-07: `141-music-cue-image-split` (implemented, 9 of 9 ACs observed)

**Scope.** `api`, `web`, `worker`. Migration `music_cue_segment` (79 in total). Contract:
`graphql-contract.md` § 141.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 179 suites, 3275 tests passed / 0 errors |
| `worker` tests / typecheck | 84 files, 1450 tests passed / 0 errors |
| `music` tests (untouched) | 10 files, 133 tests passed |
| `web` typecheck | 0 errors |
| `web` lint | fails tree-wide: 133 errors, 65 warnings, unchanged count |
| `bin/comments` | PASS, 4587 locators |
| `prisma migrate status` | up to date |

**Live pass** (dev stack, `path_music=Music-dev`): synthetic tone images for real dev albums, added
as magnets and handed their metadata through qBittorrent. FLAC output of a 24-bit image
concatenates to the image's md5. The two-disc release needed the existing file picker (two
folders). Two entries with near-identical titles and durations (`Digital Love (album version)` /
`(Digital dub)`) matched neither track, `131`'s ambiguity rule.

**Known gap.** A non-FLAC image whose cue names another extension (`album.wav` beside `album.ape`)
is not recognised as an image and ends as a no-match instead of `cue_image_unsupported`.

## 2026-12-07: `140-music-additional-catalogs` (implemented, 6 of 14 ACs observed)

**Scope.** `api`, `web`, `worker`. Migrations `music_additional_catalogs` and `widen_music_cover_url`
(78 in total). Contract: `graphql-contract.md` § 140; `artistSourceId` amended to nullable.

| Check | Result |
| :-- | :-- |
| `api` tests / typecheck | 179 suites, 3252 tests passed (baseline 169 / 3107) / 0 errors |
| `worker` tests / typecheck | 84 files, 1420 tests passed / 0 errors |
| `music` tests (untouched) | 10 files, 133 tests passed |
| `web` typecheck | 0 errors |
| `web` lint | fails: 133 errors, 65 warnings, the same count the `web` agent measured before its edits |
| `bin/comments` | PASS |
| `prisma migrate status` | up to date |

- **Matcher fix after the pass** (AC-1 duplicates): `api` 3265 tests passed, 0 type errors; AC-1 then held live.
- **Live pass** (dev stack, real Discogs token): see the table in the spec's Amendments.
- **Not run.** `bin/npm web run build` (dev stack up).

## 2026-12-05: `139` Amendments 0.3.0, same-album `SONG` window (`music` only)

**Scope.** `music` only: no schema change, no contract change. A `SONG` whose YouTube Music album
matches the track's album passes within `max(8 s, 8 %)` (REQ-6a). Avantasia *The Metal Opera,
Pt. II* is recorded as a 13th fixture, and the album was filled into the other 12 by re-searching.

| Check | Result |
| :-- | :-- |
| `music` tests | 10 files, 133 tests passed |
| `music` typecheck | 0 errors |

- **`measure-matching`.** 13 albums, 160 tracks. As searched: precision 100 %, recall 99.4 %. With
  song results removed: precision 100 %, recall 93.5 %.
- **Without the widening.** Recall is 97.5 %, with the three Avantasia tracks missed.
- **Production check.** 219 of 219 unchanged.

Both runs used a throwaway `node:24.18.0-alpine` container, because the dev stack was down and
`ptor` was running.

## 2026-12-05: `139-youtube-match-false-negatives` (implemented, 9 of 11 ACs observed)

**Scope.** `api`, `music`, `web`.

- **Scorer.** `music`'s `score.ts` adds the following rules:
  - title tails after `:`;
  - `Part`/`Pt.` numbering and Roman list markers canonicalized;
  - leading `the`/`a`/`an` ignored on both sides;
  - one edit tolerated in title words of 5+ letters;
  - a per-kind duration window: `SONG` `max(8 s, 4 %)`, `VIDEO`/`UPLOAD` unchanged.
- **Disambiguation.** `api` stores `MusicTrack.recordingDisambiguation`, serves it on `MusicTrackDownloadDetails` and fills existing albums with a boot pass, marked by `MusicAlbum.disambiguationBackfilledAt`. Its words allow version markers, so a `live, …` recording matches `(Live at …)`.
- **Age gate.** yt-dlp's age gate is `error.music.age_restricted`, retryable. `api` stores `_with_cookies` when cookies are stored. `web` has both strings in `en`/`es`.

**Migration.** `20261205224417_music_track_disambiguation`, two nullable columns. `prisma migrate status`: 76 migrations, up to date. The dev backfill filled 390 + 30 albums, with 858 tracks carrying a disambiguation.

**Contract.** `schema.gql` gains one hunk: `recordingDisambiguation: String` on `MusicTrackDownloadDetails`, as in the spec's delta. `graphql-contract.md` has a new `## 139` section.

**Measurement.**

| Check | Result |
| :-- | :-- |
| `bin/npm api run test` | 169 suites, 3107 tests passed |
| `bin/npm music test` | 10 files, 128 tests passed |
| `bin/npm worker test` | 84 files, 1416 tests passed |
| `api` typecheck | 0 errors |
| `music` typecheck | 0 errors |
| `web` typecheck | 0 errors |
| `check-messages.mjs` | OK, 1330 keys |
| `bin/comments` | PASS, 4359 locators |

- **Lint.** `bin/npm web run lint` fails with 133 pre-existing errors, none in `messages/`.
- **`measure-matching`.** It ran over 12 fixtures and 150 tracks, 6 of them recorded live for this spec. As searched: precision 100 %, recall 99.3 %. With song results removed: precision 100 %, recall 93.5 %.
- **Production check (`ptor` export).** 219 of 219 automatic matches are unchanged, and 17 of 18 former `no_match` tracks now match.

**Live pass.** The dev stack ran 22 acquisitions, all matched or adopted correctly. AC-4 and AC-10 were exercised with a forced backfill and with MusicBrainz blocked in the `api` container. AC-7 is open on a real adult-account cookie file. AC-8 is open on a known removed video id. A made-up id surfaced a pre-existing classifier gap: yt-dlp's "This video is unavailable" reads `download_failed`.

## 2026-12-05: `138-music-cover-and-genre-settings` (implemented, 3 of 11 ACs observed)

**Scope.** `api`, `web`, `worker`.

- Two installation-wide settings under Settings → Música: `music_cover_size` (`int`, 100–3000,
  default 500) and `music_genres_max` (`int`, 1–10, default 3). `SettingCatalogEntry` gained optional
  `min`/`max`; `updateMany` refuses outside them with the new `error.setting.out_of_range`
  `{ key, min, max }` before writing anything.
- `api` stages the smallest Cover Art Archive tier (250/500/1200/original) large enough for N, as
  `<albumId>-<tier>.jpg`, falling back to smaller tiers then the release group; `MusicFilingService`
  reads both settings once per `details()`, cuts the genres and returns `coverSize`.
- The worker crops the cover to a centred square and scales it to `min(N, shorter side)`, never
  enlarging; a bad `coverSize` reads as 500 with a warning. `web` adds `MusicTagsPanel`.

**Migration.** None. Two create-only seed rows. `prisma migrate status`: up to date.

**GraphQL contract.** `schema.gql` grew exactly the spec delta: `MusicFileDetails.coverSize: Int!`.
`graphql-contract.md` gains a `138` section and the `128` line lists `coverSize`.

**Measured.**
- `bin/npm api test`: 167 suites, 3091 tests pass (3082 before Amendments 0.1.1, the per-album memory of cover tiers that could not be fetched, and 0.1.2, a smaller staged cover used when every fetch misses). `tsc --noEmit`: 0 errors.
- `bin/npm worker test`: 84 files, 1416 tests pass. `tsc --noEmit`: 0 errors.
- `web`: `tsc --noEmit` 0 errors; `check-messages.mjs` OK (1328 keys); Biome on the changed files:
  0 errors, 2 pre-existing warnings. The whole-tree `bin/npm web run lint` still reports 133 errors in
  untouched files, the same count as `137`'s entry.
- `bin/comments`: PASS (4335 locators).

**Live pass** (dev stack, Settings → Music, UI in English). AC-1 (defaults shown), AC-7 (the maximum
hides for one genre and comes back at 3 after a stored 1) and AC-8's cover half (50 refused with
"music_cover_size must be between 100 and 3000", nothing in the same save written) observed. AC-2–6
and AC-9–11 need a live album filing and stay open; the worker ran the shipped crop/scale filter by
hand in its container (1200×1000 → 500×500 centred, 600×600 at side 1000 → 600×600).

## 2026-12-05: `137-latin-tag-and-missing-original-audio` (implemented, 8 of 9 ACs observed)

**Scope.** `api`, `web`, `worker`.

- The worker reads a track tagged `lat` whose title carries a Latin American marker (`LAS` added to
  the marker list) as `spa`/`es-419`, for audio and subtitles (`relabelLatinAsSpanish`, applied once
  in the encode driver before `122`'s identification). Subtitles now write `language=` beside their
  title, as audio did (T006b, found during implementation: REQ-4 did not hold for subtitles).
- A per-owner, per-title switch (`UserMovie`/`UserShow.allowMissingOriginalAudio`) in the title's
  "Cambiar" modal, ORed over owners onto `EncodeJobDetails.allowMissingOriginalAudio`. With it on,
  `no_original_audio`/`original_audio_undetermined` are skipped and nothing allowed throws the new
  `error.encode.no_allowed_audio {languages}`. A `no_original_audio` row hints at the switch.

**Migration.** `20261205023646_user_title_allow_missing_original_audio`: two `ADD COLUMN … NOT NULL
DEFAULT false`, no backfill. `prisma migrate status`: up to date (75 migrations).

**GraphQL contract.** `schema.gql` grew exactly the spec delta: `Movie`/`Show.allowMissingOriginalAudio`,
`EncodeJobDetails.allowMissingOriginalAudio`, `setMovieAllowMissingOriginalAudio`,
`setShowAllowMissingOriginalAudio`. `graphql-contract.md` gains a `137` section and the new worker key.

**Measured.**
- `bin/npm api test`: 166 suites, 3049 tests pass. `tsc --noEmit`: 0 errors.
- `bin/npm worker test`: 83 files, 1395 tests pass (corpus 12 cases; `1`, `3`, `4`, `6`, `9.json`
  refrozen with the subtitle `language=` arguments only). `tsc --noEmit`: 0 errors.
- `web`: `tsc --noEmit` 0 errors; `check-messages.mjs` OK (1320 keys); Biome on the 9 changed files:
  0 errors, 4 pre-existing warnings. The whole-tree `bin/npm web run lint` reports 133 errors in
  untouched files and a Biome schema/CLI mismatch (config `2.2.0`, CLI `2.6.9`) — not this feature.
- `bin/comments`: PASS (4275 locators).

**Live pass** (dev stack, a copy of the real release under `perceptor-dev/spec137-pokemon2000/`,
original `ja`, title audio `es-419`). Flag off: job 15 failed `no_original_audio (jpn)` and `/downloads`
showed the hint (AC-4). The box ticked in "Cambiar" stored `1` and survived a reload (AC-9, first half).
Play with the flag on built `-map 0:10 … title=Latino Stereo (Opus) … language=spa`, no `SPA` track, no
`jpn` (AC-1's command). The first run never finished: another session's edits to
`services/worker/src/music/` restarted the dev `worker` twice and `054` failed the job
`error.processJob.recovery_exhausted`. A second Play completed (AC-5): the library file holds AV1, one
Opus 2.0 `spa`/`Latino Stereo (Opus)` and one `eng` SubRip, no Japanese and no `SPA` track, and no
further `no_original_audio` was logged. AC-9's second owner was not seen (no other user owns the film). The row's progress also
read 0 % and speed `NULL` for the whole run while `.working.mkv` grew — not investigated.

## 2026-12-04: `136-music-provenance-tags` (implemented, 7 of 10 ACs observed)

**Scope.** `api` and `worker`.

- Every filed music track gets five flat `PERCEPTOR_*` tags: Vorbis fields, ID3v2.3 `TXXX` frames and MP4 `----:com.apple.iTunes:` atoms.
- `api` stores a snapshot of the source on `MusicTrackDownload` and builds the provider, the source (YouTube URL or downloads-root-relative path), `ENCODED_AT` and the quality string (REQ-3 table, `source-quality.ts`).
- The worker measures the input in `music-convert` (`source-facts.ts`, `mp3-bitrate-mode.ts`) and writes the tags.
- `perceptor-tags.ts` gained `cleanTagValue`, which does not XML-escape, so `S&M` stays `S&M` in audio tags. `sanitizeTagValue` keeps its behaviour for Matroska.

**Migration.** `20261204202658_music_provenance`: seven nullable `ADD COLUMN` on
`music_track_downloads`, no backfill. `prisma migrate status`: up to date.

**GraphQL contract.** `schema.gql` changes are additions only, exactly the spec delta:
- five nullable `source*` arguments on `musicTrackConverted`;
- four nullable `provenance*` fields on `MusicFileTags`.

`graphql-contract.md` gains a `136` section, and the `127` line was updated.

**Measured.**
- `bin/npm api run test`: 166 suites and 3041 tests pass.
- `bin/npm worker test`: 83 files and 1378 tests pass.
- `tsc --noEmit` reports 0 errors in `api` and in `worker`.
- `bin/comments`: PASS (4231 locators).

An earlier full worker run had 3 Opus `write-tags` failures. They did not recur in 5 later runs, and the cause is unknown.

**Live pass.** AC-1, AC-3b, AC-4, AC-6, AC-7 and AC-8 were observed on the dev stack; see `tasks.md` § T009. AC-1 was amended in 0.1.1, because Opus is never converted to FLAC. AC-5 was observed on a re-download of the Black Mages FLAC discography: 31 files, no magnet, tracker or hash in any tag. AC-2 and AC-3 were observed only for the torrent path and provider, since the release is 16-bit/44.1 kHz FLAC, not MP3 320 or 24/96. AC-9 is observed for MP3 and Opus only, without MediaInfo.

## 2026-12-03: `135-torrent-completed-verify-completion` (implemented, 8 of 8 ACs observed)

**Scope.** `api` only, promoting security draft `29`. No migration, no Prisma schema change, no
GraphQL shape change. `torrentCompleted` now calls a local `assertService` (user principals get
`error.auth.unauthenticated`) and goes through the new `DownloadsService.handleHookCompletion`,
which reads the one torrent with the new `QbittorrentClient.infoByHash` (`hashes` filter, same
mapping as `info()` through a shared private `queryInfo`). It delegates to the unchanged
`handleTorrentCompleted` when the torrent reads `READY`, answers
`ignorado: <hash> no figura terminado en el cliente de torrents` when it is unfinished or unheld,
and logs and delegates ("accepted unverified") when qBittorrent cannot be read. Internal callers
are unchanged.

**GraphQL contract.** No diff in `schema.gql` (`torrentCompleted(infoHash: String!): String!`).
`graphql-contract.md` gains one note under the race arbiter paragraph.

**Measured.**
- `bin/cli api npx --no tsc --noEmit`: exit 0.
- `bin/npm api test`: 164 suites, 3018 tests, all passing (+1 suite, +19 tests over `134`). Mutations
  checked: delegating unconditionally fails AC-1/AC-3/AC-4; widening the try/catch fails the
  narrow-catch case; routing `writeBackLiveStates` through the hook method fails AC-7; dropping the
  hash lowercase fails the client case; removing `assertService` fails the resolver case.
- `bin/comments api`: PASS (2861 locators resolved).
- Migrations: none.
- Live: AC-2 (user token refused, no log line), an unheld hash answered `ignorado:`, and AC-5
  (`torrent` stopped: "accepted unverified" line, then the unchanged "no corresponde" body).
- AC-8: Big Buck Bunny downloaded and the hook answered `OK: … encolado: mediaSource 111` (no
  `ignored`), so `completion_on` is set when AutoRun fires; its encode failed on
  `original_audio_undetermined` (untagged, nearly wordless audio, spec `122`, unrelated). Sintel then
  ran end to end: hook `encolado: mediaSource 112`, scan, encode, `COMPLETED` under `Shorts/`.
- Not run: AC-1 live (the torrent finished too fast to call it mid-download).

## 2026-12-03: `134-seed-admin-no-promotion` (implemented, 8 of 9 ACs observed)

**Scope.** `api` only, promoting security draft `27`. No migration, no Prisma schema change, no
GraphQL change. `prisma/seeds/users.ts` drops its `upsert`: it counts `isAdmin: true` rows (disabled
included), does nothing when any exists, warns and does nothing when no admin exists but the
`ADMIN_USER` name is taken, and creates otherwise. `scripts/reset-password.ts` gains a no-argument
TTY picker (list, numeric choice, `¿Confirmar? [s/N]`), keeps named mode's two-line stdin, and pushes
the shared qBittorrent/Prowlarr login only for an `isAdmin` row, always under `ADMIN_USER`. New pure
modules `src/shared-login/admin-username.ts` and `reset-target.ts`.

**GraphQL contract.** No diff in `schema.gql` or `graphql-contract.md`, matching the spec's "None".

**Measured.**
- `docker compose exec -T api npx --no -- tsc --noEmit`: exit 0.
- `bin/npm api test`: 163 suites, 2999 tests, all passing (`reset-target.spec.ts` +15, user-step
  describe in `production-seed.spec.ts` +6). Mutations checked: restoring the old `upsert` fails all
  12 seed tests; comparing usernames in `decideSharedLogin` fails 3 of 15.
- `bin/comments api`: PASS (2853 locators resolved).
- Migrations: none.
- Live: two `api` restarts left `users` byte-identical (AC-4); `reset-password.ts < /dev/null` printed
  the usage line and exited 1; picker answers `0`, `99` and empty each refused with no hash changed
  (AC-8); a named reset of a non-admin printed "qBittorrent y Prowlarr no se tocaron" and exited 0.
- Second live pass, after backing up `users`, qBittorrent's config and Prowlarr's `config.xml`:
  AC-1/AC-3 (SQL renames, restart: no promotion, no row), AC-6 (`dist` named reset of the non-admin
  `admin`: tool hash and config byte-identical), AC-7 (picker on `juan`: qBittorrent 204 for
  `admin`/new, 401 for wrong and for `juan`; Prowlarr form login accepted and refused the same way)
  and AC-5 (warning once, healthy, no row). All three restored and verified equal to the backups.
- Not run: AC-9 (`install.sh` against a `prod` build).

**Found and fixed after closing.** `bin/reset-password` and `npm run password:reset` ran `ts-node`
without `-r tsconfig-paths/register` and died on `shared-login.ts`'s `@/` import (since `9fa821b`);
both now pass the flag, and `bin/reset-password` reaches the picker. `dist/`, which `install.sh`
runs, was never affected because `nest build` rewrites the alias.

## 2026-12-03: `133-installation-provided-keys` (implemented, 7 of 14 ACs observed)

**Scope.** `api`, `web`, `infra`, plus constitution Article XIII (v1.11.1). No migration and no
Prisma schema change; the production seed adds `opensubtitles_api_key` (`''`, outside the catalog)
and `theaudiodb_api_key` (`'123'`, `backfillEmpty: false`), and seeds `movie_db_api_key` `''` without
reading `TMDB_API_KEY`. The OpenSubtitles API key is a third provider credential entered in
Settings → Subtítulos; fanart.tv uses the one `fanart_client_key` as `api_key`; TheAudioDB reads its
Setting. `/app/secrets`, the Dockerfile secret mounts, the build secrets, the three env variables,
`install.sh`'s TMDB question and `release.yml`'s key guards are gone.

**GraphQL contract.** `schema.gql` diff is exactly the spec delta: `SubtitleProvider.appKeySet:
Boolean!` and `SubtitleProviderInput.appKey: String`. `graphql-contract.md` § 121 carries the
amendment.

**Measured.**

| Check | Result |
| :-- | :-- |
| `bin/cli api npx tsc --noEmit` | 0 errors |
| `bin/npm api test` | 162 suites, 2,978 tests, all passing |
| `bin/comments api` / `bin/comments web` | PASS (2,832 / 559 locators) |
| `bin/cli web npx tsc --noEmit` | 0 errors |
| `bin/npm api run lint` | fails: 1,342 pre-existing errors; none on lines this change added (the script runs `--fix` and rewrites ~290 unrelated files, which were restored) |
| `bin/npm web run lint` | 133 pre-existing errors, none in a touched file |
| `bin/build prod api` with no key in the environment | builds; `ls /app/secrets` in the image: "No such file or directory" |

**Live pass (dev stack).** AC-1, AC-2, AC-5 (save without key refused, nothing stored), AC-7
(Portishead's images from TheAudioDB with `fanart_client_key` empty), AC-9 (stored TMDB key kept,
search works), AC-13 (`theaudiodb_api_key` = `123`, shown as stored), AC-14 (both keys empty: no
request, placeholder, registration succeeds). Not observed: AC-4, AC-6 and AC-12's log part (need the
administrator's real OpenSubtitles and fanart.tv keys entered by hand), AC-8 (a fresh install; the
seed spec covers it), AC-3, AC-10, AC-11 (next RC).

**Upgrade notes (NFR-2, NFR-3), for the release notes.** After upgrading, OpenSubtitles reads as not
configured until the administrator enters an OpenSubtitles API key (opensubtitles.com → API
consumers) with the account in Settings → Subtítulos; a fanart.tv personal key goes in Settings →
Música; `TMDB_API_KEY`, `OPENSUBTITLES_API_KEY` and `FANART_API_KEY` can be deleted from `.env`. The
OpenSubtitles application key shipped inside earlier published `api` images must be rotated on
opensubtitles.com once this ships (operational step, not code).

**Noticed, out of scope.** An upgraded OpenSubtitles account without a key drops out of the provider
list and `removeSubtitleProvider` answers `not_configured` for it; re-adding it does not prefill the
username.

## 2026-12-03: `132-music-torrent-shared-albums` amendment 0.2.0 (implemented, 1 of 5 new ACs observed)

**Scope.** `api` and `web`. One migration, `music_torrent_folder_albums` (`MusicTorrent.folderAlbums
JSON NULL`, no backfill). The four assignment readers (picker files, scan details, projection,
cleanup) honour the stored folder choices; `onMetadata` selects a shared torrent's files by itself
when the assignment is complete; a join no longer opens the picker on the spot. Two new thrown keys
(`torrent_albums_without_audio`, `torrent_folder_assignment_invalid`), no new stored key.

**Measured.**
- `bin/npm api test`: 164 suites and 2969 tests passed (was 2931 before 0.2.0).
- Typechecks (`npx --no -- tsc --noEmit`) for `api` and `web`: 0 errors each.
- `bin/comments`: `api` PASS 2808, `web` PASS 550, `worker` PASS 695, `music` PASS 70.
- `check-messages`: OK, 1311 keys.
- `prisma migrate status`: 73 migrations, up to date.
- `schema.gql`: +31/−2, exactly `MusicTorrentAlbum`, `MusicTorrentFolderAlbumInput`,
  `musicTorrentAlbums` and the `folderAlbums` argument, plus `setMusicTorrentFiles`'s description
  replaced by the spec's. `graphql-contract.md`'s `## 132` section carries the 0.2.0 block.
- `bin/npm web run build`: not run (dev stack up).
- Browser, on the live *Black Mages* torrent: the picker showed a selector on the three album folders
  only (not the root, not `Covers/`), the 2004 folder reading "THE BLACK MAGES". Confirming unchanged
  was refused naming album II, the picker staying open (AC-16). Choosing album II for the 2004 folder
  regrouped the tree and the confirm was accepted: the three sources went `QUEUED`, the choice was
  stored, and qBittorrent held audio and `.cue` at priority 1, covers, logs and `.txt` at 0. AC-15's
  last clause (each album scanned with its own folder) waits for the download, which has 0 seeds.
  AC-14 needs a discography magnet with well-named folders, AC-17 a scanned sharing album and AC-18
  a single-album torrent; none exists in the dev database (AC-17 is covered by `api` tests).

## 2026-12-03: `132-music-torrent-shared-albums` (code complete, live pass pending)

**Scope.** `api` and `web`; `worker` and `music` untouched (the scan payload is unchanged). Two
migrations: `music_torrent_shared` (new `music_torrents` table, `MediaSource.musicTorrentId`
`ON DELETE SET NULL`, backfill of `131` torrent sources) and `drop_source_awaiting_file_selection`
(the flag moved onto `MusicTorrent`). The plan's single migration was split so `tsc` stayed green
between T002 and T005; the end state is the same. Two new thrown keys (`albums_required`,
`albums_source_busy`), no new stored key.

**Measured.**
- `bin/npm api test`: 164 suites and 2931 tests passed (was 164 / 2869 before `132`).
- Typechecks (`npx --no -- tsc --noEmit`) for `api` and `web`: 0 errors each.
- `bin/comments`: `api` PASS 2749, `web` PASS 527, `worker` PASS 695, `music` PASS 70.
- `bin/cli web node scripts/check-messages.mjs`: OK, 1306 keys.
- `prisma migrate status`: 72 migrations, up to date. The dev database held no `131` torrent
  source, so the backfill moved 0 rows (AC-12 needs a `131` torrent made before migrating).
- `schema.gql`: the `132` lines match the Contract Delta exactly (`MusicTorrentFile.albumId`/
  `albumTitle`, `Download.sharedWithAlbums`, the three operations). The file's diff against `HEAD`
  also carries all of `131`, which is uncommitted. `graphql-contract.md`: the `## 132` section added.
- Lint: the production files `132` touched are clean under `eslint`/`biome`. `bin/npm api run lint`
  (`--fix`) reformatted 287 unrelated files; those were reverted, and its prettier changes remain
  only inside the 48 already-modified api files. `bin/npm web run lint`: 133 errors / 71 warnings,
  unchanged.
- `bin/npm web run build`: not run (dev stack up).
- Browser: the artist page's "Search torrent" button, the prefilled modal and the album checklist
  (sorted by year, `COMPLETED` album absent, Add disabled until a tick) were seen on Daft Punk, and
  the button was absent on an unfollowed artist. Everything needing a real music torrent (picker
  grouping, shared rows, scans, Delete) waits for T020: Prowlarr has no music indexer.

## 2026-12-02: `131-music-torrent-acquisition` (code complete, live pass pending)

**Scope.** `api`, `worker`, `music` and `web`. One migration (`music_torrent_acquisition`: five
`MediaSource` columns, `MusicAlbum.torrentFallbackAt`, `MusicTrackDownload.matchOnly`), one seeded
setting (`music_torrent_fallback_enabled = "false"`), ten new error keys, one new worker job
(`music-torrent-scan` on `music-convert`). Spec amended to 0.1.3 during implementation (live
`stopCondition` check on qBittorrent v5.3.0, REQ-7 wording, metadata timeout of an auto-added release).

**Measured.**
- `bin/npm api test`: 163 suites and 2845 tests passed (was 155 / 2629).
- `bin/npm worker test`: 81 files and 1330 tests passed.
- `bin/npm music test`: 10 files and 112 tests passed.
- Typechecks (`npx --no -- tsc --noEmit`, with `--`) for `api`, `worker`, `music` and `web`: 0 errors each.
- `bin/comments`: `api` PASS 2588, `worker` PASS 695, `music` PASS 70, `web` PASS 496.
- `bin/cli web node scripts/check-messages.mjs`: OK, 1278 keys.
- `git status --short services/api/prisma`: `schema.prisma` and `seeds/settings.ts` modified, one new
  migration directory. `prisma migrate status`: 70 migrations, up to date.
- `schema.gql`: +94 lines, matching the spec's GraphQL Contract Delta exactly (block order and
  description wrapping aside). `graphql-contract.md`: +106 (the `## 131` section).
- Lint: `api`'s production files touched by `131` are clean after a prettier pass (except
  `clients/indexer/client.ts`, 6 findings as at HEAD); 756 `no-unsafe-*`/`require-await` findings
  remain in music test files, about 505 of them pre-existing. `bin/npm web run lint` repo-wide: 133
  errors, unchanged by this feature.
- `bin/npm web run build`: not run (dev stack up).
- Live pass: not yet run. Prowlarr has no indexer configured, so no music search returns rows;
  every live check of T007, T012, T014, T015 and T016 is deferred to T018.

## 2026-12-02: `125-music-catalog` amendment 0.2.0 (implemented, 4 of 6 new ACs observed)

**Scope.** `api` and `web`, no SDL or migration change. `/music` lists only the caller's
`COMPLETED` albums (`downloadedAlbumWhere`, four filters in `MusicLibraryService.page()`); the
artist page's type groups are accordions with a Bajado/Todo filter (`ArtistAlbumGroup`).

**Measured.**
- `bin/npm api test`: 155 suites and 2629 tests passed (was 2627).
- The `api` and `web` typechecks: 0 errors each.
- `bin/comments api`: PASS, 2340 locators. `bin/comments web`: PASS, 453.
- `bin/cli web node scripts/check-messages.mjs`: OK, 1216 keys.
- `schema.gql`: no change from this amendment (the +10 lines are 130's).
- Live pass (signed-in browser, Daft Punk with only *Random Access Memories* complete): AC-12, AC-18, AC-19 and AC-22 observed; AC-20, AC-21 and AC-23 need data this install does not hold and stay unticked.

## 2026-12-02: `130-music-artist-images` amendment 0.2.0 (implemented, 3 of 4 new)

**Scope.** `api` and `web`. Artist search results show the logo and photo too. A registered
artist's come from its row; an unregistered one's from `music:artist-images:<mbid>` in Redis,
filled by a background lookup the search queues for its first 10 rows (90 days with an image,
7 with none, 10 minutes after a failure). The search never waits; the first search of an artist
shows the placeholder and the next one the image. No migration.

**Measured.**
- `bin/npm api test`: 155 suites and 2627 tests passed (was 2602).
- The `api` and `web` typechecks: 0 errors each.
- `bin/comments api`: PASS, 2338 locators. `bin/comments web`: PASS, 450.
- `bin/npm web run lint`: 134 errors (133 on 2026-12-01); the difference is in
  `src/types/search.ts`, untouched since October, and none is in a file this amendment changed.
- `schema.gql`: +10 lines, only `logoUrl`/`thumbUrl` on `MusicArtistSearchResult`.
- Live: searching "Radiohead" wrote 10 keys in ~24 s with 19 requests (10 fanart.tv, 9 TheAudioDB);
  a second search sent none and showed three photos. AC-17 (fanart.tv unreachable) is still open.

## 2026-12-01: `130-music-artist-images` (implemented, 5 of 14)

**Scope.** `api`, `web` and `infra`. A registered artist gets a band logo and a photo (`MusicArtist.logoUrl`/`thumbUrl`). They are looked up by MBID on fanart.tv first, and on TheAudioDB (free key `123`) only for a kind still missing. Only the URLs are stored, and the browser hotlinks them. Lookups run at registration, in a boot backfill, and from the opt-in `refresh_artist_images` task (30-day re-check of artists missing a kind). A stored URL is never cleared. Perceptor's fanart.tv project key `FANART_API_KEY` is delivered like `107`'s OpenSubtitles key, and `fanart_client_key` is an optional personal key in Settings → Música.

**Measured.**
- `bin/npm api run test`: 155 suites and 2602 tests passed (was 151/2554 before this work).
- The `api` and `web` typechecks: 0 errors each.
- `bin/comments api`: PASS, 2318 locators. `bin/comments web`: PASS, 450.
- `check-messages`: `en`/`es` match, 1210 keys.
- `bin/npm web run lint`: 133 errors, the same as before this work, none in files this feature changed.
- `prisma migrate status`: 69 migrations, up to date. The new one is `20261201042457_music_artist_images`, which adds three nullable columns.
- `schema.gql`: a line-multiset diff against `HEAD` adds exactly `logoUrl: String` and `thumbUrl: String` (with their descriptions) on `MusicArtist`. The raw diff is larger because `SchedulerModule` now imports `MusicModule` and the generator reordered the music types.
- `bin/build prod api`: built with a dummy key, the image has `/app/secrets/fanart_api_key` at mode 444 and the value appears in neither `docker history` nor `inspect`; built without the key, there is no file and the build still succeeds.

**T002 finding.** fanart.tv answers an MBID it has no entry for with 200 `{}` (or `[]`), not 404. Both read as `none`.

**Live pass** (admin, dev stack, LukHash):
- **AC-2:** verified (the logo shows; the name is the heading).
- **AC-8:** verified on both the card and the page.
- **AC-9:** verified (the boot backfill stamped the pre-existing artist).
- **AC-10:** verified with Run now, covering the fresh-complete, 31-day and 10-day cases.
- **AC-14:** verified by the test suite.
- **Open:**
  - AC-1 and AC-3 need an artist with fanart.tv logos (e.g. Radiohead).
  - AC-4 needs one fanart.tv has no entry for at all. LukHash showed the per-kind fill (fanart thumb, TheAudioDB logo), not a 404.
  - AC-5's "neither source has anything" row was only rendered with both columns nulled by hand.
  - AC-6, AC-7 and AC-11 need `api` recreated without the key, with fanart.tv blocked, or with music off.
  - AC-12 needs a real personal key; saving and clearing the Setting was verified.
  - AC-13 needs the `FANART_API_KEY` GitHub secret and an RC.

## 2026-12-01: `129-spotify-playlist-import` 0.2.0 (album and track links, implemented, 25 of 27) and `125` 0.1.1

**Scope.**
- **129 0.2.0.** `api` and `web` only, with no migration. The bar now takes Spotify album and track links through `importSpotifyLink`, which returns `SpotifyLinkImport { kind, playlist, album, track }`. Artist links are still refused.
- **Album links.** An album is matched to a MusicBrainz release group (`searchAlbumReleaseGroups` plus `chooseAlbumReleaseGroup`, with album version markers), registered, and every track acquired.
- **Track links.** A track goes through `SpotifyTrackResolver`, the per-track core lifted out of the playlist run, and clears the caller's removal mark.
- **125 0.1.1.** MusicBrainz video media (DVD-Video, Blu-ray, VHS and similar) no longer count toward an edition's track count or contribute tracks. The live pass found it: *Follow the Cipher* registered 27 "tracks", 16 of them DVD videos, vlogs and interviews.

**Measured.**
- `bin/npm api test`: 149 suites and 2532 tests passed (was 146/2470).
- The `api` and `web` typechecks: 0 errors each.
- `bin/comments`: PASS, 3412 locators.
- `bin/npm web run lint`: 133 errors, the same 133 as before this work.
- `prisma migrate status`: 68 migrations, up to date.
- `schema.gql`: adds exactly `SpotifyLinkKind`, `SpotifyLinkImport` and `Mutation.importSpotifyLink`, matching the frozen delta.

**Live pass** (admin, dev stack):
- **AC-5:** an artist link was refused.
- **AC-19:** *Follow the Cipher* opened its album page with every edition track queued and no playlist row. The edition was the CD+DVD one, which led to `125` 0.1.1; at the user's request the album's downloads were left paused.
- **AC-20:** re-pasting Neon Airlines as `spotify:album:` created no new row or download.
- **AC-21:** an `intl-es` track link for Rick Astley queued exactly one download and created a shared match.
- **AC-22:** a catalogue album MusicBrainz lacks returned the no-match message, with a `/search` link built from the Spotify artist and name, and wrote no row.
- **AC-23:** a `spotify:track:` link for a removed Peaceful Piano track put the album back, adopted the file still in the library, and deleted the mark.
- **Open:** AC-24's music-off half needs a user token, as AC-15 does.

## 2026-12-01: `129-spotify-playlist-import` (second live pass, 15 of 21)

No code changed. On a freshly reset database:
- **AC-16.** The full 100-entry import made 409 MusicBrainz requests, never closer than 1 100 ms. MusicBrainz answered 503 to 216 of them, and the gate's retries absorbed it: the result was the same 24 matched and 76 unmatched. A music search issued mid-Sync answered with results.
- **AC-7.** With `open.spotify.com` pointed at 127.0.0.1 in the `api` container's `/etc/hosts`, an import was refused with no row written. A Sync left the 100 entries identical (by hash) and the playlist `FAILED`.
- **AC-11.** Removing the playlist kept all 25 albums and the same set of downloads.
- **AC-18.** With the notice cookie cleared, the notice showed before anything was read.
- **AC-10b, single-user half.** Seen for one user only: a last-owner removal, a Sync that brought nothing back, then "Volver a agregar", which adopted the file still in the library.
- **AC-9, amended (spec 0.1.2, user decision).** The criterion now says an unmatched entry is resolved through the correction dialog. A Sync repeats the recording search and never looks at the library, so the old wording (add the album by hand, then Sync) could not hold. It is still open: a re-import of Peaceful Piano gave the same 24/76, and its 76 unmatched tracks are catalogue music MusicBrainz does not have, so there is nothing right to pick.

## 2026-11-30: `129-spotify-playlist-import` (implemented, live pass 10 of 21)

**Scope.**
- The feature touches `api` and `web`. `worker`, `music` and `infra` are untouched.
- **Migration.** One, `20261130151456_music_playlists`: four new tables (`user_music_playlists`, `user_music_playlist_entries`, `spotify_track_matches`, `user_music_playlist_removals`), nothing changed on an existing table. There are now 68 migrations, and `prisma migrate status` reports "Database schema is up to date!".
- **GraphQL contract.** `schema.gql` has 92 insertions and no deletions: the two enums, `MusicPlaylistEntry`, `MusicPlaylist`, two queries and five mutations. It matches the spec's delta. `docs/spec/graphql-contract.md` gained the `129` section. The spec's prose about `DownloadError` (`{ key, retryable }`) was wrong and was corrected to the existing `{ stage, key, params, message }`; the SDL did not change.
- **REQ-4 measured** (spec Amendments 0.1.1): a corpus of 11 real playlists, 174 entries, replayed offline. Thresholds kept at 0.85; the query changed to the base title with `limit=100`, taking precision/recall from 0.754/0.589 to 0.857/0.863.

**Measurements.**
- **`api`.** 146 suites and 2470 tests passed. Typecheck: 0 errors.
- **`worker`.** 78 test files and 1300 tests passed (unchanged; not touched).
- **`web`.** Typecheck 0 errors. Catalog parity: `OK (1197 keys)`. `bin/npm web run lint` fails with the same pre-existing 133 errors; Biome is clean on every file this feature touched.
- **Gates.** `bin/comments`: PASS with 3347 locators.
- **Not run.** `bin/npm web run build`, because the dev stack is up. `bin/npm api run lint` is a tree-wide `--fix` and was not used as a gate (one agent ran it by accident and reverted the 299 files it rewrote); eslint without `--fix` on the new `api` files is clean apart from unsafe-`any` errors in the spec files built on the shared music test fake, the existing convention there.

**Live.**
- Importing Spotify's Peaceful Piano (100 entries) returned at once and opened `/music/playlists/1` as `SYNCING` with the 100-track notice. The run ended `READY`: 24 entries matched, 76 `playlist_no_match` (production music MusicBrainz does not hold), each with a `/search?q=<artist>%20<title>` link.
- 248 MusicBrainz recording requests, none closer than 1 100 ms, absorbing a stretch of 503s.
- Each of the 24 albums joined the caller's library, with exactly one download per playlist track and none for the albums' other tracks (`MISSING`).
- Pressing Sync twice started one run (about 76 searches, one per unmatched entry; the 24 shared matches were reused with no search). Importing the same playlist again as a `spotify:playlist:` URI opened the same row.
- Restarting `api` mid-sync, then opening the page, resumed the run, which ended `READY` with 100 entries and one live download per track. A track whose YouTube search had failed (`error.music.no_match`) was re-attempted by each Sync, discarding the previous attempt.
- An album link showed `playlist_url_invalid` under the bar with the text kept; a missing playlist (`0000000000000000000000`) showed `playlist_not_found` (Spotify answers it with HTTP 200 and `pageProps.status: 404`); neither wrote a row.
- Fixed during the pass: entry and playlist errors showed a "Download:" stage label; they now show only the message.
- The correction dialog opened prefilled and returned albums; nothing was submitted.
- Not observed: anything needing a second user (AC-4, AC-4b, AC-14), blocking `open.spotify.com` (AC-7), editing a playlist on Spotify (AC-10), removing an album or a playlist (AC-10b, AC-11), music turned off (AC-15), a concurrent music search during a sync (AC-16), a fresh browser profile (AC-18), and an unmatched entry fixed by hand (AC-9).

## 2026-11-30: `128-music-library-filing` (implemented, live pass 2 of 16)

**Scope.**
- The feature touches `api`, `worker` and `web`, plus the worker image (`infra`: mutagen 1.47.0 and `COPY python/ /opt/perceptor/python/`). `music` is untouched.
- **Migrations.** Two: `20261130032333_music_library_filing` (the columns in the spec's Data Model) and `20261130032425_music_track_artist_mbids_backfill`, a data-only `UPDATE` setting `artistMbids = '[]'` on the 17,227 existing tracks, which MariaDB had given `''` (Prisma's JSON `@default` is client-side only; `''` broke every Prisma read). There are now 67 migrations, and `prisma migrate status` reports "Database schema is up to date!".
- **GraphQL contract.** `schema.gql` has 98 insertions and no deletions: `MusicTrack.artistCredit`/`libraryPath`, `MusicFileDetails`, `MusicFileTags`, `musicFileDetails` and the three report mutations. It matches the spec's delta. `docs/spec/graphql-contract.md` gained the `128` section.
- **Constitution.** v1.10.1: Article XII's scratch exception covers the filing's `<final>.part.<ext>`.

**Measurements.**
- **`api`.** 140 suites and 2380 tests passed. Typecheck: 0 errors.
- **`worker`.** 78 test files and 1300 tests passed; `write-tags.spec.ts` ran against real mutagen, not skipped. Typecheck: 0 errors.
- **`web`.** Typecheck 0 errors. Catalog parity: `OK (1130 keys)`. `bin/npm web run lint` fails with 133 errors, the same 133 with and without this change (pre-existing; biome schema 2.2.0 against CLI 2.6.x).
- **Gates.** `bin/comments`: PASS with 3187 locators.
- **Not run.** `bin/npm web run build`, because the dev stack is up.

**Live, so far.**
- The NFR-6 metadata backfill runs at `api` boot, one MusicBrainz request about every 1.1 s, absorbing 503s; it had stamped 24 of 786 albums when measured.
- A staged cover (album 8) was fetched from the Cover Art Archive into `.perceptor/music-cover/8.jpg` (59,939 bytes) and dropped; a made-up MBID returned null with one log line.
- The NFR-9 boot backfill enqueued the 22 converted, unfiled rows. All 22 filings failed with `EACCES … mkdir '/media/library/Music'`: this host's library root is `jellyfin:perceptor` (setgid, group-writable) and the worker runs as 1000:1000 without group 1001. Nothing was written to the library; the rows read `ERROR`/`file_failed`.
- The same pipeline run by hand on a real converted Opus (cover resize, mutagen tags, equal audio MD5 before and after, placement then `exists` on a second try) passed, and ffprobe showed every tag and a 500×500 attached front cover.
- After `/mnt/perceptor/Music` was created (`dientuki:perceptor`, 2775, like `Movies`) and the 22 rows were put back to filing as `retryFiling` does, an `api` restart enqueued them and all 22 filed under `Music/<Artist>/<Album>/NN Title.opus` (Nirvana singles and *Incesticide*, *The Black Mages*), each track reading `COMPLETED`, no `.part` left, the converted inputs and staged covers gone from the downloads root, and one media-server notification per album in the `api` log. Album 751, whose only track filed, reads `COMPLETED`; the others read `ERROR` from earlier failed downloads.
- ffprobe of `Incesticide/03 Stain.opus`: title, artist, album artist, album, track `3`/`15`, disc `1`/`1`, date `1992`, three genres, ISRC, the five MusicBrainz ids, and a 500×500 attached cover; every album's cover is at most 500 px with its aspect kept (AC-4).
- The metadata pass re-read only unstamped albums on each boot (786 → 679 → 675 → 628), 168 stamped and 618 left when measured (AC-16).
- Not observed: the browser pane was not signed in, and the remaining criteria need specific albums downloaded (S&M, *Burlesque*, AC/DC, Daft Punk), a worker kill mid-filing or a Jellyfin music library.

## 2026-11-28: `127-music-audio-format` (implemented, live pass 13 of 15)

**Scope.**
- The feature touches `api`, `worker` and `web`. `music` and `infra` are untouched.
- **Migration.** One Prisma migration, `20261128225542_music_audio_conversion` (four nullable or defaulted columns on `music_track_downloads`). There are now 65 migrations, and `prisma migrate status` reports "Database schema is up to date!".
- **GraphQL contract.** `schema.gql` has 57 insertions and no deletions: `MusicTrack.audioConversion`, `MusicConvertDetails`, `musicConvertDetails` and the three report mutations. The diff matches the spec's delta. `docs/spec/graphql-contract.md` gained the `127` section, which also covers the `music-convert` queue and its cancel channel.

**Measurements.**
- **`api`.** 136 suites and 2230 tests passed. Typecheck: 0 errors.
- **`worker`.** 74 test files and 1228 tests passed (the decision table alone is 167 tests). Typecheck: 0 errors. `ffmpeg -encoders` in the image lists `flac`, `libmp3lame` and `libopus`.
- **`web`.** Typecheck 0 errors. Catalog parity: `OK (1119 keys)`.
- **Gates.** `bin/comments`: PASS with 2961 locators. `bin/audit`: PASS.
- **Not run.** `bin/npm web run build`, because the dev stack is up.

**Live pass on this checkout's dev stack,** as an admin plus a 10-minute test session for a non-admin user.
- 13 of 15 acceptance criteria were observed: AC-1 to AC-3 and AC-5 to AC-11, AC-13 to AC-15. AC-1 was observed on a 4-track album; a 15-track one lost 5 tracks to `126` matching (`no_match`), not to conversion.
- The `126`-era downloads (11 tracks) were converted by the boot backfill, all `REMUXED` to `.opus`.
- AC-7 and AC-8 used a one-hour synthetic FLAC pointed at a row by hand, to get a conversion long enough to delete or kill.
- **AC-4:** YouTube served Opus for every candidate seen; no AAC source was found to paste.
- **AC-12:** no film or episode source was available to encode alongside a conversion.

## 2026-11-28: `126-youtube-music-acquisition` (implemented, live pass partial)

**Scope.**
- The feature touches `api`, `web`, the new sixth service `music`, and `infra`. `worker` is untouched.
- **Migration.** One Prisma migration, `20261128151700_music_acquisition`. There are now 64 migrations, and `prisma migrate status` reports "Database schema is up to date!".
- **GraphQL contract.** `schema.gql` has 167 insertions and 12 deletions. The deletions are only `type MusicTrack`, which was moved and widened. The diff matches the spec's delta, including Amendments 0.1.1, where status is `String!`. `docs/spec/graphql-contract.md` gained the `126` section, which also covers the `music` queue payload.
- **Constitution.** v1.10.0 names `music` as a third GraphQL consumer.

**Measurements.**
- **`api`.** 133 suites and 2183 tests passed. Typecheck: 0 errors (no output).
- **`web`.** Typecheck 0 errors. Catalog parity: `OK (1106 keys)`.
- **`music`.** 10 test files and 107 tests passed. Typecheck 0 errors.
- **Gates.**
  - `bin/comments`: PASS with 2828 locators (`api` 1852, `web` 336, `worker` 572, `music` 68).
  - `bin/audit`: PASS across all four services.
- **Not run.** `worker` was not re-measured, since it was not touched. `bin/npm web run build` was not run, because the dev stack is up.

**Matching (AC-18, spec Amendments 0.1.2).** The corpus is 6 albums and 69 tracks, measured at threshold 0.85.

| Tolerance | As searched (precision / recall) | Song results removed (precision / recall) |
| :-- | :-- | :-- |
| `max(3 s, 2 %)` | 100 % / 94.1 % | 100 % / 87.5 % |
| `max(3 s, 3 %)` | 100 % / 98.5 % | 94.1 % / 100 % |

The tolerance stays at 2 %. At 3 %, two official music videos of a different cut were picked as matches. The pacing stays at 3 s, provisional.

**Live pass on this checkout's dev stack.** It ran as an admin, with `music` running without the stub except for AC-9.
- 15 of 22 acceptance criteria were observed: AC-1 to AC-9, AC-11, AC-12, AC-14, AC-18, AC-21 and AC-22.
- **AC-10:** the late-report race was not reproduced, because the Delete always won.
- **AC-13** and the non-admin half of **AC-20:** need a second user session.
- **AC-15:** needs a go-ahead to remove a test album as its last owner, and Redis stopped.
- **AC-16:** needs a user JWT.
- **AC-19:** needs a real YouTube `cookies.txt`.
- **AC-17:** waits for the next RC.
- Every pending criterion has a row in the spec's `tasks.md` § Blocked.
- **No-match albums.** Two of them, THE BLACK MAGES and "feel / Go dream", are genuine no-matches: there is no official upload, and MusicBrainz credits the composer.

**Found out of scope.**
- `npx --no tsc --noEmit`, as documented, is parsed by npm as `--no=tsc` and does not run the typecheck. `npx --no -- tsc --noEmit` does.
- Eight `web` files carry Biome reformatting unrelated to this feature. `services/web/CLAUDE.md` is one of them.

## 2026-11-28: `125-music-catalog` (implemented, live pass complete)

**Scope.**
- Touches `api` and `web`; nothing in `worker` or `infra`.
- One Prisma migration, `20261125175816_music_catalog`, adds eight tables: `music_artists`, `music_albums`, `music_tracks`, `music_genres`, the two genre link tables, `user_music_artists` and `user_music_albums`. There are now 63 migrations and the database is up to date.
- GraphQL contract: `schema.gql` gained 154 lines and removed none. They are exactly the spec's delta: `MediaCapabilities.musicEnabled`, two enums, ten types, five queries and five mutations. `docs/spec/graphql-contract.md` gained the `125` section.

**Measurements.**
- `api`: typecheck has 0 errors, and the full suite passes 126 suites and 2072 tests. Comments gate: PASS (1689 locators).
  - The gate-spacing, cache-before-enrich, stale-claim and Retry-After cases were each fault-injected and fail without their guard.
- `web`: typecheck has 0 errors, catalog parity is `OK (1020 keys)`, and the comments gate passes (263 locators). Biome on the touched files adds no new errors; the 3 errors in `AppSidebar.tsx` and 2 in `settings.ts` were already at HEAD.
- `worker`: not measured, because it was not touched.

**Live pass on this checkout's dev stack (2026-11-27 to 11-28).** It used an admin and a second local test user (`musicb`, on `b.localhost:3000`), and all 17 acceptance criteria were observed holding.
- The first pass found two defects in `api`, both fixed and re-observed:
  - **AC-14.** A claim left by a dead process blocked the resume for up to 10 minutes. `api` now releases `music:discography:*` claims at boot. A restart mid-fetch then resumed at once, and the 植松伸夫 discography ended with all 232 music release groups of 236, with no duplicate.
  - **AC-13.** One search during a large fetch returned `catalog_unavailable` after four 503s. The gate is now 1 100 ms, a 503 pauses the whole gate with exponential backoff, and every request is logged at debug level. In the re-run, 299 requests had a minimum gap of 1 100 ms, 90 MusicBrainz 503s were absorbed, and every concurrent search answered.
- Environment note: on this host, Node's `fetch` cannot reach musicbrainz.org from containers unless IPv4 is preferred. `api` was started with `NODE_OPTIONS=--dns-result-order=ipv4first --no-network-family-autoselection` through a throwaway compose override; the repository is unchanged.
- Minor findings, not fixed:
  - The album page's 500 px cover is requested at `w=3840`, because `MusicCover` passes no `sizes`.
  - The header search placeholder still reads "Search Movies & Series" with music on.
  - The `api` image does not receive `PERCEPTOR_VERSION`, so the User-Agent version is always `dev`.

## 2026-11-20 — `123-grouped-provenance-tags` (implementation measured; live pass pending)

`api`, `web`, `worker` and `infra`; one Prisma migration (`20261120120000_123_library_tag_migration`: `library_tag_migrations`, `library_tag_migration_items`). Constitution 1.8.0 (Article XII exception 3). GraphQL contract: `SubtitleEmbedTrack` gains `provider`, `syncScore`, `framerateRatio`; new `LibraryTagMigration*` types, two queries and two mutations. `spec.md` was amended 0.3.0 to 0.3.1 during implementation (`LibraryTagMigrationItemDetails` gained `grainApplied` and `deinterlaced`, which REQ-15 needed and the frozen SDL could not carry).

- `api` typecheck: 0 errors. Full suite (throwaway Redis): 115 suites, 1928 tests, all pass (measured before the amendment; `src/library-tags` re-run after it: 2 suites, 31 tests). Comments gate: PASS (1531 locators).
- `worker` typecheck: 0 errors. Suite: 71 files, 1003 tests, all pass (re-run by the orchestrator). Comments gate: PASS (560 locators).
- `web` typecheck: 0 errors. Catalog parity: `OK: en.json and es.json match exactly (899 keys)`. Comments gate: PASS (186 locators). `web` has no test runner, so the migration block is checked by typecheck only.
- `infra`: `bin/build prod worker` and `bin/build dev worker` succeed; the image carries `mkvpropedit`, `mkvextract` and `mkvmerge` and `PERCEPTOR_VERSION` reads `dev`. The `release.yml` build-arg was checked only as valid YAML.
- Migration: `prisma migrate diff` against a throwaway MariaDB 11 shows only the two `CREATE TABLE`s and their foreign keys for this change; the remaining `MODIFY ... JSON` lines are the pre-existing MariaDB JSON quirk on earlier migrations.
- Live findings, 2026-11-20, on the dev library (run 1 migrated 81 files): the first press enqueued nothing, because BullMQ rejects `:` in a job id (`library-tags:<id>` became `library-tags-<id>`; a spec now runs BullMQ's own validator). A migrated file carried `VERSION: dev` (the migration passed its own worker's version; REQ-15 says never). Reading a migrated file showed the encode parameters at tree depth 3, which MediaInfo does not display, and a `subdivx:` prefix on a track `SOURCE`. Spec 0.4.0 flattens the layout to two levels (global `SOURCE`/`VERSION`/`ENCODED_AT`; the rest on the video track), drops the prefix, and adds REQ-20 (convert the 0.3 layout) and AC-7d. `mkvmerge -J` track UIDs are 64-bit and were rounded when parsed as numbers; they are now strings end to end. After 0.4.0: `api` and `worker` typecheck 0 errors; `worker` 71 files, 1021 tests; comments gates pass in all three; the conversion was checked on a generated mkv with the real tools (second pass `unchanged`). Writing the video-track tag makes `mkvmerge` drop that track's own `ENCODER` tag; statistics tags are regenerated.
- Not measured: the live pass (AC-1 to AC-12, including AC-7b and AC-7c). It needs a dev stack with a real library, an encode, a Subdivx or OpenSubtitles embed and a media server, and the `ptor` stack on this host is a different install. The migration block and its confirmation modal were not opened in a browser.

## 2026-11-20 — `122-audio-language-detection` (implementation measured; live pass pending a release)

`worker` and `web`, plus the worker `Dockerfile`; no Prisma migration; `api` untouched. GraphQL contract: no schema change; `docs/spec/graphql-contract.md` § "UI internationalization" gained `error.encode.original_audio_undetermined` (`{iso3}`).

- `worker` typecheck: 0 errors. Suite: 68 files, 946 tests, all pass (throwaway container, uid 1000). The only new tests are `audio-language-score.spec.ts` (21), `audio-language.spec.ts` (15), `iso639.spec.ts` (3), a driver test in `encode.ffmpeg.spec.ts` and two in `buildCommand.spec.ts` (a re-labelled track yields `language=eng`; the same untagged track throws `no_original_audio`). Comments gate: PASS (2168 locators tree-wide).
- `web` catalog parity: `OK: en.json and es.json match exactly (874 keys)`. No `web` typecheck run (messages only).
- Image: `perceptor-worker:local-prod` 1122716346 to 1125414397 bytes (+2.6 MiB) with `whisper-vad-speech-segments` and the Silero model, pinned by revision and SHA-256.
- Calibration (`122/worker/calibration.md`): `VOTE_THRESHOLD = 0.8`, `MIN_VOTES = 2`, unchanged. Job 653's main track votes en 0.978 / 0.995 / 0.763; silence answers en 0.37, music 0.26 to 0.36. Attempt 1 about 30 s per candidate, attempt 2 about 3.5 min on a 6329 s film (202 MB temporary WAV).
- Driver-level pass on fixtures in a throwaway container of the built image, with a throwaway Redis: AC-3, AC-4, AC-5, AC-7 and AC-9 observed holding and AC-2's reuse behaviour (`(reused)`, TTL about 30 days); AC-6 and AC-8 observed on fixtures only.
- Not measured: the live pass on `ptor` (AC-1 on job 653, AC-2 on the real job, AC-4's Spanish line in `/downloads`, AC-6 on a real library file, AC-8's move-as-is), which needs a release carrying this change. The `ptor` stack was down on this host and is a published-image install, not this checkout.

## 2026-11-17 — `121-subtitle-providers` (implementation measured; live pass pending)

`api` and `web`; two Prisma migrations (`20261117180921_subtitle_providers` and `20261117200000_subtitle_provider_languages_key`, which renames the stored `subtitle_provider_routes` Setting key to `subtitle_provider_languages`; 61 migrations, database up to date); GraphQL contract: `schema.gql` gained exactly the spec's delta (`SubtitleProviderKind`, three types, two inputs, `subtitleProviders` and three mutations, `SubtitleSearchLanguage.provider`, the new `subtitleSearchAvailable` description) and `docs/spec/graphql-contract.md` the `121` section. No `worker` or `infra` change.

- `api` typecheck: 0 errors. Suite: 111 suites, 1877 tests, all pass. Comments gate: PASS (1467 locators).
- `web` typecheck: 0 errors. Catalog parity: 873 keys. Comments gate: PASS (180 locators). Biome clean on the touched files.
- `bin/audit api`: FAIL on five advisories that were already open (`@nestjs/apollo`, `@nestjs/graphql`, `fdir`, `picomatch`, `tinyglobby`); their locked versions are unchanged from HEAD and neither new dependency (`fflate`, `node-unrar-js`) is involved.
- Not measured: the live pass (AC-1…AC-17) needs a real OpenSubtitles account, a SubX API key and an admin login in the browser; the Subtitles tab and the provider label in the status were checked by typecheck only.

## 2026-11-17 — `114-subtitle-search-current-file` (docs close-out)

`api` and `web`; no Prisma migration; GraphQL contract: `docs/spec/graphql-contract.md` gained the `114` section and a "Superseded by 114" note on `103`'s enum line; `schema.gql` already carried `SubtitleSearchLanguageOutcome.RESOLVED` and `MISSING` in place of `EMBEDDED` (regenerated before `119` added `REPLACED`). The code shipped in `d440efc`; this entry closes T003, T005, T006 and T008.

- `api` typecheck: 0 errors. Suite: 102 suites, 1742 tests, all pass (throwaway container, uid 1000, throwaway Redis). Comments gate: PASS (1404 locators).
- `web` typecheck: 0 errors; `check-messages`: `OK: en.json and es.json match exactly (827 keys)`; comments gate: PASS (165 locators); no `"EMBEDDED"` left in `src` or `messages`.
- Live pass (T007): not run. AC-3, AC-5, AC-6, AC-8 and AC-10 ticked from `derive-languages.spec.ts`; AC-1, AC-2, AC-4, AC-7 and AC-9 wait for a manual pass on film 73 with this build.

## 2026-11-17 — `119-subtitle-search-replace`

`api`, `web` and `worker`; one Prisma migration (`20261115130000_subtitle_search_replace`: `subtitle_searches.replaceLanguages` and `subtitle_embeds.replaceLanguages`, both nullable JSON; `prisma migrate status` reports the schema up to date); GraphQL contract: `docs/spec/graphql-contract.md` gained the `119` section, and `schema.gql` carries `replaceLanguages: [String!]` on `searchMovieSubtitles` and `searchEpisodeSubtitles`, `SubtitleSearchLanguageOutcome.REPLACED` and `SubtitleEmbedDetails.replaceLanguagesIso3` (compared by those four items; the diff also holds other specs' uncommitted changes).

- `api` typecheck: 0 errors. Suite: 102 suites, 1742 tests, all pass. Comments gate: PASS (1404 locators).
- `worker` typecheck: 0 errors. Suite: 65 files, 901 tests, all pass. Comments gate: PASS (479 locators).
- `web` typecheck: 0 errors; `check-messages`: `OK: en.json and es.json match exactly (827 keys)`; comments gate: PASS (165 locators). `biome check` on the touched files reports only the pre-existing warnings; `npm run lint` repo-wide still fails (143 errors in files this feature did not touch).
- Live pass (T008): not run. It costs OpenSubtitles downloads and rewrites a real file, and no title was chosen. All 12 acceptance criteria stay unticked, with unit coverage underneath for AC-3 to AC-12.

## 2026-11-15 — `118-subtitle-variant-detection`

`api`, `web` and `worker`; one Prisma migration (`20261115120000_subtitle_variant_check`: `subtitle_searches.wantedVariants` JSON and `subtitle_search_attempts.variantTag` VARCHAR(10), both nullable; applied by `api`'s boot, `prisma migrate status` reports the schema up to date); GraphQL contract: `docs/spec/graphql-contract.md` gained the `118` section, and `schema.gql` carries `UserPreferences.audioVariantDetection`'s new description, `EncodeJobDetails.subtitleVariantDetection`, `SubtitleSyncDetails.variantDetectionIso3` and `subtitleSyncCompleted(variantTag)` (its diff also holds other specs' uncommitted changes, so it was compared by those four items, not line for line).

- `api` typecheck: 0 errors. Suite: 102 suites, 1726 tests, all pass. Comments gate: PASS (1393 locators).
- `worker` typecheck: 0 errors. Suite: 64 files, 882 tests, all pass. Comments gate: PASS (471 locators). REQ-4b's markers also reach `110`'s audio scoring; `audio-variant-score.spec.ts` kept every expectation (only its imports changed).
- `web` typecheck: 0 errors (run in a throwaway `node:22` container, since the running `web` image is the production one); `check-messages`: `OK: en.json and es.json match exactly (822 keys)`; comments gate: PASS (160 locators).
- Corpus: 13 OpenSubtitles files scored (Spain 14.5 to 15.8 per 1000 words, Latin -2.0 to 1.2, one ambiguous Latin file at 5.6). Thresholds 10 and 3, minimum 1000 words, encode margin 10 (extrapolated). The Spain side is two translations of one film.
- Live passes (details in `plan.md`): the encode driver on files built from the corpus (AC-1 to AC-5, AC-4b, AC-11) and a real search on Reacher S02E05 (AC-13: a Spain candidate rejected with `wrong_variant`, a Latin one embedded as `Latino`). Ticked: AC-1 to AC-5, AC-4b, AC-4c, AC-4d, AC-11, AC-13, AC-18. Unticked: AC-6, AC-7, AC-8, AC-9, AC-10, AC-12, AC-14 to AC-17 (see the spec's verification status).

## 2026-11-10 — `117-library-list-paging-views`

`api` and `web`; one Prisma migration (`20261110120000_show_file_track_languages`, two nullable `JSON` columns on `shows`, written by hand because no dev database was available, so `migrate status` was not run); GraphQL contract additions only (`LibraryPossession`, `MoviePage`, `ShowPage`, `moviePage`, `showPage`, `Show.fileAudioLanguages`/`fileSubtitleLanguages`). Measured in throwaway `node:24.18.0-alpine` containers as uid 1000, since the host's running stack is a different install.

- `api` typecheck: 0 errors. Suite: 101 suites, 1691 tests: 99 suites / 1671 tests pass; `auth/session.service.spec.ts` and `uploads/upload-tickets.service.spec.ts` fail (20 tests) on a missing Redis, the same two as in the `116` entry, files untouched by this feature. New suites: `media/library-page.spec.ts` (6), `show-track-languages/intersect.spec.ts` (8), `show-track-languages.service.spec.ts` (4), plus new cases in the movies, shows, library-probe and media-server-reconcile suites. Fault injections that failed as they should: `ADDED` as `MISSING`-only, `id` dropped from the order, season 0 / unread-episode filters, `DbNull` replaced by `null`, each of the two `recompute` calls removed, the ownership clause removed from `findPage`.
- `api` comments gate: PASS (1370 locators). `npm run lint` is 3332 errors repo-wide before this feature, mostly `prettier/prettier`; the one non-prettier error in a new file was fixed.
- `web` typecheck: 0 errors; `check-messages`: `OK: en.json and es.json match exactly (821 keys)`; comments gate: PASS (160 locators). `web` has no tests.
- GraphQL contract: `docs/spec/graphql-contract.md` gained the `117` section. `services/api/src/schema.gql` was **not** regenerated (nothing could boot the api); an offline Nest schema build, compared after `lexicographicSortSchema`, differs from the committed file only by the 117 additions and by a pre-existing stale enum (`SubtitleSearchLanguageOutcome`). Regenerate it with one real boot.
- Manual pass: not run. 15 of 16 acceptance criteria are `[~]`; AC-15 is `[x]`.

## 2026-11-07 — `116-season-scan-write-conflict`

`api` only; no Prisma migration, no GraphQL contract change (`schema.gql` untouched).

- `api` typecheck: 0 errors. Suite: 98 suites, 1665 tests: 96 suites / 1645 tests pass; `auth/session.service.spec.ts` and `uploads/upload-tickets.service.spec.ts` fail (20 tests) because they need a real Redis this host lacks, the same two as in the `113` entry, files untouched by this feature. The five touched suites (`seasons`, `downloads`, `media-sources`, `prisma/write-conflict`) pass.
- Test-first (AC-1): before any production change, 4 new cases failed and `write-conflict.spec.ts` failed to load; the two "no retry" cases passed already, as they should.
- Fault injection (AC-2/5/6): each reverted rule turned its test red: recompute after the enqueue (a), trailing recompute for `SCAN` (b), per-attempt state shared across attempts (c), `SCAN_MAX_ATTEMPTS = 1` (c, d), classifier widened to any `P2039` (`write-conflict.spec.ts`).
- `bin/comments api`: PASS (1350 locators resolved). Two test headers lost their prose to satisfy the gate, which allows prose only above a `describe(`.
- Measured from a throwaway `node:26.10.0-alpine` container as uid 1000 with `NODE_OPTIONS=--experimental-vm-modules` (the `24.18.0` image in `tasks.md` cannot load the ESM suite), not through `bin/`; `bin/comments` ran through its wrapper.
- Not observed: AC-3 and AC-7 (a real season upload on a stack running this checkout) and AC-4 (Play on production source 422): this host runs the production install.

## 2026-10-31 — `115-sd-mpeg2-encode`

`worker` only; no Prisma migration, no GraphQL contract change (`schema.gql` untouched).

- `worker` typecheck: 0 errors. Suite: 61 files, 801 tests passed (was 772 after 113): new `params.spec.ts` cases for MPEG-2 recognition, deinterlace parity, SD BT.601 colour, anamorphic `-aspect` and the Opus copy; new corpus case `ffmpeg/6.json` (a real PAL DVD rip). `bin/comments worker`: PASS (429 locators).
- Two older corpus cases were touched with the user's decision, each recorded under Blocked in `tasks.md`: `4.json` and `5.json` carry all-Opus probes, so their frozen audio lines moved from `libopus` to the Opus copy (selection and variant expectations unchanged); `1.json` was left byte-identical by making a SAR within 1 % of square (its `1385:1384`) count as square, which amended REQ-6.
- Measured from a throwaway `node:24.18.0-alpine` container as uid 1000, not through `bin/`.
- Not observed: AC-10 and AC-11 (live pass: the DVD rip through the real pipeline, and the hand-built Opus MKV) — they need the checkout's stack, and this host runs the production install.
- Follow-up, not done: `094`'s grain probe does not deinterlace, so an interlaced source under `AUTO` grain may measure combing as grain.

## 2026-10-30 — `113-embed-auto-offset`

`api`, `worker`, `web`; one Prisma migration (`20261030120000_subtitle_embed_syncing`, hand-written `ALTER ... MODIFY COLUMN status ENUM(...)`, **not applied**: this host has no database for the checkout, so `prisma migrate status` was not run). GraphQL contract: `services/api/src/schema.gql` +69/-37, the deletions being the generator moving the `SubtitleSearch*` blocks, no content change; the added lines match the spec's SDL (`SYNCING`, `autoOffset: Boolean! = false`, `SubtitleEmbedSyncDetails`, one query, two mutations); `docs/spec/graphql-contract.md` gained the `113` section.

- `api` typecheck: 0 errors. Suite: 97 suites, 1645 tests: 95 suites / 1625 tests pass; `auth/session.service.spec.ts` and `uploads/upload-tickets.service.spec.ts` fail (20 tests) because they need a real Redis this host lacks, same on the untouched code path. New: `subtitle-embed-sync.service.spec.ts`, `sidecar-text.spec.ts`, `active-embed.guard.spec.ts`, plus cases in `subtitle-embed.service.spec.ts`, `process-jobs.service.spec.ts`, the resolver spec and `attach-source.service.spec.ts` (stale `QUEUED`/`RUNNING` expectation fixed after T002 added `SYNCING`). `bin/comments api`: PASS (1335 locators). ESLint on the touched files leaves two prettier errors in `subtitle-embed.service.ts` (spec 108 lines) and one unsafe-member error in `subtitle-search.driver.spec.ts:761`, both pre-existing and left alone.
- `worker` typecheck: 0 errors. Suite: 61 files, 772 tests passed (new `subtitle-embed-sync.job.spec.ts` 5 tests; `subtitle-sync.job.spec.ts` unmodified and green after the `measureSync` extraction). `bin/comments worker`: PASS (430). The worker has no lint script.
- `web` typecheck: 0 errors. `check-messages`: 808 keys in parity. Biome on the touched files: clean. `bin/comments web`: PASS (152). `web` has no test runner.
- Measured from throwaway `node:24.18.0-alpine` containers as uid 1000, not through `bin/`.
- Not observed: all nine acceptance criteria. The manual pass (Jellyfin, `ffsubsync`, a real sidecar, the dialog in a browser, a worker restart while `SYNCING`) needs a dev stack of this checkout.

## 2026-10-30 — `112-in-app-indexer-setup`

`api`, `web`; no Prisma migration. GraphQL contract: `services/api/src/schema.gql` +38 lines, 0 removed (enum, two types, two queries, two mutations — matches the spec's SDL); `docs/spec/graphql-contract.md` gained the `112` section.

- `api` typecheck: 0 errors. Full suite: 94 suites, 1602 tests passed (new `indexer-catalog.spec.ts` 20 tests; `indexer.service.spec.ts` 21; `clients/indexer` 30 across two suites). Fault injection: nine service rules broken one at a time, each failed only its own test(s). `bin/comments api`: PASS (1299 locators).
- `web` typecheck: 0 errors. `check-messages`: 799 keys in parity. `bin/comments web`: PASS (150 locators). `bin/npm web run lint` fails repo-wide on existing errors (146 before, 145 after); Biome on the touched files is clean.
- Prowlarr measured on the dev stack (T001): create without `forceSave` tests the site and answers `400` with an array of failures, saving nothing; `DELETE` of an unknown id answers `200 {}`, so `remove` checks the list first; the first app profile is `id` 1.
- Observed in a browser (admin session): the three configured indexers as chips in Settings → Torrent manager; the modal on `/first-step` listing the catalog alphabetically with language/category chips and the FlareSolverr note; search narrowing to one entry shown as "Added"; the notice reading "3 indexers are configured".
- Not observed: a live add and remove, the FlareSolverr tag on a real add, the `test_failed`/`not_found`/unavailable paths, and the 375 px layout.

## 2026-10-29 — `111-encode-verdict-persistence`

`worker` only; no Prisma migration, no GraphQL contract change (`services/api` and `services/web` untouched).

- `worker` typecheck: 0 errors. Full suite: 60 files, 757 tests passed (new `verdict-store.spec.ts` 10 tests; grain-mode 24, dub-trim 39, stream-end-trim 35, subtitle-prune 12, assemble-playlist 16, encode.job 41). `bin/comments worker`: PASS (422 locators).
- Not observed: AC-1…AC-7 and AC-9 (a live encode with Stop/Play, a worker restart, a host reboot and a Blu-ray source). AC-8 holds through the tests.
- Found along the way: the worker's installed `ioredis` was 5.11.1 although both `package.json` files say ^6; the store's client options exist in both.

## 2026-10-28 — `109-tmdb-list-import` 0.3.0 (per-title "download automatically")

`api`, `web`; one Prisma migration (`20261028043654_title_auto_acquire`: `UserMovie.autoAcquire`, `UserShow.autoAcquire`, both `NOT NULL`; created `DEFAULT true`, then switched to `DEFAULT false` by `20261028044526_title_auto_acquire_default_off` and every existing row reset to `false` by `20261028044540_title_auto_acquire_reset_existing`, after the maintainer asked for off by default), applied on the dev stack (`prisma migrate status`: up to date) and `api` restarted afterwards. GraphQL contract: `Movie.autoAcquire`, `Show.autoAcquire`, `setMovieAutoAcquire`, `setShowAutoAcquire`, matching the amended SDL.

- `api` typecheck: 0 errors. Full suite: 93 suites, 1546 tests passed (the three touched suites, 46 tests, include the `MAX_MOVIES_PER_RUN` + 1 opted-out cap cases for films and episodes and the opted-out-owner cases in `ranking-context`). `bin/comments api`: PASS (1274 locators).
- `web` typecheck: 0 errors (the seven `Calendar.tsx` errors recorded earlier no longer appear). `check-messages`: 766 keys in parity. `bin/comments web`: PASS (138 locators). Biome clean on the new file; 4 pre-existing `noNonNullAssertion` warnings in `actions/shows.ts`.
- Not observed: the switch rendered in a browser on a `MISSING` and a `COMPLETED` title, and a live sweep run with the switch off (AC-18 … AC-22 stay open; the sweep behaviour is proven by unit tests only).

## 2026-10-28 — `109-tmdb-list-import` 0.2.0 (lists pages)

`api`, `web`; one Prisma migration (`20261028033541_tmdb_list_item_count`: `UserTmdbList.itemCount`), applied on the dev stack (`prisma migrate status`: 51 migrations, up to date). GraphQL contract: `TmdbList.itemCount`, `TmdbList.movies`/`shows` and `Query.tmdbList(id)`, matching the amended SDL. The lists UI moved out of `/preferences` into "Mis listas" (`/lists`, `/lists/<id>`).

- `api` typecheck: 0 errors. Tests: `tmdb-lists` 2 suites, 20 passed; `client.spec` 4 suites, 57 passed. `bin/comments api`: PASS (1257 locators). Full suite and lint not run.
- `web` typecheck: only the 7 known `Calendar.tsx` errors. Biome clean on every new or changed file except 3 pre-existing errors in `AppSidebar.tsx`. `check-messages`: 762 keys in parity. `bin/comments web`: PASS (133 locators).
- Live pass as a throwaway non-admin user, since removed: AC-14, AC-16, AC-17 observed; AC-15 observed for films (11 posters, 10 after a removal) but not for a series or a short.
- Process note: after `prisma migrate dev`, the running `api` still held the old Prisma client (`Unknown argument itemCount`, one `FAILED` run) until `docker compose restart api`.

## 2026-10-27 — `109-tmdb-list-import`

`api`, `web`; one Prisma migration (`20261027140000_tmdb_list_import`: `user_tmdb_lists`, `user_tmdb_list_items`), written offline with `prisma migrate diff` and `prisma validate`, then **applied** by `api`'s own boot on the dev stack (`prisma migrate status`: schema up to date, both tables present, both `schedule_import_lists_*` settings seeded). GraphQL contract: `schema.gql` carries the five spec pieces (`TmdbList`, `tmdbLists`, `addTmdbList`, `removeTmdbList`, `MediaCapabilities.listImportEnabled`), generated offline with `GraphQLSchemaFactory` and copied in by hand, not by a real boot. Also fixes the `register()` create race for films and series (NFR-4).

- Measured in the throwaway node container as uid 1000 (the stack on this host is a different install).
- `api` typecheck: 0 errors. Tests: 91 of 93 suites pass, **1516 passed, 20 failed**; the two failing suites (`auth/session.service.spec`, `uploads/upload-tickets.service.spec`) use a real Redis and are in files this feature does not touch. The feature's own suites (movies, shows, tmdb client, tmdb-lists, media-capabilities, scheduler): 16 suites, **265 passed**. Comments gate: PASS (1252 locators).
- `api` lint (`npm run lint`): **not verified**. It reports 3180 problems tree-wide in the container, so it cannot be attributed to this change; `tmdb-lists.service.spec.ts` has unsafe-`any` mock typing like its neighbours.
- `web` typecheck: 7 errors, all the pre-existing `@fullcalendar` ones in `Calendar.tsx`. `check-messages`: 754 keys match. Comments gate: PASS (125 locators). Biome on the eight files this change touched: no errors (2 warnings); tree-wide `biome check` reports 1549 errors in the container, not attributed.
- Not measured: the manual pass (AC-1 to AC-5, AC-7 to AC-13), the live `runScheduledTask(id: "import_lists")`, `prisma migrate status`, and the `/preferences` section in a browser at 375 px. Only AC-6b is ticked (the forced-`P2002` cases in the movies and shows specs).

- Live pass (2026-10-28, dev stack of this checkout, two throwaway users since removed): `runScheduledTask("import_lists")` → `SUCCESS` with 11 titles from a public 11-film list, then 0 on every rerun (AC-3); a film removed by the user was not re-added (AC-4); a second user attaching the same list owned all 11 with no duplicate `tmdbId` (AC-6); the `/preferences` section rendered and showed its inline error with no horizontal scroll at 375 px. It surfaced one defect, fixed: the last-import time threw a hydration error because server and browser formatted it in different time zones (`mounted` guard, as `SchedulingPanel`). Not covered: a list with a series, a real private list, the disabled-task notice on screen.

## 2026-10-27 — `108-library-track-languages`

`api`, `worker`, `web`; one Prisma migration (`20261027130000_108_library_track_languages`: `fileAudioLanguages`, `fileSubtitleLanguages`, `tracksReadAt` on `movies` and `episodes`), applied; `prisma migrate status` up to date (49 migrations). GraphQL contract: `schema.gql` carries exactly the spec delta (four `file*Languages` fields, `LibraryProbeTarget`, `LibraryProbeDetails`, `libraryProbeDetails`, `libraryProbeCompleted`).

- `api` typecheck: 0 errors. Tests (`bin/npm api test`): 90 suites, **1508 passed** (1475 after `107`). Comments gate: PASS (1230 locators).
- `worker` typecheck: 0 errors. Tests: 56 files, **680 passed** (657). Comments gate: PASS (392 locators).
- `web` typecheck: 7 errors, all pre-existing in `Calendar.tsx`. `check-messages`: 730 keys match. Comments gate: PASS (118 locators). No web test runner.
- `107`'s `subtitle-search-request` spec is byte-identical after the `LibraryLocationService` extraction (the service keeps `mediaServer`/`mediaRoots` and takes the locator as an optional seventh constructor argument).
- Not measured: the manual pass (AC-1 to AC-12) needs the other Perceptor install on this host stopped (`bin/stop -y`) and, for AC-3, a Plex server. AC-13 (no write to the library) is covered by the worker spec's before/after directory listing.

## 2026-10-27 — `107-opensubtitles-direct`

**Addendum — amendment 0.4.0 (provenance tags, T023–T025).** One more migration
(`20261027120000_107_subtitle_provenance`: `providerFileName VARCHAR(500) NULL`), applied; `prisma migrate status` up to date (48 migrations).

- `api`: typecheck 0 errors; 87 suites, **1477 passed**; comments PASS (1195 locators). `schema.gql` gains only `SubtitleEmbedTrack.provenance: String!`.
- `worker`: typecheck 0 errors; 54 files, **663 passed**; comments PASS (386 locators).
- `mkvmerge --tags 0:<xml>` with empty `Targets` verified in the worker image's tooling: `mkvmerge -J` shows `tag_perceptor_source` / `tag_perceptor_offset` on the new subtitle track only, none on video or audio (AC-18 mechanism; the full manual pass is still open).


`api`, `worker`, `web`, `infra`; one Prisma migration (`20261027021722_107_opensubtitles_direct`: four `ADD COLUMN`s on `subtitle_searches`, two `UPDATE`s retiring searches still waiting on Jellyfin, then `DROP COLUMN itemId, checkCount`; `migrate status`: "Database schema is up to date!"). Contract delta: `SubtitleProbeDetails`, `subtitleProbeDetails`, `subtitleProbeStarted`/`Completed`/`Failed`, the new `subtitleSearchAvailable` description, and a `subtitle-probe` queue; `schema.gql` diff is exactly that (42 insertions, 1 deletion), edited by hand because the `api` container could not boot (cross-checked against `GraphQLSchemaFactory` output). Jellyfin's `searchRemoteSubtitles`/`fetchRemoteSubtitle` removed.

- `api` typecheck: 0 errors. Tests (throwaway container on the compose network): 87 suites, **1475 passed** (1414 after `106`). `bin/comments api`: PASS (1188 locators). Full-service ESLint is not a usable gate (3061 problems, almost all on untouched files); not run as a gate.
- `worker` typecheck: 0 errors. Tests: 53 files, **657 passed**. Comments gate: PASS (380 locators).
- `web` typecheck: 7 errors, all in `src/components/calendar/Calendar.tsx` (`@fullcalendar/react` not installed in this checkout; present before 107). `check-messages`: OK (727 keys). Comments gate: PASS (116 locators). No test script.
- `infra`: `bin/build prod api` with the key in `.env` produces `/app/secrets/opensubtitles_api_key` with mode `444`; the key value appears in neither `docker history --no-trunc` nor `docker inspect` (0 matches each). Without the key the build exits 0 and the file is absent. `release.yml` passes `actionlint` 1.7.7. `docker-compose.yaml` untouched.
- Not measured: the live stack (another Perceptor install holds ports 4000/9696 on this host), so the manual pass and AC-16 (needs the first RC) are open.

## 2026-10-26 — `106-manual-subtitle-search`

`api`, `web`; one Prisma migration (`20261026130000_106_subtitle_search_library_path`, one nullable `ADD COLUMN`; `migrate status`: "Database schema is up to date!"). `worker` untouched. Contract delta: `searchMovieSubtitles(movieId)` and `searchEpisodeSubtitles(episodeId)` added to `Mutation`, plus two error keys (`error.subtitleSearch.in_progress`, `no_languages`); `schema.gql` also reordered some existing blocks on regeneration (Nest module ordering, no content change). Constitution Article XII amended to v1.7.0 first.

- `api` typecheck: 0 errors. Tests (throwaway container on the compose network, so Redis is reachable): 82 suites, **1414 passed**. `bin/comments api` gate: PASS (1143 locators).
- `web` typecheck: 7 errors, all in `Calendar.tsx` (`@fullcalendar/react`), predating this feature. `check-messages`: "en.json and es.json match exactly (715 keys)". `bin/comments web` gate: PASS (116 locators).
- Article XII Check: `grep -rn "embedStaged\|requestFor" services/api/src --include=*.ts`, specs excluded, lists only `process-jobs/`, the driver, the request service, the resolver and the `embedStaged` definition.
- Not done: the UI and the live pass were not exercised (no dev stack; the Jellyfin OpenSubtitles plugin and quota are needed): AC-1 to AC-8b stay with the maintainer, see `tasks.md` T010.

## 2026-10-26 — `103-subtitle-search` (amendment 0.5.0 implemented; feature not closed)

`api`, `web`; one Prisma migration (`20261026120000_drop_per_title_subtitle_search`, two `DROP COLUMN`, no backfill; `migrate status`: "Database schema is up to date!"). `worker` untouched. Contract delta: `Movie.subtitleSearch`, `Show.subtitleSearch`, `setMovieSubtitleSearch` and `setShowSubtitleSearch` removed (`schema.gql`: 14 lines deleted, nothing else). The user preference is now the only switch.

- `api` typecheck: 0 errors. Tests (`bin/npm api test`): 82 suites, **1396 passed**. `bin/comments api`: PASS.
- `web` typecheck: 7 errors, all in `Calendar.tsx` (`@fullcalendar/react`), predating this feature. `check-messages`: "en.json and es.json match exactly (706 keys)". `bin/comments web`: PASS (111 locators). No per-title `subtitleSearch` reference remains in `services/web/src` (`grep`).
- Not done: the UI was not exercised (the dev stack could not start, another install holds ports 80/3000/4000); the manual pass for AC-1, AC-1b, AC-2 and AC-8 is T035.
- Behaviour change to expect: a user with the preference on now gets a search on every later delivery, which spends provider quota.

## 2026-10-25 — `104-torrent-api-key-auth`

`infra`, `api`, `web`; no Prisma migration (a seed entry deleted), `worker` untouched. Contract delta: one new error key (`error.download.torrent_client_unauthorized`), no type or operation change; `git diff src/schema.gql` is empty.

- `api` typecheck: 0 errors. Tests (`npm test` in a throwaway container with a throwaway Redis, since no dev stack was up): 82 suites, **1401 passed**. Run without Redis, `auth/session.service` and `uploads/upload-tickets.service` fail with `MaxRetriesPerRequestError`; with it they pass. Six assertions in the `episodes`/`seasons`/`movies` specs expected the raw `TorrentClientError` and were updated to the keyed error `104` now raises. `bin/comments api` gate: PASS (1136 locators).
- `web` typecheck: 7 errors, all in `Calendar.tsx` (`@fullcalendar/react`), predating this feature. `scripts/check-messages.mjs`: "en.json and es.json match exactly (709 keys)". `worker`: unchanged, not re-run.
- Live pass on the dev stack (`bin/dev -d` after rebuilding `torrent`, `indexer`, `api`): `torrent.<DOMAIN>/api/v2/app/version` and `localhost:8080/...` both `403`, `200` with the bearer, `AuthSubnetWhitelistEnabled=false` in the conf, `api`'s environment key accepted by `torrent` (`200`; none or another key `403`), zero occurrences of the key in `torrent`/`api`/`indexer` logs. AC-10 under compose: with `INDEXER_API_KEY=` the `indexer` restarts (exit 1), its log names the variable, `config.xml`'s `<ApiKey>` hash is unchanged, and recreating with the real `.env` brings `/ping` back to `200`. AC-7 verified in throwaway containers (empty key and a hex key both exit non-zero, naming `TORRENT_API_KEY`, key absent from the log). AC-1 to AC-6, AC-8 and AC-9 stay open: see `docs/spec/pending-acs.md`.

## 2026-10-25 — `103-subtitle-search` (amendment 0.4.0 implemented; feature not closed)

`api`, `worker`, `web`, `infra`; one Prisma migration (`20261024192157_add_subtitle_search`, `migrate status`: "Database schema is up to date!"). Contract delta: `subtitleSyncCompleted` gained `mediaDurationMs: Int!` and `lastChapterStartMs: Int` in 0.4.0; the `schema.gql` diff is exactly those two arguments.

- `api` typecheck (`bin/cli api npx tsc --noEmit`): 0 errors. Tests (`bin/npm api test`): 81 suites, **1382 passed**. `bin/comments api`: PASS (1127 locators).
- `worker` typecheck: 0 errors. Tests (`bin/npm worker test`): 49 files, **635 passed**. `bin/comments worker`: PASS (370 locators).
- `web` typecheck: 7 errors, all in `Calendar.tsx` (`@fullcalendar/react`), predating this feature. `bin/cli web node scripts/check-messages.mjs`: "en.json and es.json match exactly (708 keys)". `bin/comments web`: PASS (115 locators). No web test runner exists.
- Thresholds, measured 2026-10-25 on the dev stack with real Jellyfin/OpenSubtitles candidates (user verdicts in brackets):

| Candidate | Reference | Score | Offset (s) | Ratio | Note |
| :-- | :-- | --: | --: | --: | :-- |
| Split #1 / #2 / #3 | subtitle | 630 129 / 633 427 / 629 973 | 0 / -1 / 0 | 1.000 | |
| Up in the Air #1 / #2 / #3 | subtitle | 373 920 / 364 547 / 382 513 | -6.28 / -1.15 / -7.21 | 1.000 | |
| Lost World #1 | subtitle | 604 068 | -4.16 | 1.000 | 94 % of duration [good] |
| Lost World #2 / #3 | subtitle | 307 289 / 320 324 | -0.08 / -3.38 | 1.000 | 2-CD halves, 48 % / 50 % |
| Resident Evil #1 / #2 | audio | -274 713 / -249 509 | 586.89 / -558.20 | 1.043 / 1.042 | PAL |
| Resident Evil #3 | audio | 247 976 | -0.13 | 1.000 | [good] |
| Shutter Island es #1 / #2 / #3 | audio | 191 485 / 217 484 / 197 537 | 55.51 / 1.03 / 0.58 | 1.043 / 1.000 / 1.001 | #2 [good] |
| Shutter Island en #1 / #2 | audio | 179 955 / 202 612 | — | 1.043 / 1.000 | #2 [good] |
| Guyver good / bad | subtitle | 438 001 / 28 446 | — | — | earlier pass |
| Guyver good / bad | audio | 211 884 / -1 051 | — | — | earlier pass |

  Set: `SUBTITLE_REFERENCE_MIN_SCORE` = 100 000, `AUDIO_REFERENCE_MIN_SCORE` = 50 000. Last-chapter starts at 94–96 % of the duration on all five films; good candidates cover at least 99 % of that start, the 2-CD halves 51–53 %. The audio reference took about 2 min per run, the subtitle reference 6–15 s. The coverage shares (85 % / 60 %) and the 80 % chapter gate are provisional.
- Not measured: the live pass (T027), the arm64 proof of `ffsubsync` (T013, waits for an RC tag run), the browser checks (T020–T022), and four English downloads (Resident Evil en #1–#3, Shutter Island en #3) that failed when the provider's daily download quota ran out (Jellyfin's log: `OpenSubtitles download limit reached`; the API answers a bare 500).
- Process note: `bin/npm api run lint` auto-fixes and rewrote about 170 unrelated `api` files during T030; they were restored with `git checkout -- services/api`. Do not run it as a check.

## 2026-10-24 — `102-subtitle-content-pruning`

`worker` only; no Prisma migration, GraphQL Contract Delta **None** (`schema.gql` untouched by this feature).

- `worker` typecheck (`bin/cli worker npx --no tsc --noEmit`, dev stack running): 0 errors.
- `worker` tests (`bin/npm worker test`): 46 files, **607 passed** (44 files / 551 before this feature: `subtitle-content.spec.ts` 41, `subtitle-prune.spec.ts` 8, the C0 and `contentDrops` cases in `params.spec.ts`, the Running Man corpus case `ffmpeg/3.json`).
- Comments gate (`bin/comments worker`): PASS (355 locators resolved, spanish=0, malformed=0).
- Fixtures: `grep -rc "Berk" services/worker/fixtures/subtitle-content/*/` prints only `0`s; every `manifest.json` verdict is asserted through `pruneLanguage`.
- Library scan, read-only (`resolveSubtitlePruning` over every `.mkv` under `/mnt/perceptor/Movies` and `Shows`, 968 files, spoken languages unrestricted): 178 files have more than one text track in a language; the rules would drop at least one track in 38 (6 films, 32 episodes: 39 `sdh`, 2 `same`, 2 `contained`) and leave 140 alone (regional Spanish variants, files already reduced by the tag rules).
- Not measured: T011 (the live pass on a stack running the new worker image: AC-1, AC-2, AC-3, AC-9, AC-10, AC-11).

## 2026-10-23 — `101-jellyfin-subtitle-embed`

All three services plus a constitution amendment (Article XII, v1.5.0, T001). One Prisma migration
(`20261024021356_add_subtitle_embed`, applied to this checkout's `perceptor-db-1`; `migrate status`:
43 migrations, up to date) and a GraphQL contract delta.

- `api` typecheck (`tsc --noEmit`, throwaway `node:24.18.0-alpine` container as uid 1000, no dev stack): 0 errors.
- `api` tests: 72 suites, **1250 passed**, run with a temporary `redis:7-alpine` on a scratch network (without Redis `session.service` and `upload-tickets.service` time out in their hooks, as before this feature).
- `worker` typecheck: 0 errors. `worker` tests: 44 files, **551 passed** (540 before T017/T018; the subtitle-embed job spec is 11 of them).
- `web` typecheck: 7 errors, all in `src/components/calendar/Calendar.tsx` (fullcalendar types, a file this feature does not touch; none in 101's files). `check-messages.mjs`: parity OK, 674 keys. Biome was run per touched file only (the container's `node_modules` carries biome 2.2.0, not the pinned version); the full-tree run was not trusted.
- Comments gate (`node tools/comments/check.mjs`): api PASS (994 locators), worker PASS (326), web PASS (105).
- GraphQL contract: `git diff services/api/src/schema.gql` is 96 added lines and matches the spec's Contract Delta, plus one line outside it, `EncodeJobDetails.streamEndTrimEnabled` — drift from `099`, whose section in `graphql-contract.md` already documents it; the committed schema was stale and regenerating it picked it up.
- AC-14 grep: no removal in `services/api/src` from this feature (the only three `rm(` hits are `downloads.service.ts`, pre-existing, downloads root); in `services/worker/src` the new removals are `subtitle-embed.job.ts` only: the chown probe file and `<final>.part.mkv` (scratch), the temp dir, and the guarded sidecar `unlink`.
- mkvmerge track ids against ffprobe stream indexes (`mkvmerge -J` vs `ffprobe` on a generated MKV inside `ptor-worker-1`, nothing under `/mnt/perceptor`): identical (0 video, 1 audio, 2 subtitles). A real `mkvmerge` run with the argv shape `embed-args.ts` produces appended a `spa`/`Español` track as default, cleared the existing track's default and kept the original streams in order.
- Not measured: the pipeline end to end against a live Jellyfin and a real library file (Green Book, AC-1..AC-15 manual pass), the UI in a browser, and `Items/{id}` with `fields=MediaStreams,Path` (the series listing was probed read-only during planning; the single-item read was not). See `pending-acs.md`.

## 2026-10-21 — `100-bluray-disc-remux`

`worker` and `web` (two catalog keys); no `api`, no migration, no GraphQL schema change (`graphql-contract.md` only gained the two key names in its worker error row).

- `worker` typecheck (`tsc --noEmit`, throwaway `perceptor-worker:local-dev` container because the compose `worker` was not running): clean.
- `worker` tests: 39 files, 506 passed (was 36 files / 477 before the first task of this feature; the baseline count of the run before 100 was not recorded). `bin/comments worker`: PASS, 296 locators.
- `web`: `check-messages.mjs` parity OK (639 keys, run on the host's Node). `bin/npm web run lint` **not run** — the `web` container was not up.
- Real disc (The Transformers: The Movie 1986, 2160p BDMV, run outside the pipeline with the real `scanDisc` + `assemblePlaylist`): selected `00002.mpls` (85 min, 13 marks, only `.mpls` flagged video; `00001.mpls`, a menu-loop shape, was discarded); `mkvmerge` produced a 59.3 GB MKV in 875 s, 5100.8 s long, HEVC 3840x2160, three audio and two PGS tracks with `eng`/`spa` tags. Fixtures: `services/worker/fixtures/bdmv/transformers-the-movie-1986/`.
- Not measured: the full pipeline (api states, library file, folder cleanup, stop/delete mid-assembly, retry) — see `pending-acs.md`.

## 2026-10-20 — `098-dub-card-tail-trim` rule correction (T011)

`worker` only, plus a REQ-7 amendment in the spec. A library pass over 808 episodes, 145 films and 10
shorts showed the original "80% of the whole run" rule rejected real dubbing tails that open with
several non-card segments (Dragons: Race to the Edge S01, 75%) and could not tell Haven S01E01 (no
cards, a false positive) apart. The rule now scores the trailing cards only: after setting aside a
non-multiple last segment, at least 5 consecutive multiples of 2.002 s counted from the end, at least
3 of them exactly 2.002 s; the cut stays the start of the whole run. Re-evaluated offline on 383 real
freeze logs: all 244 earlier cuts unchanged to the same second, Haven S01E01 now kept, six Race to the
Edge S01 episodes now cut, Arrival, Dawn of the Dragon Racers, Chernobyl and DreamWorks Dragons kept.
Margins are thin: the smallest real tail has exactly 5 trailing cards and the largest rejected one 4.

| Check | Result |
| :-- | :-- |
| `bin/npm worker test` | 33 files, 448 tests passed |
| `bin/cli worker npx tsc --noEmit` | 0 `error TS` |
| `bin/comments worker` | PASS (268 locators) |
| live manual pass | still not run |

## 2026-10-19 — `098-dub-card-tail-trim` (code complete; live pass pending)

`api` + `worker` + `web`, no migration. `api` makes `dub_trim_enabled` an editable boolean setting
(seeded `"false"`) and hands it to the worker as `EncodeJobDetails.dubTrimEnabled`, not combined with
`compressionEnabled`. `worker` gains `src/encode/dub-trim.ts` (freezedetect over the last 300 s of the
video stream, 2.002 s card-ratio rule, per-input-path verdict cache, silent on failure),
`src/ffmpeg/capture.ts` (the grain probe's spawn helper, moved) and a `trimAt` parameter folded into
`buildFfmpegCommand`'s single `-t`. `web` adds the Compression-tab switch.

| Check | Result |
| :-- | :-- |
| `bin/npm api run test` | 70 suites, 1146 tests passed |
| `bin/cli api npx tsc --noEmit` | 0 `error TS` |
| `bin/npm worker test` | 32 files, 405 tests passed |
| `bin/cli worker npx tsc --noEmit` | 0 `error TS` |
| `bin/cli web npx tsc --noEmit` | 7 `error TS`, all in `src/components/calendar/Calendar.tsx` (missing `@fullcalendar/react` submodules in the image); no file of this feature is involved |
| `check-messages.mjs` | OK, 636 keys |
| `bin/comments api` / `web` / `worker` | PASS (891 / 100 / 246 locators) |
| migrations | none; `git status --short services/api/prisma` shows only `seeds/settings.ts` |
| `schema.gql` diff | exactly `+  dubTrimEnabled: Boolean!` on `EncodeJobDetails` |
| live manual pass | not run: no stack was reachable for this session (host ports held by another install) and the AC-1 sources are the maintainer's own files |

The worker and web checks ran through `docker compose run --rm --no-deps` because their containers
were not up.

## 2026-10-17 — `097-encode-stop` (code complete; live pass pending)

`api` + `worker` + `web`, one migration (`20261017200942_encode_status_stopped`, widens
`process_jobs.status` with `STOPPED`, no backfill). `api` adds `EncodeStatus.STOPPED` (exposed as
`PAUSED`), `IN_FLIGHT_ENCODE_STATUSES` beside `ACTIVE_ENCODE_STATUSES`, `encodeJobStop`, the encode
branch of `downloadStop`/`downloadStart`, `resumeEncodeStage` over `ERROR` and `STOPPED` (a queue entry
`removeEncode` cannot remove is an enqueue failure), the `encodeStarted`/`encodeFailed` guards, and
`isRaceWinner` false for a stopped source (REQ-15). `worker` abandons silently on
`error.encode.stopped`. `web` shows Stop/Play on the encode and Pause/Play per file.

| Check | Result |
| :-- | :-- |
| `bin/npm api run test` | 70 suites, 1135 tests passed |
| `bin/cli api npx tsc --noEmit` | 0 `error TS` |
| `bin/npm worker test` | 31 files, 380 tests passed |
| `bin/cli worker npx tsc --noEmit` | 0 `error TS` |
| `bin/cli web npx tsc --noEmit` | 0 `error TS` |
| `bin/cli web node scripts/check-messages.mjs` | OK, 635 keys |
| `bin/comments api` / `web` / `worker` | PASS (887 / 100 / 221 locators) |
| `git status --short services/api/prisma` | `schema.prisma` + one new migration |
| `schema.gql` diff | only `encodeJobStop` added |

`web` has no test suite for this change (Article IX); `bin/npm web run lint` reports 1545 errors across
176 files, none in the touched files (baseline not compared). The manual pass in `plan.md` §
Verification (AC-1..AC-18 against a live encode) has not been run.

## 2026-10-17 — `095-season-pack-per-file-encode` (code complete; live pass pending)

`api` + `worker` + `web`, one migration (`20261017183533_encode_status_discarded`, widens
`process_jobs.status` with `DISCARDED`, no backfill). `api` stops a finished torrent, exposes
`Download.jobs`/`DownloadJob`, `encodeJobStart` and `encodeJobDiscard`, derives the per-file rules in
`pipeline-status.ts` (`cleanupDecision` shared with `encodeCompleted`) and guards the worker's reports;
`worker` abandons an `error.encode.discarded` refusal silently; `web` adds the chevron, child rows and
the discard dialog. The `schema.gql` diff is exactly `DownloadJob`, `Download.jobs`, `encodeJobStart` and
`encodeJobDiscard` (22 insertions, nothing else).

- `api`: `bin/npm api test` 70 suites / 1111 tests passed (was 1068; 25 new in
  `downloads.service.spec.ts`); `tsc --noEmit` 0 errors; `bin/comments api` PASS (854 locators);
  `prisma migrate status` up to date, 41 migrations.
- `worker`: `bin/npm worker test` 31 files / 379 tests passed; `tsc --noEmit` 0 errors; `bin/comments
  worker` PASS (218 locators).
- `web`: `tsc --noEmit` 0 errors; `check-messages.mjs` OK (631 keys); `bin/comments web` PASS (97
  locators). `bin/npm web run build` not run (dev stack up). `web` has no test runner.
- Fault injection: swapping the active and job-`ERROR` rules in `deriveSourceStatus` fails the
  "reads ENCODING while a job is active even if another job is ERROR" case.
- Not observed: AC-1 through AC-13 all need a signed-in session and a real season pack in the dev
  stack; none was run, so none is ticked. Recorded in `pending-acs.md`.
- Found while implementing: the plan assumed a `DISCARDED` parent already hid Play/Stop; it did not
  (`isControllable` never read `status`), fixed under REQ-9.

## 2026-10-17 — `096-date-format` (code complete; live pass pending)

`api` + `web`, one migration (`20261017074958_add_user_date_month_first`, nullable `users.dateMonthFirst`).
`api` exposes `User.dateMonthFirst`, `Query.defaultDateMonthFirst` (authenticated, `null` for unset) and
`Mutation.setDateMonthFirst`, plus the `date_month_first` catalog key and `""` seed row; the
`schema.gql` diff is exactly those three additions. `web` formats every date through
`formatDate`/`formatDateTime` (zero-padded, Settings stamps 24-hour) with the order resolved once in
`(dashboard)/layout.tsx`, and adds the Settings → General and `/preferences` pickers.

- `api`: `bin/npm api run test` 70 suites / 1068 tests passed (six new cases in
  `settings.resolver.spec.ts`); `tsc --noEmit` 0 errors; `bin/comments api` PASS (811 locators).
- `web`: `tsc --noEmit` 0 errors; `check-messages.mjs` OK (616 keys); `bin/comments web` PASS (91
  locators); `grep -rn "toLocaleDateString\|toLocaleString" services/web/src` prints nothing.
  `bin/npm web run build` not run (dev stack up). `web` has no test runner.
- Observed holding: AC-8 (unauthenticated `defaultDateMonthFirst` refused with
  `error.auth.unauthenticated`, re-run by curl) and AC-9 (read `getDefaultDateMonthFirst`: every error
  branch returns `null`).
- Not observed: AC-1…AC-7, AC-10…AC-12 need a signed-in session (no credentials in the agent run);
  recorded in `pending-acs.md`.

## 2026-10-17 — `093-movie-release-dates-display` (code complete; live pass pending)

`api` + `web`, no migration (`git status --short services/api/prisma` empty). `api` exposes
`Movie.theatricalReleaseDate`/`digitalReleaseDate`/`physicalReleaseDate`, the `MovieReleaseType` enum
and `CalendarEntry.releaseTypes`; the `schema.gql` diff is exactly those (26 insertions, nothing
else). `calendar(from, to)` now expands a film into one entry per distinct in-range typed day
(`calendar/movie-release-days.ts`), falling back to `releaseDate` with `[]` only when all three typed
dates are `NULL`; `findReleasedBetween` is an `OR` over the four columns. `web` renders the typed
dates under the year on the detail page and prefixes calendar entries with `(cine)`/`(digital)`/
`(físico)`.

- `api`: `bin/npm api test` 70 suites / 1062 tests passed; `tsc --noEmit` 0 errors; `bin/comments api`
  PASS (803 locators). New `movie-release-days.spec.ts` (8 cases) and six new cases in
  `calendar.service.spec.ts`.
- `web`: `tsc --noEmit` 0 errors; `check-messages.mjs` OK (614 keys); `bin/comments web` PASS (77
  locators); `next build` exit 0, run in a throwaway container with the dev stack stopped, then
  `.next` removed and the stack restarted.
- Not measured: no signed-in session was available, so the detail page and `/calendar` were not
  opened and `calendar` was not queried live; `worker` untouched and not re-run.

## 2026-10-17 — `094-automatic-grain-detection` (code complete; calibration pending)

`api` + `worker`. `api` exposes `EncodeJobDetails.isShort: Boolean!` (raw `Movie.isShort`, `false` for
an episode); the `schema.gql` diff is exactly that one line, `git status` on `services/api/prisma`
is clean. `worker` moves grain resolution from `buildFfmpegCommand` into the async encode driver and
replaces `092`'s stub with a metadata gate (`grain-gate.ts`) and an encode probe (`grain-probe.ts`),
cached per `mediaSourceId`.

`api` 69/69 suites, 1048/1048 tests (+3 `isShort` cases). `worker` 31 files, 378 tests, all passing.
`bin/cli api npx --no tsc --noEmit` and `bin/cli worker npx --no tsc --noEmit`: 0 errors.
`bin/comments api`: PASS, 797 locators; `bin/comments worker`: PASS, 215 locators. No JSON case under
`services/worker/ffmpeg/` was edited.

**Not verified.** `GRAIN_PROBE_SAVED_MBPS_THRESHOLD = 0.886` is the CRF 24 fit; T008 (re-measure the
corpus at CRF 22, two runs per file, cross-check Lionheart through the worker) is deferred to the
maintainer's own files, so REQ-7 stays provisional and the live acceptance criteria are unticked.
The Lionheart unit test reproduces the arithmetic from a synthetic split of the published sum, not
from real windows.

## 2026-10-15 — `089-status-materialization`, amendment 0.3.0 (a replacement in flight outranks possession)

`api` only; no GraphQL, schema or migration change (`git status` on `services/api/prisma` and the
schema file: clean). `deriveTitleStatus` now reads sources and jobs before possession, so a title
holding a file reads the work in flight on it (REQ-15); a possessed aired episode also counts its
season's real unscanned pack sources, at their own status. `hasPossession`/`POSSESSION_WHERE` became
the one spelling of "holds a file", and the five `087` `force` guards plus `054`'s orphan recovery
switched to it (REQ-16). Found on `shows.id = 6`, S02E09: `COMPLETED` while its replacement was queued.

`api` 69/69 suites, 1034/1034 tests — up from 1015 (+15 in `pipeline-status.spec.ts`, +4 across the
guard and recovery specs). `bin/cli api npx --no tsc --noEmit`: 0 errors. `bin/comments api`: PASS,
793 locators resolved.

Live pass: `episodes.id = 195` read `COMPLETED` before and `ENCODING` after `api` hot-reloaded
(job 11, `ENCODING` at 24%); `shows.id = 6` read `ENCODING`; every other episode stayed `COMPLETED`
and the five specials `MISSING` (AC-23). Not observed live: the return to `COMPLETED` when job 11
finishes (AC-20), a failed replacement (AC-21), a refused second attempt (AC-22) and a season-pack
replacement (AC-24) — all four are covered by unit tests only. `uploads.resolver.ts` has no spec
file; its guard is the same `hasPossession` call as `uploads.service.ts`'s, which is covered.

## 2026-10-15 — `089-status-materialization`, amendment 0.2.0 (specials leave the series aggregation)

`api` only; no GraphQL, schema or migration change. `TitleStatusService.recomputeShow` now reads only
seasons with `seasonNumber` not 0 (REQ-14). The same session also fixed `ProcessJobsService.encodeStarted`,
which wrote `ProcessJob.status = ENCODING` without notifying `TitleStatusService` — a title sat on its
pre-encode status for the whole encode (found on `movies.id = 9`); two tests added, no spec amendment.

`api` 69/69 suites, 1015/1015 tests — up from 1012 (+2 `encodeStarted`, +1 season-0 filter). `bin/cli
api npx tsc --noEmit`: 0 errors. `bin/comments api`: PASS, 751 locators resolved, 0 malformed.

Live pass: `shows.id = 6` ("Lost in Space", 28 regular episodes `COMPLETED`, 5 specials `MISSING`) read
`DOWNLOADED` before and `COMPLETED` after `api` hot-reloaded through its boot-time `recomputeAllStatuses`,
with the five specials still `MISSING` (AC-17, AC-19). AC-18's second half (a series with only aired
specials reads `MISSING`) is the existing no-aired-episode rule, covered by `pipeline-status.spec.ts`.

## 2026-10-15 — `092-film-grain-optimization`

`api`, `web` and `worker` all touched. GraphQL Contract Delta matches `spec.md` exactly: two new
enums (`GrainMode`, `EffectiveGrainMode`), `Movie.grainMode`/`Show.grainMode: GrainMode!`,
`EncodeJobDetails.grainMode: EffectiveGrainMode!`, and `setMovieGrainMode`/`setShowGrainMode` on
`Mutation` — nothing else changed. One migration, `20261015041754_add_grain_mode` — additive
(`Movie.grainMode`/`Show.grainMode GrainMode @default(INHERIT)`, no backfill); `prisma migrate
status` reports up to date. `git status --short services/api/prisma` shows the modified
`schema.prisma`, the modified `prisma/seeds/settings.ts` (seeds `grain_auto_enabled: 'false'`) and
the new migration directory.

`api` 69/69 suites, 1012/1012 tests — up from the pre-feature baseline of 68 suites / 1000 tests
(+12: 6 in the new `settings/grain-mode.spec.ts` fault-injection suite, 2 in
`movies.resolver.spec.ts`'s guard-order case, 4 in `process-jobs.service.spec.ts`'s film/episode
resolution cases). `bin/cli api npx tsc --noEmit`: 0 errors. `bin/comments api`: PASS, 748 locators
resolved, 0 malformed.

`worker` 29/29 suites, 337/337 tests — up from the pre-feature baseline of 28 suites / 323 tests
(+14: 11 in the new `encode/grain-mode.spec.ts`, net +3 in `ffmpeg/params.spec.ts` where the three
pre-existing `film-grain=0` assertions became six on/off cases across the three content kinds;
`buildCommand.spec.ts`/`cases.spec.ts` gained only a fixture field, no new cases).
`bin/cli worker npx tsc --noEmit`: 0 errors. `bin/comments worker`: PASS, 176 locators resolved, 0
malformed.

`web`: `bin/cli web npx tsc --noEmit` 0 errors; `bin/comments web`: PASS, 76 locators resolved, 0
malformed (after fixing two malformed-reference comments — prose mixed into a `// Spec NNN, <ref>`
locator line — found by the gate and corrected to match the precedent `ContentKindSelect.tsx`
already sets: plain explanatory prose with no locator at all, rather than a locator carrying
trailing prose); `bin/cli web node scripts/check-messages.mjs`: en/es catalogs match exactly (608
keys, +14: the `grainMode` namespace, `settings.compression.grainAutoLabel`, and `grainModeLabel`
under both `movies.detail` and `shows.detail`). `web` has no `test` script in this repo
(pre-existing, not a gap introduced by this feature) — `web/plan.md` recorded no tests owed here,
matching `070`'s precedent for the same kind of control.

Live manual pass, against the running dev stack: `setMovieGrainMode(movieId: 1, grainMode: ON)`
over raw GraphQL, confirmed via `bin/mysql` and a `/movies/1` re-fetch that the select persists the
value across a reload (AC-2's settings half); `setMovieGrainMode` for a nonexistent id returned
`error.movie.not_found` with no stored-value change (AC-7); `/shows/1` rendered the control exactly
once with no per-episode duplicate (AC-5's web half); the Settings switch rendered off on the
seeded `grain_auto_enabled: 'false'` row (AC-9), and rendered disabled with its hidden input still
emitting the stored value once `compression_enabled` was flipped off (AC-12's settings half). The
database was restored to its pre-test state afterward. AC-1/AC-2/AC-3/AC-4/AC-6/AC-8/AC-10's
encode-side claims and AC-12's worker-side claim (no FFmpeg invocation, no `[grain]` line with
compression off) rest on the unit-test coverage above and direct code reading of the
`compressing`-gated ternary in `encode.job.ts` rather than a live encode against a real video
file — the same standard `057`/`058`/`070` closed their argument-string-level criteria against,
and neither appears in `docs/spec/pending-acs.md` as a result. AC-11 is the gate commands
themselves, all green as reported above.

## 2026-10-09 — verification pass over `002`–`071` (no code change)

Third and widest pass of the same exercise, working downwards from `071`. `git diff --stat --
services/` is empty; only `docs/spec/features/*/spec.md` and this file changed. 193 criteria were
unticked across 28 specs in this range; eight are now ticked and the other 185 carry a written
blocker in place of a bare `[ ]`.

**Measured this pass** (branch `fix/tech-debt`, commit `b65ef65`, dev stack up):

```
bin/npm api run test            68 suites, 1000 tests, 0 failures, exit 0
bin/npm worker test             28 files,   323 tests, 0 failures, exit 0
bin/npm web test                MISSING SCRIPT — web has no test runner at all
bin/cli api    npx tsc --noEmit 0 errors
bin/cli web    npx tsc --noEmit 0 errors
bin/cli worker npx tsc --noEmit 0 errors
check-messages.mjs              en/es match exactly, 602 keys
git status --short services/api/prisma   empty
```

The pre-existing `src/ffmpeg/` failures that several specs' criteria explicitly allow for **no longer
exist**, so those bars are cleared outright rather than by exemption.

Ticked: **`038` AC-11**, **`039` AC-10**, **`070` AC-11** (each the suites + typechecks + `web`
build above — `038` goes from 0/11 verified to 1/11, its first). **`064` AC-13** (all four clauses:
suites including NFR-6's four counting cases, clean `prisma`, and the `schema.gql` delta confirmed
to be exactly `showId`/`showTitle`/`owned` on `Download` plus `downloads`/`activeDownloadCount` on
`Query`, neither carrying `@AllowService()`). **`039` AC-7** (both preference mutations called with
the installation's `SERVICE_TOKEN` answer `error.auth.unauthenticated`, refused in
`JwtAuthGuard.canActivate`; preference tables unchanged after). **`071` AC-7** (`mediaCapabilities`
takes no principal, so there is no non-admin variant to run; `catalogKeyConfigured` is a pure
emptiness test on the key). **`066` AC-3** and **`066` AC-5** — see below.

**`066` turned out to be the most verifiable spec in the band, and its boxes badly understated it.**
This checkout *is* an HTTPS installation, and TLS claims need `openssl`, not a browser. The CA
carries `X509v3 Name Constraints: critical, Permitted: DNS:perceptor.local`; the leaf carries
`SAN: perceptor.local, *.perceptor.local` — that is AC-5, ticked. `curl -sI -H 'Host:
perceptor.local' http://localhost/` returns `307` to `/login?redirect=%2F`, a relative path with no
`3xx` to `https://`, and `/login` answers `200` over plain HTTP — AC-3, ticked. Beyond the ticks:
`openssl s_client -servername perceptor.local -CAfile certs/ca.crt` returns **`Verify return code: 0
(ok)`**, as do `api.`, `torrent.` and `indexer.perceptor.local` off the wildcard SAN (AC-2's
cryptographic content), and the same handshake against the host's default trust store returns
`verify error:num=20` / code 21 while HTTP keeps answering `200` (AC-8's). `GET /ca.crt` with no
cookie returns `200`, `application/x-x509-ca-cert`, byte-identical to `certs/ca.crt`, and `web`'s
only certificate mount is `ca_public` read-only with no key file anywhere in the container (three of
AC-11's four clauses). What is left in each case is the browser's own chrome.

**The traefik `unhealthy` flagged in the previous pass is not a routing fault.** Routing works over
both schemes, as the measurements above show. The healthcheck is what fails — `Head
"http://:8080/ping": dial tcp :8080: connect: connection refused`, i.e. it probes a ping entrypoint
that is not enabled. Worth fixing, but it is not evidence against any criterion.

**The structural finding of this pass: the whole range reduces to four unlocks, not 185.** Measured
on this installation — 1 user, 3 films, 2 series, 64 episodes, **1** `media_sources` row (a pre-`053`
orphan), **0** `process_jobs`, **0** `ffprobe_logs`. No pipeline run has ever completed on this
branch, and there is exactly one account.

| Unlock | Criteria it opens |
| :-- | :-- |
| **an admin session in a browser** | `007` AC-11/12 · `036` AC-4e/6/18 · `039` AC-2/3/4/11/12/13 · `062` all 14 · `063` all 9 · `064` AC-1–6/9–12 · `068` all 7 · `070` AC-3/4/5 · `071` AC-2/6 — plus it is a precondition for nearly everything below |
| **a second user** | `023` AC-7 · `042` AC-7 · `062` AC-6 · `064` AC-7/8 · `067` AC-2/7/12/17 · `069` AC-11 — no public registration, so this is itself a session task |
| **one completed pipeline run** | `002` AC-9 · `012` AC-1/2/8/9/10/11/12 · `013` all 6 · `023` AC-1/4/5 · `032` AC-6/8 · `052` all 6 · `054` AC-4/5 · `058` AC-2–10/12/13 · `060` all 7 · `065` all 13 · `067` AC-9/10/11 — the single highest-leverage item in the backlog |
| **a fresh `install.sh` / `bin/prod` run** | `015` AC-7/8 · `049` AC-5/9/12 · `061` AC-1–4/8 · `066` AC-1/10 |

A fifth group is small and genuinely cheap: **one signed-in user's bearer token**, no UI and no
pipeline, closes `037` AC-3, `039` AC-5/6, `062` AC-9 and `065` AC-11 — five criteria, five curls.
Each was attempted this pass with the `SERVICE_TOKEN` and refused at the guard, which is itself the
correct behaviour and is recorded as such in each spec.

Corrections made to stale notes, since a wrong recorded reason is worse than none:

- **`012` AC-11** said it was not re-verified because the stack had `media_server_client = jellyfin`.
  It reads **`none`** today, so the precondition is already met; the real blocker is the absent
  encode. The `none` branch itself is structurally sound — `createMediaServerClient` yields nothing
  and `notifyCreated` returns before any request.
- **`061`** — this checkout still carries `ADMIN_PASSWORD`, `QBITTORRENT_PASSWORD` and
  `INDEXER_PASSWORD` in `.env`, so it is a **pre-`061` installation**: AC-8's subject, not AC-1's.
  Nine of its ten criteria need either a fresh installer run or writing a real credential across
  three services, which no verification pass should do unasked.
- **`065` AC-11** — the refusal is not the `@AllowService()` decorator (which *permits* a service
  principal rather than excluding a user) but an explicit `principal.type !== 'service'` throw in the
  resolver body, before the service is reached, so "leaves the source untouched" cannot fail
  independently of the error key.
- **`036` AC-4e/AC-6** — their "`web` has no test runner" reasoning is now measured rather than
  assumed: `npm test` in `web` exits with `Missing script: "test"`.
- **`052`** ships but still reads `status: Approved` — the third instance this week of the
  status-setting `[docs]` task never having run (`077` and `080` were the first two).

Also recorded: Prowlarr holds two enabled indexers (Knaben, The Pirate Bay) and **neither carries a
tag**, so no indexer sits behind FlareSolverr — which is `014`'s deliberate manual step and the
standing blocker on `078` AC-9.

## 2026-10-09 — verification pass over `072`–`081` (no code change)

Second pass of the same exercise, working downwards from `081`. `git diff --stat services/` is empty;
only `docs/spec/features/*/spec.md` changed. 102 criteria were unticked across the ten specs; four are
now ticked and the rest are written up with the specific thing each one is waiting on.

Ticked: **`073` AC-10** (`rankTorrentResults` grep empty, `src/lib/torrent-ranking.ts` absent),
**`077` AC-11** (commit `c219812` touches no file under `services/api/` or `services/worker/`),
**`077` AC-12** (the production build exits 0 — run in a throwaway `perceptor-web:local-dev`
container as uid 1000 with the dev `.next` parked and restored, since `bin/npm` shells into the
running container and a build against a live dev stack is forbidden), **`080` AC-10** (commit
`ae6c23b` is five files, none of them `api`/`worker`).

Partial records, box left unticked: `073` AC-9's grep half (`resolutionTier` appears only as a type
field and a selection-set line — no comparator in `web`), `077` AC-10's parity half (602 keys, no
drift).

Three findings worth carrying forward:

1. **`081` is not verification debt at all.** It is `status: Draft`, holds `spec.md` alone with no
   `plan.md`/`tasks.md`, and `migrateLibraryLayout` exists in no service. Its gate is NFR-1: Article
   XII must be amended to 1.3.0 before `/plan-feature` may run, which is a human decision not yet
   taken. Its 17 boxes should be excluded from any repository-wide count of unverified criteria, or a
   deliberate "not built" reads as "built but unverified" — the two need opposite responses.
2. **`080`'s criteria are much cheaper than they read.** The service worker registers behind
   `window.isSecureContext`, not `USE_HTTPS`, and `ServiceWorkerRegistration` sits in the root
   `layout.tsx`, so AC-1/AC-2/AC-4/AC-5/AC-6 need neither HTTPS, nor a trusted `certs/ca.crt`, nor a
   session — `http://localhost:3000` on the login page suffices. They were still not run: registration
   failed in the available browser, and a control origin (a one-line static worker served by
   `python -m http.server`) failed identically, so the browser blocks service workers outright. Not a
   Perceptor fault, and AC-3 is *unrunnable* there rather than merely unrun, since a missing worker at
   a non-secure origin cannot be told apart from the gate working.
3. **`080`'s implementation largely landed inside `079`'s commit.** `sw.js`, `offline/page.tsx` and
   `ServiceWorkerRegistration.tsx` were added by `94aee98` ("implement 079 spec, mobile") and
   `manifest.json` by `689c65e` ("favicon"); `080`'s own commit only adjusted `sw.js` and
   `globals.css`. That is why `spec.md` still reads `status: Approved` — the `/implement` run was
   folded into its predecessor's, so the status-setting `[docs]` task never ran.

What the remainder is waiting on, grouped by the actual blocker rather than by spec:

| Blocker | Specs and criteria |
| :-- | :-- |
| **an authenticated admin session** — `runScheduledTask` carries `AdminGuard` and **no** `@AllowService()`, so the service credential cannot trigger a sweep, and every UI criterion needs a login | `073` AC-2–AC-9, `074` AC-1–AC-11, `075` AC-1–AC-10, `076` AC-1–AC-17, `077` AC-1–AC-10, `078` AC-1–AC-8 |
| a browser that permits service workers | `080` AC-1–AC-7, AC-9 |
| a physical iOS device | `079` AC-6, `080` AC-8 |
| a reachable Plex server (none exists here: `media_server_client` is `none`, `media_server_host` empty; the owner asked that nothing be exercised against Plex) | `072` AC-1–AC-13 |
| a Cloudflare-fronted indexer tagged `flaresolverr` | `078` AC-9 |
| real torrents and real encode time — folded into `091`'s pending live pass | `073` AC-4, `076` AC-4/AC-5b/AC-6/AC-8/AC-12 |
| an Article XII amendment, then `/plan-feature` | `081`, all 17 |

The encouraging half: the TMDB key is configured (`movie_db_api_key` is set), so **`074` and `075`
are reachable in full with nothing but a session** — every one of their criteria is a hand-set
database column, an "Ejecutar ahora", and a read back. No downloads, no encodes, no external service.
That is twenty criteria of desk work and it is the next thing to do.

## 2026-10-09 — verification pass over `082`–`087` (no code change)

Not an `/implement` run: a pass over the ACs left unticked by `082`, `083`, `084`, `085` and `087`,
working downwards from `087` as the backlog order calls for. `git diff --stat services/` is empty and
no migration, contract or catalog was touched — only `docs/spec/features/*/spec.md`. `086` needed
nothing, all 17 of its ACs were already ticked.

Four criteria closed, each against the live host rather than by inference:

- **`082` AC-9** — `bin/stop -y` then `bin/dev -d`, with the user's consent, since the note that had
  kept it unrun was that it would stop the tester's live install. State captured before and diffed
  after is identical on all three axes: the same ten containers, the same seven volumes (with
  `perceptor_mariadb_data` keeping its original 2026-09-10 `CreatedAt`, so it was never recreated),
  the same single `perceptor_perceptor-net`. `movies`/`media_sources`/`users`/`settings` row counts
  unchanged at 3/1/1/50, `.env` md5 unchanged, and `bin/stop` reported no Perceptor container left
  running outside the project.
- **`083` AC-1** — `docker manifest inspect` on the published `:latest` for all five images: each is
  an OCI image index carrying `linux/amd64` and `linux/arm64`, plus two `unknown/unknown`
  attestation manifests that are not platforms.
- **`083` AC-4** — the development host's own end-user install (project `ptor`, `PERCEPTOR_TAG=v0.4.0-rc4`,
  published images, no `build:` section, no `--platform` anywhere) came up with `api` healthy,
  `uname -m` reading `x86_64` in `api`/`worker`/`web`, and `.env` unchanged by md5. Its `api` digest
  (`sha256:ea808ad5…`) is the one `:latest` resolves to here, so NFR-2's "the same tag" is the same
  image.
- **`084` AC-12** — the published pages serve Spanish `og:title`/`og:description` with `og:locale`
  `es_AR` at `/es/` and the English pair with `en_US` at the root. This one had already been verified
  and recorded on `dev` (`082d516`, 2026-10-03); `fix/tech-debt` forked before it, so the gap was
  branch divergence, not an unrun check.

Eight remain open, and the reason is hardware or an unmerged default branch, not diligence —
recorded in each `spec.md` so an agent reading one does not mistake an unrunnable box for an
unexamined one. `083` AC-2/AC-3/AC-3b need an Apple Silicon Mac and say *native, not emulated*, so
registering QEMU here would not satisfy them (this host has no arm64 handler under
`/proc/sys/fs/binfmt_misc/` either); `083` AC-5 needs a deliberately red release run; `083` AC-6c
needs the directory of a failed pre-083 arm64 install, which cannot be faithfully fabricated on x86.
**`083` REQ-6 carries the only real residual risk in this set**: nothing verified so far
distinguishes an arm64 image that starts from one that encodes. `085` AC-1/AC-2/AC-3 are
*unobservable*, not unverified — `.github/dependabot.yml` lives on `fix/tech-debt` alone (`master`,
`stage` and `dev` all lack it) and Dependabot reads only the default branch. `087` AC-3 was folded
into `091`'s pending live pass, whose § Verification step 7 is the same force-replacement with the
same download and the same encode.

`091` itself: its automated half was re-run from scratch rather than trusted — `api` 1000/1000,
`worker` 323/323, `tsc --noEmit` clean on all three, `bin/comments` clean on all three,
`check-messages.mjs` at 602 keys with no drift, empty Prisma diff, `sweepLosingSiblings` gone
tree-wide, `lostRace: Boolean!` present in `schema.gql`. T010's eight live-race criteria are still
open and still correctly in **Blocked**.

## 2026-10-09 — `090-replaced-source-not-an-error`

`api` and `web` touched; `worker` untouched. GraphQL Contract Delta matches `spec.md` exactly: one
hunk on `services/api/src/schema.gql`, `Download` gains `retiredAt: DateTime` (nullable), nothing
else. One migration, `20261009061717_add_media_source_retired_at` — additive (`MediaSource.retiredAt
DateTime?`, no default) plus the NFR-1 backfill UPDATE for pre-existing `error.source.replaced` rows
that pass the delivered test; `prisma migrate status` reports up to date. `git status --short
services/api/prisma` shows the modified `schema.prisma` and the new migration directory.

`api` 68/68 suites, 993/993 tests — up from the pre-feature baseline of 68 suites / 985 tests
(+8 tests across `pipeline-status.spec.ts`, `downloads.service.spec.ts`,
`attach-source.service.spec.ts`, `uploads.service.spec.ts`). `bin/cli api npx tsc --noEmit`: 0
errors. `bin/comments api`: PASS, 735 locators resolved, 0 malformed.

`web`: `bin/cli web npx tsc --noEmit` 0 errors; `bin/comments web`: PASS, 76 locators resolved, 0
malformed; `bin/cli web node scripts/check-messages.mjs`: en/es catalogs match exactly (601 keys,
+1 each for `downloads.panel.replaced`). `web` has no `test` script in this repo (pre-existing,
not a gap introduced by this feature) — `web/plan.md` recorded no tests owed here since every
failure mode (a withheld control, a stray error-colored badge) is loud or visible, not silent.

Live manual pass: the five backend predicates (`isRaceWinner`/`isDeliveredSource` retirement
awareness, `resolveRace`'s `alreadyWon` threading, `downloadStart`'s 409 refusal, the reactivation
clear) were each verified with a fault-injection case — reverting the fix and watching the specific
test fail — rather than mock-only coverage. The `retiredAt` field was confirmed live against the
running dev stack's GraphQL endpoint (`{ downloads { retiredAt } }` resolves `null` cleanly with
no server error) and `/downloads` renders with no GraphQL error in the server log. The
`DownloadRow.tsx` badge/control logic (neutral `Badge variant="light" color="light"`, never
`"error"`/`"warning"`; `canStart`/`isControllable` both forced `false` when `retiredAt != null`;
delete gated on `owned` alone) was verified by direct code reading against the exact AC-1/AC-2/AC-4
wording, not by exercising a live retired row end-to-end through a real torrent — the dev database
held no row that had actually been through the replace flow, and fabricating one by hand in the
shared dev stack's database was avoided as a risk to the running install rather than attempted.

One spec defect caught and fixed during closeout, not during `/plan-feature`: `spec.md`'s AC-4 still
named `BadRequestException` after the earlier defect-fix pass had corrected the contract's error
table to `ConflictException` (409) — the two had drifted. Fixed in `spec.md` before closing.

## 2026-10-06 — `089-status-materialization`

`api` only touched; `web` and `worker` untouched (`git diff --stat -- services/web services/worker`
empty) and no SDL change (`git diff --stat services/api/src/schema.gql` empty) — the GraphQL
Contract Delta is "None" as frozen in `spec.md`: `Movie.status`/`Episode.status`/`Show.status` keep
their exact `String!` shape and eight-value vocabulary, only where the value comes from changed.

Two new migrations: `20261006223933_widen_media_status` (additive — `QUEUED`/`PAUSED`/`DOWNLOADED`
join the `MediaStatus` enum) and `20261006223959_add_media_server_presence` (`Movie`/`Episode` gain
a nullable `mediaServerPresentAt DateTime?`, backfilled from existing `COMPLETED`+no-`filePath` rows
in the same migration — not exposed on any GraphQL type).

`api` 68/68 suites, 980/980 tests — up from the pre-feature baseline of 65 suites / 954 tests
(+3 suites, +26 tests: `src/title-status/title-status.service.spec.ts`,
`src/title-status/show-status-sweep.service.spec.ts`, `src/clients/torrent/client.spec.ts`).
`bin/cli api npx tsc --noEmit` clean. `bin/comments api`: `comments gate: PASS (716 locators
resolved)`.

A new `src/title-status/` module is the single writer of `Movie.status`/`Episode.status`/
`Show.status` (`TitleStatusService.recomputeMovie/recomputeEpisode/recomputeSeason/recomputeShow`,
each notified by id only); `src/pipeline-status/pipeline-status.ts` dropped the stored-status input
it used to take (the ratchet bug — a title could only rise, never fall, because it fed its own
column back into its derivation) in favour of an explicit possession check (`filePath`/
`mediaServerPresentAt`) ahead of the ladder, and gained `deriveShowStatus`; `toMediaStatus` is
deleted. Every former literal status write across `movies/`, `episodes/`, `media-sources/`,
`uploads/`, `downloads/`, `process-jobs/` and `seasons/` now notifies `TitleStatusService` instead.
`clients/torrent/client.ts`'s `queuedDL` now maps to `QUEUED` rather than the coarse `DOWNLOADING`
bucket, and `downloads.service.ts`'s live-read helpers write back every row a torrent-client call
already returned, not only the row a caller explicitly asked about — no new torrent-client call.
`ShowStatusSweepService` (an always-on `@Cron(EVERY_HOUR)` provider, independent of the opt-in
`schedule_<id>_enabled` Settings rows) and `src/scripts/recompute-statuses.ts` (wired into the
existing `PERCEPTOR_AUTO_MIGRATE` boot seam, so it runs unconditionally on every boot) are what
un-stick a title an existing install left stuck at `DOWNLOADING` or `Show.status` left at `MISSING`
forever. The two daily acquisition sweeps (`acquire_movies`/`acquire_episodes`) are a deliberate,
documented exception: they still derive fresh from live rows rather than trust the column.

Verified live on the dev DB during the implementation's final pass: `select status, count(*) from
media_sources group by status` showed a non-zero `DOWNLOADING` count (AC-3, impossible before this
feature in any state of the system) while a torrent was transferring.

## 2026-10-06 — `088-acquisition-path-unification`

`api` only touched; `web` and `worker` untouched (`git diff --stat -- services/web` and
`services/worker` both empty; `git grep -n "attachTorrentSource\|AttachSourceService"
services/worker/src` returns nothing). No migration (`git status --short services/api/prisma`
empty) and no SDL change (`git diff --stat services/api/src/schema.gql` empty) — every refusal this
feature adds or corrects (a season-collision refusal on the movie/episode mutations; an
episode-collision message now naming the holder) reaches `web` only through the existing error
envelope and two error keys (`error.magnet.already_attached`,
`error.magnet.already_attached_season`) that already existed in both `api` and both
`services/web/messages/*.json` catalogs.

`api` 65/65 suites, 954/954 tests — up from the pre-feature baseline of 939 tests across 62 suites
(+15 tests, +3 suites: `src/acquisition/attach-source.service.spec.ts`,
`src/episodes/episode-title.spec.ts`, `src/media/catalog-search.service.spec.ts`). `bin/cli api npx
tsc --noEmit` clean. `bin/comments api` PASS at 649 locators resolved (up from 619 before this
feature), zero Spanish, zero malformed, zero dangling.

Three god-object duplications this feature closed, all verified by grep rather than asserted:
`grep -rn "function sanitizeTag" services/api/src` → 1 hit (was 4); `grep -rn "findActiveSource"
services/api/src` → 0 hits (was 1, dead); `grep -rn "episodeDisplayTitle" services/api/src
--include=*.ts` → 1 definition (was 3); `movies.service.ts` 729 lines (was 812); `shows.service.ts`
637 lines (was 641) — both shrank, per NFR-7. The two-target invariant query
(`select count(*) from media_sources where (movieId is not null) + (seasonId is not null) +
(episodeId is not null) <> 1`) read 0 both before (T001) and after (T021) this feature — the
historical REQ-2 gap left no corrupted rows to find, so there was nothing to repair, only to stop
recurring.

Full repo `git diff --shortstat`: 17 files changed, 551 insertions(+), 621 deletions(-) — net
removal (NFR-7/AC-11), plus five new files under `src/acquisition/` and `src/media/catalog-*`
that a tracked-file diff doesn't count.

**No live manual pass performed as part of this measurement** — `087`'s own live-stack
regression coverage (REQ-3/REQ-4's replacement-arbitration guarantees, re-exercised end to end)
was the only acceptance criterion this feature could not satisfy with a unit test; see `spec.md`'s
AC-7 and `tasks.md`'s T026 for that pass.

## 2026-10-06 — `087-force-replacement-arbitration`

`api` and `web` touched; `worker` untouched (`git diff --stat -- services/worker` empty, and
`git grep -n "superseded\|already_completed" services/worker/src` returns nothing — AC-11).
No migration (`git status --short services/api/prisma` empty, NFR-1) and no SDL change
(`git diff -- services/api/src/schema.gql` empty, NFR-2) — `error.source.superseded` is a backend
constant reaching `web` only through `Download.lastError`, never new GraphQL surface.

`api` 62/62 suites, 939/939 tests, measured against the real `bin/dev` stack (a real Redis, not a
throwaway container) — up from the pre-feature baseline of 903 tests across the same 62 suites
(+36 tests, 0 new suites: every new case lives inside an existing spec file next to the behaviour
it covers). `bin/cli api npx tsc --noEmit` clean. `bin/comments api` PASS at 619 locators resolved
(up from 586 before this feature), zero Spanish, zero malformed, zero dangling — every new comment
carries `// Spec 087, REQ-n`. `bin/comments web` PASS at 76 locators resolved, unchanged count
(this feature added no new comment to `web`, only two catalog strings).

`bin/npm web run build` exits 0 (run once, before the dev stack's own `web` container was brought
back up, per the standing rule against building while dev serves). `bin/npm web run lint`
(`biome check`, whole repo) does **not** exit 0 — ~1548 pre-existing findings, documented in
`services/web/CLAUDE.md`'s own "Current state" as not a usable gate (baseline ~1519 before this
feature); scoped to the two files `087` actually touched (`messages/{en,es}.json`), lint is clean.

**Live manual pass, against a real `bin/dev` stack with a real qBittorrent, using five synthetic
movies and one synthetic episode (DB rows with no real downloaded files, created and removed
through the app's own `addMedia`/`removeMovie`/`removeShow` mutations) plus direct `bin/mysql`
writes to fast-forward pipeline state:** AC-1, AC-2, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9 all
confirmed live, including the `resolveRace: … won`/`… superseded` log lines, the `error.source.
superseded` row with `stage: SCAN`/`retryable: false`, the `es` catalog string, and a real
`qbittorrent.add()` rejection (achieved by stopping the `torrent` container) leaving a delivered
source untouched. **AC-3 not reached live** — it needs a real torrent download and a real FFmpeg
encode of actual video content, which the synthetic DB-row fixtures used for speed and
reversibility cannot exercise; the encode-completion code path itself is unchanged by this feature
(confirmed by the empty `worker` diff), so the risk is judged low but is recorded, not silently
closed. AC-10, AC-11, AC-12 confirmed by command output, detailed in `spec.md`'s own AC list.

## 2026-10-05 — `054-interrupted-encode-recovery` NFR-4 follow-up (worker singleton lease)

Not an `/implement` run — a bug fix closing the one requirement `054` recorded and deliberately left
to the deployment. `worker` only, plus one compose declaration: `src/lease/worker-lease.ts` takes a
Redis lease before `encodeWorkerStarted` is called, so a second worker exits 1 instead of
reconciling the first one's live encode, and `docker-compose.yaml` declares `deploy: replicas: 1`
for the worker.

`worker` 323 tests / 28 suites, up from the 317/27 of `086` below — the +6/+1 is exactly
`src/lease/worker-lease.spec.ts` and nothing else moved. `npx tsc --noEmit` clean in `worker`.
`node tools/comments/check.mjs worker` PASS at 165 locators resolved (up from 161), zero Spanish,
zero malformed, zero dangling; every new comment carries `Spec 054, NFR-4`, which is well-formed and
resolves, since NFR-4 exists in that spec. `docker compose -f docker-compose.yaml config` exits 0.
No migration (`git status --short services/api/prisma` empty) and no contract change
(`git diff services/api/src/schema.gql` empty) — `api` and `web` have no changed file at all, so
their counts are unmeasured and unchanged from `086`.

**Not yet proven live.** The unit suite covers the lease's own asymmetries (expired-lease retake,
holder-guarded renew and release) against a fake Redis with a virtual clock, but nobody has run
`--scale worker=2` against a live encode to watch the second container refuse. That is the test this
work exists for, and it is still owed.

## 2026-10-05 — `086-comment-locator-convention`

All three services untouched structurally — `git status --short services/api/prisma` empty (no
migration, NFR-3) and `git diff services/api/src/schema.gql` empty (no contract change). `bin/comments`
exits 0 across the whole tree: 801 locators resolved, zero Spanish, zero malformed, zero dangling.
`api` 903/62 suites, `worker` 317/27 suites (the +3 tests/+1 suite over the pre-feature baseline —
measured at a throwaway checkout of the commit just before this feature started — is exactly
`src/ffmpeg/runner.spec.ts`, the one REQ-4 test this feature owed and T013 wrote; nothing else moved),
`web` typechecks at 0 errors and `check-messages` confirms no `en`/`es` drift at 600 keys — all
measured live via a disposable PR (dientuki/perceptor#13) that also proved the new `comments` CI job:
appending the AC-2 Spanish comment failed only that job (`services/api/src/app.module.ts:70`), the
other five passed, and `release.yml`'s `build` (needs `verify`, which is `ci.yml`) never ran since it
gates on a tag push, not a PR. All 17 acceptance criteria carry a tick with real command output as
evidence (the AC-7 tree-wide grep surfaces three lines inside Article IX test-header prose with no
`Spec NNN,` on that exact line — REQ-1b's inline exception, not a violation; `bin/comments` itself,
which groups multi-line comments before checking, passes them clean). `## Current state` moved to
this file (you are reading the result); the root `CLAUDE.md` lost "the eleven rules" (the constitution
holds twelve articles and growing) and gained a `bin/comments` row plus a Comments convention entry.
REQ-12's 35 Spanish `it`/`describe` strings and REQ-13's three stale `CLAUDE.md` passages pointing at
collapsed comments are both done. Not run: nothing — every AC rests on command output pasted during
this implementation, not a deferred live pass.

## 2026-10-03 — `085-dependency-update-cadence`

`.github/dependabot.yml` now watches five ecosystems (`npm` at each of `services/api`, `services/web`, `services/worker`; `github-actions` at `/`; `docker` across all five service Dockerfiles plus `docker-compose.yaml`), every one opening PRs against `dev` and the `docker` one excluding the project's own `ghcr.io/dientuki/perceptor-*` images. `ci.yml` gained an `audit` job (`tools/audit/check.mjs`, invoked locally via the new `bin/audit`) that reconciles each service's production `npm audit` against `tools/audit/allowlist.json` and fails the build on any unallowlisted `high`/`critical` finding, a stale allowlist entry, or an entry with no reachability argument — sitting inside `release.yml`'s existing `verify` → `build` chain, so a tag cannot publish past it (confirmed live: a scratch tag pinning `next` back to a vulnerable version failed `verify` and left `build`/`merge` skipped, publishing no image). Measured outcome: `api`'s production advisory count dropped from 15 to 6, all six now accepted and documented in `tools/audit/allowlist.json` (the remaining Prisma-family transitives have no fixed release upstream; reachability rests on the `perceptor-net` bridge carrying no external traffic); `web` dropped from 4 to 0 via `next` 16.2.12 → 16.3.8; `worker` stays at 0, untouched. No pipeline stage changed status — this feature is process, not product. **Re-run the checks rather than trusting these numbers** — they exist so an agent can prove a change added nothing, not as a fact to cite.

## 2026-10-03 — `084-landing-page-i18n`

the public landing page (`site/index.html`) is now generated from `tools/site/template.html` plus one flat string catalog per locale (`tools/site/en.json`/`es.json`) via the new `bin/site`, with `site/es/index.html` published alongside it — no pipeline stage changed status, `git diff --stat services/` is empty, no migration, `schema.gql` untouched. A `site` job in `.github/workflows/ci.yml` regenerates and diffs `site/` on every push/PR so the committed output can't go stale unnoticed; `.github/workflows/pages.yml` is unchanged — it still just uploads `site/` as-is.

## 2026-10-02 — `083-multi-arch-images`

`git diff --stat services/` is empty, no migration, no `schema.gql` delta — the same posture as `082`, since this feature crosses no service boundary either. `.github/workflows/release.yml`'s single `build-and-push` job is now `build` (a `service × platform` matrix, ten legs, each pushing by digest only, native on `ubuntu-24.04-arm` for `linux/arm64` and `ubuntu-latest` for `linux/amd64`) and `merge` (a matrix over the five services, `needs: build`, assembling each one's two digests into one manifest list with `docker buildx imagetools create` and applying both tags) — confirmed by parsing the file (`jobs` keys are exactly `verify`/`build`/`merge`, the `build` matrix expands to ten legs, no `tags:` key inside `build`, `merge` declares `needs: build`, and the digest artifact name carries both `matrix.service` and the platform). `install.sh`'s preflight block gained a fourth check reusing the same `docker info` call `082` already made (`--format '{{.Architecture}}'`), confirmed with `DOCKER_HOST=unix:///nonexistent.sock bash install.sh` still printing `082`'s exact engine message and not an architecture one, and a scratch copy with the captured value hand-substituted to an unsupported one printing the detected value and the supported list — both exiting `1` and leaving the directory empty. **AC-1 to AC-5 need a real release-candidate tag pushed to GitHub and AC-2, AC-3, AC-3b and AC-6c need an Apple Silicon machine — none of that has been run from this development host, which has no `binfmt`/QEMU registered and cannot emulate arm64 even for a smoke test.** Push a release tag and run the manual pass in `plan.md` § Verification before telling anyone the Mac install works.

## 2026-10-02 — `082-docker-engine-preflight`

there is nothing to measure on the service side — `git diff --stat services/` is empty, no migration, no `schema.gql` delta, so the api/worker/web numbers above still stand untouched. What this feature is verified by instead is its own acceptance criteria, all runnable: `for f in bin/*; do [ -f "$f" ] && bash -n "$f"; done` and `bash -n install.sh` parse clean; `DOCKER_HOST=unix:///nonexistent.sock` against `install.sh` (in an empty directory, which stays empty), `bin/install`, `bin/dev`, `bin/prod`, `bin/build`, `bin/cli`, `bin/log` and `bin/stop` prints the engine message and exits non-zero; `bin/log db` and `bin/cli db sh -c 'echo inside-container-ok'` are unaffected with the engine up; `. bin/_docker.sh && compose_project_name` prints `perceptor`, which is the REQ-8 regression — it used to print `perceptor-`, so `install.sh`'s guard against installing fresh over an existing `perceptor_mariadb_data` volume had never once fired. `bin/stop` was verified against a dry-run copy with its two mutating lines echoed (the development host had a second live install under project `ptor`); AC-9, `bin/stop` followed by `bin/dev`, has not been run.

## 2026-09-28 — `080-installable-pwa`

`bin/cli web npx --no tsc --noEmit` reports 0 errors, `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 600 keys, and `git diff --stat services/api services/worker` is empty (no pipeline stage changed, no contract delta — REQ-3's "cache nothing but `/offline`" and NFR-1's "no new dependency" both hold as written).

## 2026-09-28 — `079-mobile-legibility-pass`

`web` typechecks at 0 errors, `bin/npm web run build` exits 0, `check-messages` confirms no drift at 594 keys (this feature added no string — the 594 reflects `078`, landed just before it), and `grep -rEn "text-xs|text-theme-xs" services/web/src` returns nothing tree-wide. No pipeline stage changed status; `git diff --stat services/api services/worker` empty, no migration, `schema.gql` untouched. The live pass ran at 375px and 1280px, both themes, every route this table lists plus `/calendar`, `/downloads`, `/preferences`, `/settings` and its six tabs, `/users` and its modals, `/login`, and the season-accordion/torrent-search/import modals — no page-level horizontal scroll, no rendered text below 14px, and (after six follow-up touch-target fixes the task breakdown had missed — the shared modal close button, `MediaCarousel`'s arrows, the calendar's own toolbar buttons, a sixth form primitive `Checkbox.tsx`, and one icon-link from `078`) no interactive control under 44×44 below 768px except a documented, out-of-scope exception (an individual calendar event pill inside a 7-column day-grid at 375px, which would need a calendar redesign to enlarge). `AC-6` (iOS Safari zoom) is discharged structurally — no `<input>`/`<textarea>`/`<select>` renders below 16px anywhere — and recorded as unverified on a physical device, not as passed.

## 2026-09-27 — `the CI pass (no spec, Article VII`

`api` 887/62 suites, `worker` 314/26 suites, all green; `worker`'s three long-standing `src/ffmpeg/` failures are gone — the ANIME CRF test now expects 22 (`057` keeps CRF independent of `contentKind`), and `ffmpeg/1.json`/`2.json` were regenerated to the `058` rules (colour tags on every AV1 output, `force_divisible_by=2`, plain `AV1` title). `auth-error-keys.spec.ts` no longer depends on the container's `JWT_SECRET`. `.github/workflows/ci.yml` runs typecheck plus tests for `api`/`worker` and typecheck plus `check-messages` for `web` on push to `master` and on pull requests; `release.yml` now needs it, so a tag cannot publish images that failed it. Not in CI: `web`'s `next build` (the release's Docker build covers it) and `biome check`, which fails on formatting in existing `web` files.

## 2026-09-27 — `077-title-detail-three-column-layout`

`web` only — `web` typechecks at 0 errors, `bin/npm web run build` exits 0, `check-messages` confirms no drift at 568 keys; no pipeline stage changed status; `git diff --stat services/api services/worker` empty, no migration, `schema.gql` untouched.

## 2026-09-26 — `076-automatic-movie-acquisition`

`api` 883/62 suites, 0 typecheck errors, one migration (`add_user_acquisition_windows`), `schema.gql` gains exactly `acquireTheatrical`/`acquireDigital`/`acquirePhysical` on `UserPreferences` and `setAcquisitionWindows`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, `check-messages` confirms no drift at 560 keys. `worker` untouched (`git diff --stat services/worker` empty).

## 2026-09-26 — `075-movie-refresh-sweep`

`api` 844/60 suites, 0 typecheck errors, `prisma migrate status` up to date with one new migration (`add_movie_release_windows`, five nullable `Movie` columns), `schema.gql` untouched (no GraphQL delta), `git diff --stat services/web services/worker` empty. The live pass (a real TMDB key, one film) confirmed AC-2, AC-3, AC-4, AC-11 and AC-12; AC-1, AC-5 to AC-10 have not been run live.

## 2026-09-26 — `074-show-refresh-sweep`

`api` 817/58 suites, 0 typecheck errors, one migration (`Show.tmdbStatus String?` — `git status --short services/api/prisma` shows a modified `schema.prisma` and one new migration directory), `schema.gql` diff empty (no contract change). `web`/`worker` untouched. The live pass (AC-1 to AC-11) has not been run: the dev stack has no series and `shows_enabled` is off.

## 2026-09-26 — `073-automatic-episode-acquisition`

`api` 806/57 suites, 0 typecheck errors, no migration, `schema.gql` carries exactly `ReleaseRanking`, `ranking`/`candidate`/`candidateRank` on `TorrentResult` and `movieId`/`seasonId`/`episodeId` on `searchTorrents`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, `check-messages` confirms no drift at 557 keys (`worker` untouched). Only AC-1 was confirmed live.

## 2026-09-26 — `072-plex-media-server`

`api` 756 tests pass across 57 suites, 4 further suites fail to parse (`acquire-episodes.task.spec.ts`, `ranking-context.service.spec.ts`, `scheduler.service.spec.ts`, `settings.resolver.spec.ts`, a Jest transform error through `uploads.service.ts`, the same at `HEAD` before this pass); 0 typecheck errors on `api`, `web` and `worker`; `git status --short services/api/prisma` empty (no migration), `schema.gql` carries `defaultPort`/`credentialLabel`/`credentialHelpUrl` on `MediaServerOption` and `libraryLayout: String!` on `EncodeJobDetails`. `web` `check-messages` confirms no drift at 557 keys. `worker` 314 tests, 311 passing — the same 3 pre-existing `src/ffmpeg/` failures. AC-1 to AC-11 and AC-13 have not been run (T014 skipped, no Plex); AC-12 rests on its unit test.

## 2026-09-25 — `071-tmdb-key-onboarding`

`api` 735/52 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `catalogKeyConfigured: Boolean!` on `MediaCapabilities`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 553 keys (`worker` untouched). The live pass on the dev stack as admin confirmed AC-1, AC-3, AC-4 and AC-5; AC-2 and the non-admin half of AC-7 have not been run (no non-admin login), and AC-6 is partial (signup, login and API-terms answer 200; `/settings/api` needs a TMDB login).

## 2026-09-25 — `070-subtitle-format-selection`

`api` 726/52 suites, 0 typecheck errors, `git status --short services/api/prisma` shows only `prisma/seeds/settings.ts` (no migration), `schema.gql` gains `allowedSubtitleFormats: [String!]!` on `EncodeJobDetails` (its diff also carries `069`'s unrelated changes). `web` typechecks at 0 errors, `bin/npm web run build` completes, `check-messages` confirms no drift at 534 keys. `worker` typechecks at 0 errors, `bin/npm worker run build` exits 0, `bin/npm worker test` 290 tests across 24 suites, 287 passing — the same 3 pre-existing `src/ffmpeg/` failures recorded under `058`; `git diff --stat services/worker/ffmpeg` empty. A browser pass on Settings → Compression confirmed AC-1, AC-2 (defaults, locking that keeps state, the image group unlocking) and the settings half of AC-3 (an empty text list saved through the UI, persisted as `''`, survived `docker compose restart api` and a reload). AC-3's encode half, AC-4, AC-5 and AC-6 to AC-10 have not been run: there is no `ProcessJob`, no source file with ASS/PGS subtitles, and no admin token for a raw `updateSettings` call (AC-4 rests on its unit tests).

## 2026-09-25 — `069-title-refresh`

`api` 716/51 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `refreshMovie`, `refreshShow`, `TitleRefresh`, `RefreshCatalogOutcome` and `RefreshMediaServerOutcome`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 534 keys (`worker` untouched). The live pass ran on a dev stack with one film, no media server and one user: AC-1, AC-3, AC-8, AC-9 and AC-10 were confirmed on `/movies/<id>` (AC-10 under `en` only); AC-2, AC-4 to AC-7, AC-5c and AC-11 have not been run (no series, Jellyfin, delivered title or second user). A refresh rewrites `overview` in TMDB's default language, whatever locale the title was registered in.

## 2026-09-20 — `067-title-removal`

`api` 678/51 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `TitleRemoval`, `Mutation.removeMovie`/`removeShow` and `Movie.otherOwners`/`Show.otherOwners`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 498 keys (`worker` untouched, NFR-4). The live two-user manual pass has not been run.

## 2026-09-20 — `066-https-local-ca`

`api` 661/50 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `useHttps: Boolean!` on `EnvironmentInfo`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 488 keys (`worker` untouched). The certificate step was verified live on the dev stack (AC-1, AC-3, AC-5, AC-6, AC-7, AC-10, AC-11); the browser-side pass (AC-2, AC-4, AC-4b, AC-8, AC-9) and `install.sh` end to end have not been run.

## 2026-09-20 — `065-pipeline-error-resume`

`api` 657/50 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `DownloadError`, `Download.lastError`, `Download.retryable` and `Mutation.sourceScanFailed`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 484 keys. `worker` typechecks at 0 errors, `bin/npm worker run build` exits 0, and `bin/npm worker test` runs 253 tests across 23 suites, 250 passing — the same 3 pre-existing `src/ffmpeg/` failures recorded under `058`. The live manual pass (AC-1 to AC-12) has not been run.

## 2026-09-19 — `064-global-downloads-page`

`api` 618/50 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `showId`, `showTitle`, `owned` on `Download` plus `downloads` and `activeDownloadCount` on `Query`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 455 keys (`worker` untouched). The live manual pass on `/downloads` with two users has not been run.

## 2026-09-19 — `063-downloads-panel-filters`

`api` 609/50 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly `seasonNumber: Int` on `Download`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 446 keys. `worker` untouched. The downloads panel now has completed/working/error filters, orders by last activity and sits inside the detail card; a season-pack row's name is built by `web` from `seasonNumber`. The live manual pass (AC-1 to AC-9) has not been run.

## 2026-09-19 — `062-release-calendar`

`api` 603/50 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` diff is exactly the `calendar` query, `CalendarEntry` and `CalendarEntryKind`. `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 442 keys. `worker` untouched. The live manual pass on `/calendar` has not been run.

## 2026-09-19 — `060-duplicate-torrent-add`

`api` 559/46 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration), `schema.gql` not in the diff. `web`/`worker` untouched. The live manual pass (AC-1 to AC-7 against a running stack) has not been run.

## 2026-09-17 — `059-season-pack-acquisition-ui`

`api` 536/46 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration — NFR-1, every column REQ-7 needs already existed). `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 428 keys. `worker` untouched (`git diff --stat services/worker` empty, NFR-4). `schema.gql` diff is exactly the one mutation in `spec.md`'s contract delta, `addTorrentToSeason`. Manual pass on `/shows/<id>` confirmed AC-1, AC-2, AC-6 and AC-8 live against a running stack (season header buttons, a season magnet lifting aired episodes to `QUEUED` while future ones stayed `MISSING`, the "already attached" refusal naming the film, and episodes reverting on delete); AC-3/AC-5/AC-7 rely on the same unchanged `attachTorrentSource`/scan pipeline already covered by `013`'s and this feature's own unit tests rather than a live end-to-end run. **AC-9 surfaced, and this pass fixed, a pre-existing, unrelated bug**: `services/web/src/lib/graphql-error.ts`'s `translateGraphQLError` did `JSON.parse` on `extensions.i18n.params`, but `api` sends `params` as a plain object, never `JSON.stringify`'d — every keyed error with params (`error.season.not_found`, `error.magnet.already_attached`, and any pre-`059` error carrying params, e.g. `addMagnetToMovie`'s) silently fell back to English regardless of UI locale; a param-less key already translated correctly. Confirmed present on the pre-`059` movie path too, so not a regression this feature introduced — fixed as a direct one-file change (no spec needed, Article VII: single service, no schema/contract change) rather than left as debt: `GraphQLErrorLike.params` retyped to `Record<string, unknown>`, the `JSON.parse` removed. Re-verified live in `es` afterward.

## 2026-09-16 — `058-compression-resolution`

— and again 2026-09-16 after `058-compression-resolution` spec 0.5.0's REQ-17 (empty `PERCEPTOR_SOURCE` on uploaded files, found validating the feature against real logs): `worker` typecheck (`bin/cli worker npx --no tsc --noEmit`) now reports **0 errors** — the two `src/metadata/container-tags.spec.ts` `TS2554` errors recorded under `052` above are resolved, not merely unchanged. `bin/npm worker run build` exits 0; `bin/npm worker test` runs 248 tests across 22 suites, 245 passing — the same 3 pre-existing, unrelated `src/ffmpeg/` failures noted just above, confirmed unchanged; `git diff --stat services/worker/src/paths services/worker/src/ffmpeg` empty.

## 2026-09-16 — `058-compression-resolution`

`api` 517/46 suites, 0 typecheck errors, `git status --short services/api/prisma` shows only `prisma/seeds/settings.ts` modified (no migration — NFR-4, `compression_resolution` already existed). `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift at 423 keys. `worker` typecheck reports the same 2 pre-existing `src/metadata/container-tags.spec.ts` errors noted under `052` above and no others; `bin/npm worker run build` exits 0; `bin/npm worker test` runs 244 tests across 22 suites, 241 passing — the 3 failures are the pre-existing `buildCommand.spec.ts` CRF mismatch plus the stale `ffmpeg/1.json`/ `2.json` corpus cases in `cases.spec.ts`, both confirmed unrelated and explicitly out of scope for this feature (spec § Out of Scope; the corpus predates the rule this feature replaced and is not a reference for it).

## 2026-09-14 — `056-shorts-runtime-classification`

`api` 483/44 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no migration — `Movie.isShort` already existed). `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift (`worker` untouched by this feature, deliberately — no pipeline stage changed, only who/what decides `Movie.isShort` at registration).

## 2026-09-14 — `055-environment-panel`

`api` 477/44 suites, 0 typecheck errors, `git status --short services/api/prisma` empty (no Prisma model, no migration). `web` typechecks at 0 errors, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs` confirms no `en`/`es` drift (`worker` untouched by this feature — no pipeline stage changed, only the admin Settings screen's new read-only tab).

## 2026-09-11 — `054-interrupted-encode-recovery`

`api` 471/43 suites, 0 typecheck errors, one migration (`ProcessJob.recoveryCount Int @default(0)` — `git status --short services/api/prisma` shows a modified `schema.prisma` and one new migration directory). `worker` `bin/npm worker run build` exits 0 and `bin/npm worker test` runs 181 tests across 20 suites, 179 passing — same 2 pre-existing `src/ffmpeg/` failures as above, confirmed unchanged; `worker` typecheck reports the same 2 pre-existing `src/metadata/container-tags.spec.ts` errors noted under `052` above and no others (`web` untouched by this feature).

## 2026-09-11 — `053-downloads-panel-repair`

`api` 460/42 suites, 0 typecheck errors, one migration (`ProcessJob.encodeSpeed Float?` plus the `infoHash` lowercase data backfill — `git status --short services/api/prisma` shows a modified `schema.prisma` and one new migration directory). `web` typechecks at 0 errors and `bin/npm web run build` exits 0. `worker` `bin/npm worker run build` exits 0 and `bin/npm worker test` runs 178 tests across 20 suites, 176 passing — same 2 pre-existing `src/ffmpeg/` failures as above, confirmed unchanged; `worker` typecheck reports the same 2 pre-existing `src/metadata/container-tags.spec.ts` errors noted under `052` above and no others.

## 2026-09-11 — `052-deselected-torrent-files`

`api` 454/42 suites, 0 typecheck errors, no Prisma migration (`git status --short services/api/prisma` empty). `worker` `bin/npm worker run build` exits 0 and `bin/npm worker test` runs 175 tests across 20 suites, 173 passing — same 2 pre-existing `src/ffmpeg/` failures as above, confirmed unchanged. `worker` typecheck (`bin/cli worker npx --no tsc --noEmit`) reports 2 errors in `src/metadata/container-tags.spec.ts` (`TS2554: Expected 3 arguments, but got 2`) — confirmed via `git stash` to already exist on `master` at the tip of `051-language-track-titles`, before this feature touched anything; likely a spec left stale when `051` changed `buildContainerTitle`/ `buildSourceTag`'s signature. Not fixed here — `src/metadata/` is untouched by `052`, and the error does not affect `bin/npm worker run build` (which excludes `*.spec.ts`). Worth a follow-up.

## 2026-09-10 — `051-language-track-titles`

`api` 447/42 suites, `worker` typechecks at 0 errors, `bin/npm worker run build` exits 0, and `bin/npm worker test` runs 168 tests across 19 suites, 166 passing (the 2 failures are the same pre-existing, unrelated ones recorded above under `047-source-deletion` — the stale `ffmpeg/2.json` track-title string and the `buildCommand.spec.ts` CRF mismatch — confirmed still exactly those two and no others)

## 2026-09-09 — `048-shorts-category`

`api` 436/40 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0 (`worker` untouched by that feature, deliberately — NFR-2 makes an untouched worker the mechanism by which `outputRoot` stays a resolved string the worker cannot tell a short from a feature film by)

## 2026-09-08 — `047-source-deletion`

`api` 414/39 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0, `worker` typechecks at 0 errors, `bin/npm worker run build` exits 0, and `bin/npm worker test` runs 164 tests across 18 suites, 162 passing (the 2 failures are pre-existing and unrelated — the stale `ffmpeg/2.json` track-title string above, plus a CRF mismatch in `src/ffmpeg/buildCommand.spec.ts`, both confirmed present at `HEAD` before this feature touched anything, in `src/ffmpeg/` territory this feature does not own)

## 2026-09-04 — `046-encode-metadata-tags`

`worker` typechecks at 0 errors, `bin/npm worker run build` exits 0, and `bin/npm worker test` runs 157 tests across 17 suites, 156 passing (`api`/`web` untouched by that feature; the one failure is the pre-existing, unrelated stale track-title string in `ffmpeg/2.json` first recorded under `039-per-title-language-split` above, still present and still out of scope here)

## 2026-09-04 — `045-media-type-availability`

`api` 390/39 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0 (`worker` untouched by that feature, deliberately — NFR-5 makes an untouched worker the mechanism by which a title already in flight finishes even after its type is disabled mid-pipeline)

## 2026-09-04 — `044-settings-screen-polish`

`api` 363/37 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0 (`worker` untouched by that feature, deliberately — no pipeline stage changed, only the admin Settings screen and the `/preferences` torrent-group catalog it feeds)

## 2026-09-03 — `043-pipeline-status-normalization`

`api` 361/37 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0 (`worker` untouched by that feature, deliberately — no pipeline stage changed status, the reporting layer above them did)

## 2026-09-03 — `042-encode-global-language-preferences`

`api` 342/36 suites (`worker`/`web` untouched by that feature)

## 2026-09-03 — `041-episode-info-refresh`

`api` 336/36 suites (`worker`/`web` untouched by that feature)

## 2026-09-03 — `035-scheduled-tasks`

`api` 331/35 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0 (`worker` untouched by that feature)

## 2026-09-02 — `040-indexer-search-cache`

`api` 321/34 suites (`worker`/`web` untouched by that feature)

## 2026-09-02 — `039-per-title-language-split`

`api` 313/33 suites, `worker` 151/152 tests across 16 suites (one pre-existing, unrelated failure in `src/ffmpeg/cases.spec.ts` — a stale expected track-title string in the `2.json` corpus fixture, confirmed present at `HEAD` before this feature touched anything; not fixed here since `params.ts` was explicitly out of scope), `web` typechecks at 0 errors and `bin/npm web run build` exits 0

## 2026-09-02 — `021-user-preferences`

`api` 308/33 suites, `web` typechecks at 0 errors and `bin/npm web run build` exits 0 (`worker` untouched by that feature)

## 2026-09-01 — `038-encode-report-durability`

`api` 301/32 suites (`worker` untouched by that feature)

## 2026-09-01 — `037-indexer-result-loss`

`api` 294/32 suites (`worker` untouched by that feature)

## 2026-08-31 — `034-jellyfin-library-reconciliation`

`api` 285/31 suites (`worker` untouched; `web` has no test suite — see `services/web/CLAUDE.md`)

## 2026-08-28 — `033-billboard-and-navigation`

`api` 256/28 suites (`worker` untouched by that feature)

## 2026-08-27 — `028-users-screen-refactor`

All three services typecheck clean (0 errors) and `bin/npm web run build` exits 0, measured 2026-08-27 after `028-users-screen-refactor`. Test counts then: `api` 217/23 suites, `worker` 93/12 — remeasured 2026-08-28 after `032-optional-compression`: `api` 249/26 suites, `worker` 140/15 suites
