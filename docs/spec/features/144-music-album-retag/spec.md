---
title: Music Album Genre Edit and Retag
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-08
last_updated: 2026-12-12
status: Implemented         # Draft | Approved | Implemented | Superseded — 0.1.1 and 0.2.0 Implemented 2026-12-12 (AC-14, 15, 18..21 not yet observed live, see pending-acs)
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

#### Hand album title (0.2.0)

- [ ] **REQ-16 (Hand album title)**: Any owner of an album must be able to replace its title with
      one they choose, from the album page's "Actualizar etiquetas" dialog, beside the genres. The
      title is trimmed and holds 1 to 512 characters. Saving a title equal to the current effective
      one changes nothing; saving one equal to the catalog title is a reset (REQ-20).
- [ ] **REQ-17 (Hand title wins)**: While an album has a hand title, its effective title is that
      title, for every user: the album page, "Mi música", the artist page, the calendar, the new
      releases carousel, `/downloads` and any filing or retag (`ALBUM` tag) use it. The catalog title
      stays stored underneath (`MusicAlbum.title`) and is what every catalog matching uses:
      enrichment, the MusicBrainz match (`142`, `148`), de-duplication and aliases (`150`), a
      discography re-read (`145`) and the YouTube and torrent searches (`126`, `131`). A hand title
      never makes a match fail or succeed.
- [ ] **REQ-18 (Catalog never overwrites the title)**: Enrichment, the metadata backfill, a
      discography re-read, an edition switch (`148`, `151`) and any later catalog read must never
      change or remove a hand title, as REQ-3 already says for genres.
