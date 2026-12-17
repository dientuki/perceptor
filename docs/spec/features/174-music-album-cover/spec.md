---
title: Music album covers at a uniform large size, and a hand-uploaded cover
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-17
last_updated: 2026-12-17
status: Implemented         # Draft | Approved | Implemented | Superseded
services: [api, web]
---

# SPEC: Music album covers at a uniform large size, and a hand-uploaded cover (`spec.md`)

## Context & Goal

A scan of the music library on 2026-12-17 (5416 `.opus` tracks, every embedded picture square)
found covers of many sizes: 640 px on 180 albums, 1024 px on 141, 600 px on 18, a long tail of odd
sides (634, 595, 968, 497…) on about 40 more, and 3 albums with no cover at all. The size is
uniform inside each album and differs between albums, because the side comes from wherever the
picture was taken, never from the installation's `music_cover_size` alone. `138` crops to a square
of `min(music_cover_size, shorter side)` and never enlarges, which is right; what is wrong is the
source. `MusicCoverService.stage()` (`services/api/src/music-acquisition/music-cover.service.ts`)
puts an Apple or Spotify album's own `coverOriginalUrl` first and every other album's Cover Art
Archive images first (`142` REQ-10, `140` REQ-17). Apple's artwork serves any requested side up to
the master (measured on 2026-12-17: Discovery answers 1024, 3000 and 4000 px; Signos, whose master
is 600 px, answers 600 px to every request, so Apple never enlarges and the side it returns can be
trusted). A Spotify album's own cover never exceeds 640 px, and Cover Art Archive images are user
scans of arbitrary size, yet Apple is never asked for an album that was not registered from Apple.

This feature changes the picture source of the Transcode stage's music filing (`128`), of `144`'s
album retag and of `153`'s library cover rework, in `api` only: every album first tries Apple's
artwork, found for a non-Apple album by its barcode, an Apple edition or alias it already holds, or
a strict iTunes search, remembered on the album so it is looked up once; Cover Art Archive comes
next, the album's own Spotify or Discogs picture last; and the first picture that reaches
`music_cover_size` wins, or else the largest one fetched rather than the first. The worker's crop
and its never-enlarge rule are untouched.

It also lets an album's owner upload a picture as the album's cover from the album page. The
picture must be square, within 5 px (a 500 × 499 scan becomes 499 × 499), with a side of at least
150 px. It wins over every catalog, applies to every owner, survives enrichment, re-reads and
edition switches, can be reset to the automatic cover, and is written into the album's filed
tracks by itself through `144`'s retag, which needs a new case in constitution Article XII's fourth
exception. The existing library is brought to the new covers by `153`'s "Rehacer portadas de la
biblioteca", whose picture order gains the uploaded cover first.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Picture order)**: When `api` stages a cover for an album (filing `128`, retag `144`,
      rework `153` REQ-7's middle step), it must try, in this order: the album's uploaded cover
      (REQ-8); Apple's artwork for the album (REQ-2) at side `music_cover_size`; the Cover Art
      Archive images `138` REQ-4 already tries, release first, then release group; the album's own
      `coverOriginalUrl` when its source is `SPOTIFY` or `DISCOGS`. An `ITUNES` album's own
      `coverOriginalUrl` is its Apple artwork and counts as REQ-2's, not as a last resort. This
      replaces `142` REQ-10's "own cover first" for Spotify albums.
- [ ] **REQ-2 (Apple artwork for every album)**: An album's Apple artwork is, in order: its own
      `coverOriginalUrl` when `source` is `ITUNES`; else the artwork of an Apple collection the
      album already names (an `ITUNES` `MusicAlbumEdition` or `MusicAlbumAlias`); else that of the
      one Apple collection found by the album's barcode (iTunes UPC lookup); else that of the one
      collection a strict iTunes album search finds (REQ-3). The storefronts tried are `142`'s
      (`US` plus the MusicBrainz artist's country). With none, the album has no Apple artwork and
      REQ-1 continues with Cover Art Archive.
- [ ] **REQ-3 (Strict search)**: A search result is the album's Apple collection only when its
      artist name, its collection title and its track count all equal the album's (artist and
      `catalogTitle`, never `144`'s hand title, under the normalization the music matchers already
      share). Several passing collections whose artwork is not the same image are ambiguous and
      give no match; a guess is never made.
