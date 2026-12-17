---
title: Music album covers at a uniform large size, and a hand-uploaded cover — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-17
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music album covers at a uniform large size, and a hand-uploaded cover (`plan.md`)

## Approach

Everything that decides *which picture* lives in `api`'s `MusicCoverService.stage()`
(`services/api/src/music-acquisition/music-cover.service.ts`), already the one place filing
(`MusicFilingService.details`), the owner's retag (`MusicRetagService.stageAlbumCover`) and the
rework's worker callback (`stageMusicRetagCover`) get a cover from. This feature rewrites that one
method's candidate list and its pick rule, and adds two inputs to it: the album's uploaded cover
and its Apple artwork. No second staging path is introduced, and the worker's crop, quality and
never-enlarge code (`services/worker/src/music/cover.ts`, `music_cover.py`) is not touched.

**The worker is deliberately out of `services:`.** `153`'s rework order (REQ-7) is decided in the
worker's `chooseCover` (`services/worker/src/jobs/music-retag.job.ts`): the embedded picture when
it is large enough, else `stageMusicRetagCover`, else the embedded one. Spec REQ-7 puts the
uploaded cover first. That holds without a worker change, because an upload on an album with
filed tracks always marks it owed a full retag (REQ-11), and a full retag embeds what `stage()`
returns, where the upload is first. After that retag the embedded picture *is* the upload: a
rework finds it large enough (upload ≥ N) and keeps it, or finds it small and asks `stage()`, which
again returns the upload. The one window where REQ-7 does not hold is a rework that runs on an
album whose owed retag has not run yet (the album was busy); the owed retag then corrects it.
That window is accepted rather than paying for a third service.

**Image handling in `api` needs a decoder.** Three requirements read pixels in `api`: REQ-5
(measure each fetched candidate's side), REQ-8 (decide the upload is a real JPEG/PNG/WebP, square
within 5 px, at least 150 px, and crop 1–5 px), and the `musicAlbumUploadedCover(size)` query
(serve a JPEG of at most `size`). `api` has no image library today. The plan adds `sharp` to
`api`: prebuilt for `linux/amd64` and `linux/arm64` on musl (the `node:*-alpine` base), already in
`web`'s lockfile through Next, and one dependency serving all three uses. Hand-written header
parsers were the alternative; they cover measuring but not the crop or the thumbnail, so they
would have been a second mechanism beside a library anyway. `bin/audit api` must stay green.

**Apple lookup** is a new small service in `api`'s music catalog layer that resolves REQ-2 once per
album and stores `appleCoverUrl`/`appleCoverCheckedAt`. It reuses the existing iTunes client
(`clients/itunes/client.ts`: `album`, `albumsByUpc`, `searchAlbums`, its request gate),
`CatalogSourcesService.enabledSources()` for the Apple switch, `normalizeArtistName`/
`normalizeAlbumTitle`/`normalizeBarcode` from `music/catalog/album-match.ts`, and `142`'s storefront
choice (`storefrontOf` in `music/music-registration.service.ts`, to be exported rather than copied).

**The uploaded cover is shown by `web`, not hotlinked.** `MusicAlbum.coverUrl` becomes a
same-origin path for an album with an upload; `web` adds a route handler at that path that asks
`api` for the bytes with the caller's session. `MusicCover` must render such a path `unoptimized`,
because Next's image optimizer fetches the source server-side without the user's cookies and would
get a 404.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | `[orch]` constitution | NFR-1: Article XII's fourth exception must name `setMusicAlbumCover` before any code that marks an album owed a retag from it lands. It goes in after `173`'s 1.23.0 entry. |
| 1 | `api` | Owns the migration, `sharp`, `stage()`'s new order, the Apple lookup, the mutation and the query. `web` cannot call any of it before. |
| 2 | `web` | Consumes `coverUploaded`, `coverUrl`'s new form, `musicAlbumUploadedCover` and `setMusicAlbumCover`. |
| 3 | `[orch]` docs | Root `CLAUDE.md` pipeline table (Register title, Transcode, Browse library rows), `services/api/CLAUDE.md` and `services/web/CLAUDE.md` sections, `docs/spec/graphql-contract.md`. |

