---
title: Apple Music as the primary music catalog — web slice
service: web
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Apple Music as the primary music catalog — `web` (`web/plan.md`)

## Scope

`web` adapts to the contract: the edition modal keys editions by `sourceId` and sends
`editionSourceId` for an Apple Music album, the edition button shows for `ITUNES` albums too, and
`SPOTIFY` gets a badge label and its `open.spotify.com` link like the other catalogs. It does not
decide anything about catalogs, priority, grouping or enrichment; all of that is `api`'s. No new
page, setting or action beyond the two edition calls.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicCatalogSource` gains `"SPOTIFY"`; `MusicEdition.mbid: string \| null`, plus `source`, `sourceId`, `storefront: string \| null`; album type gains `editionSourceId: string \| null` |
| `src/actions/music.ts` | Modified | `MUSIC_ALBUM_EDITIONS_QUERY` selects `source sourceId storefront`; `setMusicAlbumEditionAction(albumId, edition)` sends `editionMbid` for a `MUSICBRAINZ` edition and `editionSourceId` otherwise; `MUSIC_ALBUM_QUERY` selects `editionSourceId`; map `invalid_catalog_reference`, `edition_unsupported`, `edition_locked`, `catalog_source_unavailable` to their catalog keys |
| `src/components/music/EditionModal.tsx` | Modified | Key, radio value and `selected` on `sourceId`; show the storefront (uppercase) beside date, country and format when present |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Show `EditionButton` when `album.source` is `MUSICBRAINZ` or `ITUNES` |
| `messages/es.json`, `messages/en.json` | Modified | `music.sources.SPOTIFY` = `Spotify`; `music.edition.empty` no longer names MusicBrainz ("Este álbum no tiene otras ediciones." / "This album has no other editions."); `error.music.edition_unsupported` = `Este álbum tiene una sola edición.` / `This album has only one edition.` |

## Existing code to reuse

- `src/components/music/CatalogSourceBadge.tsx`: renders any `MusicCatalogSource` through
  `music.sources.<SOURCE>` and its `sourceUrl`; adding the label is enough for `SPOTIFY`.
- `src/components/music/EditionModal.tsx` and `EditionButton.tsx`: the same modal, only its key
  and the argument it sends change.
- `src/actions/music.ts`'s existing error mapping (`MusicActionError`) and `fetchGraphQL`.
- `formatPartialDate` and `useDateMonthFirst`, already used by the modal.

## Steps

1. Types: `MusicCatalogSource`, `MusicEdition`, `editionSourceId`.
2. Actions: query fields, the edition argument split, error-key mapping.
3. `EditionModal`: key on `sourceId`, pass the whole edition to the action, storefront in the
   detail line.
4. Album page: edition button for `ITUNES`.
5. Catalog strings in both locales.
6. Typecheck and `bin/comments web`.

## Contract obligations

Consumed, exactly as `spec.md` freezes it:

- `musicAlbumEditions` → `[MusicEdition!]!` with `mbid: String` (nullable now), `source`,
  `sourceId`, `storefront`.
- `setMusicAlbumEdition(albumId, editionMbid?, editionSourceId?)`: exactly one, chosen by the
  edition's `source`.
- `MusicAlbum.source` may now read `SPOTIFY`, and `MusicAlbum.editionSourceId` may be null.

Every error the delta lists, and what `web` does with it:

| Error key | Where | `web` behaviour |
| :-- | :-- | :-- |
| `error.music.invalid_catalog_reference` | edition switch | Inline error in the modal; the modal stays open. It only happens through a `web` bug, since the action picks the argument from `source` |
| `error.music.edition_not_in_album` | edition switch | Inline error; reload the list |
| `error.music.edition_unsupported` | edition list or switch | Inline error; unreachable from the UI, because the button is hidden for `SPOTIFY`/`DISCOGS` |
| `error.music.edition_locked` | edition switch | Inline error, as today |
| `error.music.catalog_source_unavailable` (`source`) | edition list or switch on an Apple album | Inline error naming the source; the list shows empty with the error |

Every read of `MusicEdition.mbid` must handle `null`. `grep -rn "\.mbid" src/components/music`
after the change must show no unguarded edition read.

The delta is read-only. If it is wrong, stop and report.

## Tests

`web` has no test runner (`services/web/package.json` defines no `test` script), so nothing here
gets a spec. The one unit that could fail silently is `setMusicAlbumEditionAction` sending the
wrong argument. It compiles either way, and only `api` notices, answering
`invalid_catalog_reference` at runtime. That case is covered by `api`'s resolver check (its own
spec) and by the manual pass switching editions on both a MusicBrainz and an Apple album.

## Done when

```bash
bin/cli web npx --no tsc --noEmit   # 0 errors
bin/comments web                    # PASS
```

Plus the manual pass in `../plan.md`, steps 3 and 5: the edition modal on an Apple album, and a
`SPOTIFY` badge linking to `open.spotify.com`.
