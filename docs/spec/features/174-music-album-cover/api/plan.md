---
title: Music album covers at a uniform large size, and a hand-uploaded cover — api slice
service: api
last_updated: 2026-12-17
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music album covers at a uniform large size, and a hand-uploaded cover — `api` (`api/plan.md`)

## Scope

`api` decides every album's cover: the order of sources and the pick rule in
`MusicCoverService.stage()` (REQ-1, REQ-5, REQ-6), the once-per-album Apple lookup (REQ-2–REQ-4),
the uploaded cover's validation, storage and reset (REQ-8–REQ-10), the owed retag it causes
(REQ-11), and the GraphQL surface `web` reads (`coverUploaded`, `coverUrl`'s new form,
`musicAlbumUploadedCover`, `setMusicAlbumCover`). It owns the migration and the new `sharp`
dependency.

It does **not** touch the worker: `stage()` already feeds filing, the owner's retag and the
rework's `stageMusicRetagCover`, and the worker's crop, quality and order stay as they are (see
`../plan.md` § Approach for why REQ-7 holds without a worker change). It does not render anything:
the album page, the upload dialog and the cover route are `web`'s.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/package.json`, `package-lock.json` | Modified | add `sharp` (dependency, not dev) |
| `services/api/prisma/schema.prisma` + `prisma/migrations/<ts>_music_album_cover/` | Modified / New | `MusicAlbum.appleCoverUrl`, `appleCoverCheckedAt`, relation `coverUpload`; model `MusicAlbumCoverUpload` (`@@map("music_album_cover_uploads")`, `bytes Bytes @db.MediumBlob`) |
| `services/api/src/music-acquisition/music-cover.service.ts` | Modified | new candidate order and pick rule; staged files named by measured side; upload first |
| `services/api/src/music-acquisition/cover-pick.ts` | New | pure pick rule (first ≥ N, else largest) and staged-name parsing, testable without HTTP |
| `services/api/src/music/catalog/apple-cover.service.ts` | New | REQ-2–REQ-4 lookup, writes the two columns |
| `services/api/src/music/catalog/apple-cover-match.ts` | New | pure REQ-3 rule over search results |
| `services/api/src/clients/itunes/mappers.ts` | Modified | export a helper that rewrites any `/<w>x<h>bb.<ext>` artwork URL to a given side |
| `services/api/src/music/music-registration.service.ts` | Modified | export `storefrontOf` (no behaviour change) |
| `services/api/src/music/cover-image.ts` | New | `sharp`-backed: decode + measure, validate an upload (REQ-8), crop 1–5 px, render a JPEG thumbnail |
| `services/api/src/music/music-album-cover.service.ts` + `.resolver.ts` | New | `setMusicAlbumCover`, `musicAlbumUploadedCover` |
| `services/api/src/music/dto/music-album-cover.input.ts` | New | `MusicAlbumCoverInput` |
| `services/api/src/music/entities/music-album.entity.ts`, `src/music/rows.ts` | Modified | `coverUploaded`, `coverUrl` resolution from the upload's `uploadedAt` |
| `services/api/src/i18n/error-keys.ts`, `messages.en.ts` | Modified | four `error.music.cover_*` keys |
| `services/api/src/music/music.module.ts` / `music-acquisition.module.ts` | Modified | providers; watch for the existing module cycle (`154` used `onModuleInit` registration to avoid one) |

## Existing code to reuse

- `music-acquisition/music-cover.service.ts` — `fetchImage` (timeout, `content-type`, 5 MiB cap),
  `drop`, the staging directory under the downloads root via `MediaRootsService.resolveFromRoot`, and
  `neededTier`/`caaImage` for choosing which Cover Art Archive URL to ask. Extend this class; do not
  add a second stager.
- `clients/itunes/client.ts` — `album(id, priority, storefront)`, `albumsByUpc`, `searchAlbums`;
  its request gate and `'background'` priority. Filing-time lookups pass `'background'`.
