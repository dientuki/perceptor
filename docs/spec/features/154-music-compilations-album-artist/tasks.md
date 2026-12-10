---
title: Music Compilations, Track Artists and "Aparece en" — Tasks
last_updated: 2026-12-10
status: Done             # Draft | In Progress | Done
---

# TASKS: Music Compilations, Track Artists and "Aparece en" (`tasks.md`)

## Legend

| Marker | Meaning |
| :-- | :-- |
| `[api]` `[web]` `[worker]` `[music]` `[infra]` | Which subagent owns the task. Exactly one per task — a task that needs two services is two tasks. |
| `[docs]` | Documentation only. Owned by the orchestrator, not a service agent. |
| `[P]` | May run in parallel with the other `[P]` tasks in the same group. |
| `→ Tnnn` | Blocked by that task. |

No `[music]` or `[infra]` task: the `music` container is not involved, and `ARTISTS` is written by
the worker's existing Python and mutagen.

The `api` tasks share `music-registration.service.ts`, `music-library.service.ts` and
`music-file-tags.ts` and are chained. The consumers need only the frozen contract to be written and
unit-tested, but nothing runs end to end before T013.

## Tasks

### Group 0 — constitution and contract docs

- [x] **T001** `[docs]` Amend `docs/constitution.md` Article XII through `/constitution`: the fourth
      exception gains two cases that start a full `144` retag without the owner pressing
      "Actualizar etiquetas" — an owner switching an album's compilation flag
      (`setMusicAlbumCompilation`, refused for a non-owner), and an administrator changing
      `music_compilations_album_artist` (`updateSettings`, `AdminGuard`), whose retags are started by
      the owed-retag sweep in `api`. Same bounds as the existing cases: audio never touched, adopted
      files never touched, checks before and after. Update the exception's **Check** list of
      operations that create retag items. Bump the constitution version.
      *Done when:* `grep -n "154" docs/constitution.md` shows the widened exception, its check lines
      and a new version-history row.
- [x] **T002** `[docs]` Append a `## 154 — Music compilations, track artists and "Aparece en"`
      section to `docs/spec/graphql-contract.md`: the SDL from `spec.md`, the new Setting key, the
      error table, and the rule that `worker` must select `tags { artists }` in both
      `musicFileDetails` and `musicRetagDetails` and never split a credit.
      *Done when:* the section exists and its SDL matches `spec.md` § GraphQL Contract Delta.

### Group 1 — api: schema, derivation, linking, contract

- [x] **T003** `[api]` Schema, migration `music_compilations_track_artists` and seed, per `plan.md`
      § Migrations: `MusicAlbum.compilation`, `retagOwedAt`, `retagOwedById`,
      `creditedArtistsBackfilledAt`; `MusicTrack.creditedArtists`; new `MusicTrackArtist`; the
      compilation backfill SQL (MusicBrainz *Various Artists* MBID, or `ITUNES`/`DISCOGS`/`SPOTIFY`
      artist named `Various Artists`/`Various`); seed `music_compilations_album_artist = Various
      Artists`.
      *Done when:* `bin/cli api npx prisma migrate status` is up to date and `bin/mysql -e "select
      count(*) from music_albums where compilation"` equals the count of the backfill's `where` run
      before the migration.
- [x] **T004** `[api]` `CatalogAlbum.compilation` and `CatalogTrack.artists` in
      `src/music/catalog/types.ts`, filled by the MusicBrainz, iTunes and Discogs mappers, the
      Spotify registrar (split the raw `artistLine` on `,`+U+00A0 **before** its whitespace
      normalization) and `spotify-album-tracks.ts`; `trackData()` stores `creditedArtists`;
      `createAlbum()` stores `compilation`. Mapper specs updated, including the measured
      `Seal, Mikey Dread`. → T003
      *Done when:* `bin/npm api test -- mappers spotify-album-registrar music-registration` is green
      and a new Apple *Various Artists* album row reads `compilation = 1`.