Within `api`, the cover pick (REQ-1/REQ-5/REQ-6), the Apple lookup (REQ-2–REQ-4) and the upload
(REQ-8–REQ-11) are separable tasks once the migration is in. `web` can start as soon as step 1's
schema is generated (the contract is frozen here), in parallel with `api`'s remaining tasks, and is
verified only against the finished `api`.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`. Things an
implementer will want to change and must not:

- **`coverUrl` carries a `web` path for an uploaded cover.** From inside `api` it looks like a layer
  leak; adding a second field and teaching every album list in `web` to prefer it was the
  alternative, and it touches every card, row and carousel. The path is exactly
  `/music/albums/<id>/cover?v=<uploadedAt epoch ms>`; the `v` is what busts the browser cache on a
  re-upload, so it must change on every upload.
- **`musicAlbumUploadedCover` returns base64, not a URL.** `api` exposes no REST route for images
  (Article II); the base64 crosses one server-side hop to `web`'s route handler, never the browser.
- **`setMusicAlbumCover(albumId, cover: null)` is the reset.** No separate reset mutation.
- **The error keys and their params** (`cover_not_square { width, height }`, `cover_too_small
  { side }`) are read by `web` to fill the message; renaming a param breaks the Spanish copy silently.
- **`MusicAlbumSearchResult.coverUrl` and `MusicPlaylist.coverUrl` are unchanged.** Only
  `MusicAlbum.coverUrl` resolves to an upload.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief both
services. Never patch it from inside one slice (Article VIII).

## Migrations

1. `music_album_cover` — adds `music_albums.appleCoverUrl` (VARCHAR(1000) NULL) and
   `music_albums.appleCoverCheckedAt` (DATETIME(3) NULL), and creates `music_album_cover_uploads`
   (`albumId` INT UNIQUE with an `ON DELETE CASCADE` foreign key to `music_albums`, `bytes`
   MEDIUMBLOB, `width` INT, `height` INT, `uploadedById` VARCHAR(191), `uploadedAt` DATETIME(3)).
2. Backfill: none (NFR-6). Existing albums read as "never looked up" and are looked up the first time
   a cover is staged for them; the administrator's rework does that for the whole library.

Reversibility: dropping the two columns and the table loses only remembered lookups (re-done on
demand) and uploaded covers (gone; files already retagged keep the picture). Nothing else reads them.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Strict search matches another album (a namesake, a live version with the same track count) | Another album's cover embedded in the library; no error anywhere | REQ-3's rule implemented as a pure function with a fault-injected test (`api` plan); ambiguous → none; barcode and held Apple ids come before any search |
| "First large enough, else largest" regresses to "first" | Albums keep the 640 px Spotify cover silently, today's bug | Test on the pick rule with a small first candidate and a larger later one; AC-2 in the manual pass |
| A staged cover from before an upload (or a reset) is reused | The old picture is embedded after the user changed it; no error | `stage()` checks the upload before any staged file; upload and reset both `drop()` the album's staged covers; staged upload names carry `uploadedAt` |
| Apple lookup runs per track | Hundreds of iTunes requests per album, the request gate slows filing to a crawl | Result (including "none") stored on the album before `stage()` continues; AC-3 counts requests in the log |
| `next/image` optimizes the relative cover path | Optimizer fetches without cookies, gets 404, the uploaded cover never shows; looks like a broken image only | `MusicCover` renders a relative `src` unoptimized; manual pass opens an album and the artist page with an upload |
| `sharp` missing for arm64/musl in the published image | `api` crashes at boot on Raspberry Pi / ARM VPS only | `bin/build prod api` on the host, and the release workflow's native arm64 job builds it; `sharp` loaded at module scope so a missing binary fails the boot loudly, not on first upload |
| A 15 MiB base64 payload | Over `web`'s 24 MB or `api`'s 32 MB limit, or out of memory | 15 MiB × 4/3 ≈ 20 MiB fits both; `web` pre-checks the size before sending; `api` checks decoded length before decoding pixels |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/npm api run lint
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/audit api
bin/comments
bin/build prod api
```

Manual pass (AC numbers from `spec.md`), with `music_cover_size` at 1024:

1. AC-1/AC-2: acquire a Spotify album Apple holds; the filed track's picture is 1024 ×1024
   (`ffprobe -v error -select_streams v -show_entries stream=width,height <file>`), and
   `bin/mysql -e 'select id, appleCoverUrl, appleCoverCheckedAt from music_albums where id=…'` shows
   the URL. Repeat with an album Apple holds at 600 px and Cover Art Archive larger.
2. AC-3/AC-4/AC-5: count `itunes` lines in `docker compose logs api` while one album files; an
   ambiguous album leaves `appleCoverUrl` null with `appleCoverCheckedAt` set; with Apple Music off,
   no `itunes.apple.com`/`mzstatic.com` line.
3. AC-6–AC-9: on an album page, upload a 1200 px PNG, a 500 × 499 JPEG, a 600 × 400 picture, a
   120 px one and a renamed `.txt`; check the inline messages, the shown cover for a second owner,
   the owed retag running, and the embedded picture. Send the mutation as a non-owner through
   GraphQL.
4. AC-10/AC-11: "Volver a buscar en MusicBrainz", an edition switch and "Actualizar discografía"
   keep the upload; "Restaurar portada automática" returns the catalog cover and retags.
5. AC-12: Settings → Música → "Rehacer portadas de la biblioteca"; re-run the scan that produced
   `covers.tsv` and compare the size histogram.
