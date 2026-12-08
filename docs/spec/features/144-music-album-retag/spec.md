---
title: Music Album Genre Edit and Retag
spec_version: 0.1.1
author: Juan "Dientuki" Farias
created_at: 2026-12-08
last_updated: 2026-12-08
status: Implemented         # Draft | Approved | Implemented | Superseded
services: [api, web, worker]
---

# SPEC: Music Album Genre Edit and Retag (`spec.md`)

## Context & Goal

Spec `128` made the filing of a music track rewrite all of its tags with mutagen
(`services/worker/python/music_tag.py`, driven by `services/worker/src/music/write-tags.ts` from
the `music-file` job), and `138` made the genre count a setting. The genres come from the database:
the album's MusicBrainz genres by votes, else the artist's (`MusicFilingService.genres` in
`services/api/src/music-acquisition/music-filing.service.ts`), cut at `music_genres_max`. Those
tags are written once, when the track is filed, and never again: `128`, `136` and `138` each left
"retagging the library" out of scope because Article XII forbids writing to a library file.

That leaves two problems with no answer today. First, the catalog's genres are sometimes wrong for
an album (a Beckett album such as *Caller on the Line* carries genres a listener would not file it
under), and there is no way to correct them: nothing in `web` or GraphQL edits an album's genres,
and enrichment (`music-enrichment.service.ts`, `music-metadata-backfill.service.ts`) would overwrite
a hand edit of `music_album_genres` anyway. Second, even with corrected data, a track already in
the library keeps the tags it was filed with: a changed `music_genres_max`, a corrected genre list,
a later-filled ISRC or a better cover never reach the file.

This feature adds both. Any owner of an album can replace its genre list by hand, in an order they
choose, from the album page; the hand list overrides the catalog's for that album, for every user,
until it is reset. And any owner can ask for the album's tracks to be retagged: every track
Perceptor itself filed gets all of `128`'s tags rewritten from the current data and settings,
in place, the same way `123`'s library tag migration edits a `.mkv`. Adopted tracks (files that were
already in the library and that Perceptor never wrote) are never touched. This needs an Article XII
amendment, a fourth narrow exception. It touches the **Register title in DB** stage (genre data),
the **Transcode** stage's music filing (a new worker job) and **Notify media server** (one notify
per retag).

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Hand genre list)**: Any owner of an album must be able to replace its genre list with
      an ordered list of names they choose, from the album page. The list holds 1 to 10 names; each
      is trimmed, between 1 and 191 characters, and two names equal ignoring case are one name. A
      name equal ignoring case to a genre Perceptor already knows reuses that genre.
- [ ] **REQ-2 (Hand list wins)**: While an album has a hand list, its effective genres are that list
      in the owner's order, for every user; otherwise nothing changes. Concretely: what the album
      page shows and what "Mi música"'s genre view counts and filters by is the hand list, else the
      album's own catalog genres by votes (as today, with no artist fallback); what any filing or
      retag writes is the hand list, else what `128` REQ-8 uses today (album genres by votes, else
      the artist's), still cut at `music_genres_max` and with MP3 keeping only the first (`138`
      REQ-8, REQ-9).
- [ ] **REQ-3 (Catalog never overwrites)**: Enrichment, the metadata backfill, an edition switch and
      any later catalog read must never change or remove an album's hand list. They keep updating
      the catalog genres underneath, which stay stored.
- [ ] **REQ-4 (Reset)**: Any owner must be able to drop the hand list, which makes the album's
      effective genres the catalog's again with no catalog call.
- [ ] **REQ-5 (Retag an album)**: Any owner of an album must be able to ask for its tracks to be
      retagged from the album page. A retag covers every track of the album that has a file in the
      library and was filed by Perceptor (REQ-8); every other track is left alone.