- [x] **T005** `[api]` New pure `src/music/track-artists.ts` (separation per source, normalization,
      REQ-11 resolution order) and its spec. → T004
      *Done when:* `bin/npm api test -- track-artists` is green, covering the ordinary-space comma
      kept whole, iTunes never split and an ambiguous name resolving to `null`.
- [x] **T006** `[api]` New `src/music/track-artist-links.service.ts` and its wiring: link a new
      compilation after `createAlbum` (non-`ITUNES` at once, `ITUNES` after
      `MusicEnrichmentService` settles it, enrichment also copying `artists` into
      `creditedArtists`); relink in `writeEdition`; artists created through `ensureArtist` with no
      discography; the album's own artist never linked. → T005
      *Done when:* `bin/npm api test -- track-artist-links music-enrichment music-library` is green,
      including "an `ITUNES` compilation has no link before enrichment" and "relink replaces".
- [x] **T007** `[api]` Setting `music_compilations_album_artist`: catalog kind `tag_text` (trim,
      1–255 characters), `error.setting.expected_album_artist` in `error-keys.ts`/`messages.en.ts`,
      and a changed value stamping `retagOwedAt`/`retagOwedById` on compilations holding a
      Perceptor-filed track (one `updateMany`). → T003
      *Done when:* `bin/npm api test -- settings.service` is green with blank and 256-character
      values refused and the same value marking nothing.
- [x] **T008** `[api]` Filing reads the flag: `albumFolder()` takes `compilation`,
      `buildMusicFileTags()` writes the Setting as `albumArtist` and `compilation` from the album,
      and `artists` from `creditedArtists`; `MusicFileTags.artists` added to the entity. → T004, T007
      *Done when:* `bin/npm api test -- music-file-tags library-path` is green, including an `ITUNES`
      compilation with no MBID filed under `Recopilaciones` and a flag flip after a filing keeping the
      stored folder.
- [x] **T009** `[api]` New `src/music-acquisition/music-owed-retag.service.ts`: one-minute cron and
      boot run calling `MusicRetagService.createRetag` per marked album, clearing the mark on success,
      keeping it when busy; any retag that starts clears `retagOwedAt`. → T007, T008
      *Done when:* `bin/npm api test -- music-owed-retag` is green (busy kept, idle started and
      cleared, one mark after two saves, removed album skipped).
- [x] **T010** `[api]` `MusicAlbum.compilation` field and `setMusicAlbumCompilation` through a new
      `src/music/music-compilation.service.ts`: `assertMusicEnabled`, ownership, lock, write, link
      when switched on, `createRetag` in the same transaction when a filed file exists, refusing with
      its key and rolling back the flag. → T006, T008
      *Done when:* `bin/npm api test -- music-compilation` is green, covering AC-8's refusal.
- [x] **T011** `[api]` Listing and reads: `appearanceArtistWhere`/`listedArtistWhere` in
      `music/ownership.ts`, used by the ARTISTS page (search included) and `findArtist` but not
      `removeArtist`; `holdersOf` counts `MusicTrackArtist`; field resolvers `MusicArtist.appearsOn`
      and `MusicTrack.artists` (empty for a non-compilation). → T006
      *Done when:* `bin/npm api test -- music-library` is green, covering an appearance-only artist
      listed for its owner only and `removeAlbum` keeping an artist that still has links.
- [x] **T012** `[api]` New `src/music/music-track-artists-backfill.service.ts`: boot pass filling
      `creditedArtists` from stored data per `plan.md` § Decisions, then linking compilations with no
      link row; no catalog call, no retag. → T006
      *Done when:* `bin/npm api test -- music-track-artists-backfill` is green and a second boot run
      writes nothing.
