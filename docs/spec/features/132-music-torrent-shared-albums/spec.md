---
title: Music torrents from the artist page, shared across albums
spec_version: 0.2.0
author: Juan "Dientuki" Farias
created_at: 2026-12-02
last_updated: 2026-12-03
status: Approved
services: [api, web]
---

# SPEC: Music torrents from the artist page, shared across albums (`spec.md`)

## Context & Goal

`131-music-torrent-acquisition` lets an owner search the indexers from an **album** page and add a
release to that one album. The most common music release on a public tracker, though, is a
discography: one torrent holding every album of an artist, one folder per album. With `131` a user
can add that torrent to one album and pick that album's folder, but nothing else: the torrent's
`infoHash` is then held by that album's source, and adding the same release to a second album is
refused with `error.magnet.already_attached` (`131` T007's decision, `music-torrent.service.ts`).
To get a second album out of the same discography the user has to delete the first download or
find another release. There is also no way to start from the artist, which is where a discography
naturally belongs.

This feature adds two things. First, a "Buscar torrent" button on the music artist page
(`web`'s `/music/artists/[id]`), searching the indexers for the artist rather than one album, and
an add flow that asks which of the artist's albums the chosen release covers. Second, a torrent
shared by several albums: each covered album keeps its own source, rows, status and controls, as
`131` defines them, but they all point at one torrent in qBittorrent. The user picks the files once,
for the whole torrent, and `api` assigns each file to an album by its folder before matching it to
a track with `131`'s rules. Adding a release that already belongs to another album joins that
torrent instead of being refused.

The pipeline stages touched are "Find release" (the artist search), "Download" (shared torrents,
the shared file picker, the controls) and "Detect completion, enqueue" (one completion, several
album scans). "Scan files, inventory" keeps `131`'s `music-torrent-scan` job unchanged: each album
source is scanned on its own and is handed only the files assigned to it plus the unassigned ones.
`worker` and `music` are not touched.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Artist search)**: A user who follows a music artist (`125`'s artist ownership) must be
      able to search the indexers from that artist's page. The query is prefilled with the artist's
      name and can be edited. Categories, caching, grouping and lazy `infoHash` resolution are
      `131` REQ-2's. Each result carries `131` REQ-3's `format` and `pack`, and the results are
      ordered by format, then seeders. For this search, a row is a `candidate` when it has at least
      one seeder and its normalized title contains the artist's name; no album title is required,
      and a pack is not penalized.
- [ ] **REQ-2 (Add to several albums)**: From the artist search, adding a result or pasting a magnet
      must first ask which albums it covers: a checklist of that artist's albums the caller owns
      and that are not `COMPLETED`, each with its year and track count, none ticked. At least one
      album must be ticked. Confirming adds the release once to qBittorrent and gives each ticked
      album its own source on that torrent (REQ-3), covering every track of the album not
      `COMPLETED`, as `131` REQ-4 does.
      - An album in the list that has an active source (`131` REQ-5) is marked as such. Adding with
        any ticked album busy, without `force`, is refused with `error.music.albums_source_busy`,
        naming the busy albums. With `force` (the user accepted the replacement warning), each busy
        album's active source is deleted first, exactly as `131` REQ-5 does for one album.
      - An album already sharing this torrent is a no-op for that album: its source is returned
        unchanged.
- [ ] **REQ-3 (Shared torrent)**: One torrent in qBittorrent must be able to back the sources of
      several albums at once. Each album source keeps everything `131` gives it: its own track rows,
      status, `/downloads` row, Retry and Discard, and `131` REQ-5's one-active-source rule, applied
      per album. The torrent, its folder in the downloads root and its file selection belong to the
      torrent, not to any one album.
- [ ] **REQ-4 (Join an existing torrent)**: Adding a release to an album, from the album page
      (`131` REQ-4) or from the artist page (REQ-2), must join the existing torrent when its
      `infoHash` already backs another album's source and the torrent is still in qBittorrent. The
      album gets a new source on that torrent; nothing is downloaded twice. When the `infoHash` is
      held by a film, an episode or a season, the add is still refused with the existing
      `error.magnet.already_attached`/`already_attached_season`.
      - When the release's earlier torrent is no longer in qBittorrent (`131` removes it once every
        track it covered is finished), the release is added again as a new torrent for the album
        or albums of this add only.
      - Joining applies REQ-5's selection rule again: the selection widens by itself when the
        assignment is complete, and the torrent waits for the picker otherwise. What the torrent
        already downloaded or is downloading keeps going.
- [ ] **REQ-5 (One file selection per torrent)**: A shared torrent must have one file selection,
      not one per album. It is made automatically when the folder assignment answers it, and in the
      `131` REQ-6 picker otherwise. The picker opens from any of its albums' rows in `/downloads` or
      from any of its album pages, and it shows the torrent's whole tree.
      - **Automatic selection (0.2.0).** When the metadata arrives, and again on every join, a
        torrent backing more than one album selects its files without the picker when the
        assignment (REQ-6) is *complete*:
        - every sharing album not yet scanned has at least one audio file assigned to it;
        - no such album has more audio files assigned than it has tracks (`131` REQ-6's guard
          against a folder holding two editions, applied per album);
        - an audio file left unassigned (a folder naming no sharing album, or a tie) is allowed
          only when every such album already has exactly as many audio files assigned as it has
          tracks. An unassigned file could otherwise hold a missing track of an album that is
          short. A discography's folders for albums nobody ticked are unassigned, so this is what
          lets AC-14 skip the picker.

        The selection is then the 0.1.1 preselection below (the files already selected, plus the
        audio and `.cue` files assigned to a sharing album not yet scanned), and the torrent starts
        or keeps downloading, unless the user stopped it. An incomplete assignment makes the
        torrent wait for the picker, as before.
      - The preselection is `131` REQ-6's (audio and `.cue` files). Each folder is labelled with
        the album it is assigned to (REQ-6), or as unassigned.
      - `131` REQ-6's no-picker case still governs a torrent backing a single album (NFR-1).
      - **Correcting the assignment (0.2.0).** In the picker of a torrent backing more than one
        album, every folder holding audio has an album selector: any sharing album not yet scanned,
        or "Sin asignar". Its starting value is the folder's current assignment. Choosing an album
        ticks that folder's audio and `.cue` files; choosing "Sin asignar" leaves the ticks as they
        are. A folder assigned to an album already scanned shows its album and cannot be changed.
        The choices are sent with the selection and stored on the torrent (REQ-6).
      - Confirming applies the selection to the whole torrent. A file selected before stays
        selected unless the user unticks it, and a file already downloaded is never downloaded
        again. Newly selected files start downloading, which resumes a torrent that had completed.
      - A selection with no audio file at all is refused with the existing
        `error.music.torrent_no_audio_selected`. A selection with audio, but none assigned to (or
        unassigned and possibly belonging to) some sharing album not yet scanned, is refused with
        `error.music.torrent_albums_without_audio`, naming those albums, so the user knows which
        folder to reassign or which album to remove.
- [ ] **REQ-6 (Assign files to albums)**: Before matching, `api` must assign each selected file of a
      shared torrent to at most one of its albums, by folder:
      - A file belongs to an album when one of the folders on its path, normalized as `126` REQ-3
        normalizes titles, contains that album's normalized title as a run of whole words (a year
        or catalog number around it does not matter: `1997 - OK Computer [FLAC]` names *OK
        Computer*).
      - When a folder names more than one sharing album, the longest title wins (*OK Computer
        OKNOTOK 1997 2017* over *OK Computer*); a tie leaves the file unassigned.
      - A file no folder assigns is unassigned. With a single album on the torrent, every file
        belongs to it, which is `131`'s behaviour.
      - **User's choice first (0.2.0).** A folder the user assigned in the picker (REQ-5) is
        assigned to the album they chose, or left unassigned if they chose "Sin asignar", whatever
        its name says. That choice covers every file under the folder, except under a deeper
        folder with a choice of its own (the deepest choice wins). Folders the user did not touch
        keep the rules above. The choice belongs to the torrent and holds for the scan (REQ-7), the
        unmatched list (REQ-8) and cleanup (REQ-10). A choice naming an album that later leaves the
        torrent is ignored: its folder falls back to the rules above.
      - Each album is then matched with `131` REQ-8 and REQ-9 against its own files plus the
        unassigned ones. An unassigned file that more than one album would match is matched by
        none: nothing is guessed.