- [ ] **REQ-6 (What a retag writes)**: Each retagged file must receive exactly the tags a filing at
      that moment would write (`128` REQ-7, `138`, `140`): title, artists, album artist, album,
      track/disc numbers and totals, year, effective genres, ISRC, compilation, MusicBrainz ids
      (none when the album has none) and the album's cover at the current `music_cover_size`. The
      `PERCEPTOR_*` provenance tags (`136`) already in the file are kept with their values; a file
      with none gets none.
- [ ] **REQ-7 (Cover fallback)**: When no cover can be staged for the album at retag time, the file
      keeps the picture it already has embedded instead of losing it.
- [ ] **REQ-8 (Adopted files are never touched)**: Perceptor must record, for each track with a file,
      whether it filed that file or adopted it (`128` REQ-10, at registration or at filing). A
      retag skips an adopted track and counts it as skipped. Tracks with a file from before this
      spec are backfilled once: a track with no download row that reached filing (`filedAt` set)
      was adopted at registration and is marked adopted; every other track with a file is marked
      filed by Perceptor. This knowingly classes a filing-time adoption (`placed === 'exists'`,
      which also left a filed download row) as filed by Perceptor, so such a file can be retagged;
      accepted on 2026-12-08 so the existing library can be retagged at all. From this spec on,
      both kinds of adoption are recorded when they happen.
- [ ] **REQ-9 (Progress and outcome)**: The album page must show the latest retag of the album:
      queued, running (with how many tracks are done out of how many), or finished, with the
      number retagged, skipped as adopted, missing on disk and failed, and for each failure the
      track and its reason.
- [ ] **REQ-10 (Missing file)**: A track whose file is not at its recorded path when the worker
      reaches it is counted as missing and nothing is written; the track's `filePath` and status are
      not changed by the retag.
- [ ] **REQ-11 (Notify the media server)**: When a retag finishes with at least one file retagged,
      the configured media server is notified once with the album's library folder, as `128`
      notifies a filed album. A retag that changed nothing notifies nothing.
- [ ] **REQ-12 (One at a time, nothing in flight)**: A retag must be refused while another retag of
      the same album is queued or running, and while any track of the album has a download,
      conversion or filing in flight (`QUEUED`, `DOWNLOADING`, `ENCODING`, `PAUSED` or `DOWNLOADED`
      not yet filed). While a retag of the album is queued or running, every acquisition entry point
      of the album (YouTube album/track download, torrent and magnet adds, the artist checklist for
      that album, edition switch) must be refused.
