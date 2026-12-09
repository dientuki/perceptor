---
title: Apple and MusicBrainz Album Union — web slice
service: web
last_updated: 2026-12-09
status: Implemented
---

# PLAN: Apple and MusicBrainz Album Union — `web` (`web/plan.md`)

## Scope

`web` makes the album page show the edition button for a `SPOTIFY` album with a release group,
tells the catalog of each edition row apart, and adds the "Volver a buscar en MusicBrainz" button
with its errors. It decides nothing about editions, selection or genres: `api` returns the list, the
`selected` flag and the genres already merged. Writes stay inside `services/web/` and this
directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Edition button condition; mount `ReenrichAlbumButton` in the owner column |
| `src/components/music/EditionModal.tsx` | Modified | A catalog label per row |
| `src/components/music/ReenrichAlbumButton.tsx` | New | The search-again button, its inline error and the retag hint |
| `src/actions/music.ts` | Modified | `reenrichMusicAlbumAction(albumId)` |
| `src/types/music.ts` | Modified | `MusicEdition.source` admits `SPOTIFY` if the union is narrower today |
| `messages/en.json`, `messages/es.json` | Modified | `music.edition.source.*`, `music.album.reenrich*`, `errors.music.enrichment_*` |

## Existing code to reuse

- `RefreshDiscographyButton.tsx` (`145`): the exact shape of the new button. It has a pending state,
  an inline error, `router.refresh()` on success, and a refresh on the "in progress" key. Copy its
  structure into `ReenrichAlbumButton.tsx`, one component per file.
- `refreshMusicArtistAction` in `src/actions/music.ts`: the action shape for the new mutation. It
  uses `runMutation`, returns `{ success: true } | { error, errorKey }` and revalidates the album
  path.
- `setMusicAlbumEditionAction`: already sends `editionMbid` for a `MUSICBRAINZ` row and
  `editionSourceId` for any other. Do not change it.
- `CatalogSourceBadge.tsx`: the catalog names and look. Reuse its label mapping (or the badge itself
  in a compact form) for each edition row; do not hand-write a second "Apple Music / Spotify /
  MusicBrainz" mapping.
- `EditionModal`'s existing error and loading handling: the union arrives as one list, so nothing
  else in the modal changes.

## Steps

1. **Action.** Add `REENRICH_MUSIC_ALBUM_MUTATION` (`reenrichMusicAlbum(albumId) { id }`) and
   `reenrichMusicAlbumAction(albumId: string)`, a copy of `refreshMusicArtistAction`'s shape. It
   calls `revalidatePath(`/music/albums/${albumId}`)` on success.
2. **Button.** Add `ReenrichAlbumButton` (`albumId`, `hasFiledTracks`), labelled "Volver a buscar en
   MusicBrainz", disabled while pending.
   - On success it calls `router.refresh()` and, when `hasFiledTracks`, shows a short hint to run
     "Actualizar etiquetas".
   - On `error.music.enrichment_in_progress` it also refreshes.
   - Every error shows inline.
3. **Album page.** Mount the button in the owner column, after `EditionButton`, for an `ITUNES` or
   `SPOTIFY` album. `hasFiledTracks` is the existing `album.cleanableTrackCount > 0` (filed by
   Perceptor), the same signal `CleanAlbumButton` uses.
   - Show `EditionButton` for `MUSICBRAINZ`, `ITUNES`, and `SPOTIFY` when `album.mbid` is non-null.
     If `getMusicAlbum` does not select `mbid`, add it to `MUSIC_ALBUM_QUERY`.
4. **Edition rows.** In `EditionModal`, prefix each row's metadata line with its catalog name
   (`music.edition.source.ITUNES|SPOTIFY|MUSICBRAINZ`). An unknown value is shown raw.
5. **Copy.** Add to both catalogs:

   | Key | `es` |
   | :-- | :-- |
   | `music.edition.source.ITUNES` | `Apple Music` |
   | `music.edition.source.SPOTIFY` | `Spotify` |
   | `music.edition.source.MUSICBRAINZ` | `MusicBrainz` |
   | `music.album.reenrich` | `Volver a buscar en MusicBrainz` |
   | `music.album.reenrichRetagHint` | `Para que los archivos ya bajados tomen los datos nuevos, usá "Actualizar etiquetas".` |
   | `errors.music.enrichment_unsupported` | `Este álbum no se completa desde MusicBrainz.` |
   | `errors.music.enrichment_not_applicable` | `La edición elegida ya viene de MusicBrainz.` |
   | `errors.music.enrichment_in_progress` | `Ya se está buscando este álbum en MusicBrainz.` |

   The `en` file gets the English equivalents. Run `scripts/check-messages.mjs`.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta:
- `reenrichMusicAlbum(albumId: Int!): MusicAlbum!`. Select only `id`; the page re-reads the album
  through `router.refresh()`.
- `MusicEdition.source` may be `SPOTIFY` or `MUSICBRAINZ` inside a non-MusicBrainz album's list, and
  exactly one row has `selected: true`. The modal already preselects that row.

Every error in the spec's table is rendered through `translateGraphQLError`, inline, and the dialog
or button stays usable:
- `enrichment_in_progress` (both operations) additionally triggers `router.refresh()`;
- `catalog_unavailable`, `catalog_source_unavailable` (with `source`), `playlist_unavailable`,
  `edition_not_in_album`, `edition_unsupported`, `invalid_catalog_reference`, `edition_locked`, the
  `144`/`146` running keys, `not_available`, `enrichment_unsupported` and
  `enrichment_not_applicable` need no branch beyond showing the translated text.

`catalog_source_unavailable` and `playlist_unavailable` already have catalog entries; check they read
well in this new context, and do not add duplicates.

## Tests

None: this service has no test runner, and adding one is out of scope (see `services/web/CLAUDE.md`).
Nothing here can fail silently that the typecheck, the catalog parity script and the manual pass do
not catch:
- the button either appears or it does not;
- an unknown catalog key falls back to the English message, never to a raw key.

## Done when

```bash
docker run --rm --user 1000:1000 -v "$PWD/services/web":/app -w /app -e HOME=/tmp node:26.13.1-alpine sh -c './node_modules/.bin/tsc --noEmit -p tsconfig.json && node scripts/check-messages.mjs && ./node_modules/.bin/biome check src/components/music/ReenrichAlbumButton.tsx src/components/music/EditionModal.tsx src/actions/music.ts "src/app/(dashboard)/music/albums/[id]/page.tsx"'
```

`tsc` reports 0 errors, the catalogs match, Biome is clean on the touched files, and the manual pass
in `../plan.md` § Verification shows the button and the labelled editions.