- [ ] **REQ-19 (The album folder is renamed)**: When the album has a library folder
      (`MusicAlbum.libraryFolder`, fixed at its first filing by `128`), saving a hand title renames
      that folder with **one `rename` of the directory**: no file is copied, moved one by one,
      opened or written, and every file keeps its inode. Everything inside goes with it (files
      Perceptor filed, adopted files, `Disc N/` subfolders, covers, a media server's sidecars);
      that adopted files change folder this way is accepted (decided 2026-12-12), since their bytes
      are never touched. The parent (the artist folder or `music_compilations_folder`) never
      changes; only the last segment is recomputed with `128`'s rule (`albumFolder`, `safeSegment`)
      from the new title, the year and the library layout in force. When that segment equals the
      current one, nothing is renamed. Once the rename succeeded, `libraryFolder` and every track's
      `filePath` under it are updated in one transaction, and only then is the hand title stored.
      An album with no library folder stores the hand title at once and its first filing uses it.
      Track file names (`NN Title`) never change.
- [ ] **REQ-20 (Reset the title)**: Any owner must be able to drop the hand title. The effective
      title becomes the catalog title with no catalog call, and the folder is renamed by REQ-19's
      rule to what the catalog title gives.
- [ ] **REQ-21 (Rename, then retag)**: A title change on an album with a library folder is one
      retag of the album (REQ-5..REQ-13, same record, same progress and outcome on the album page)
      whose first step is the folder rename; its tag items, which write the new `ALBUM` tag, are
      enqueued only after the rename succeeded. Adopted files are renamed with their folder but never
      retagged (REQ-8), so they keep their old `ALBUM` tag. A rename that fails finishes the retag
      with no item run, nothing renamed and the title unchanged, and shows the reason. Everything
      REQ-12 refuses while a retag runs is refused while this one is queued or running, and a title
      change is refused when REQ-12 would refuse a retag.
- [ ] **REQ-22 (After a rename)**: After a successful rename, the media server is notified once with
      the parent folder (so it sees the old folder gone and the new one), whether or not any tag item
      retagged a file, and every linked phone whose rules cover the album gets its folder rebuilt
      (`156`), so its links and `.m3u8` playlists follow the new path.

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
- [x] **NFR-7 (Article XII amendment, 0.2.0)**: Before any implementation of REQ-19, Article XII
      must gain a seventh narrow exception: a music album's library folder may be renamed, only by
      the title change one of the album's owners asks for (or its reset). One `rename` of the
      directory inside the same parent, never replacing an existing path, never across filesystems,
      with no file inside copied, written or deleted. Exception 4's list must also gain the title
      change as a case of the album retag. The amendment names `setMusicAlbumTitle` as the one `api`
      operation that creates rename work and the worker's rename job as the one place that renames a
      library folder. Unlike exceptions 3 and 4, this write is atomic.
- [ ] **NFR-8 (Rename checks)**: Before renaming, the worker must check that the source is a
      directory, not a symbolic link, at the recorded `libraryFolder`; that source and target
      resolve inside the music folder under the library root with the same parent; and that the
      target does not exist. Any failed check renames nothing. A rename on the same filesystem is
      atomic, so there is no post-check to fail; an `EXDEV` is a failure, never a copy. The rename
      runs on the `music-convert` queue (concurrency 1, NFR-3), so no filing, conversion or retag of
      Perceptor's own runs beside it.
- [ ] **NFR-9 (Tests where failure is silent, 0.2.0)**: Unit tests must cover the effective-title
      rule, that every catalog matching path reads the catalog title and not the hand one, that
      enrichment and an edition switch leave a hand title unchanged, the recomputed folder segment
      (layouts, year suffix, compilation parent, unchanged segment means no rename), and the worker's
      refusal of an existing target, a symbolic link, a source outside the music folder and a
      different parent, against a real `mkdtemp` tree (Article IX).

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

#### 0.2.0 delta (REQ-16..REQ-22)

```graphql
type MusicAlbumRetag {
  # every 0.1.x field unchanged
  """Set when this retag is a title change (REQ-21); null for a plain retag."""
  rename: MusicAlbumRename
}

enum MusicAlbumRenameOutcome { RENAMED UNCHANGED FAILED }

type MusicAlbumRename {
  fromTitle: String!
  toTitle: String!
  """Null while the rename has not run."""
  outcome: MusicAlbumRenameOutcome
  reasonKey: String
}

type MusicAlbum {
  # `title` now returns the effective title (REQ-17)
  """The catalog's title, whatever the hand title says."""
  catalogTitle: String!
  """True while the album has a hand title (REQ-16)."""
  titleEdited: Boolean!
}

"""Worker only (service token)."""
type MusicAlbumRenameDetails {
  retagId: Int!
  outputRoot: String!
  fromRelative: String!     # the current libraryFolder
  toRelative: String!       # same parent, recomputed last segment
}

type Query {
  musicAlbumRename(retagId: Int!): MusicAlbumRenameDetails!       # service only
}

type Mutation {
  """Null restores the catalog title (REQ-20). Returns the album; when it has a library folder
  the title changes only once the rename succeeds, so read `lastRetag`."""
  setMusicAlbumTitle(albumId: Int!, title: String): MusicAlbum!
  musicAlbumRenamed(retagId: Int!, outcome: MusicAlbumRenameOutcome!, reasonKey: String): Boolean!   # service only
}
```

- `setMusicAlbumTitle` is user principal only, calls `assertMusicEnabled` and checks ownership,
  like `setMusicAlbumGenres`. With no library folder it stores (or drops) the hand title and
  creates no retag. With one, it creates a retag with `rename` set, enqueues one
  `music-album-rename` job on `music-convert` and returns; the retag's tag items are created and
  enqueued when `musicAlbumRenamed` reports `RENAMED` or `UNCHANGED`.
- `api` checks the target does not exist before creating the retag (the library root is mounted
  read-only in `api`, a `stat` is enough); the worker checks again (NFR-8).
- `musicAlbumRenamed` is idempotent. With `RENAMED` it updates `libraryFolder`, every track
  `filePath` under it and the hand title in one transaction; with `FAILED` it finishes the retag
  with no item and changes nothing. `reasonKey` is required for `FAILED`.
- `musicAlbumRename` answers `error.music.download_gone` for a removed album; the worker abandons
  silently.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `setMusicAlbumTitle` with a title empty after trim or longer than 512 characters | `BadRequestException`, new `error.music.title_invalid` | `El título tiene que tener entre 1 y 512 caracteres.` |
| `setMusicAlbumTitle` whose recomputed folder already exists | `ConflictException`, new `error.music.rename_target_exists` | `Ya existe una carpeta con ese nombre en la biblioteca.` |
| `setMusicAlbumTitle` while a retag is queued or running, or a track is in flight | `retag_running` / `retag_busy` (existing) | as above |
| Rename outcome: target appeared, source missing or a symbolic link, outside the music folder | `reasonKey` `error.music.rename_refused` | `No se pudo renombrar la carpeta del álbum; no se cambió nada.` |
| Rename outcome: the `rename` itself failed (`EXDEV`, `EACCES`, …) | `reasonKey` `error.music.rename_failed` | `No se pudo renombrar la carpeta del álbum.` |

- `web`: the title field sits in the "Actualizar etiquetas" dialog with a "Restaurar" action
  while `titleEdited`; `title_invalid` and `rename_target_exists` are shown inline and nothing is
  saved; the outcome of `lastRetag.rename` is shown with the retag's.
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
| `MusicAlbum` (0.2.0) | `titleOverride String? @db.VarChar(512)` — the hand title (REQ-16) | nullable | No: no album has one yet |
| `MusicAlbumRetag` (0.2.0) | `renameFromTitle`, `renameToTitle` (VarChar 512, nullable; `renameToTitle` null on a reset means the catalog title), `renameFromFolder`, `renameToFolder` (VarChar 1000), `renameOutcome`, `renameReasonKey` | all nullable; null on a plain retag | No |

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

### 0.2.0 (hand album title)

- [ ] **AC-14**: Given an album filed under `Music/Beckett/Caller on the Line` with three FLAC
      tracks filed by Perceptor and one adopted, when an owner sets the title `Caller On The Line
      (Remaster)` and saves, then `ls -i` shows the folder at `Music/Beckett/Caller On The Line
      (Remaster)` with every file's inode unchanged and no `Caller on the Line` folder left; the album
      page shows the new title for a second owner; the outcome reads renamed and 3 retagged, 1
      skipped; `metaflac --list` on a filed track shows `ALBUM=Caller On The Line (Remaster)` and the
      adopted file's `sha256sum` is unchanged.
- [ ] **AC-15**: Given that album, when enrichment, "Volver a buscar en MusicBrainz" or an edition
      switch runs, then the album page still shows the hand title and the MusicBrainz match still
      uses `Caller on the Line`.
- [x] **AC-16**: Given that album, when the owner presses "Restaurar", then the folder is back at
      `Music/Beckett/Caller on the Line`, the album page shows the catalog title and every filed
      track's `ALBUM` tag reads it again.
- [x] **AC-17** (failure): Given a folder `Music/Beckett/Other` already present, when an owner sets
      the title `Other`, then it is refused with "Ya existe una carpeta con ese nombre en la
      biblioteca.", no retag is created and nothing on disk changes.
- [ ] **AC-18** (failure): Given an album with a track `DOWNLOADING`, when an owner changes its
      title, then it is refused with "Hay pistas de este álbum en proceso…"; given a title change
      queued, a torrent add for the album is refused with "Ya se están actualizando las etiquetas de
      este álbum.".
- [ ] **AC-19** (failure): Given a title change queued, when the target folder is created by hand
      before the worker reaches it, then the retag finishes with "No se pudo renombrar la carpeta del
      álbum; no se cambió nada.", no tag item runs and both folders are as they were.
- [ ] **AC-20**: Given an album registered but never filed, when an owner sets a hand title, then no
      retag is created, and its first filed track lands under the folder the hand title gives.
- [ ] **AC-21**: Given a phone whose rules cover the album, when its title changes, then the
      device folder holds the tracks under the new album folder and its `.m3u8` lists the new paths;
      the media server received one notification with `Music/Beckett`.
- [x] **AC-22**: The Article XII check of NFR-7: a `grep` over `services/*/src` shows a directory
      `rename` under the library root only in the worker's `music-album-rename` job, and
      `setMusicAlbumTitle` the only `api` operation that creates rename work.

## Amendments

### 0.2.0 — a hand album title, which renames the album folder (2026-12-12)

Asked by the author: an album's title is sometimes not the one the user wants in the library, and
0.1.x only let genres be edited. REQ-16..REQ-22, NFR-7..NFR-9 and AC-14..AC-22 are new; the
"Editing any other tag by hand" and "Moving or renaming files" items of Out of Scope narrowed to
match. Decided with the author on 2026-12-12:

- the folder is renamed with one `rename` of the directory, never file by file, and everything in
  it goes along, adopted files included (their bytes are never touched, but they are not retagged
  either);
- a hand title wins over every catalog read, as the hand genres do, and catalog matching keeps
  using the catalog title;
- only the album title: year, track titles and album artist stay catalog-only.

Choices made while writing, open to the author's review: the new segment is recomputed with the
layout in force at rename time (an album filed before a layout change gains or loses the year
suffix on rename); a reset renames back to what the catalog title gives now, not to the folder the
album first had.

This needs a constitution amendment (NFR-7, Article XII, seventh exception) before
implementation, and reverses `128`/`154`'s "an album's folder never moves" for this one case.

### Spec 164 (2026-12-13)

- **ISRC removed (2026-12-13, spec `164`).** `164` supersedes every passage of this spec that reads, stores, exposes or writes an ISRC: `MusicTrack.isrcs` and the ISRC tag no longer exist, and the matching acceptance criteria no longer apply.

## Out of Scope

- **Library-wide or per-artist retag.** Only the album button, as decided on 2026-12-08. A
  Settings → Música "retag everything" in the shape of `123` would be its own spec.
- **Editing any other tag by hand** (year, track titles, artist names). Only genres (0.1.0) and
  the album title (0.2.0) get a hand value; every other tag comes from the catalog data as today.
- **Hand genres for an artist.** The artist's genres are only the fallback for an album without its
  own; editing the album covers the case that prompted this.
- **Refreshing genres from MusicBrainz.** No new catalog read: the retag uses what is stored.
- **Retagging adopted files.** They are the user's own and stay untouched, as `128` REQ-10 promised.
- **Copy-and-rename writing.** The write is in place by decision (2026-12-08), accepting the
  non-atomic risk exception 3 already accepts; a crash-safe copy would need room for a second copy
  of every file.
- **Moving or renaming files.** A retag never changes a file's name, even if a corrected title
  would now produce a different file name under `128`'s layout. The one path that changes is the
  album folder itself, by a title change (REQ-19), with one directory `rename`.
- **Changing the artist folder.** A title change never moves the album to another parent; a
  corrected artist name or compilation flag still never moves a folder (`154`).
- **Video files.** `123`'s migration already covers Perceptor's Matroska tags.
