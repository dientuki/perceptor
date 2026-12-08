---
title: Additional music catalogs — web slice
service: web
last_updated: 2026-12-06
status: Implemented
---

# PLAN: Additional music catalogs — `web` (`web/plan.md`)

## Scope

`web` shows where each result, artist and album comes from, adds from any catalog, shows the
partial-failure notice, lists an artist's catalog links, hides the edition switch for an album not
from MusicBrainz, and adds the Discogs token and the two source switches to Settings → Música. It
decides nothing: merging, linking, enrichment and every error are `api`'s. It never parses a
`sourceId` or builds a catalog URL. It only renders `sourceUrl`.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicCatalogSource`, `MusicCatalogLink`; nullable `mbid`/`artistMbid`/`editionMbid`/`recordingMbid`; `source`, `sourceId`, `sourceUrl`, `alsoIn`, `artistSourceId`, `catalogLinks`, `enrichedFrom`, `unavailableSources` |
| `src/actions/music.ts` | Modified | Queries request the new fields; `addMusicArtistAction`/`addMusicAlbumAction` take `{ source, sourceId }`; mutations declare `$mbid: String`, `$source: MusicCatalogSource`, `$sourceId: String` |
| `src/components/music/CatalogSourceBadge.tsx` | New | Small badge plus an external link (`sourceUrl`) for one source; `alsoIn` as secondary badges |
| `src/components/music/MusicSearchSections.tsx` | Modified | Keys and add state by `${source}:${sourceId}`, the badge, the `unavailableSources` notice, the add button hidden after `catalog_source_disabled` |
| `src/app/(dashboard)/search/page.tsx` | Modified | Passes `unavailableSources` through `searchMusicHalf` |
| `src/components/music/AlbumCard.tsx`, `ArtistCard.tsx` | Modified | Render the badge |
| `src/components/music/FollowArtistButton.tsx`, `ArtistAlbumAction.tsx` | Modified | Take `source`/`sourceId` instead of `mbid` |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | Passes the reference; lists `catalogLinks` (source, link, `linkedBy` label) |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | The MusicBrainz release link only when `editionMbid` is non-null; the source badge; the edition button only when `source === "MUSICBRAINZ"` |
| `src/components/music/EditionButton.tsx` | Modified | Only if the guard lives there rather than on the page |
| `src/components/music/PlaylistEntryCorrectionModal.tsx` | Modified | Shows only rows with an `mbid` (see Contract obligations) |
| `src/components/settings/MusicArtworkPanel.tsx` (or a new `MusicCatalogsPanel.tsx` beside it in `MusicPanel.tsx`) | Modified / New | Discogs token (secret field, write-only like `fanart_client_key`) with a link to Discogs' token page, and the iTunes and Discogs switches |
| `src/actions/settings.ts`, `src/components/settings/SettingsForm.tsx` | Modified | Carry the three new settings exactly as the fanart/TheAudioDB keys are carried |
| `messages/en.json`, `messages/es.json` | Modified | Five new error keys and two changed texts, `music.search.sources_unavailable`, the source names, the `linkedBy` labels, and the settings labels |

## Existing code to reuse

- `src/components/settings/MusicArtworkPanel.tsx` and the way `SettingsForm.tsx`/`actions/settings.ts`
  carry `fanart_client_key`: the secret-field pattern ("stored" indicator, empty keeps the value).
  Copy the pattern, not a new form.
- `src/components/music/MusicSearchSections.tsx`: `add()` with per-card errors already shows an
  error key's text inline. Keep it and only change the key it is indexed by.
- `src/components/music/MusicResultAction.tsx`: the add/added/open action per card.
- `src/lib/graphql-client.ts` `fetchGraphQL` and the existing error-envelope handling in
  `actions/music.ts`: no second error path.
- `src/components/music/DiscographyPendingNotice.tsx`: already covers the background discography
  fetch, and stays as it is for the merged fetch.

## Steps

1. Update `types/music.ts` and every query and mutation in `actions/music.ts`, then fix each
   `mbid` read the type checker flags with a real null branch.
2. Add `CatalogSourceBadge`, and render it on search cards, the artist header and the album page.
   Source labels: `MusicBrainz`, `Discogs`, `Apple Music`.
3. Rework `MusicSearchSections` to key by `source:sourceId`, add with `{ source, sourceId }`,
   show the `unavailableSources` notice, and hide the add button for a row whose add answered
   `error.music.catalog_source_disabled`.
4. Artist page: follow and add-album with the reference, and a "Catálogos" line listing
   `catalogLinks`.
5. Album page: guard the MusicBrainz link and the edition button.
6. Playlist correction modal: filter to rows with an `mbid`.
7. Settings → Música: token field and switches, wired through the existing settings action.
8. Catalog entries in both locales, Rioplatense register in `es`.

## Contract obligations

Consumes `../spec.md` § GraphQL Contract Delta as written. Every error it can receive:

| Error key | Where | What `web` does |
| :-- | :-- | :-- |
| `error.music.catalog_unavailable` | search | full error state of the music half of `/search` (unchanged behaviour, new text) |
| none, `unavailableSources` non-empty | search | results plus the notice `No se pudo consultar {sources}; se muestran los demás resultados.`, with the source labels joined |
| `error.music.invalid_catalog_reference` | add artist/album | inline card error (should not happen: `web` always sends `source`+`sourceId`) |
| `error.music.catalog_source_disabled` | add artist/album | inline card error, and the add button hidden for that row until the next search |
| `error.music.not_found` | add artist/album | inline card error, button stays |
| `error.music.catalog_source_unavailable` (`{source}`) | add artist/album | inline card error with the source label interpolated, button stays |
| `error.music.discogs_unauthorized` | add artist/album | inline card error, button stays |
| `error.music.edition_unsupported` | edition modal | modal error (guard only: the button is hidden for these albums) |

- Always send `source` + `sourceId`, never `mbid`, from search cards and the artist page.
  `source: MUSICBRAINZ` is accepted by `api` as equivalent.
- `unavailableSources: []` is the normal case and shows nothing.
- `sourceId` is opaque. Never parse it.
- The playlist correction modal keeps resolving against MusicBrainz only (spec § Out of Scope:
  Spotify matching). Showing a Discogs or iTunes album there would register an album whose
  tracks have no recording to match.

## Tests

`web` has no unit test runner for components in this repo. Nothing here fails silently in a
way a typecheck cannot catch, except the null MBIDs: those are covered by `tsc` once the types
in `types/music.ts` are nullable, which is why step 1 must make them nullable before anything
else. The manual pass in `../plan.md` § Verification (steps 2–8) exercises every row of the table
above.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All exit 0. Do not run `bin/npm web run build` while the dev stack is up.