- `music/catalog/catalog-sources.service.ts` — `enabledSources()` for the Apple Music switch (NFR-2);
  `appleAlbumsByBarcode`.
- `music/catalog/album-match.ts` — `normalizeArtistName`, `normalizeAlbumTitle`, `normalizeBarcode`.
  REQ-3 uses these, never a new normalizer.
- `music/music-registration.service.ts` — `storefrontOf` and `DEFAULT_STOREFRONT`: `142`'s
  `US` + artist country.
- `music-acquisition/owed-retag.ts` — `oweRetag(tx, [albumId])`: already restricted to albums with a
  filed track and an owner. REQ-11 says "in the name of the owner who uploaded or reset": `oweRetag`
  stamps the earliest owner. Extend `oweRetag` with an optional `requestedById` rather than writing a
  second helper, and keep its filed-track and non-adopted guard (it must ignore `fileAdopted` tracks,
  which `169`/`173` filter in their callers; move that filter inside if it is not already).
- `music/ownership.ts` — `ownedAlbumWhere`; `music/music-album-genres.service.ts` is the closest
  model for an owner-only per-album setter (`assertMusicEnabled`, `i18nError.notFound(MUSIC_NOT_AVAILABLE)`).
- `music/rows.ts` — `toMusicAlbum` and its shared include (as `ALBUM_GENRE_INCLUDE`): add the
  upload's `uploadedAt` there once, so all 16 `toMusicAlbum` callers get it without per-caller edits.
- `media-roots/media-roots.service.ts` — the only way to build the staged upload's path.

## Steps

1. Add `sharp`; load it at module scope in `cover-image.ts` so a missing native binary fails the
   boot. Run `bin/audit api`.
2. Migration and schema (above). `bin/npm api run prisma:migrate`, `prisma:generate`.
3. `cover-image.ts`: `measure(bytes) → { format, width, height } | null` (null when not JPEG/PNG/WebP
   by content); `validateUpload(bytes)` applying REQ-8 in this order — size ≤ 15 MiB (before
   decoding), decodes, `|w − h| ≤ 5`, `min(w, h) ≥ 150` — returning the stored bytes (cropped centred
   to the shorter side when `w ≠ h`, re-encoded in the same format at high quality; untouched when
   already square) or the keyed error; `thumbnail(bytes, size) → JPEG` with side `min(size, side)`.
4. `cover-pick.ts` + `stage()` rewrite:
   - Candidate order (REQ-1): uploaded cover (written from the DB to
     `.perceptor/music-cover/<albumId>-upload-<uploadedAt ms>.<ext>` and returned without measuring
     against N); Apple (`AppleCoverService.resolve(album)`, URL rewritten to side N); Cover Art
     Archive release then release group, from `neededTier(N)` downward as today; the album's own
     `coverOriginalUrl` only for `SPOTIFY`/`DISCOGS` (an `ITUNES` album's own URL *is* the Apple
     candidate). This removes `142` REQ-10's `ownFirst` branch.
   - Each fetched candidate is measured; the first with shorter side ≥ N is staged and returned;
     otherwise the largest fetched is staged and returned (REQ-5). Name staged files by measured side
     (`<albumId>-<side>.jpg`); reuse the smallest staged side ≥ N, and keep `138`'s `missedTiers`
     idea as "largest side reachable for this album", so later tracks of an album that never reaches
     N reuse its largest staged file without fetching again.
   - `drop(albumId)` deletes every `<albumId>-*` staged file (side-named, upload, and the legacy tier
     and bare names).
5. `apple-cover-match.ts` (pure): given the album (`catalogTitle`, artist name, track count) and
   search results, return the one collection whose normalized artist, normalized title and track
   count all equal; several passing with different artwork URLs → none.