- [ ] **REQ-7 (Completion and scan)**: When a shared torrent completes, `api` must stop it
      (`095`) and scan each sharing album that has not been scanned since its files last changed,
      with `131` REQ-7's scan, handing it only its assigned files and the unassigned ones. A torrent
      that completes again after a join or a widened selection scans only the albums whose files
      changed; an album already scanned keeps its result.
- [ ] **REQ-8 (Downloads queue)**: Each album sharing a torrent must keep its own `/downloads` row
      (`131` REQ-11), showing the torrent's release title, progress and speed and naming the other
      albums that share it. Each row lists, as unmatched, its own unmatched files and the torrent's
      unassigned files that no album matched.
- [ ] **REQ-9 (Controls on a shared torrent)**:
      - **Stop** and **Play** on any sharing album's row act on the torrent, so on every album
        sharing it. The row says so before the user confirms.
      - **Delete** on one album's row removes only that album's source: it unwinds that album as
        `131` REQ-12 does, except that the torrent stays in qBittorrent and the folder stays on
        disk while another album still shares them. The torrent and folder are removed, as `131`
        REQ-12 removes them, only by the last album's Delete.
      - The selection does not shrink when an album leaves: files already selected stay selected.
      - `setMusicAlbumEdition` and the last owner's removal (`131` REQ-13) follow the same rule as
        Delete for a shared torrent.
