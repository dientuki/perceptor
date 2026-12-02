---
title: Spotify playlist import — Tasks
last_updated: 2026-12-01
status: Done
---

# TASKS: Spotify playlist import (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` | Which subagent owns the task. Exactly one per task. |
| `[docs]` | Documentation and the live pass. Owned by the orchestrator. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

There is no `[worker]`, `[music]` or `[infra]` task. The feature touches no container, no queue
payload and no image: acquisition goes through `126`'s `acquireTrack` unchanged.

Rules that cross services without being in the SDL live in `plan.md` § Contract Freeze, which every
agent reads:

- `position` **and** `spotifyTrackId` name an entry;
- `match` is derived;
- `musicPlaylists` returns `entries: []`.

The `web` tasks run in series because they share `messages/{en,es}.json` and
`src/actions/music-playlists.ts`.

## Tasks

### Group 0 — contract reference

- [x] **T001** `[docs]` Add a `## 129 — Spotify playlist import` section to
      `docs/spec/graphql-contract.md`, in the style of the `128` section. It covers:
      - the two enums, the two object types and the extra entry fields;
      - the two queries and five mutations, with `spotifyTrackId` on both entry mutations and why;
      - the derived `match` rule;
      - `entries: []` from the list query;
      - the six new `error.music.playlist_*` keys and what `web` does with each.

      *Done when:* `grep -n "## 129" docs/spec/graphql-contract.md` finds the section. The `M5` row
      of `docs/spec/music/README.md` links the spec, which is already done, and
      `M5-spotify-playlist-import.md` is still in place.

### Group 1 — `api`: schema, readers, matcher, run, contract

- [x] **T002** `[api]` Schema, migration and error keys (`api/plan.md` steps 1–2).
      - Add `MusicPlaylistSyncState`, `UserMusicPlaylist`, `UserMusicPlaylistEntry`,
        `SpotifyTrackMatch` and `UserMusicPlaylistRemoval`, with the back-relations on `User` and
        `MusicTrack`.
      - Create the migration with `bin/npm api run prisma:migrate --name music_playlists`.
      - Add the six `MUSIC_PLAYLIST_*` keys to `src/i18n/error-keys.ts` and
        `src/i18n/messages.en.ts`.
      - Add the four models to `testing/music-prisma.fake.ts`, including the
        `MusicTrack` → `SpotifyTrackMatch` cascade.

      *Done when:*
      - `git status services/api/prisma/` shows `schema.prisma` and a new `*_music_playlists`
        migration;
      - `bin/mysql -e 'show tables like "%playlist%"; show tables like "spotify_track_matches"'`
        lists the four tables;
      - `bin/cli api npx --no tsc --noEmit` is clean.
- [x] **T003** `[api] [P]` Spotify embed reader (steps 3–4): `src/clients/spotify-embed/`
      `playlist-reference.ts`, `parse.ts` and `client.ts`.
      - Write `parse.spec.ts`, over a trimmed saved real page in `testing/fixtures/` and its mutated
        copies, and `playlist-reference.spec.ts`. Both open with the Article IX header.
      - The client sends no cookie, no `Authorization` and a fixed generic User-Agent. One spec case
        asserts this on the injected `fetch`'s request (AC-17).

      → T002

      *Done when:*
      - `bin/npm api test -- spotify-embed` passes;
      - removing any single required-field check from `parse.ts` makes a case fail (fault
        injection, noted in the report);
      - the warn line names the missing field path and holds no HTML.
- [x] **T004** `[api] [P]` MusicBrainz recording search and matcher (steps 5–6).
      - Add `MusicBrainzClient.searchRecordings` (+ types, mappers), through the existing gate.
      - Add `src/music-playlists/recording-match.ts`, with the normalizer copied from
        `services/music/src/match/score.ts` and a `// Spec 129, REQ-4` locator.
      - Write `recording-match.spec.ts` with the cases in `api/plan.md` § Tests.
      - Add one `client.spec.ts` case: gate spacing, and a 400 that maps to `[]`.

      → T002

      *Done when:* `bin/npm api test -- recording-match musicbrainz` passes, and dropping the
      reverse version-marker check makes the live-vs-studio case fail.