- [ ] **REQ-13 (Removal wins)**: Removing the album (`067`'s rules) while its retag runs is allowed:
      the worker abandons every item not yet started and the retag reads finished with what it
      reached. Nothing under the library is deleted (Article XII, unchanged).

#
- [ ] **REQ-14 (Genre suggestions, added 2026-12-08)**: The genre input autocompletes from the
      genres of the artist and of the caller's library, and the artist's genres (its own and its
      albums') are offered as one-click additions. `web` only, with existing queries.
- [ ] **REQ-15 (Capitalized genre names, added 2026-12-08)**: A genre is stored with its first letter
      in upper case, whether a catalog or a user supplied it; a migration fixes the stored ones.

## Non-Functional & Operational Requirements

- [ ] **NFR-1 (Article XII amendment)**: Before any implementation, `docs/constitution.md` Article XII
      must gain a fourth narrow exception: a music file Perceptor filed may have its tags and
      embedded cover rewritten in place, only through the album retag an owner asks for. The audio
      stream is never touched, nothing is copied, renamed or deleted, an adopted file is never
      touched, and the write is accepted as not atomic, as exception 3 already is. The amendment
      must name the one `api` operation that creates retag work and the one worker job that writes.
- [ ] **NFR-2 (Pre- and post-check)**: Before writing, the worker must check that the file exists,
      is a regular file inside the library root, is readable and writable, and probes as audio. A
      file that fails is left untouched and counted as failed. After writing, it must check that the
      audio packets are unchanged, with the same comparison `128` NFR-2 uses at filing. A mismatch
      is reported as failed with its path logged for the administrator and is never "fixed" by a
      further write.
- [ ] **NFR-3 (No interference with encodes)**: Retag items run on the worker's existing
      `music-convert` queue (concurrency 1), so they never compete with a video encode and never
      run beside a conversion or filing.
- [ ] **NFR-4 (Crash recovery)**: An item left running by a worker crash is requeued once, then
      counted as failed with `error.music.retag_interrupted`, following `127`/`128`'s orphan rule.
      A retag never stays `RUNNING` forever.
- [ ] **NFR-5 (No external calls for genres)**: Editing, resetting and retagging make no catalog
      call. Only the cover staging, as `138` REQ-4 already does it, may fetch from the Cover Art
      Archive (and reuses a staged cover large enough).
- [ ] **NFR-6 (Tests where failure is silent)**: Unit tests must cover the effective-genre rule
      (hand list, album, artist, cut, MP3 first), the validation of a hand list, provenance tags
      kept across a rewrite in all four containers (MP3, Ogg/Opus, FLAC, M4A), the cover fallback,
      the post-check mismatch path and that enrichment leaves a hand list unchanged (Article IX).

## GraphQL Contract Delta

```graphql
enum MusicAlbumRetagStatus { QUEUED RUNNING COMPLETED }

enum MusicRetagOutcome { RETAGGED MISSING FAILED }

type MusicAlbumRetagFailure {
  trackId: Int!
  discNumber: Int!
  position: Int!
  title: String!
  reasonKey: String!
}

type MusicAlbumRetag {
  id: Int!
  status: MusicAlbumRetagStatus!
  total: Int!            # tracks with a file, adopted ones included
  processed: Int!
  retagged: Int!
  skippedAdopted: Int!
  missing: Int!
  failed: Int!
  failures: [MusicAlbumRetagFailure!]!
  startedAt: DateTime!
  finishedAt: DateTime
}

type MusicAlbum {
  # every existing field unchanged; `genres` now returns the effective genres (REQ-2)
  """True while the album has a hand genre list (REQ-1)."""
  genresEdited: Boolean!
  """The latest retag of the album, null when it was never retagged."""
  lastRetag: MusicAlbumRetag
}

"""Worker only (service token). Claims the item, like libraryTagMigrationItem."""
type MusicRetagItemDetails {
  id: Int!
  outputRoot: String!
  relativePath: String!      # the track's filePath, relative to outputRoot
  coverPath: String          # null = keep the embedded picture (REQ-7)
  coverSize: Int!
  tags: MusicFileTags!       # provenance* fields always null: the worker keeps the file's own
}

type Query {
  musicRetagItem(id: Int!): MusicRetagItemDetails!                # service only
}

type Mutation {
  """Null restores the catalog genres (REQ-4). Returns the album with its effective genres."""
  setMusicAlbumGenres(albumId: Int!, genres: [String!]): MusicAlbum!
  retagMusicAlbum(albumId: Int!): MusicAlbumRetag!
  musicRetagItemStarted(id: Int!): Boolean!                        # service only
  musicRetagItemFinished(id: Int!, outcome: MusicRetagOutcome!, reasonKey: String): Boolean!   # service only
}
```

Cross-service rules not in the SDL:

- `setMusicAlbumGenres` and `retagMusicAlbum` are user principal only, call `assertMusicEnabled`,
  and check that the caller owns the album.
- `retagMusicAlbum` creates one item per filed, non-adopted track and enqueues them; adopted tracks
  are counted into `skippedAdopted` at creation and never reach the worker. An album with no
  retaggable track finishes immediately as `COMPLETED` with `retagged: 0`.
- The worker writes the tags it receives and, for every `PERCEPTOR_*` tag, the value it read from the
  file before writing. It never builds a tag value itself, as in `128`.
- `musicRetagItem` answers `error.music.download_gone` for an item whose album was removed; the
  worker takes it as "abandon silently" (`126`'s posture).
- `musicRetagItemFinished` is idempotent: a second report of the same item is accepted and changes
  nothing. `reasonKey` is required for `FAILED`, ignored otherwise.
- The worker treats a missing or out-of-range `coverSize` as 500 and logs (`138`).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Either user mutation while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Either user mutation on an album the caller does not own, or that does not exist | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `setMusicAlbumGenres` with 0 or more than 10 names, or a name empty after trim or longer than 191 characters | `BadRequestException`, new `error.music.genres_invalid` | `La lista de géneros tiene que tener entre 1 y 10 nombres, de hasta 191 caracteres.` |
| `retagMusicAlbum` while a retag of the album is queued or running | `ConflictException`, new `error.music.retag_running` | `Ya se están actualizando las etiquetas de este álbum.` |
| `retagMusicAlbum` while a track of the album is downloading, converting or being filed | `ConflictException`, new `error.music.retag_busy` | `Hay pistas de este álbum en proceso. Esperá a que terminen para actualizar las etiquetas.` |
| An acquisition entry point or edition switch of an album with a retag queued or running | `ConflictException`, `error.music.retag_running` | `Ya se están actualizando las etiquetas de este álbum.` |
| Item outcome: pre-check failed (not a regular file, not writable, does not probe as audio) | `reasonKey` `error.music.retag_unwritable` | `No se pudo escribir el archivo.` |
| Item outcome: audio packets changed after writing | `reasonKey` `error.music.retag_audio_changed` | `El audio del archivo cambió al escribir las etiquetas; revisalo a mano.` |
| Item outcome: tag write failed (mutagen error, timeout) | `reasonKey` `error.music.retag_failed` | `No se pudieron escribir las etiquetas.` |
| Item outcome: worker crashed twice on the item | `reasonKey` `error.music.retag_interrupted` | `La actualización de etiquetas se interrumpió.` |

What each consumer does with them:

- `web`: `genres_invalid` is shown inline in the genre editor and nothing is saved;
  `retag_running`/`retag_busy` are shown as a notice beside the button, which stays disabled while
  `lastRetag.status` is `QUEUED`/`RUNNING`; failure `reasonKey`s are translated in the outcome list.
  `not_available` and `type_disabled` follow the album page's existing handling.
- `worker`: `download_gone` abandons the item and reports nothing; any other refusal of a report is
  logged and the item stops, as in `128`'s `music-file` job.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbumGenreOverride` (new) | `albumId`, `genreId`, `position`; PK `(albumId, genreId)`, unique `(albumId, position)`; cascades with album and genre | `position` non-null | No: no album has a hand list yet |
| `MusicTrack` | `fileAdopted Boolean` — the file at `filePath` was adopted, not written (REQ-8) | default `false` | Yes, REQ-8's rule: `true` only for a track with a file and no filed download row |
| `MusicAlbumRetag` (new) | `id`, `albumId` (cascade), `status`, counters, `startedAt`, `finishedAt`, `requestedById` | `finishedAt` nullable | No |
| `MusicAlbumRetagItem` (new) | `id`, `retagId` (cascade), `trackId` (cascade), `outcome` (nullable), `reasonKey`, `startedAt`, `orphanCount` | `outcome`, `reasonKey`, `startedAt` nullable; `orphanCount` 0 | No |

## Acceptance Criteria

- [x] **AC-1**: Given an album an owner holds whose catalog genres are `pop, electronic`, when they
      open "Actualizar etiquetas" on the album page, replace the genres with `Indie Rock, Synth-pop`
      and save, then the album page shows `Indie Rock, Synth-pop` in that order, for a second user who
      owns it too, and "Mi música"'s genre view lists the album under `Indie Rock`.
- [x] **AC-2**: Given that album with three tracks filed as FLAC and one MP3 by Perceptor, when the
      owner presses "Actualizar etiquetas", then the album page shows the retag running and then
      finished with 4 retagged; `metaflac --list` on a FLAC track shows `GENRE=Indie Rock` and
      `GENRE=Synth-pop` and its `PERCEPTOR_SOURCE` with the same value as before; the MP3 shows only
      `Indie Rock`; the audio of every file decodes to the same `ffmpeg -f md5` as before.
- [x] **AC-3**: Given `music_genres_max` = 1 and the album of AC-2, when it is retagged again, then
      each FLAC carries only `GENRE=Indie Rock`.
- [x] **AC-4**: Given the album with a hand list, when enrichment or the metadata backfill runs for
      it, then the album page still shows the hand list; when the owner resets the genres, the
      album page shows the catalog genres again.
- [x] **AC-5**: Given an album with one track adopted from an existing library folder and two filed
      by Perceptor, when it is retagged, then the outcome reads 2 retagged and 1 skipped, and the
      adopted file's `sha256sum` is unchanged.
- [x] **AC-6** (failure): Given a filed track whose file was deleted by hand, when the album is
      retagged, then the outcome counts it as missing, the track still reads `COMPLETED` with its
      `filePath`, and the other tracks are retagged.
- [x] **AC-7** (failure): Given a filed track whose file was made read-only (`chmod 444`), when the
      album is retagged, then the outcome lists that track as failed with "No se pudo escribir el
      archivo." and its `sha256sum` is unchanged.
- [x] **AC-8** (failure): Given an album with a track `DOWNLOADING`, when an owner presses
      "Actualizar etiquetas", then it is refused with "Hay pistas de este álbum en proceso…" and no
      retag is created. Given a retag of the album running, a torrent add for the album is refused
      with "Ya se están actualizando las etiquetas de este álbum.".
- [x] **AC-9** (failure): `setMusicAlbumGenres` with 11 names, or with a name of only spaces, is
      refused with `error.music.genres_invalid` and the album's genres are unchanged; a user who does
      not own the album gets `error.music.not_available`.
- [x] **AC-10**: Given a retag with 1 file retagged, the media server receives one notification
      with the album's folder; a retag with 0 retagged sends none.
- [x] **AC-11** (failure): Given the worker container killed while an item is running, when it
      boots, then the item is retried once; killed again on the same item, the retag finishes with
      that item failed as "La actualización de etiquetas se interrumpió.".
- [x] **AC-12**: Given the Cover Art Archive unreachable, when an album is retagged, then every
      retagged file still carries the picture it had before.
- [x] **AC-13**: `grep` over `services/*/src` shows the in-place music tag write reachable only from
      the worker's retag job and the existing `music-file` job, and `retagMusicAlbum` the only `api`
      operation creating retag items (the Article XII check of NFR-1).

**Verification status** (2026-12-08): all 13 observed on the dev stack, with the whole library root
redirected to a throwaway folder and `music`/`torrent` off. AC-2, AC-3 and AC-5 used synthesized
FLAC/MP3 files at an album's track paths. A name that already exists as a genre keeps its stored
casing (REQ-1), so typing `Indie Rock` over the catalog's `indie rock` shows `Indie rock`.

## Out of Scope

- **Library-wide or per-artist retag.** Only the album button, as decided on 2026-12-08. A
  Settings → Música "retag everything" in the shape of `123` would be its own spec.
- **Editing any other tag by hand** (title, year, artist names). Only genres get a hand list; every
  other tag comes from the catalog data as today.
- **Hand genres for an artist.** The artist's genres are only the fallback for an album without its
  own; editing the album covers the case that prompted this.
- **Refreshing genres from MusicBrainz.** No new catalog read: the retag uses what is stored.
- **Retagging adopted files.** They are the user's own and stay untouched, as `128` REQ-10 promised.
- **Copy-and-rename writing.** The write is in place by decision (2026-12-08), accepting the
  non-atomic risk exception 3 already accepts; a crash-safe copy would need room for a second copy
  of every file.
- **Moving or renaming files.** A retag never changes a path, even if a corrected title would now
  produce a different file name under `128`'s layout.
- **Video files.** `123`'s migration already covers Perceptor's Matroska tags.
