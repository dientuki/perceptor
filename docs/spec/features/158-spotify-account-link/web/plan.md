---
title: Spotify account link — web slice
service: web
last_updated: 2026-12-11
status: Approved
---

# PLAN: Spotify account link — `web` (`web/plan.md`)

## Scope

`web` renders the feature:

- the Spotify Client ID field with its setup instructions in Settings → Música;
- the **Spotify** entry on `/music`'s toolbar;
- the new `/music/spotify` page (link, paste-back, Comprobar, Desvincular);
- the expiry notice on `/music` and `/music/spotify`.

`web` never talks to Spotify, never sees a token, and never builds the authorize URL: `api`
returns it. The one exception is the redirect-URI string, a constant `web` shows for the
administrator to copy.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/media.ts` | Modified | `MediaCapabilities.spotifyLinkAvailable` |
| `src/actions/media.ts` (capabilities query) | Modified | Request `spotifyLinkAvailable` |
| `src/types/spotify-account.ts` | New | `SpotifyAccountLink`, `SpotifyAccountLinkState`, `SpotifyLinkStart`, `SPOTIFY_REDIRECT_URI` |
| `src/actions/spotify-account.ts` | New | `getSpotifyAccount`, `startSpotifyLink`, `completeSpotifyLink`, `checkSpotifyLink`, `unlinkSpotify` |
| `src/components/settings/MusicSpotifyPanel.tsx` | New | `spotify_client_id` input, numbered setup steps, redirect URI with `CopyTextButton` |
| `src/components/settings/SettingsForm.tsx` | Modified | Render `MusicSpotifyPanel` in the Música panel group |
| `src/app/(dashboard)/music/spotify/page.tsx` | New | Server page (REQ-7) |
| `src/components/music/spotify/SpotifyLinkFlow.tsx` | New | Client: Vincular button → opens `authorizeUrl` in a new tab → paste box → submit |
| `src/components/music/spotify/SpotifyAccountCard.tsx` | New | Client: name, state badge, dates, last error, Comprobar, Desvincular (with confirm) |
| `src/components/music/spotify/SpotifyExpiryNotice.tsx` | New | The REQ-6 notice, shared by `/music` and `/music/spotify` |
| `src/components/music/MusicLibraryToolbar.tsx` | Modified | Spotify link beside Playlists |
| `src/app/(dashboard)/music/page.tsx` | Modified | Fetch `spotifyAccount`, render the notice, pass the flags to the toolbar |
| `messages/es.json`, `messages/en.json` | Modified | `music.spotify.*`, `settings.music.spotify*`, the ten `error.music.spotify_*` keys |

## Existing code to reuse

- `src/components/music/devices/CopyTextButton.tsx` (`156`) for the redirect URI. Import it; do
  not copy it.
- `src/app/(dashboard)/music/devices/page.tsx`: the page shape to follow (capabilities gate,
  `PageBreadcrumb`, `generateMetadata` from `music.*` translations, cards).
- `src/components/settings/MusicArtworkPanel.tsx`: the panel shape (`Label`, `Input`, hint with
  `t.rich` link to Spotify's developer dashboard `https://developer.spotify.com/dashboard`). The
  field is a normal `name="spotify_client_id"` input submitted through the existing
  `SettingsForm` save path. No new settings action.
- The `/music/playlists` and `/music/devices` `Link` styling in `MusicLibraryToolbar.tsx`. The new
  link uses the same class string and a `lucide-react` icon.
- `src/lib/graphql-error.ts` (`translateGraphQLError`, `translateErrorKey`) for every thrown
  error and for `lastError.key`.
- `src/lib/format.ts` `formatDate`/`formatDateTime` with the caller's `dateMonthFirst` (`096`)
  for `linkedAt`, `expiresAt`, `lastCheckedAt`.
- `getMediaCapabilities()` and `getCurrentUser()` (`src/actions/auth.ts`) for the gates.
- `router.refresh()` after a mutation, as the devices page does. No polling.

## Steps

1. Types and the capabilities field.
2. `src/actions/spotify-account.ts`: five server actions over `fetchGraphQL`. Each returns
   `{ ok: true, data } | { ok: false, key, message }`, with `message` already translated, so the
   components can branch on `key`. `getSpotifyAccount` returns `null` on any error. The `/music`
   header must never break because of it.
3. `MusicSpotifyPanel` in Settings → Música, inside the Música panel group after
   `MusicArtworkPanel`. It shows four numbered steps (REQ-1):
   1. create an app in Spotify's developer dashboard;
   2. register exactly this redirect URI, shown in a monospace box with the copy button;
   3. add each user's Spotify email under User Management, at most five plus the owner;
   4. the owner needs Premium.

   Then the Client ID input, plain text.