- [x] **T005** `[api] [P]` Removal marks (step 9).
      - Add `src/music/playlist-removal-marks.ts`'s `markRemovedForCaller`.
      - Call it as the first statement of `removeAlbum`'s and `removeArtist`'s transactions in
        `music-library.service.ts`.
      - Extend `music-library.service.spec.ts` with three cases: caller-only marks, marks written
        before the last-owner cascade, and `removeArtist` marking every album.

      → T002

      *Done when:* `bin/npm api test -- music-library` passes, and moving the call after the
      `musicAlbum.delete` makes the last-owner case fail.
- [x] **T006** `[api]` Background run and service (steps 7–8).
      - `playlist-run.service.ts`: the `music:playlist:<id>` claim with per-entry refresh and the
        boot release. The per-entry body is REQ-10b skip → shared match or search → `addAlbum` →
        `matchInEdition` → match create (`P2002`-tolerant, never over `chosenByUser`) →
        `acquireTrack`. NFR-5 and REQ-13 handle errors.
      - `music-playlists.service.ts`: import, sync, remove, list, get with resume, `setEntryTrack`,
        `restoreEntry` and the entry projection.
      - `music-playlists.service.spec.ts`, with every case in `api/plan.md` § Tests.

      → T003, T004, T005

      *Done when:* `bin/npm api test -- music-playlists` passes. The report names a fault injection
      for each of these: the stale-`spotifyTrackId` guard, the `chosenByUser` guard, the mark skip,
      and the "no write before a successful read" rule.
- [x] **T007** `[api]` Resolver, entities and module (step 10).
      - Add `music-playlists.resolver.ts`, `entities/` and `music-playlists.module.ts`, and register
        the module in `app.module.ts`.
      - Batch-load entries in `musicPlaylist`. `musicPlaylists` returns `entries: []`.
      - Gate every operation except `removeMusicPlaylist` with `assertMusicEnabled()`.

      → T006

      *Done when:*
      - after `api` boots, `src/schema.gql` contains exactly `spec.md`'s SDL for `129`, checked
        with `git diff services/api/src/schema.gql`;
      - `bin/cli api npx --no tsc --noEmit`, `bin/npm api test`, `bin/npm api run lint` and
        `bin/comments api` are all clean;
      - a GraphQL call `importMusicPlaylist(url: "https://open.spotify.com/album/x")` answers
        `extensions.i18n.key = error.music.playlist_url_invalid`.

### Group 2 — `web`: consumers

Everything here depends on T007: the contract must be produced before it is consumed.

- [x] **T008** `[web]` Types and actions (`web/plan.md` step 1).
      - Add the playlist types in `src/types/music.ts`.
      - Add `src/actions/music-playlists.ts`, with two render-time reads and five client actions.
        Their result unions cover every key in `spec.md`'s error table.

      → T007

      *Done when:* `bin/cli web npx --no tsc --noEmit` is clean, and each action's union names
      `playlist_url_invalid`, `playlist_not_found`, `playlist_unavailable`, `not_available`,
      `playlist_entry_not_found` and `type_disabled` where `spec.md` says it can occur.
- [x] **T009** `[web]` Import bar and playlists list (steps 2–3).
      - `PlaylistImportBar` on `/music`, with `YoutubeNoticeModal` first, inline errors, the input
        kept on error and the REQ-14 hint.
      - A "Playlists" link beside the view switch.
      - `/music/playlists` with `PlaylistCard`s, gated on `musicEnabled`.
      - The `es`/`en` copy for these.

      → T008

      *Done when:*
      - pasting a public playlist link lands on `/music/playlists/<id>`;
      - an album link shows the `playlist_url_invalid` message under the bar with the text still in
        the input;
      - with music off, `/music/playlists` is 404;
      - a fresh browser profile sees the YouTube notice before the first import.
- [x] **T010** `[web]` Playlist page (steps 4–5).
      - `/music/playlists/[id]` + `not-found.tsx`, with the header, the "Ver en Spotify" link, the
        counts, the state badge and `lastError` via `DownloadErrorLine`.
      - The truncation notice and the syncing notice: `DiscographyPendingNotice` generalized, or a
        sibling.
      - `PlaylistSyncButton` (inline errors) and `RemovePlaylistButton` (confirmation stating that
        albums and downloads stay).
      - `PlaylistEntryRow` with the matched, unmatched + `/search` link, pending and
        removed-from-library + Volver a agregar variants (notice first), and "Elegido a mano".
      - The copy.

      → T009

      *Done when:* on a live playlist the page shows each variant that exists in it. Another user's
      playlist id renders the not-available page. Sync with Spotify blocked shows
      `playlist_unavailable` and keeps the entries on screen.