- [ ] **REQ-4 (Looked up once)**: The Apple artwork found for an album, or the fact that none was
      found, must be stored on the album, so that the barcode lookup and the search run at most
      once per album, not once per track, retag or rework. A "none found" is looked up again only
      when it is older than 30 days and a cover is being staged for the album. A found artwork is
      never looked up again on its own.
- [ ] **REQ-5 (First large enough wins, else the largest)**: Each candidate of REQ-1 is fetched in
      order, and the first whose shorter side is at least `music_cover_size` is the cover. When none
      reaches it, the cover is the largest one fetched (by shorter side), not the first. A
      candidate that fails (HTTP error, not an image, timeout, over the size cap) is skipped as
      today. `138` REQ-5's reuse of a staged cover and its 0.1.1/0.1.2 fallbacks keep working on the
      result.
- [ ] **REQ-6 (Never enlarge stays)**: The embedded picture keeps `138`'s rule: a centred square
      crop, side `min(music_cover_size, shorter side)`. Nothing in this feature enlarges a picture.
- [ ] **REQ-7 (Rework order)**: `153` REQ-7's picture order becomes: the album's uploaded cover;
      the picture already embedded in the album's first reworkable file when its shorter side is at
      least `music_cover_size`; the cover REQ-1 stages; the embedded picture whatever its size.
- [ ] **REQ-8 (Upload a cover)**: An owner of an album must be able to upload a picture file as the
      album's cover from the album page. It is accepted only when it decodes as a JPEG, PNG or WebP
      image (judged by content, not by name), is at most 15 MiB, its width and height differ by at
      most 5 px, and its shorter side is at least 150 px. A picture whose sides differ by 1 to 5 px
      is cropped to a square of the shorter side, centred, before it is stored. Anything else is
      refused with its key and nothing changes.
- [ ] **REQ-9 (Uploaded cover is the album's)**: An uploaded cover belongs to the album, not to the
      uploader: every owner sees it on the album page and in every list that shows the album's
      cover, and every track of the album filed afterwards embeds it. No catalog enrichment,
      discography re-read (`145`), edition switch (`148`/`151`) or merge (`150`) replaces or clears
      it. Uploading again replaces it.
- [ ] **REQ-10 (Reset)**: An owner must be able to reset the album to the automatic cover, which
      deletes the uploaded picture and returns the album to REQ-1's order.
- [ ] **REQ-11 (Applied to the library by itself)**: Uploading or resetting a cover on an album
      that holds at least one track Perceptor filed (not adopted) must mark the album as owed a
      retag, served by `154`'s owed-retag sweep once the album has no other music work in flight,
      in the name of the owner who uploaded or reset, exactly as `173` marks an album. An album with
      no filed track is not marked.
- [ ] **REQ-12 (Visible state)**: The album page must say whether the cover is uploaded, with the
      reset action only then, and must show the uploaded picture in place of the catalog one
      everywhere `MusicAlbum.coverUrl` is shown.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Article XII amendment)**: Before any implementation, constitution Article XII's
      fourth exception must list `setMusicAlbumCover` (REQ-11) among the paths that mark an album
      owed a retag, refusing a caller who does not own the album and marking only an album holding
      a filed, non-adopted track. This is the MINOR after `173`'s 1.23.0.
- [ ] **NFR-2 (Conserve external calls)**: Per album, at most one barcode lookup and one search
      (REQ-4), plus one artwork fetch per staged cover, with `138`'s staged-cover reuse. Apple's
      artwork is requested at side `music_cover_size`, never larger, so no picture is downloaded
      bigger than what is embedded. iTunes requests go through the existing iTunes client, its
      request gate and its switch: with Apple Music disabled (`140`), REQ-2 is skipped entirely.
