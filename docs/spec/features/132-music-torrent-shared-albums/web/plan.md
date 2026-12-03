---
title: Music torrents from the artist page, shared across albums — web slice
service: web
last_updated: 2026-12-03
status: Approved
---

# PLAN: Music torrents from the artist page, shared across albums — `web` (`web/plan.md`)

## Scope

`web` adds four things:

- the "Buscar torrent" button on the music artist page;
- the artist mode of the torrent search modal, with an album checklist step;
- the picker grouped by album;
- the `/downloads` label naming the albums sharing a torrent, plus the shared Stop/Play warning.

`web` decides nothing about assignment, busy albums or the join. Those are `api`'s, and `web`
renders what the contract returns. Read `../spec.md` (with § Amendments 0.1.1) and `../plan.md`
first. Writes are confined to `services/web/`.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | Renders `SearchArtistTorrentButton` beside `AcquireArtistButton`, only when `artist.followed` |
| `src/components/music/SearchArtistTorrentButton.tsx` | New | Opens the modal in artist mode, the twin of the album page's button |
| `src/components/music/SearchMusicTorrentModal.tsx` | Modified | Takes a `target` (`{ kind: "album", albumId, … }` or `{ kind: "artist", artistId, artistName }`). In artist mode, picking a result or a magnet opens the checklist step instead of adding |
| `src/components/music/MusicAlbumChecklist.tsx` | New | The REQ-2 list: owned, not `COMPLETED` albums, each with year, track count and a "Descargando" mark; none ticked; Add disabled with nothing ticked |
| `src/components/music/MusicTorrentFileTree.tsx`, `src/lib/music-torrent-tree.ts` | Modified | Groups the tree by `albumTitle`, with "Sin asignar" for `null`. No header when every file has the same album |
| `src/components/downloads/DownloadRow.tsx` | Modified | Shows `sharedWithAlbums`. Stop/Play ask for confirmation when it is non-empty. The music torrent test becomes `isMusic && kind` is a torrent kind (see below) |
| `src/actions/music-torrents.ts` | Modified | `searchMusicArtistTorrentsAction`, `addTorrentToMusicAlbumsAction`, `addMagnetToMusicAlbumsAction`, `getArtistAlbumChecklistAction` |
| `src/types/downloads.ts`, `src/types/music.ts`, `src/types/indexer.ts` | Modified | `Download.sharedWithAlbums: string[]`; `MusicTorrentFile.albumId: number \| null`, `albumTitle: string \| null` |
| `messages/en.json`, `messages/es.json` | Modified | `error.music.albums_required`, `error.music.albums_source_busy` (with `{albums}`), plus the new UI strings |
| `services/web/CLAUDE.md` | Modified | The music torrent bullet: artist search, checklist, shared rows |

## Existing code to reuse

- **`SearchMusicTorrentModal.tsx`.** Reuse all of it: the search, the result table with its
  format and "Pack" chips, the magnet field and `ReplaceMusicSourceModal`'s confirm-then-`force`
  flow. Artist mode is a branch inside it, not a second modal.
- **`ReplaceMusicSourceModal`.** It shows the `albums_source_busy` warning, using the translated
  message with `{albums}` interpolated, and on confirm repeats the call with `force: true`.
- **`MusicTorrentFilesModal`/`MusicTorrentFilesButton`.** They are unchanged in behaviour: they
  take a `mediaSourceId`, and any sharing row's id opens the same torrent's picker.
- **`fetchGraphQL`** (`src/lib/graphql-client.ts`) and the existing action error envelope in
  `actions/music-torrents.ts`. Each new action returns the same `{ … } | { error }` shape as its
  singular twin.
- **The album page's search button** (`MusicTorrentSearchButton` or whatever the album page renders
  today) as the template for `SearchArtistTorrentButton`.
- **The `DownloadRow` confirmation dialog** that `095`'s Discard already uses for Stop/Play on a
  shared row.

## Steps

1. **Types and the four actions.**
   - `getArtistAlbumChecklistAction(artistId)` reads
     `musicArtist(id) { albums { id title year status inLibrary tracks { id } } }`.
   - It keeps albums with `inLibrary && status !== "COMPLETED"`. The track count is
     `tracks.length`.
   - It marks an album as busy (`"Descargando"`) when its status is anything but `MISSING` or
     `ERROR`. That mark is a hint only: `api`'s `albums_source_busy` stays the authority and names
     the real ones.
   - No contract change is needed. Every field already exists on `MusicAlbum`.
2. **`SearchMusicTorrentModal` artist mode.**
   - The query is prefilled with the artist's name, through `searchMusicArtistTorrentsAction`.
   - Picking a result or a magnet moves to the checklist step, with a back link to the results.
   - Add calls the plural action with the ticked ids, in list order.
   - On success it closes and calls `router.refresh()`, as album mode does.
3. **`MusicAlbumChecklist`.** The rows are sorted by year, then title. Each shows the year (`—`
   when null), "N temas" and the busy chip. If the list is empty, show "No hay álbumes pendientes
   de este artista" with Add disabled.