- [ ] **REQ-10 (Cleanup)**: `131`'s cleanup must apply to the torrent as a whole. The torrent is
      removed from qBittorrent, without its files, only when every sharing album's source is
      finished. The folder is deleted only when, in addition, no sharing album has an unmatched file,
      no unassigned file is left unmatched, and no failed track of any sharing album still needs its
      input.
- [ ] **REQ-11 (Automatic fallback)**: `131` REQ-10's automatic fallback must never join a shared
      torrent. A pick whose `infoHash` already backs another album's source is treated as a release
      that would need the picker: the album falls back to YouTube, as `131` REQ-10 does for that
      case. This holds after 0.2.0 too, even when the join would select its files by itself: the
      fallback never changes a torrent the user added.
- [ ] **REQ-12 (Music disabled)**: While `music_enabled` is `false`, the artist search and the
      several-album add are refused with `error.media.type_disabled` (`type: "music"`), like `131`
      REQ-14's operations. Stop, Delete and Discard keep working.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Single-album torrents unchanged)**: A torrent backing one album must behave exactly as
      in `131`: same preselection and picker rule, same matching, same controls, same cleanup. Every
      `131` acceptance criterion must still hold.
- [ ] **NFR-2 (Videos unchanged)**: A film, episode or season source keeps exactly one source per
      `infoHash`. `060`'s same-target no-op, `torrentCompleted`'s match by `infoHash` and `064`'s
      `/downloads` projection for video rows must not change.
- [ ] **NFR-3 (No double download)**: A file of a shared torrent is downloaded once, whatever the
      number of albums that share the torrent. Joining or widening a selection never re-checks or
      re-downloads a file qBittorrent already holds complete.
- [ ] **NFR-4 (No double probe)**: Each selected file is probed by the scan at most once per album
      that could receive it: a file assigned to one album is handed to that album's scan only. An
      unassigned file is handed to every sharing album's scan.
- [ ] **NFR-5 (Migration)**: Every music torrent source created by `131` before this feature must
      keep working after the migration, as a torrent backing that one album. No row is lost or
      changes status.
- [ ] **NFR-6 (Tests)**: The folder assignment (REQ-6) must have table tests against real
      discography layouts: year-prefixed folders, `CD1`/`CD2` subfolders under an album folder, a
      deluxe edition beside the original, a live album whose title contains a studio album's title,
      a folder naming no album, and a flat torrent with no folders. Join, Delete-of-one and
      last-Delete each need a test proving the torrent is removed only by the last album.

## GraphQL Contract Delta

Additive. `131`'s operations keep their signatures. `addTorrentToMusicAlbum` and
`addMagnetToMusicAlbum` now join an existing music torrent (REQ-4) where they used to be refused
with `error.magnet.already_attached`. `musicTorrentFiles` and `setMusicTorrentFiles` called with any
sharing album's source act on the shared torrent's one selection (REQ-5). The service-only scan
operations are unchanged; `musicTorrentScanDetails.files` holds the album's assigned files and the
unassigned ones (REQ-7).

