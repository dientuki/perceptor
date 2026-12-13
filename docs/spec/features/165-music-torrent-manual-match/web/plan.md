---
title: Music Torrent Manual Match — web slice
service: web
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Music Torrent Manual Match — `web` (`web/plan.md`)

## Scope

`web` turns the existing "Archivos sin tema" list of a music torrent download row into a place
where an owner can say which track each file is. It does four things:
- shows each assignable file with its duration (`—` when unknown);
- offers a track selector per file, listing only the tracks waiting for a file;
- sends the chosen pairs in one request;
- shows "Asignado a mano" on a hand-matched track row.

`web` does **not** decide eligibility. An empty `Download.assignableFiles` means no selector, full
stop. It never checks durations, ownership or busy state. It never re-derives the offered tracks
from anything but `lastError.key`.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/lib/download-fields.ts` | Modified | `assignableFiles { path durationMs }`; `musicTracks { … trackDurationMs matchedByHand }` |
| `src/types/downloads.ts` | Modified | `MusicUnmatchedFile`; `Download.assignableFiles`; `MusicTrackDownload.trackDurationMs`, `.matchedByHand` |
| `src/actions/music-torrents.ts` | Modified | `ASSIGN_MUSIC_TORRENT_FILES_MUTATION` + `assignMusicTorrentFilesAction(mediaSourceId, assignments)` |
| `src/components/downloads/MusicTorrentManualMatch.tsx` | New | the selector block (client component) |
| `src/components/downloads/DownloadRow.tsx` | Modified | render `MusicTorrentManualMatch` instead of the plain list when `assignableFiles` is non-empty; the plain list stays otherwise |
| `src/components/downloads/MusicTrackDownloadRow.tsx` | Modified | "Asignado a mano" marker when `matchedByHand` |
| `messages/en.json`, `messages/es.json` | Modified | copy under `downloads.music` and the five error keys |

## Existing code to reuse

- `DownloadRow.tsx`'s `isMusicTorrent` block (~line 276) that renders `download.unmatchedFiles`
  inside `<details>`. The new component lives in that spot, keeping the same summary
  (`tMusic("unmatchedFiles", { count })`).
- `src/lib/music-duration.ts`'s `formatTrackDuration(ms | null)` for both the file duration and the
  track duration. Check that it renders `—` for `null`. If it renders something else, pass the
  dash explicitly at the call site rather than changing the helper's behaviour for other callers.
- `src/actions/music-torrents.ts`'s `runRequest` / `toActionError` / `revalidateAlbums` pattern, and
  `setMusicTorrentFilesAction` as the closest sibling: a `Download`-returning music torrent
  mutation over `DOWNLOAD_FIELDS`, revalidating `/downloads` and `/music/albums/<id>`.
- `DownloadErrorLine` and the existing `rowError` inline-error rendering in `DownloadRow.tsx` for
  the action's error, and `router.refresh()` after a conflict, as the other row actions do.
- The row-level `canAct`/`owned` gating already in `DownloadRow`/`MusicTrackDownloadRow`. The selector
  only renders when `assignableFiles.length > 0`, which `api` already limits to owners.

## Steps

1. **Fields and types.** Add the fields to `DOWNLOAD_FIELDS` and the types.
2. **Action.** Add `assignMusicTorrentFilesAction(mediaSourceId, assignments: { path: string;
   trackId: number }[])`, returning the same result shape as `setMusicTorrentFilesAction`.
3. **Component `MusicTorrentManualMatch`.**
   - Props: the `Download`.
   - Waiting tracks: `download.musicTracks.filter(t => t.status === "ERROR" &&
     t.lastError?.key === "error.music.not_in_torrent")`.
   - One line per `assignableFiles` entry: the path (break-all, like today), its duration, and a
     `<select>` whose first option is "Elegir tema…" (unassigned) and whose options are the waiting
     tracks as `D-NN Título · m:ss`. Omit the `D-` prefix when the album has one disc.
   - A track already chosen on another line is disabled in the other selects. One file per track is
     enforced client-side too, but `api` remains the authority.
   - A "Asignar" button, disabled until at least one pair is chosen, opens a confirmation dialog.
     The dialog lists the pairs and warns that the file is filed as that track without checking its
     length.
   - On confirm, call the action, then `router.refresh()`.
4. **Errors.** Map every key from the spec's error table through the catalog and show it inline
   above the button. On any conflict, also `router.refresh()`, since the data is stale. On
   `manual_match_invalid`, keep the choices so the user can fix them.
5. **Marker.** In `MusicTrackDownloadRow`, show a small "Asignado a mano" text badge beside the title
   when `matchedByHand`.
6. **Copy.** `en` and `es` (Rioplatense, as the rest of the catalog):
   - `es` labels: "Elegir tema…", "Asignar", "Asignar archivos a temas", the warning "Se va a
     guardar cada archivo como el tema elegido, sin comparar la duración.", "Asignado a mano".
   - `en` equivalents for each.
   - The five error messages, matching the spec's table verbatim in `es`.

## Contract obligations

Consumes exactly `../spec.md` § GraphQL Contract Delta:
- `Download.assignableFiles: [MusicUnmatchedFile!]!` (`path`, nullable `durationMs`);
- `MusicTrackDownload.trackDurationMs: Int` (nullable) and `.matchedByHand: Boolean!`;
- `assignMusicTorrentFiles(mediaSourceId: Int!, assignments: [MusicTorrentFileAssignmentInput!]!):
  Download!`.

Every error condition has a defined behaviour:

| Key | `web` does |
| :-- | :-- |
| `error.music.not_available` | inline message, `router.refresh()` |
| `error.music.manual_match_unavailable` | inline message, `router.refresh()` (the selector disappears) |
| `error.music.manual_match_invalid` | inline message, keep the choices |
| `error.music.manual_match_file_unavailable` | inline message, `router.refresh()` |
| `error.music.manual_match_track_unavailable` | inline message, `router.refresh()` |
| `error.music.torrent_file_gone` | inline message, `router.refresh()` |
| `error.music.retag_running` / `error.music.clean_running` | inline message (existing copy), `router.refresh()` |
| network failure | the existing `network.connectionFailed` message |

Do not adapt the contract locally. If a field is missing or shaped differently, stop and report.

## Tests

`web` has no test runner, and this slice must not add one (`services/web/CLAUDE.md`). Nothing here
can fail silently in a way a unit test would catch better than the manual pass. Every failure path
surfaces as a visible message, and `api` holds all the rules. The catalog drift check
(`scripts/check-messages.mjs`) covers the new keys. The manual pass in `../plan.md` § Verification
covers AC-1 to AC-8 from the browser.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

All green. Never run `bin/npm web run build` while the dev stack is up: it overwrites the dev
`.next` and un-hydrates every page.