4. **Artist page.** Add `SearchArtistTorrentButton` with the same visibility rule as
   `AcquireArtistButton` (`artist.followed`). It is hidden while `musicEnabled` is false, which the
   page already reads.
5. **Picker grouping.** `buildMusicTorrentTree` gains a top level keyed by `albumId`, with groups
   ordered by album title and "Sin asignar" last. Within a group the folder tree is unchanged.
   Selection still sends plain paths to `setMusicTorrentFiles`.
6. **`DownloadRow`.**
   - Use `isMusicTorrent = isMusic && (kind === "TORRENT_SEARCH" || kind === "TORRENT_FILE")`
     instead of `infoHash != null`. After this feature, a finished music torrent's `infoHash`
     reads `null` once its torrent is retired. With the old test, a row with unmatched files would
     lose its unmatched list.
   - Controllability stays on `infoHash != null`, the existing comment's rule.
   - Under the release title, show "Compartido con: A, B" when `sharedWithAlbums` is non-empty.
   - Stop and Play on such a row open a confirmation: "Este torrent lo comparten N álbumes: se
     frena/reanuda para todos".
7. **Messages.**
   - The two error keys, with exactly the spec's Spanish copy in `es`. English in `en`.
   - The UI strings: button, checklist title, "N temas", "Descargando", "Sin asignar",
     "Compartido con", the Stop/Play confirmation, and the empty checklist.
8. **Update `services/web/CLAUDE.md`.**

## Contract obligations

`web` consumes, exactly as `../spec.md` § GraphQL Contract Delta writes them:

- `searchMusicArtistTorrents(artistId, query)`;
- `addTorrentToMusicAlbums(albumIds, infoHash, urls, releaseTitle, force)` and
  `addMagnetToMusicAlbums(albumIds, magnet, force)`, each returning `[Download!]!`;
- `MusicTorrentFile.albumId`/`albumTitle`;
- `Download.sharedWithAlbums`.

What `web` does with each error:

| Error | What `web` does |
| :-- | :-- |
| `error.media.type_disabled` | Inline in the modal; the modal stays open |
| `error.music.not_available` | Inline; the user re-opens from a fresh page |
| `error.music.albums_required` | Prevented client-side (Add is disabled). If it still arrives, inline under the checklist |
| `error.indexer.unavailable` | Inline in the search step, as album mode does |
| `error.music.albums_source_busy` | The replacement warning naming `{albums}`; on confirm, repeat the call with `force: true` |
| `error.magnet.already_attached` / `already_attached_season` | Inline in the checklist step |
| `error.magnet.not_a_magnet` / `invalid_infohash` / `v2_unsupported` | Inline under the magnet field |
| `error.download.torrent_client_rejected` / `torrent_client_unauthorized` | Inline in the checklist step |
| `error.music.torrent_no_audio_selected` from the picker | Unchanged from `131`: inline in the picker |

Do not adapt the contract locally. If a field is missing, stop and report.

## Tests

`web` has no unit test harness for components (see `services/web/CLAUDE.md`). Two pure units are
owed a test only if the service already tests `src/lib/`; check `music-torrent-tree` for an
existing spec first:

- `music-torrent-tree.ts`'s album grouping. A wrong group sends a user to tick the wrong folder
  (AC-3).
- The checklist filter (owned, not `COMPLETED`), if extracted to `src/lib/`.

If no harness exists, both are verified in the manual pass (AC-2, AC-3, AC-8) rather than by adding
a framework in this feature.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit     # 0 errors
bin/npm web run lint                     # no new finding
bin/comments web                         # PASS
```

Do not run `bin/npm web run build` while the dev stack is up (it breaks hydration of the running dev
server). Then check visually in the built-in browser: the artist page button, the checklist, the
grouped picker and a shared `/downloads` row.

## 0.2.0: album selector in the picker

Read `../spec.md` § Amendments 0.2.0 (REQ-5's "Correcting the assignment", the 0.2.0 rows of the
error table and the Consumers list) and `../plan.md` § 0.2.0 first. `web` decides no assignment
rule and validates nothing the server validates: it shows the server's assignment, lets the user
change it for a folder, regroups locally while they edit, and sends the changed folders. The
automatic selection (REQ-5) is entirely `api`'s; for `web` it only means that the "Elegir archivos"
button, which already follows `awaitingFileSelection`, appears less often.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/downloads.ts` (or wherever `MusicTorrentFile` lives) | Modified | `MusicTorrentAlbum` (`id: number`, `title`, `trackCount`, `scanned`) and `MusicTorrentFolderAlbum` (`folder`, `albumId: number \| null`) |
| `src/actions/music-torrents.ts` | Modified | `getMusicTorrentAlbumsAction(mediaSourceId)`; `setMusicTorrentFilesAction(mediaSourceId, paths, folderAlbums?)` sends `$folderAlbums: [MusicTorrentFolderAlbumInput!]` |
| `src/lib/music-torrent-tree.ts` | Modified | `applyFolderChoices(files, choices, albums)` (effective `albumId`/`albumTitle` per file, deepest choice wins); `audioFolders(files)` (folder keys that get a selector) |
| `src/components/music/MusicTorrentFilesModal.tsx` | Modified | Loads albums beside files; holds `choices` state; passes the effective files to the tree; sends changed folders; the two new errors inline |
| `src/components/music/MusicTorrentFileTree.tsx` | Modified | A folder node in `audioFolders` renders the selector next to its checkbox |
| `src/components/music/MusicTorrentFolderAlbumSelect.tsx` | New | The selector itself, built on `src/components/form/Select.tsx` (one renderable component per file) |
| `messages/en.json`, `messages/es.json` | Modified | `errors.music.torrent_albums_without_audio` (`{albums}`), `errors.music.torrent_folder_assignment_invalid`, the selector's label and its "Sin asignar" option (reuse the picker's existing "Sin asignar" string if it already exists) |
| `services/web/CLAUDE.md` | Modified | The "Shared albums (`132`)" bullet: the selector and the automatic selection |