```graphql
type MusicTorrentFile {
  # existing fields unchanged
  """Album this file is assigned to by folder (REQ-6); null when unassigned."""
  albumId: Int
  """That album's title; null when unassigned."""
  albumTitle: String
}

type Download {
  # existing fields unchanged
  """Titles of the other albums sharing this music torrent (REQ-8). Empty otherwise."""
  sharedWithAlbums: [String!]!
}

type Query {
  searchMusicArtistTorrents(artistId: Int!, query: String): [MusicTorrentResult!]!

  """0.2.0, REQ-5: the albums sharing the torrent of this source, for the picker's album selector, ordered by title."""
  musicTorrentAlbums(mediaSourceId: Int!): [MusicTorrentAlbum!]!
}

"""0.2.0: one album sharing a music torrent."""
type MusicTorrentAlbum {
  id: Int!
  title: String!
  trackCount: Int!
  """Already scanned (REQ-7): no folder can be assigned to or taken from it."""
  scanned: Boolean!
}

"""0.2.0, REQ-5/REQ-6: the user's album for one folder. `albumId` null means "Sin asignar"."""
input MusicTorrentFolderAlbumInput {
  """A folder as it prefixes `MusicTorrentFile.path`, without a trailing slash."""
  folder: String!
  albumId: Int
}

type Mutation {
  """REQ-2: one torrent, one source per album. Returns one Download per album, in `albumIds` order."""
  addTorrentToMusicAlbums(albumIds: [Int!]!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): [Download!]!
  addMagnetToMusicAlbums(albumIds: [Int!]!, magnet: String!, force: Boolean = false): [Download!]!

  """
  `131`'s signature plus an optional `folderAlbums` (0.2.0). Omitted or empty keeps the stored
  choices; a folder listed replaces its earlier choice. Applied before the selection is checked.
  """
  setMusicTorrentFiles(mediaSourceId: Int!, paths: [String!]!, folderAlbums: [MusicTorrentFolderAlbumInput!]): Download!
}
```

Since 0.2.0, `MusicTorrentFile.albumId`/`albumTitle` reflect the stored choices (REQ-6), so the
picker reopens showing them.

`MusicTorrentResult` is `131`'s type, unchanged. For `searchMusicArtistTorrents`, `candidate` and
`candidateRank` follow REQ-1's rule. `addTorrentToMusicAlbums` with one id behaves exactly as
`addTorrentToMusicAlbum`, except that busy albums are refused with the plural key below.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` is `false`: `searchMusicArtistTorrents`, both `add*ToMusicAlbums` | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` (existing) |
| `searchMusicArtistTorrents`: the caller does not follow the artist, or the id does not exist | `NotFoundException`, `error.music.not_available` | `Recurso no disponible para este usuario` (existing) |
| `add*ToMusicAlbums`: an album the caller does not own, or an id that does not exist | `NotFoundException`, `error.music.not_available` | existing copy |
| `add*ToMusicAlbums` with an empty `albumIds`, or the same id twice | `BadRequestException`, `error.music.albums_required` | `Elegí al menos un álbum.` |
| Indexer unreachable during `searchMusicArtistTorrents` | existing `error.indexer.unavailable` | existing copy |
| `add*ToMusicAlbums` without `force` when one or more ticked albums have an active source | `ConflictException`, `error.music.albums_source_busy` (`{ albums }`: the busy titles, comma-separated) | `Ya se están descargando: {albums}. Si seguís, se borran esas descargas y se usa este torrent.` |
| The `infoHash` belongs to a film, an episode or a season | existing `error.magnet.already_attached` / `already_attached_season` | existing copy |
| Invalid magnet | existing `error.magnet.not_a_magnet` / `invalid_infohash` / `v2_unsupported` | existing copy |
| Torrent client refuses the add or is unauthorized | existing `error.download.torrent_client_rejected` / `torrent_client_unauthorized` | existing copy |
| `musicTorrentAlbums`: a source the caller cannot see, or not a music torrent | `NotFoundException`, `error.music.not_available` | existing copy |
| `setMusicTorrentFiles` (0.2.0): audio selected, but some sharing album not yet scanned gets none of it (assigned or possibly unassigned) | `BadRequestException`, `error.music.torrent_albums_without_audio` (`{ albums }`: those titles, comma-separated) | `Ningún archivo de audio elegido es de: {albums}. Asigná su carpeta a ese álbum o sacalo de este torrent.` |
| `setMusicTorrentFiles` (0.2.0): a `folderAlbums` entry naming a folder not in the torrent, an album not sharing it, an album already scanned, or a folder whose files are assigned to an album already scanned | `BadRequestException`, `error.music.torrent_folder_assignment_invalid` | `Esa carpeta no se puede asignar a ese álbum.` |