- [ ] **NFR-3 (Upload persistence)**: An uploaded cover survives restarts, `128`'s staged-cover
      cleanup (`MusicCoverService.drop`) and any music job; it is deleted only by
      REQ-10 or when the album row is deleted. It never lives under the destinations root.
- [ ] **NFR-4 (Upload is not a file path)**: The uploaded picture's bytes travel inside the
      GraphQL mutation (as `124`'s subtitles do); nothing the user sends is used as a path. The
      15 MiB cap fits under `web`'s 24 MB Server Action limit and `api`'s 32 MB `/graphql` limit
      once base64-encoded.
- [ ] **NFR-5 (Tests where failure is silent)**: REQ-3's ambiguity rule and REQ-5's
      largest-not-first rule each carry a test (Article IX): a wrong match embeds another album's
      cover with no error anywhere, and a first-not-largest pick reproduces today's 640 px covers
      silently.
- [ ] **NFR-6 (Existing albums)**: No migration backfills Apple artwork. Albums are looked up the
      first time a cover is staged for them after this ships, which `153`'s rework does for the
      whole library on an administrator's request.

## GraphQL Contract Delta

```graphql
type MusicAlbum {
  """
  The album's cover. Since 174, when the album has an uploaded cover (REQ-9), this is a
  same-origin relative path served by web (`/music/albums/<id>/cover?v=<uploadedAt epoch ms>`),
  not a catalog URL.
  """
  coverUrl: String

  """True while the album has an uploaded cover (REQ-12)."""
  coverUploaded: Boolean!
}

type Query {
  """
  REQ-12: the album's uploaded cover as a base64 JPEG whose side is at most `size`
  (100–3000, clamped), or null when the album has none. Same ownership rule as `musicAlbum`.
  """
  musicAlbumUploadedCover(albumId: Int!, size: Int!): String
}

input MusicAlbumCoverInput {
  """The picture's bytes, base64-encoded, as picked. At most 15 MiB decoded (REQ-8)."""
  contentBase64: String!
}

type Mutation {
  """
  REQ-8/REQ-10/REQ-11: sets the album's uploaded cover, or resets it to the automatic cover with
  `cover: null`. Marks the album owed a retag when it holds a filed, non-adopted track.
  """
  setMusicAlbumCover(albumId: Int!, cover: MusicAlbumCoverInput): MusicAlbum!
}
```

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Any of the three while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Album the caller does not own, or that does not exist | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `contentBase64` not valid base64, or not a JPEG/PNG/WebP image | `BadRequestException`, new `error.music.cover_not_image` | `El archivo no es una imagen JPEG, PNG o WebP.` |
| Decoded picture over 15 MiB | `BadRequestException`, new `error.music.cover_too_large` | `La imagen pesa más de 15 MB.` |
| Width and height differ by more than 5 px | `BadRequestException`, new `error.music.cover_not_square` `{ width, height }` | `La portada tiene que ser cuadrada (la imagen mide {width} × {height}).` |
| Shorter side under 150 px (after the crop) | `BadRequestException`, new `error.music.cover_too_small` `{ side }` | `La portada tiene que medir al menos 150 × 150 px (la imagen mide {side} px).` |

Consumers:

- `web`'s upload action shows each keyed error inline in the upload dialog and keeps the dialog
  open; `not_available` and `type_disabled` follow the album page's existing handling.
- `web` serves `/music/albums/<id>/cover` itself, through `musicAlbumUploadedCover` with the
  caller's session; a `null` answer or an error is a 404 from that route, and the page's existing
  cover placeholder covers it. `web`'s `musicCoverUrl` passes a relative path through untouched.
- `worker` and `music` read none of this; the staged cover path in `128`'s and `144`'s job details
  is unchanged in shape.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbum` | add `appleCoverUrl` String (VarChar 1000): REQ-4's found artwork, without a size | nullable | No (NFR-6) |
| `MusicAlbum` | add `appleCoverCheckedAt` DateTime: when REQ-2 last looked; non-null with a null URL means "none found" | nullable | No |
| `MusicAlbumCoverUpload` (new) | `albumId` Int `@unique` (cascade on album delete), `bytes` the stored square picture, `width` Int, `height` Int, `uploadedById` String, `uploadedAt` DateTime | — | No |

## Acceptance Criteria

- [ ] **AC-1**: With `music_cover_size` at 1024, a Spotify album whose Spotify cover is 640 px and
      that Apple holds (same barcode) is filed with a 1024 × 1024 embedded cover, and the album row
      stores the Apple artwork URL.
- [ ] **AC-2**: With `music_cover_size` at 1024, an album Apple holds only at 600 px and Cover Art
      Archive at 1200 px is filed at 1024 px (Cover Art Archive, first to reach the size); one that
      Apple holds at 600 px and Cover Art Archive at 500 px is filed at 600 px (the largest, not the
      first).
- [ ] **AC-3**: Filing every track of a 12-track MusicBrainz album with no Apple edition, alias or
      barcode makes exactly one iTunes album search, visible in `api`'s log, not twelve; a second
      album retag within 30 days makes none.
- [ ] **AC-4 (failure)**: An album whose iTunes search returns two collections with the same artist,
      title and track count and different artwork gets no Apple artwork (`appleCoverCheckedAt` set,
      `appleCoverUrl` null) and is filed with its Cover Art Archive cover.
- [ ] **AC-5**: With Apple Music disabled in Settings → Música, staging a cover makes no request to
      `itunes.apple.com` or `mzstatic.com`.
- [ ] **AC-6**: Uploading a 1200 × 1200 PNG on an album with filed tracks shows the picture on the
      album page for every owner, marks the album owed a retag, and once the sweep runs every filed
      track embeds it at `min(music_cover_size, 1200)`; an adopted track keeps its picture.
- [x] **AC-7**: Uploading a 500 × 499 JPEG is accepted and stored as 499 × 499.
- [x] **AC-8 (failure)**: Uploading a 600 × 400 picture is refused with `error.music.cover_not_square`,
      a 120 × 120 one with `error.music.cover_too_small`, a renamed `.txt` with
      `error.music.cover_not_image`; in each case the album's cover and owed-retag mark are unchanged.
- [x] **AC-9 (failure)**: `setMusicAlbumCover` sent through GraphQL by a user who does not own the
      album answers `error.music.not_available` and nothing changes.
- [ ] **AC-10**: After an upload, "Volver a buscar en MusicBrainz" (`148`), an edition switch and an
      "Actualizar discografía" leave the uploaded cover in place.
- [ ] **AC-11**: Resetting an uploaded cover shows the catalog cover again, marks the album owed a
      retag, and the next retag embeds REQ-1's cover.
- [ ] **AC-12**: Running "Rehacer portadas de la biblioteca" with `music_cover_size` at 1024 on a
      library like 2026-12-17's turns the albums whose embedded cover is 640 px and that Apple holds
      at 1024 px or more into 1024 px covers; albums already at 1024 px make no external request.

## Out of Scope

- **Deezer as a cover source.** Decided on 2026-12-17: Apple and Cover Art Archive first; Deezer
  (1000 px, no key) can be added later with the albums still small in hand.
- **Enlarging small pictures.** `138`'s never-enlarge rule stays; an album only available small
  stays small, unless an owner uploads a larger picture.
- **A cover in the search results of an unregistered album.** `MusicAlbumSearchResult.coverUrl`
  keeps its catalog thumbnail; an uploaded cover exists only for a registered album.
- **Artist pictures.** `130`'s logos and photos are a separate source and a separate question.
- **Re-identifying an album through Apple.** REQ-2's match decides only the picture; it never
  changes the album's source, tracks, title or editions (`142`'s and `150`'s matchers are untouched).
- **Per-owner covers.** One cover per album, like `144`'s hand title and genres.