- [x] **T011** `[web]` Correction dialog (step 6).
      - `PlaylistEntryCorrectionModal`: a prefilled search via `searchMusicForPage`, add the album
        via `addMusicAlbumAction` when it is not owned, list its tracks via `getMusicAlbum`, then
        submit `setMusicPlaylistEntryTrackAction` with the row's own `spotifyTrackId`.
      - The YouTube notice shows before submit.
      - `not_available` and `playlist_entry_not_found` render in the dialog, and the latter offers
        Sync.
      - The copy, and the `web` `CLAUDE.md` section (`web/plan.md` step 8).

      → T010

      *Done when:*
      - correcting an entry shows it "Elegido a mano" with the new album after the dialog closes;
      - a Sync in another tab between opening and submitting the dialog gives the
        `playlist_entry_not_found` message inside the dialog;
      - `bin/npm web run lint` and `bin/comments web` are clean.

### Group 3 — measurement, verification and docs

- [x] **T012** `[api]` Matcher corpus (REQ-4, `plan.md` § Verification).
      - Add a fixture corpus under `src/music-playlists/testing/` from about 10 real public
        playlists, with a hand-checked expected release group per entry.
      - Add a spec that runs `recording-match.ts` over recorded MusicBrainz responses for them. It
        must never hit the network in CI.
      - Report the precision and recall per threshold.

      → T004

      *Done when:* `bin/npm api test -- recording-match` passes with the corpus, and the report
      gives the numbers together with any threshold change it recommends.
- [x] **T013** `[docs]` Amend `spec.md` REQ-4 with T012's numbers (`spec_version` bump, an
      Amendments section like `126`'s 0.1.2). If a threshold changed, re-brief `api` with a
      follow-up fix.

      → T012

      *Done when:* `spec.md` carries the measured precision/recall and the final thresholds.
- [x] **T014** `[docs]` Update the docs:
      - the root `CLAUDE.md`: the "Register title in DB" row gains `129`'s second music entry point
        (paste a public Spotify playlist; embed page, 100-entry cap, shared match, removal marks);
      - `services/api/CLAUDE.md`'s module map: `music-playlists/`, `clients/spotify-embed/` and the
        new `MusicBrainzClient.searchRecordings`;
      - check `services/web/CLAUDE.md`'s section from T011;
      - a new `docs/spec/history.md` entry with the measurements.

      → T007, T011

      *Done when:* `grep -n "129" CLAUDE.md services/api/CLAUDE.md services/web/CLAUDE.md
      docs/spec/history.md` finds each entry.
- [x] **T015** `[docs]` Run the live manual pass in `plan.md` § Verification, walk AC-1 to AC-18
      (including AC-4b, AC-4c and AC-10b), and tick each box that was seen. Name the blocker of
      any that was not. Run `/pending-acs`. Set `status: Implemented` on `spec.md`, `plan.md` and
      both `<svc>/plan.md`, and `status: Done` here.

      → T013, T014

      *Done when:* every AC is ticked or carries a named blocker, and `bin/pending-acs --check` is
      clean.

### 0.2.0 — album and track links

The `0.1` tasks above are done and stay ticked. These implement `spec.md` 0.2.0 (REQ-1, REQ-14 to
REQ-17, NFR-2, `importSpotifyLink`) as planned in `plan.md` § 0.2.0 and each `<svc>/plan.md`
§ 0.2.0. The four `api` tasks share `src/music-playlists/` and run in one agent, in order; `web`
codes against the frozen SDL and may run beside them.

- [x] **T016** `[docs]` Extend `docs/spec/graphql-contract.md` § 129 with `SpotifyLinkKind`,
      `SpotifyLinkImport`, `importSpotifyLink`, the fill-by-kind rule, the new key
      `error.music.spotify_album_no_match`, the `{ artist, name }` params on the two no-match keys,
      and the new copy of the three existing keys.
      *Done when* the section shows all of it and `importMusicPlaylist` is still documented as
      playlist-only.
