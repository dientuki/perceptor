---
title: Music torrents from the artist page, shared across albums — web slice
service: web
last_updated: 2026-12-02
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