- [x] **T013** `[api]` Close the slice: regenerate `src/schema.gql`, typecheck, full suite,
      `bin/comments api`. → T009, T010, T011, T012
      *Done when:* `bin/cli api npx --no tsc --noEmit` reports 0 errors, `bin/npm api test` is green
      and `git diff services/api/src/schema.gql` matches `spec.md` § GraphQL Contract Delta.

### Group 2 — consumers

Everything in this group depends on T013: the contract must exist before anyone consumes it.

- [x] **T014** `[worker] [P]` Select `tags { artists }` in `src/api/music-file-reports.ts` and
      `music-retag-reports.ts`, add it to `MusicFileTags`, and write `ARTISTS` in
      `python/music_tag.py` (Vorbis repeated, ID3 `TXXX:ARTISTS` joined with `/`, MP4 freeform
      multi-value, nothing for an empty list). → T013
      *Done when:* `bin/npm worker test -- write-tags` is green with `['Seal', 'Mikey Dread']` read
      back in FLAC, Opus, MP3 and M4A, and `bin/cli worker npx --no tsc --noEmit` reports 0 errors.
- [x] **T015** `[web] [P]` Settings → Música: "Artista de recopilaciones" field in
      `MusicLibraryPanel.tsx`, sent with the Música keys from `src/actions/settings.ts`, error shown
      beside it; `en`/`es` messages. → T013
      *Done when:* saving it blank shows the translated error and the stored value is unchanged
      (AC-7).
- [x] **T016** `[web] [P]` New `CompilationToggle.tsx` on the album page with
      `setMusicAlbumCompilationAction`: reverts and shows the translated key on
      `retag_busy`/`retag_running`/`not_available`/`type_disabled`, refreshes on success, shows the
      "the folder does not move" note when a file is filed; its test. → T013
      *Done when:* the checkbox reads the derived value on a freshly registered album and a refused
      toggle reverts, checked live (`web` has no test runner, so no component test).
- [x] **T017** `[web] [P]` Artist page: "Aparece en" group (reusing `ArtistAlbumGroup` and
      `AlbumCard`, linked track titles under each card), hidden when empty; "Quitar" hidden for an
      appearance-only artist; `TrackList.tsx` links a compilation track's artists to their pages;
      types, queries and `en`/`es` messages. → T013
      *Done when:* `bin/cli web npx --no tsc --noEmit` reports 0 errors
      and UB40's page with only *50 First Dates* shows just the "Aparece en" group.

### Group 3 — verification and docs

- [x] **T018** `[docs]` Update `CLAUDE.md` files: root pipeline table ("Register title in DB",
      "Transcode", "Browse library" cells gain `154`), `services/api/CLAUDE.md` (`music/` and
      `music-acquisition/` module map: flag, track artists, owed-retag sweep),
      `services/web/CLAUDE.md` and `services/worker/CLAUDE.md` (`ARTISTS`). → T014, T015, T016,
      T017
      *Done when:* each file names `154` where its stage or module changed, and `bin/comments`
      passes.
- [x] **T019** `[docs]` Append a `154` entry to `docs/spec/history.md` with the re-measured counts
      (typecheck, tests per service, migrations, schema diff). → T018
      *Done when:* the entry exists with numbers from commands run after T013–T017.
- [x] **T020** `[docs]` Manual pass per `plan.md` § Verification; walk AC-1 to AC-8 (AC-3b, AC-4b,
      AC-5b, AC-5c and AC-5d included) in `spec.md`, tick each verified box, set
      `status: Implemented` on `spec.md`, `plan.md` and every `<svc>/plan.md`, then `/pending-acs`.
      → T019
      *Done when:* every AC is ticked or listed in `docs/spec/pending-acs.md` with its blocker.

## Blocked

| Task | Service | What blocked it | Needs |
| :-- | :-- | :-- | :-- |
| T020 | `api` (resolved) | All 13 YouTube downloads ended `no_match` because the matcher got the album artist | Fixed (spec Amendments 0.1.1); 5 of 13 then matched |