No new stored key: a shared torrent's albums fail with `131`'s keys. The two 0.2.0 keys are thrown
only, never stored.

Consumers (`web`):

- The artist search modal shows every thrown error inline and stays open, as `131`'s modal does.
  On `albums_source_busy` it shows the replacement warning naming the albums and, on confirm,
  repeats the call with `force: true`. `albums_required` is prevented client-side (Add is disabled
  with nothing ticked) and shown inline if it still arrives.
- The file picker groups and labels files by `albumTitle`, with an "Unassigned" group.
- (0.2.0) For a torrent with more than one album, the picker reads `musicTorrentAlbums` and shows
  an album selector on each folder holding audio, offering the albums with `scanned: false` and
  "Sin asignar", disabled for a folder assigned to a scanned album. A change regroups the tree in
  place and, for an album, ticks that folder's audio and `.cue` files. Confirming sends only the
  folders the user changed as `folderAlbums`. `torrent_albums_without_audio` and
  `torrent_folder_assignment_invalid` are shown inline and the picker stays open.
- A `/downloads` row with a non-empty `sharedWithAlbums` names them, and its Stop/Play
  confirmation says the torrent is shared.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicTorrent` (new) | One row per music torrent: its `infoHash` (unique), release title and URLs, folder in the downloads root, the selection state (`awaitingFileSelection`), `autoAdded`, the unassigned unmatched files | — | Yes: one row per existing `131` music torrent source (NFR-5) |
| `MediaSource` | new `musicTorrentId`, the torrent an album source is on | null | Yes, set by the same backfill |
| `MediaSource` | a music torrent source no longer holds the torrent's `infoHash` itself, so that several album sources can share one while video sources keep `infoHash` unique (NFR-2) | — | Yes, moved by the same backfill |
| `MediaSource` | `awaitingFileSelection` and `autoAdded` move to `MusicTorrent` for music; `unmatchedFiles` stays per album | — | Yes, moved by the same backfill |
| `MusicTorrent` (0.2.0) | the user's folder choices (REQ-6): folder path → album, or unassigned | empty | No: every existing torrent starts with none |

The plan may choose a different shape if it keeps REQ-3, NFR-2 and NFR-5, but it must say why.
The GraphQL surface does not depend on it: `Download.infoHash`, `awaitingFileSelection` and
`unmatchedFiles` keep their meaning for a music row.

## Acceptance Criteria

- [ ] **AC-1**: Given a followed artist with music enabled and a music indexer configured, when the
      user clicks "Buscar torrent" on the artist page, then the modal opens with the artist's name
      as the query and lists music releases ordered lossless first, discographies flagged "Pack".
- [ ] **AC-2**: Given that search, when the user adds a discography and ticks three albums that are
      not complete, then qBittorrent holds one torrent (one entry in its list), and `/downloads`
      shows three album rows, each naming the other two as sharing the torrent.
- [ ] **AC-3**: Given AC-2 with a discography whose folders do not all name a ticked album (so the
      assignment is incomplete), when the user opens "Elegir archivos" from any of the three rows,
      then the picker shows the whole torrent with each album's folder labelled with its title, and
      the folders of albums not ticked labelled "Unassigned"; confirming downloads only the selected
      files.
- [ ] **AC-4**: Given AC-3 completed, then each of the three albums is scanned and matched with only
      its own folder's files: each album's tracks read `ENCODING` and then `COMPLETED`, and no track
      of one album is filled from another album's folder.
- [ ] **AC-5**: Given an album *A* downloading a discography through `131`, when the user searches on
      album *B*'s page (same artist) and adds the same release, then it is not refused: *B* joins the
      torrent and only *B*'s files are added to the download, without restarting *A*'s. When *B*'s
      folder names it, this happens with no picker (0.2.0); otherwise the picker opens with *A*'s
      files still selected, and ticking *B*'s folder does it.
- [ ] **AC-6**: Given two albums sharing a torrent, when the user deletes one of them in
      `/downloads`, then that album's tracks return to `MISSING`, the other album keeps
      downloading, and qBittorrent still lists the torrent. When the user then deletes the second,
      the torrent is gone from qBittorrent and its folder from the downloads root.
- [ ] **AC-7**: Given two albums sharing a torrent, when the user presses Stop on one album's row,
      then the confirmation says the torrent is shared, and after confirming both albums' tracks
      read `PAUSED`.
- [ ] **AC-8** (failure): Given an artist search with two ticked albums, one of which already
      downloads from YouTube, when the user adds without confirming the replacement, then the add
      is refused with "Ya se están descargando: …" naming that album, and nothing is added to
      qBittorrent.
- [ ] **AC-9** (failure): Given a film whose source holds a release's `infoHash`, when the user adds
      the same magnet to an album, then the add is refused with the existing "already attached"
      message and the film's source is untouched.
- [ ] **AC-10** (failure): Given a discography where one folder is named only `Bonus` and holds an
      audio file whose length matches tracks on two sharing albums, then that file matches neither
      and is listed as unmatched on both rows.
- [ ] **AC-11**: Given a torrent that finished and was removed from qBittorrent by `131`'s cleanup,
      when the user adds the same release to another album, then it is added again as a new torrent
      for that album only.
- [ ] **AC-12**: Given a `131` single-album torrent created before the migration, after
      `bin/cli api npx prisma migrate status` reports up to date, then its `/downloads` row,
      progress, controls and completion behave as before (NFR-5).
- [ ] **AC-13**: With the automatic fallback on, given an album whose best torrent pick is a release
      another album already shares, when the fallback runs, then the album downloads from YouTube
      and the shared torrent is unchanged (REQ-11).
- [ ] **AC-14** (0.2.0): Given a discography whose every album folder names its album (for example
      `1997 - OK Computer`, `2000 - Kid A`), when the user ticks two of its albums on the artist page
      and adds it, then no "Elegir archivos" button appears: once the metadata arrives, qBittorrent
      downloads only the audio and `.cue` files of those two folders, and the folders of albums not
      ticked stay deselected.
- [ ] **AC-15** (0.2.0): Given *The Black Mages* discography added for *The Black Mages*, *II The
      Skies Above* and *III Darkness and Starlight*, whose 2004 folder reads `The Black Mages The
      Skies Above` (no "II"), then the torrent waits for the picker. When the user opens it, the
      2004 folder shows "THE BLACK MAGES" in its album selector; after choosing *II The Skies Above*
      there and confirming, the three albums download, and each is scanned with only its own
      folder's files.
- [x] **AC-16** (0.2.0, failure): Given AC-15's picker, when the user confirms without changing the
      2004 folder, then the selection is refused with "Ningún archivo de audio elegido es de: THE
      BLACK MAGES II The Skies Above…", the picker stays open and nothing starts downloading.
- [ ] **AC-17** (0.2.0, failure): Given a shared torrent where one album is already scanned, when a
      `setMusicTorrentFiles` call assigns a folder to that album, then it is refused with
      `error.music.torrent_folder_assignment_invalid` and neither the choices nor the selection
      change. In the picker the scanned album is not offered.
- [ ] **AC-18** (0.2.0): Given a torrent backing a single album, then the album selector does not
      appear in the picker, and `131`'s picker rule is unchanged (NFR-1).

## Out of Scope

- **Albums of other artists in the checklist.** The artist page lists only that artist's albums.
  A various-artists compilation inside a discography can still be joined from its own album page
  (REQ-4).
- **Registering albums from the torrent.** A folder naming an album the caller does not own is
  unassigned; the user registers the album first, then joins it.
- **Shrinking the selection on Delete.** Files selected for an album that leaves stay selected
  (REQ-9). Deselecting them would race the other albums' picker state for little gain.
- **Per-album Stop.** qBittorrent stops a torrent as a whole; pausing only some files' download is
  not offered.
- **Reopening the picker after an automatic selection (0.2.0).** Once the selection is made, by
  the user or automatically, the picker is closed as in `131`. A wrong automatic assignment that
  passes REQ-5's three checks is corrected by Delete and a new add. The per-album track-count check
  is what keeps a folder holding two albums from passing.
- **Fuzzier folder naming (0.2.0).** Matching a folder that omits part of the title (a missing
  "II") is left to the user's choice in the picker rather than guessed.
- **Splitting CUE images.** Still `131` REQ-9.
- **Matching by audio fingerprint, seeding, new-release watching.** As in `131`.

## Amendments

### 0.1.1 (2026-12-02, `/plan-feature`)

Three points the plan found while reading `131`'s code. None changes the GraphQL contract.

- **REQ-5, preselection of a shared torrent.** `131` REQ-6's preselection selects every audio and
  `.cue` file. In a discography that is every album, the ones nobody ticked included. For a torrent
  backing more than one album, the preselection is: the files already selected, plus the audio and
  `.cue` files assigned (REQ-6) to a sharing album that has not been scanned yet. An unassigned file
  is not preselected; the user ticks it. A torrent backing one album keeps `131`'s preselection
  (NFR-1).
- **REQ-5 and NFR-3, files an album already consumed.** `127` and `128` delete a track's
  downloaded input once it is converted and filed, inside the torrent's folder. Resuming the torrent
  after a join or a wider selection would make qBittorrent find those files missing and fetch them
  again (or fail the torrent). Before the torrent is resumed, every file qBittorrent reports complete
  that is no longer on disk is deselected. The picker shows it unticked, and ticking it again is
  ignored: its album already holds that track. "A file selected before stays selected" applies to
  files still on disk.
- **REQ-7, which albums are scanned.** An album whose source is already scanned keeps its result
  and is never scanned again, even if a later selection adds files to its folder. Only the sharing
  albums not yet scanned are scanned when the torrent completes. Getting a missed track of a scanned
  album is its Retry or a Delete and a new add, as in `131`.

### 0.1.2 (2026-12-03, `/implement`)

What implementation settled that the text above leaves open. No GraphQL change.

- **Data Model.** As the plan chose: `autoAdded` stays on `MediaSource`, and `MusicTorrent` stores no
  list of unassigned unmatched files. Cleanup and the projection derive that set from each sharing
  source's `unmatchedFiles` through the same folder assignment as REQ-6. The migration landed as
  two (`music_torrent_shared`, then `drop_source_awaiting_file_selection`) so the build stayed
  green between tasks; the end state matches the plan's single migration.
- **REQ-8, unmatched union.** An unassigned file counts as unmatched once every *scanned* sharing
  album left it unmatched; an album not yet scanned is not waited for. Its row can therefore list
  such a file briefly, until a sibling's scan matches it.
- **REQ-11, fallback.** A fallback pick backing a live music torrent turns the album's match-only
  rows into YouTube downloads in place (the album's match-only source is still active, so a fresh
  YouTube acquisition would be skipped). An auto-added add that would join is refused inside the
  attach too, covering a pick whose hash resolves only there.
- **AC-9.** For a shared torrent, `already_attached` names the album of its lowest-id source.

### 0.2.0 (2026-12-03, live pass)

The first live discography (*The Black Mages*, three albums, 2004 folder named without its "II")
showed two problems with REQ-5 and REQ-6 as approved. First, after ticking the albums the user was
asked to pick files again, though the folders already said which files were which. Second, when a
folder was misassigned, every selection was refused with `torrent_no_audio_selected` and the picker
offered no way out: the album with no folder could never receive a file. This version changes the
GraphQL contract and needs re-approval (Article VIII).

- **REQ-5, automatic selection.** A torrent backing more than one album selects its files without
  the picker when the folder assignment is complete (every unscanned sharing album has audio, no
  album has more audio than tracks, and unassigned audio only when every album has exactly its
  track count). This runs on metadata and on every join. Otherwise the picker opens as before. The fallback still never joins (REQ-11).
- **REQ-5 and REQ-6, correcting the assignment.** The picker of a shared torrent has an album
  selector per folder holding audio; the choice is stored on the torrent and outranks the folder
  name for everything that reads the assignment. A scanned album can neither receive nor lose a
  folder.
- **Errors.** A selection that leaves an unscanned album without audio now says which albums
  (`torrent_albums_without_audio`); `torrent_no_audio_selected` is kept for a selection with no
  audio at all. A bad folder choice is `torrent_folder_assignment_invalid`.
- **Contract.** New `musicTorrentAlbums` query and `MusicTorrentAlbum` type, new
  `MusicTorrentFolderAlbumInput`, and an optional `folderAlbums` argument on `131`'s
  `setMusicTorrentFiles`. All additive.
- **Data model.** `MusicTorrent` stores the folder choices. No backfill.
- **Acceptance criteria.** AC-3 and AC-5 now distinguish the picker and no-picker cases. AC-14 to
  AC-18 are new.
