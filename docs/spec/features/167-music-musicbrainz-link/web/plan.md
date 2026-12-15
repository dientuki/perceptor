---
title: Music Album MusicBrainz Link — web slice
service: web
last_updated: 2026-12-14
status: Approved
---

# PLAN: Music Album MusicBrainz Link — `web` (`web/plan.md`)

## Scope

`web` puts a dialog in front of the existing "Volver a buscar en MusicBrainz" button: one text
field, prefilled from the album's release group, with Buscar and Cancelar. Buscar sends the text
to `reenrichMusicAlbum` as typed. `web` adds no button to the album page, and does not parse or
validate the link: `api` is the only parser (`../plan.md` § Contract Freeze).

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/components/music/ReenrichAlbumModal.tsx` | New | The dialog: field, hint, Buscar/Cancelar, inline error, retag hint on success |
| `services/web/src/components/music/ReenrichAlbumButton.tsx` | Modified | Opens the modal instead of calling the action. Takes `mbid` |
| `services/web/src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Passes `album.mbid` to `ReenrichAlbumButton` |
| `services/web/src/actions/music.ts` | Modified | `REENRICH_MUSIC_ALBUM_MUTATION` and `reenrichMusicAlbumAction` take `musicBrainzUrl` |
| `services/web/messages/es.json`, `messages/en.json` | Modified | Dialog copy and the four `errors.music.musicbrainz_link_*` messages |

## Existing code to reuse

- `components/ui/modal`'s `Modal`: the dialog shell. Follow `RetagAlbumModal.tsx` (144) for the
  structure of a small modal with a text field, `ERROR_CLASS`, a pending state and `router.refresh()`.
- `ReenrichAlbumButton.tsx`'s current body: its error handling (`errorKey`, the refresh on
  `error.music.enrichment_in_progress`), its `hint` for filed tracks (`reenrichRetagHint`) and its
  `connectionFailed` fallback move into the modal unchanged.
- `reenrichMusicAlbumAction` and `runMutation`: already return `{ error, errorKey }` translated
  from `extensions.i18n`. The new keys need only catalog entries, not new code.
- The input styling used by `PlaylistEntryCorrectionModal.tsx` (`INPUT_CLASS`) or
  `components/form/input/InputField.tsx`, whichever `RetagAlbumModal` uses for its title field.
- `MusicAlbum.mbid`: already in `types/music.ts` and in the album query. Add no new query field.

## Steps

1. `actions/music.ts`: the mutation takes `$musicBrainzUrl: String` and passes it. The action takes
   `musicBrainzUrl: string`. Send it as typed, an empty string included.
2. `ReenrichAlbumModal.tsx`:
   - The field (label "Link de MusicBrainz") starts with
     `https://musicbrainz.org/release-group/${mbid}` when `mbid` is non-null, and empty otherwise.
   - The hint under the field says that emptying it searches automatically.
   - Buscar submits the form, so Enter works, and is disabled while pending.
   - Cancelar and the modal's close only close it.
   - On error, show the message inline, keep the dialog open and keep the field as typed. On
     `enrichment_in_progress`, also `router.refresh()`.
   - On success, close the modal, `router.refresh()`, and show `reenrichRetagHint` beside the
     button when `hasFiledTracks` (`148` REQ-9).
3. `ReenrichAlbumButton.tsx`: keep the button, its label and icon. Clicking opens the modal. The
   success hint stays rendered by the button, since the modal is closed by then. Add the `mbid`
   prop.
4. `page.tsx`: pass `mbid={album.mbid}`.
5. Catalogs: `music.album.reenrichDialog.*` (title, field label, hint, Buscar, Cancelar), and under
   `errors.music` the four keys with the Spanish copy from `../spec.md` § GraphQL Contract Delta,
   plus English equivalents. Keep `es` in the existing Rioplatense register.

## Contract obligations

Consume `reenrichMusicAlbum(albumId: Int!, musicBrainzUrl: String): MusicAlbum!` and handle every
error inline in the dialog:

| Key | What the dialog does |
| :-- | :-- |
| `error.music.musicbrainz_link_invalid` | Shows it, stays open, keeps the text |
| `error.music.musicbrainz_link_not_found` | Same |
| `error.music.musicbrainz_link_no_match` | Same |
| `error.music.musicbrainz_link_taken` | Same |
| `error.music.enrichment_in_progress` | Shows it, stays open, refreshes the page |
| `148`'s other keys and `catalog_unavailable` / `catalog_source_unavailable` | Shows it, stays open |
| Network failure | `errors.network.connectionFailed`, stays open |

The delta is read-only. If it is wrong, stop and report.

## Tests

This service has no test runner, and the `web` `CLAUDE.md` forbids adding one as a side effect of a
feature. Nothing here can fail silently. A missing catalog key is caught by
`scripts/check-messages.mjs`. A wrong argument name fails the call loudly in the manual pass
(`../plan.md` § Verification, steps 2–3).

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

All pass with no new error, and the manual pass in `../plan.md` § Verification reaches every
dialog state.