6. `apple-cover.service.ts`: `resolve(album)` → stored URL when `appleCoverUrl` is set; null without
   a lookup when Apple Music is disabled, or when `appleCoverCheckedAt` is set with a null URL and is
   younger than 30 days; else look up in REQ-2's order (own `coverOriginalUrl` for `ITUNES`; an
   `ITUNES` `MusicAlbumEdition`/`MusicAlbumAlias` id through `album()`; `albumsByUpc(barcode)` with
   exactly one result; the strict search), per storefront, and write both columns before returning.
   A transport failure writes nothing (looked up again next time), unlike "none found".
7. `music-album-cover.service.ts` + resolver: `setMusicAlbumCover(albumId, cover)` — music enabled,
   owned (else `MUSIC_NOT_AVAILABLE`), validate, upsert or delete `MusicAlbumCoverUpload` and
   `oweRetag` in one transaction, then `MusicCoverService.drop(albumId)` outside it; returns
   `toMusicAlbum`. `musicAlbumUploadedCover(albumId, size)` — same guards, clamp `size` to
   100–3000, base64 of `thumbnail`, null without an upload.
8. `rows.ts`/entity: `coverUploaded`; `coverUrl` = `/music/albums/<id>/cover?v=<uploadedAt ms>`
   while an upload exists, else today's value.
9. Error keys and English messages; GraphQL schema regenerates (`schema.gql`).
10. Check REQ-9 by reading, not by adding guards: enrichment, `145`, `148`/`151` (`writeEdition`) and
    `150`'s fold must not delete `music_album_cover_uploads` rows. `150`'s fold moves rows between
    albums: decide there whether a merged-away album's upload moves to the survivor (it should when
    the survivor has none) and report it if the fold code makes that non-trivial.

## Contract obligations

Exactly the delta in `../spec.md`: `MusicAlbum.coverUploaded: Boolean!`, `MusicAlbum.coverUrl`'s
upload form, `Query.musicAlbumUploadedCover(albumId: Int!, size: Int!): String`,
`input MusicAlbumCoverInput { contentBase64: String! }`,
`Mutation.setMusicAlbumCover(albumId: Int!, cover: MusicAlbumCoverInput): MusicAlbum!`, and the
error table: `type_disabled` and `not_available` (existing), new `cover_not_image`,
`cover_too_large`, `cover_not_square { width, height }`, `cover_too_small { side }`, all
`BadRequestException` through `i18nError`. Nothing in `MusicFileDetails`/`MusicRetagItemDetails`
changes shape.

## Tests

- `src/music-acquisition/cover-pick.spec.ts` — defends against REQ-5 regressing to "first fetched
  wins", which silently reproduces today's 640 px covers: a small first candidate and a larger
  later one must pick the larger; a candidate ≥ N must stop the fetching; staged-name reuse must
  prefer the smallest side ≥ N.
- `src/music/catalog/apple-cover-match.spec.ts` — defends against embedding another album's cover
  with no error: a same-title different-artist result, a different track count, and two passing
  collections with different artwork must all give no match; a single passing one must match.
  Fault-inject each comparison.
- `src/music/cover-image.spec.ts` — defends against a non-square or tiny picture being stored (a
  stretched or blurry cover in every file of the album, silently): 500 × 499 → 499 × 499, 600 × 400
  refused with its params, 149 px refused, a text file refused, a PNG kept PNG. Uses real `sharp`
  on generated images, no mocks.
- `src/music-acquisition/owed-retag.spec.ts` (extend if present) — `requestedById` is the one
  stored, and an album with only adopted tracks is not marked.
- Not owed: the resolver wiring and `rows.ts`'s path string (a wrong path is a visible broken image,
  caught by the manual pass); `AppleCoverService`'s orchestration beyond the pure match (its failure,
  no Apple cover, falls back to today's behaviour and is visible in AC-1).

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/audit api
bin/comments api
bin/build prod api
```

All exit 0, and `grep -n "setMusicAlbumCover\|musicAlbumUploadedCover\|coverUploaded" services/api/src/schema.gql`
shows the three names.