- [x] **T017** `[api]` Link reference parser and album/track embed parsers (`api/plan.md` § 0.2.0
      steps 1–2): `parseSpotifyReference`, `parseEmbedAlbum`, `parseEmbedTrack`,
      `SpotifyEmbedClient.album`/`track`, saved fixtures and mutated copies.
      *Done when* `bin/npm api test -- spotify-embed` passes with an artist link refused, both
      example albums and one track parsed, and each mutated fixture throwing `EmbedShapeError`
      naming its field.
- [x] **T018** `[api]` Release-group search and choice (step 3): `searchAlbumReleaseGroups`,
      `chooseAlbumReleaseGroup` with `ALBUM_VERSION_MARKERS`, the REQ-4 ordering shared rather than
      copied, recorded MusicBrainz answers. → T017
      *Done when* the new spec cases pass (both example albums chosen right, deluxe/plain both
      ways, namesake refused, none → `null`) and fail when the marker or artist check is removed.
- [x] **T019** `[api]` Lift `SpotifyTrackResolver` out of `PlaylistRunService` (step 4). → T018
      *Done when* every existing `music-playlists` spec and `recording-match.corpus.spec.ts` pass
      unchanged.
- [x] **T020** `[api]` `SpotifyLinkService`, `SpotifyLinkImport` entity, `importSpotifyLink`
      resolver, `MUSIC_SPOTIFY_ALBUM_NO_MATCH`, the new English copy, `services/api/CLAUDE.md`
      (step 5–6). → T019
      *Done when* `bin/cli api npx --no -- tsc --noEmit -p tsconfig.json` is clean, `bin/npm api
      test` is green, `bin/comments api` passes, and `git diff services/api/src/schema.gql` shows
      exactly `SpotifyLinkKind`, `SpotifyLinkImport` and `Mutation.importSpotifyLink`.
- [x] **T021** `[web]` Types, `importSpotifyLinkAction`, the bar (navigation by kind, the new keys
      inline, the no-match search link from `params`), catalog copy in both locales,
      `services/web/CLAUDE.md` (`web/plan.md` § 0.2.0). → T016
      *Done when* `bin/cli web npx --no tsc --noEmit` is clean, `bin/comments web` passes, both
      catalogs have the same keys, and lint adds no error to the 133 that predate it.
- [x] **T022** `[docs]` Root `CLAUDE.md` "Register title in DB" row: album and track links.
      → T020, T021
      *Done when* the row names 0.2.0's behaviour in one sentence.
- [x] **T023** `[docs]` Live pass `plan.md` § 0.2.0 Verification: walk AC-5 and AC-19 to AC-24,
      tick what holds, flip the statuses, append `docs/spec/history.md`, run `/pending-acs 129`.
      → T022
      *Done when* every 0.2.0 criterion is ticked or its blocker is written in `pending-acs.md`.

## Acceptance criteria → tasks

| AC | Produced by | Proven in |
| :-- | :-- | :-- |
| AC-1, AC-2 | T006, T007, T009, T010 | T015 |
| AC-3 | T003 (100-entry case), T010 | T003 spec, T015 |
| AC-4 | T006 (shared match reuse) | T006 spec, T015 |
| AC-4b | T006, T011 | T015 |
| AC-4c | T006 | T006 spec, T015 |
| AC-5 (0.2.0: artist link) | T017, T021 | T017 spec, T023 |
| AC-6, AC-7 | T003, T006, T010 | T006 spec, T015 |
| AC-8 | T003 | T003 spec |
| AC-9 | T006, T010 | T015 |
| AC-10, AC-11 | T006, T010 | T015 |
| AC-10b | T005, T006, T010 | T005/T006 specs, T015 |
| AC-12, AC-13 | T006 | T006 spec, T015 |
| AC-14 | T007, T010 | T015 |
| AC-15 | T007, T009 | T015 |
| AC-16 | T004 (gate), T006 | T015 |
| AC-17 | T003 | T003 spec |
| AC-18 | T009 | T015 |
| AC-19, AC-20 | T017, T018, T020, T021 | T020 spec, T023 |
| AC-21, AC-23 | T019, T020, T021 | T020 spec, T023 |
| AC-22 | T018, T020, T021 | T018/T020 specs, T023 |
| AC-24 | T017, T020 | T017 spec, T023 |

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