### Existing code to reuse

- **`buildMusicTorrentTree`** already groups by `albumId` and orders "Sin asignar" last. Feed it the
  files with the effective `albumId`/`albumTitle` from `applyFolderChoices`; do not add a second
  grouping path.
- **Folder node keys** (`buildFolderTree`) are the folder path plus a trailing `/`. The folder sent
  to `api` is that key without the trailing slash, which is exactly how `api` matches a choice
  against `MusicTorrentFile.path`.
- **`Select`** (`src/components/form/Select.tsx`), as `ContentKindSelect` uses it: controlled,
  options from data.
- **The modal's existing error branch**: `torrent_selection_closed` closes and refreshes;
  everything else, now including the two new keys, renders inline with the picker open. Branch on
  `errorKey`, never on message text.
- **The existing `onToggle(paths, checked)`** for "choosing an album ticks that folder's audio and
  `.cue` files": call it with those paths and `true`.

### Steps

1. **Types and actions.** `getMusicTorrentAlbumsAction` reads
   `musicTorrentAlbums(mediaSourceId) { id title trackCount scanned }` with the file's result-union
   shape. Extend the mutation document and the action's signature; omit the variable when there
   are no changed folders.
2. **`applyFolderChoices`** (pure, `src/lib/`). For each file, the deepest choice whose folder
   prefixes the path (`folder + "/"`) sets `albumId` (and `albumTitle` from `albums`), or null for
   "Sin asignar"; files with no choice keep the server's values. It must give the same answer as
   `api`'s rule, so keep it to exactly that: no fuzzy matching, no reordering.
3. **`audioFolders`** (pure, `src/lib/`). Every folder that holds an audio file at any depth,
   except a folder that holds every file of the torrent (the discography's root folder: choosing an
   album there would reassign everything). Computed from the full file list, not from one group.
4. **Modal.** When the picker opens, load files and albums together (`Promise.all` inside the
   existing effect). Show the selector only when there are two or more albums (AC-18).
   - `choices` starts empty; the server's assignment already reflects stored choices.
   - Changing a folder records `{ folder, albumId }`, regroups through `applyFolderChoices`, and for
     an album ticks that folder's audio and `.cue` files.
   - Confirm sends the selected paths and the recorded choices.
5. **Selector.** Options: every album with `scanned: false`, ordered as `api` returns them, then
   "Sin asignar". Its value is the folder's current effective album: the album shared by every
   audio file under it, else "Sin asignar" when none has one, else a mixed state shown as an empty
   placeholder (nested folders assigned differently). Disabled when any audio file under the folder
   is assigned to an album with `scanned: true`; the disabled selector shows that album's title.
6. **Messages and docs.** Both catalogs, then `check-messages`. Update `services/web/CLAUDE.md`.

### Contract obligations

`web` consumes `musicTorrentAlbums`, `MusicTorrentAlbum` and the optional `folderAlbums` argument
exactly as `../spec.md` writes them. What `web` does with each new error:

| Error | What `web` does |
| :-- | :-- |
| `error.music.torrent_albums_without_audio` | Inline in the picker, which stays open, with `{albums}` interpolated |
| `error.music.torrent_folder_assignment_invalid` | Inline in the picker, which stays open. It is a stale page (an album was scanned meanwhile); prevented otherwise by the disabled selector |
| `error.music.not_available` from `musicTorrentAlbums` | The same handling as the files load failing: the load error in the modal |

### Tests

`web` has no test harness (`services/web/CLAUDE.md` § Tests). `applyFolderChoices` and
`audioFolders` are verified in the manual pass (AC-15, AC-16, AC-18), not by adding a framework.

### Done when

```bash
bin/cli web npx --no -- tsc --noEmit             # 0 errors
bin/cli web npx --no -- biome check <touched files>   # no finding in the files touched
bin/comments web                                 # PASS
bin/cli web node scripts/check-messages.mjs      # OK, the two catalogs match
```

Then, in the built-in browser, the *Black Mages* torrent in the dev database: open "Choose files",
confirm unchanged and see the error naming album II (AC-16); set the 2004 folder to *II The Skies
Above*, see it regroup, confirm, and see the three rows leave the picker state (AC-15). Open the
picker of a single-album torrent if one exists: no selector (AC-18). Do not run
`bin/npm web run build` while the dev stack is up.
