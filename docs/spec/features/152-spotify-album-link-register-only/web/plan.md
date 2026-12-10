---
title: Spotify Album Link Registers Without Acquiring — web slice
service: web
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Spotify Album Link Registers Without Acquiring — `web` (`web/plan.md`)

## Scope

`web` stops showing the YouTube terms notice before an album link is imported (REQ-5). After this
change an album link downloads nothing, so there is nothing to consent to. The notice still appears
before a playlist or track link, and on the album page's own download button. `web` also adds one
optional sentence to the import bar's hint. `web` does **not** change what happens after a
successful import (the album page still opens), the error handling (`LINK_ERROR_KEYS` stays as it
is) or any album-page control.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/lib/spotify-link.ts` | New | `isSpotifyAlbumLink(value: string): boolean`, pure, no imports from React |
| `services/web/src/components/music/PlaylistImportBar.tsx` | Modified | `handleSubmit` skips the notice when `isSpotifyAlbumLink(url.trim())`. The locator gains `Spec 152, REQ-5 AC-3` |
| `services/web/messages/es.json`, `services/web/messages/en.json` | Modified | `music.playlists.import.hint` gains one sentence: an album is added to the library without downloading, and you download it from its page. Same key in both files |

## Existing code to reuse

- `services/web/src/lib/youtube-notice.ts`: `hasAcceptedYoutubeNotice()` stays the only cookie
  check. The new condition sits beside it in `handleSubmit`. Do not fork it.
- `services/web/src/components/music/AcquireAlbumButton.tsx` already shows `YoutubeNoticeModal`
  before an album download. That is where the consent moves to. No change there.
- `importSpotifyLinkAction` (`src/actions/music-playlists.ts`) already maps `ALBUM` to
  `/music/albums/<id>`. No change.

## Steps

1. Create `src/lib/spotify-link.ts` with `isSpotifyAlbumLink`. It mirrors `api`'s grammar in
   `services/api/src/clients/spotify-embed/playlist-reference.ts` (`parseSpotifyReference`)
   restricted to `album`. Copy the two rules; do not import across services:
   - the URI `^spotify:album:[0-9A-Za-z]{22}$`;
   - an `https:` URL whose host is `open.spotify.com` (case-insensitive), with no user, password or
     port, and whose pathname matches
     `^\/(?:intl-[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*\/)?album\/[0-9A-Za-z]{22}\/?$`.

   The input is trimmed first. For anything else, including a malformed URL, it returns `false`.
   Parse with `new URL` inside a `try`, and never with a loose `includes("album")`. Falling back to
   `false` keeps the notice, which is the safe side. If the two grammars ever drift, the worst case
   is one unnecessary notice or one skipped notice. It can never cause a wrong import.
2. In `PlaylistImportBar.tsx`'s `handleSubmit`, change the condition to
   `if (isSpotifyAlbumLink(value) || hasAcceptedYoutubeNotice())` and call `runImport()`. The modal
   path is otherwise unchanged.
3. Add the hint sentence in `es.json` (Rioplatense register, matching the existing hint) and in
   `en.json`. Run the catalog drift check (`scripts/check-messages.mjs`).

## Contract obligations

Consumes `importSpotifyLink(url: String!): SpotifyLinkImport!` unchanged. For an `ALBUM` result,
`album.id` is read to build the href, as today. Every key in `LINK_ERROR_KEYS` stays handled,
including those only a track link can now raise. This slice removes no error handling (see
`../plan.md` § Contract Freeze).

## Tests

`web` has no test runner, and this slice adds none (`services/web/CLAUDE.md` § Tests). The one
silent risk is `isSpotifyAlbumLink` matching a track or playlist link, which would skip the terms
notice before a real YouTube download. A review covers it: the function accepts only the two shapes
listed in step 1. The manual pass also covers it (`../plan.md` § Verification, steps 1 and 4), by
pasting a track link with the cookie cleared.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

All green, then the manual pass in `../plan.md` § Verification.
