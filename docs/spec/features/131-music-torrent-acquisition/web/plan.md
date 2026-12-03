---
title: Music acquisition by torrent — web slice
service: web
last_updated: 2026-12-02
status: Approved
---

# PLAN: Music acquisition by torrent — `web` (`web/plan.md`)

## Scope

`web` renders `131`:
- on the album page, a "Buscar torrent" modal ranked by audio format and a magnet input, with the
  replacement warning when the album already has an active source;
- the file picker for a torrent that holds more than the album;
- the music torrent row in `/downloads`: release title, torrent progress and speed, the picker
  entry, and the unmatched files;
- the new stored error keys;
- the `music_torrent_fallback_enabled` switch in Settings → Música;
- the `MUSIC` label in the indexer catalog.

It decides nothing:
- ranking, preselection and matching come from `api`;
- `web` only displays `format`, `pack`, `candidate`/`candidateRank` and `awaitingFileSelection`.

All copy is catalog-driven (`messages/{en,es}.json`, `es` in the existing Rioplatense register).
Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/indexer.ts` | Modified | `IndexerMediaCategory` gains `MUSIC`; new `MusicTorrentResult`, `MusicReleaseFormat` |
| `src/types/download.ts` (or wherever `Download` is typed) | Modified | `awaitingFileSelection`, `unmatchedFiles`, `MusicTorrentFile` |
| `src/components/indexers/IndexerCatalogRow.tsx` | Modified | A label for `MUSIC` |
| `src/actions/music-torrents.ts` | New | `searchMusicTorrentsAction`, `addTorrentToMusicAlbumAction`, `addMagnetToMusicAlbumAction`, `getMusicTorrentFilesAction`, `setMusicTorrentFilesAction` |
| `src/components/music/SearchMusicTorrentButton.tsx` + `SearchMusicTorrentModal.tsx` | New | The album page's search: query field prefilled, a "Mejores candidatos" toggle, columns title/format/size/seeders/pack, Add per row, magnet input |
| `src/components/music/ReplaceMusicSourceModal.tsx` | New | The REQ-5 warning shown on `album_source_busy`; confirming repeats the add with `force: true` |
| `src/components/music/MusicTorrentFilesModal.tsx` | New | The picker: a tree of `musicTorrentFiles`, checkboxes, audio files marked, totals, Confirm |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Mount the button for owners only, while music is enabled |
| `src/components/downloads/DownloadRow.tsx` | Modified | For a music row with `infoHash`: release title, torrent progress and speed (existing bar), the "Elegir archivos" button while `awaitingFileSelection`, and a collapsible unmatched-files list |
| `src/components/downloads/MusicTrackDownloadRow.tsx` | Modified | Before the scan, the child shows the parent's torrent progress |
| `src/components/music/TrackList.tsx`, `AcquireAlbumButton.tsx`, `AcquireTrackButton.tsx`, `TrackCorrectionModal.tsx` | Modified | Show `album_torrent_active` as a toast or inline, as today's refusals |
| `src/components/settings/MusicFormatPanel.tsx` (or a sibling in the Música tab) | Modified | The `music_torrent_fallback_enabled` checkbox, with a one-line explanation |
| `src/actions/settings.ts` | Modified | Add the key to the Música tab's key list, sent on every save |
| `messages/en.json`, `messages/es.json` | Modified | Every key and label below |

## Existing code to reuse

- `src/components/search/SearchTorrent.tsx`/`SearchTorrentModal.tsx` provide the modal frame, the
  table markup, the filter input and the "best candidates" toggle (`candidate`/`candidateRank`).
  Copy the layout into the music modal rather than branching the video one. Its ranking chips
  read `TorrentResult.ranking`, which music rows do not have, and a type union through it would
  touch every film/series path.
- `src/components/import/importMagnetModal.tsx` provides the magnet field and its error rendering.
- `src/components/downloads/DownloadProgressBar.tsx`, `DownloadErrorLine.tsx` (stored keys,
  `retryable`), `DeleteDownloadModal.tsx` (already names the album) and `DiscardMusicTrackModal.tsx`.
- `src/components/music/YoutubeNoticeModal.tsx` is **not** shown for torrent actions (spec NFR-8).
- `MusicFormatPanel`'s form and `actions/settings.ts`'s explicit key list (`127`'s pattern for
  `music_conversion_enabled`).
- `fetchGraphQL` and the existing error envelope parsing (`extensions.i18n`) for every action.

## Steps

1. **Types.** Copy the slices of `../spec.md` the UI reads.
2. **Actions** (`music-torrents.ts`). Each one returns `{ ok, data } | { ok: false, key, params }`,
   as `actions/music.ts` does. The add actions take `force`.
3. **Search modal.**
   - **Query:** prefilled from the album artist and title; a search runs on open and on submit.
   - **Rows:** ordered as `api` returns them. The format column shows a translated label per
     `MusicReleaseFormat`. A pack row carries a "Pack" chip.
   - **"Mejores candidatos"** filters `candidate` and sorts by `candidateRank`, as the film modal
     does. It is on by default.
   - **Add per row:** sends `infoHash`, `items[].downloadUrl` and `title`. On `album_source_busy`
     it opens `ReplaceMusicSourceModal`, and Confirm repeats the call with `force: true`.
   - **On success:** close the modal and `router.refresh()`.
   - **Magnet:** a field at the bottom with the same flow.
4. **File picker.**
   - Opened from the `/downloads` row while `awaitingFileSelection`. The album page shows the same
     button when its current download awaits selection.
   - A tree built from `path` segments, with folder checkboxes that toggle their files. The
     preselection comes from `selected`, and audio files are marked. It shows the selected size.
   - Confirm sends every selected path.
   - Errors:
     - `torrent_no_audio_selected`: inline, the modal stays open.
     - `torrent_selection_closed`: close the modal and refresh.
5. **`/downloads`.** The music row now has two kinds. Detect a torrent by `infoHash != null` on a
   row with `musicAlbumId != null`.
   - Show `releaseTitle`, the torrent progress and speed, and the picker button.
   - After the scan, show the `unmatchedFiles` count with a disclosure listing them.
   - Stop, Play and Delete reuse the existing controls. `MUSIC_STOPPABLE` already covers
     `QUEUED`/`DOWNLOADING`.
   - Children render the existing way. Before the scan, every child reads the parent's
     `downloadProgress`.
6. **Refusals on the YouTube controls.** Map `album_torrent_active` wherever `acquire*`/`setYoutube`
   errors are shown today.
7. **Settings.**
   - The fallback checkbox goes in the Música tab, disabled while music is off, as `path_music` is.
   - The catalog shows the `MUSIC` label.
8. **Messages.** Translate every key of the delta's two error tables, the six format labels, "Pack",
   "Buscar torrent", "Elegir archivos", "Archivos sin tema", the setting's label and help, and the
   replacement warning (the `album_source_busy` copy).

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta, read-only.

**Queries.**
- `searchMusicTorrents(albumId: Int!, query: String): [MusicTorrentResult!]!`
- `musicTorrentFiles(mediaSourceId: Int!): [MusicTorrentFile!]!`

**Mutations.**
- `addTorrentToMusicAlbum(albumId, infoHash, urls, releaseTitle, force)`, which returns `Download!`
- `addMagnetToMusicAlbum(albumId, magnet, force)`, which returns `Download!`
- `setMusicTorrentFiles(mediaSourceId, paths)`, which returns `Download!`

**Fields.**
- `Download.awaitingFileSelection: Boolean!` and `Download.unmatchedFiles: [String!]!`
- `IndexerMediaCategory.MUSIC`
- The setting key `music_torrent_fallback_enabled` (`"true"`/`"false"`), through
  `settings`/`updateSettings`.

**Error handling**, every row of the delta:

| Key | Where it lands |
| :-- | :-- |
| `error.media.type_disabled`, `error.music.not_available`, `error.indexer.unavailable`, the three magnet keys, `torrent_client_rejected`/`unauthorized` | Toast, the modal stays open |
| `album_source_busy` | Replacement warning, then retry with `force` |
| `album_torrent_active` | Toast on the YouTube buttons, inline in the correction modal |
| `torrent_selection_closed` | Close the picker and refresh |
| `torrent_no_audio_selected` | Inline in the picker |

The six stored keys (`torrent_no_metadata`, `cue_image_unsupported`, `torrent_no_match`,
`scan_failed`, `scan_interrupted`, `not_in_torrent`) render through `DownloadErrorLine`. Retry shows
only when `retryable`.

## Tests

`web` has no unit suite for components. Nothing here fails silently in a way a test in this slice
would catch: every state the UI shows is a field `api` computes and tests. The one silent risk is a
missing translation key, which renders the raw key. It is caught by the manual pass (every error
table row is visited in `../plan.md` § Verification) and by `bin/npm web run lint`'s message-key
check if it covers new files. No test file is owed.

## Done when

```bash
bin/cli web npx --no tsc --noEmit   # no errors
bin/npm web run lint                # clean
bin/comments web                    # clean
```

Never run `bin/npm web run build` while the dev stack is up: it clobbers the dev `.next`.