4. `/music/spotify` page:
   - music disabled: `notFound()`;
   - `spotifyLinkAvailable` false for a non-admin: `notFound()`;
   - `spotifyLinkAvailable` false for an admin: the page with only a hint linking to
     `/settings` (Música tab);
   - otherwise `SpotifyAccountCard` when a link exists, else `SpotifyLinkFlow`, plus the expiry
     notice.
5. `SpotifyLinkFlow`:
   - **Vincular Spotify** calls `startSpotifyLink`, then `window.open(authorizeUrl, "_blank",
     "noopener")`, and shows the paste box with the REQ-2 instructions and the 10-minute limit.
     `window.open` must run in the click handler after the awaited action; if the browser blocks
     it, show the URL as a link to click.
   - Submit calls `completeSpotifyLink(redirectedUrl)`. On error, the message appears under the
     box and **the pasted text is kept**. `spotify_link_expired` also shows a "Volver a empezar"
     button that runs `startSpotifyLink` again. `spotify_not_configured` replaces the button with
     its message. On success, `router.refresh()`.
6. `SpotifyAccountCard`:
   - display name;
   - a state badge: `LINKED` green, `EXPIRED` amber, `FAILED` red;
   - "Vinculada el", "Vence el" (`expiresAt`), "Última comprobación";
   - `lastError` translated from its `key`.

   **Comprobar** calls `checkSpotifyLink`. Its result *is* the new state, shown inline; it throws
   only for `type_disabled`/`spotify_not_linked`, shown as messages. **Desvincular** asks for
   confirmation, calls `unlinkSpotify`, then `router.refresh()`. While `EXPIRED`, the card also
   shows `SpotifyLinkFlow` to link again.
7. `SpotifyExpiryNotice`: rendered when `state === "EXPIRED"`, or when
   `expiresAt - now <= 14 days` while `LINKED`/`FAILED`. Two copies: "venció" and "vence el
   {date}". It links to `/music/spotify`.
8. `/music` page:
   - fetch `getSpotifyAccount()` alongside the capabilities and render the notice above the
     library;
   - pass `spotifyLinkAvailable || user.isAdmin` to `MusicLibraryToolbar` as `spotifyEntryVisible`.
     The link is shown for an admin even when unavailable, so the admin reaches the hint.
9. Messages in `es.json` (Rioplatense, the exact strings of the spec's table) and `en.json`.

## Contract obligations

Consumes `../spec.md` § GraphQL Contract Delta as written:
`mediaCapabilities.spotifyLinkAvailable`, `spotifyAccount`, `startSpotifyLink`,
`completeSpotifyLink(redirectedUrl)`, `checkSpotifyLink` and `unlinkSpotify`. Every error key in
the table has a handled branch:

| Key | Where | What `web` does |
| :-- | :-- | :-- |
| `error.media.type_disabled` | any mutation except unlink | Inline message (the page is normally already a 404) |
| `error.music.spotify_not_configured` | `startSpotifyLink` | Replaces the button with the message |
| `error.music.spotify_link_url_invalid` | `completeSpotifyLink` | Under the paste box, text kept |
| `error.music.spotify_link_expired` | `completeSpotifyLink` | Under the paste box, plus "Volver a empezar" |
| `error.music.spotify_link_denied` | `completeSpotifyLink` | Under the paste box |
| `error.music.spotify_account_taken` | `completeSpotifyLink` | Under the paste box |
| `error.music.spotify_user_not_allowed` | `completeSpotifyLink`, `lastError` | Under the paste box / on the card |
| `error.music.spotify_unavailable` | `completeSpotifyLink`, `lastError` | Under the paste box / on the card |
| `error.music.spotify_quota_exceeded` | `completeSpotifyLink`, `lastError` | Under the paste box / on the card |
| `error.music.spotify_not_linked` | `checkSpotifyLink` | Inline, then `router.refresh()` |
| `error.music.spotify_reauth_required` | `lastError` (state `EXPIRED`) | Card + expiry notice + link flow |

An unknown key falls back to `translateGraphQLError`'s generic message. The redirect URI constant
must be byte-identical to `api`'s: `http://127.0.0.1:43117/perceptor/spotify-callback`.

## Tests

`web` has no unit-test runner (see `services/web/CLAUDE.md`). Nothing in this slice holds a rule
that fails silently on its own: the decisions (state, expiry, single use) are `api`'s and are
tested there. The one `web` computation, the 14-day window, is checked by AC-12 in the manual
pass. No new test file.

## Done when

```bash
bin/cli web npx --no tsc --noEmit   # 0 errors
bin/comments web                     # clean
```

Plus the manual pass in `../plan.md` § Verification reaches every screen state: no link, linking,
each paste error, `LINKED`, `FAILED`, `EXPIRED`, the advance notice, and admin versus non-admin
with no Client ID.
