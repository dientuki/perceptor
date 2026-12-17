---
title: Music album covers at a uniform large size, and a hand-uploaded cover — web slice
service: web
last_updated: 2026-12-17
status: Implemented         # Draft | Approved | Implemented
---

# PLAN: Music album covers at a uniform large size, and a hand-uploaded cover — `web` (`web/plan.md`)

## Scope

`web` lets an album's owner upload a cover and reset it (REQ-8, REQ-10), shows whether the cover
is uploaded (REQ-12), and serves the uploaded picture at the path `api` puts in
`MusicAlbum.coverUrl`, so every place that already renders an album's `coverUrl` shows it with no
per-list change.

It does **not** validate authoritatively (a pre-check only; `api` decides), resize or crop anything,
start retags (the upload marks the album owed a retag in `api`; `AlbumRetagStatus` already shows a
running retag), or choose catalog covers (REQ-1–REQ-7 are entirely `api`'s).

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/app/(dashboard)/music/albums/[id]/cover/route.ts` | New | `GET` → `musicAlbumUploadedCover(id, 500)`; JPEG bytes, or 404 |
| `services/web/src/actions/music-album-cover.ts` | New | `setMusicAlbumCover` server action (upload and reset) |
| `services/web/src/components/music/AlbumCoverButton.tsx` (+ modal) | New | owner control: pick a file, pre-check, upload, reset |
| `services/web/src/components/music/MusicCover.tsx` | Modified | a relative `src` (starting with `/`) renders `unoptimized` |
| `services/web/src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | the control under the cover, for owners (`inLibrary`) |
| album query/action that loads the album page, `src/types/music.ts` | Modified | `coverUploaded` field |
| `services/web/messages/en.json`, `es.json` | Modified | control copy, four `errors.music.cover_*` with `{width}`, `{height}`, `{side}` |

## Existing code to reuse

- `src/components/media/UploadSubtitlesModal.tsx` (`124`) — reading a picked file with
  `arrayBuffer()` and sending it base64 through a server action; the size pre-check before sending.
  Copy that path, do not invent another encoding.
- `src/actions/media-server.ts` — the server-action shape; errors read with their `i18n` key, as the
  album page's other music actions do (`144`'s `RetagAlbumButton` actions show keyed errors inline).
- `src/components/music/RetagAlbumButton.tsx` and `CompilationToggle.tsx` — owner-column controls on
  the same page: modal, pending state, `router.refresh()` on success, disabled while a retag is
  queued or running (`album.lastRetag?.status`).
- `src/app/ca.crt/route.ts` — a route handler returning bytes with a content type and a 404 on
  failure; `fetchGraphQL` already forwards the session cookie inside a route handler.
- `src/lib/music-cover.ts` — `musicCoverUrl` already passes a non-Cover-Art-Archive URL through
  untouched; no change needed there beyond confirming it.
- `src/hooks/useModal.ts`, `src/components/ui/modal`, `Button`.

## Steps

1. Types and the album page query: read `coverUploaded`.
2. `route.ts`: parse `id` as a positive integer (else 404), call `musicAlbumUploadedCover(id, 500)`,
   decode base64, answer `image/jpeg` with `Cache-Control: private, max-age=31536000, immutable`
   (the `v` query parameter changes on every upload); `null` or any error → 404. Nothing from the
   request but `id` reaches `api`.
3. `MusicCover.tsx`: treat a `src` starting with `/` as unoptimized (the optimizer would fetch it
   without the user's cookies). Every card, row, carousel and the album page then work unchanged.
4. Action `setMusicAlbumCover(albumId, contentBase64 | null)` returning `{ success } | { error, key,
   params }`.
5. `AlbumCoverButton`: an "Cambiar portada" control for owners; file input `accept="image/jpeg,
   image/png,image/webp"`; pre-check in the browser (≤ 15 MiB; dimensions through an `Image` /
   `createImageBitmap`: `|w − h| ≤ 5`, shorter side ≥ 150) showing the same messages as the API
   keys; send; on success `router.refresh()`; on a keyed error show it inline and keep the dialog
   open. While `coverUploaded`, a "Restaurar portada automática" action with a confirmation. Disabled
   while a retag is queued or running, like `CompilationToggle`.
6. Messages in `en.json` and `es.json` (Rioplatense register), including a line telling the owner
   the files already in the library will be updated by themselves.

## Contract obligations

Consumes, from `../spec.md` § GraphQL Contract Delta:

- `MusicAlbum.coverUploaded: Boolean!` and `MusicAlbum.coverUrl`, which may be
  `/music/albums/<id>/cover?v=<ms>`.
- `musicAlbumUploadedCover(albumId: Int!, size: Int!): String` — base64 JPEG or `null`.
- `setMusicAlbumCover(albumId: Int!, cover: MusicAlbumCoverInput): MusicAlbum!` with
  `MusicAlbumCoverInput { contentBase64: String! }`; `cover: null` resets.

Errors and what `web` does with each:

| Key | Where | `web` does |
| :-- | :-- | :-- |
| `error.media.type_disabled` | any | the album page's existing handling (page 404 / message) |
| `error.music.not_available` | any | inline message; the route answers 404 |
| `error.music.cover_not_image` | upload | inline in the dialog, dialog stays open |
| `error.music.cover_too_large` | upload | inline (also pre-checked) |
| `error.music.cover_not_square` `{ width, height }` | upload | inline with the sizes (also pre-checked) |
| `error.music.cover_too_small` `{ side }` | upload | inline with the side (also pre-checked) |

## Tests

None, by `services/web/CLAUDE.md` § "Tests: there are none": this service has no runner and adding
one is its own spec. The silent failure here — the optimizer fetching the cover route without
cookies and showing a broken image — is covered by the manual pass in `../plan.md` (open the album
page and the artist page of an album with an upload, as a second owner too).

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
```

All exit 0, and on the dev stack an uploaded cover shows on the album page, the artist page's album
card and "Mi música".
