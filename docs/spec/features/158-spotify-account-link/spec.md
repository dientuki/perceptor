---
title: Spotify account link
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-11
last_updated: 2026-12-11
status: Approved
services: [api, web]
---

# SPEC: Spotify account link (`spec.md`)

## Context & Goal

Today Perceptor knows nothing about a user's Spotify account. `129` reads a public playlist from
Spotify's embed page with no account at all, and `152` registers an album from a pasted link.

The user wants this flow: they save an album in Spotify on their phone, Perceptor downloads it,
and while they sleep `156`'s phone sync puts it on the phone. Their own playlists, their Liked
Songs and their followed artists should follow along the same way.

That flow is built in three specs, each testable on its own on a fresh database and released
together:

- **`158` (this spec): the connection.** Each user links their own Spotify account through the
  official Web API, and Perceptor keeps that link alive. Nothing is read from the user's library
  yet.
- **`159`: bringing the library in.** Saved albums, followed artists, own playlists and Liked
  Songs are registered, followed and matched in Perceptor, with nothing downloaded.
- **`160`: downloading.** What `159` brings in is acquired.

This spec covers:

- the installation's Spotify Client ID;
- linking a user's account with OAuth Authorization Code and PKCE, through a loopback redirect
  the user pastes back;
- storing and refreshing the tokens;
- detecting expiry and revocation;
- unlinking;
- a `/music/spotify` page that shows the link.

It also adds a **Comprobar** action that refreshes the token and reads the account. That keeps the
link testable here, before anything consumes it. `159` and `160` reuse the Web API client this spec
builds, with its rate-limit and quota rules.

**Why the Web API is usable now when `129` rejected it.** `129`'s objections (2026-11-30) were
about reading *any* public playlist with *the administrator's* credentials. Here every user reads
*their own* library with *their own* authorization, and Spotify has since loosened some rules.
These facts were checked on 2026-12-11 against Spotify's developer pages: the February, March, May,
July and December 2026 changelogs, the access-tiers, scopes, redirect-URI, refresh-token and
rate-limit pages, and the 2026-06-18 and 2026-12-08 posts.

- **Tier.** Development Mode is now called the **Personal tier** (2026-12-08). An app serves its
  owner plus at most **five** other Spotify users. The administrator adds each of them by hand in
  the app's *User Management*. The app owner must pay for **Spotify Premium**. A developer account
  may hold up to 25 Client IDs, all sharing one quota. For a ~5-user installation this fits, but
  only if the administrator owns the app and pays Premium. A Perceptor user the administrator has
  not added gets a 403 from Spotify.
- **Endpoints.** These are still served:
  - `GET /me`, whose `account_id` Spotify recommends for linking accounts;
  - `GET /me/albums`, `GET /me/following`, `GET /me/playlists` (with `snapshot_id`),
    `GET /playlists/{id}/items` (which replaced `/tracks` in February 2026) and `GET /me/tracks`,
    which `159` reads. Since December 2026 a user can read any playlist they can see.

  `external_ids` (ISRC and UPC) was restored in March 2026, and `popularity` and artist
  `followers` stay removed. Spotify postponed the February endpoint changes for existing apps on
  2026-03-09 and has given no new date, so each spec's live pass runs against a real Personal-tier
  app.
- **Scopes.** The link asks once for every scope the three specs need: `playlist-read-private`,
  `playlist-read-collaborative`, `user-library-read` and `user-follow-read`. A user linked here
  never has to link again when `159` or `160` ships. All four are read-only.
- **Redirect URI.** It must be HTTPS or an explicit loopback IP (`http://127.0.0.1:<port>/…`).
  `localhost`, a LAN IP and plain-HTTP domains are refused. With PKCE, any loopback port is
  accepted when the path matches. Most installations run on plain HTTP, and `066`'s HTTPS is
  opt-in. So by user decision the link always uses a **loopback redirect with paste-back**.
  Spotify sends the browser to `127.0.0.1`, which loads nothing. The user copies that address from
  the address bar and pastes it into Perceptor. This works the same on every installation and
  every device, the phone included.
- **Tokens.** PKCE needs no client secret, so the installation's only credential is the
  **Client ID**. Since 2026-07-20 a refresh token **expires six months after authorization**, and
  refreshing does not extend it. When it expires, Spotify answers `invalid_grant` and the user has
  to link again. Spotify may rotate the refresh token on any refresh.
- **Limits.** A 429 carries `Retry-After`. A 429 whose body says `QUOTA_EXCEEDED` must not be
  retried automatically. Spotify does not publish its limits.

The work lives in `api`: a new Web API client under `src/clients/`, a new module for the link,
`src/settings/` (one Setting) and `src/media/` (one capability flag). In `web` it is Settings →
Música and a new `/music/spotify` page. No pipeline stage changes, and `worker`, `music`, the
queues and the library are untouched.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Installation credential)**: Settings → Música must gain a **Spotify Client ID**
      field. The Setting is `spotify_client_id`, admin-only and empty by default. Its own copy
      tells the administrator how to set up the Spotify app:
      - create an app in Spotify's developer dashboard;
      - register exactly this redirect URI: `http://127.0.0.1:43117/perceptor/spotify-callback`;
      - add each Perceptor user's Spotify email under *User Management*, at most five plus the
        owner;
      - the owner must have Spotify Premium.

      The redirect URI is shown with a copy button. No client secret is asked for or stored
      (Article XIII: the Client ID belongs to the installation and is never in an image or
      `.env`). Linking is available when `music_enabled` is on and the Client ID is not empty.
- [ ] **REQ-2 (Link: start)**: `/music/spotify` must carry a **Vincular Spotify** button while the
      caller has no link. Pressing it opens Spotify's authorize page in a new tab. The request
      carries the Client ID, REQ-1's redirect URI, the four scopes from Context, a PKCE S256
      challenge, a random `state`, and `show_dialog=true`, so the user can pick the right Spotify
      account. The verifier and the `state` are kept server-side for the caller for 10 minutes and
      are never sent to the browser except inside the authorize URL. The page then shows a paste
      box with instructions: after accepting in Spotify, the tab lands on a page that does not
      load; copy its full address and paste it here.
- [ ] **REQ-3 (Link: complete by paste-back)**: Pasting the address finishes the link. Perceptor
      checks that the address starts with REQ-1's redirect URI and that its `state` is one issued
      to the caller in the last 10 minutes and not used yet. It then exchanges the `code` once,
      reads `GET /me`, and stores the link:
      - the Spotify `account_id`, the Spotify user id and the display name;
      - the refresh token, treated as a secret the way `126` REQ-14's cookies are: never returned
        through GraphQL and never logged;
      - the time of the link.

      A `state` is single-use, whether the exchange succeeds or fails. An address that carries
      `error=access_denied` fails with `error.music.spotify_link_denied`. A Spotify account
      already linked to another Perceptor user is refused with
      `error.music.spotify_account_taken`, and nothing is stored. Each user links at most one
      account. Linking again while linked replaces the stored link, which is how an expired link
      is renewed (REQ-6).
- [ ] **REQ-4 (Check the link)**: While linked, `/music/spotify` must carry **Comprobar**. It
      obtains a valid access token, refreshing it when needed, and reads `GET /me` once. On
      success it updates the display name and the time of the last check, and the link reads
      `LINKED`. On failure the link records the error (REQ-6, NFR-3), and the result is shown
      inline. This is the only operation in this spec that calls Spotify after the link is made.
      `159`'s sync reuses the same token handling.
- [ ] **REQ-5 (Unlink)**: **Desvincular** deletes the stored tokens and the link itself. Nothing
      else in Perceptor changes. The user can also revoke access from their Spotify account page;
      Perceptor learns it on the next refresh (REQ-6).
- [ ] **REQ-6 (Expiry and revocation)**: A refresh answered with `invalid_grant` turns the link
      `EXPIRED` with `error.music.spotify_reauth_required` and deletes its tokens. `/music/spotify`
      and the `/music` header then show a notice to link again. Within the last 14 days before the
      six-month expiry, counted from the time of the link, the notice shows in advance. Linking
      again (REQ-3) returns the link to `LINKED`.
- [ ] **REQ-7 (`/music/spotify` page)**: `/music` gains a **Spotify** entry next to `129`'s
      Playlists entry. It opens `/music/spotify`, which shows, for the caller only:
      - with no link: REQ-2's button and paste box;
      - with a link: the account's display name, the state (`LINKED`/`EXPIRED`/`FAILED`), the
        time of the link, the expiry date (REQ-6), the last check and its error, and the actions
        **Comprobar** (REQ-4) and **Desvincular** (REQ-5).
- [ ] **REQ-8 (Per user)**: A link belongs to the caller. Every query and mutation here answers
      only for the caller. An administrator has no view of other users' links. Deleting a user
      deletes their link.
- [ ] **REQ-9 (Music disabled, or no Client ID)**: While `music_enabled` is off, starting a link,
      completing a link and Comprobar are refused with `error.media.type_disabled`. While the
      Client ID is empty, starting a link is refused with `error.music.spotify_not_configured`.
      In both cases Desvincular still works.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Secrets)**: The refresh token and access token are never returned by any GraphQL
      operation, never logged, and never written outside `api`'s database (and Redis for the
      access token's lifetime). They are stored the way `126` REQ-14's cookies are. The PKCE
      verifier never leaves `api` except as its S256 challenge. Requests to Spotify carry only the
      caller's own token. No Perceptor user name, installation URL or other user's data is sent.
      Log lines about Spotify name the method, the path and the status only.
- [ ] **NFR-2 (Rotation)**: When a token response carries a new refresh token, it replaces the
      stored one before the access token is used.
- [ ] **NFR-3 (Rate limits and failures)**: These rules belong to the Web API client and hold for
      every caller, `159` and `160` included:
      - a 429 without `QUOTA_EXCEEDED` waits its `Retry-After` and retries at most 3 times, then
        fails with `error.music.spotify_unavailable`;
      - a `QUOTA_EXCEEDED` 429 is never retried and fails with
        `error.music.spotify_quota_exceeded`;
      - a timeout, network error or 5xx is `error.music.spotify_unavailable`;
      - a 403 on `GET /me` is `error.music.spotify_user_not_allowed`;
      - a 403 elsewhere is `error.music.spotify_unavailable`, with its path logged.

      Each failure turns the link `FAILED` with the key, except `invalid_grant`, which is REQ-6.
- [ ] **NFR-4 (Migration)**: The new table starts empty and the Client ID is empty after the
      migration. Nothing contacts Spotify until an administrator and a user both act.
- [ ] **NFR-5 (Tests)**: Tests must fail if any of these happens:
      - a token appears in a GraphQL response or a log line;
      - a used, expired or other user's `state` completes a link;
      - a rotated refresh token is not stored;
      - a `QUOTA_EXCEEDED` is retried;
      - `invalid_grant` leaves the link `LINKED` or keeps its tokens.

## GraphQL Contract Delta

Additive.

```graphql
enum SpotifyAccountLinkState {
  """Tokens valid."""
  LINKED
  """invalid_grant: the six-month authorization ran out or was revoked. Link again (REQ-6)."""
  EXPIRED
  """The last call to Spotify failed; lastError says why. Tokens are kept."""
  FAILED
}

type SpotifyAccountLink {
  displayName: String
  state: SpotifyAccountLinkState!
  linkedAt: DateTime!
  """linkedAt + 6 months (REQ-6)."""
  expiresAt: DateTime!
  """Last successful call to Spotify with this link."""
  lastCheckedAt: DateTime
  lastError: DownloadError
}

type SpotifyLinkStart {
  """Open in a new tab."""
  authorizeUrl: String!
  """When the issued state stops being accepted (10 minutes)."""
  expiresAt: DateTime!
}

type MediaCapabilities {
  """music_enabled and spotify_client_id is not empty."""
  spotifyLinkAvailable: Boolean!
}

type Query {
  """The caller's link; null when the caller has none, or when music is disabled."""
  spotifyAccount: SpotifyAccountLink
}

type Mutation {
  """REQ-2. Issues a state and verifier for the caller and returns the authorize URL."""
  startSpotifyLink: SpotifyLinkStart!
  """REQ-3. redirectedUrl is the whole address the browser landed on, pasted by the user."""
  completeSpotifyLink(redirectedUrl: String!): SpotifyAccountLink!
  """REQ-4. Refreshes if needed, reads /me, and answers the link with its new state."""
  checkSpotifyLink: SpotifyAccountLink!
  """REQ-5. Idempotent: true also when there was no link. Allowed with music disabled."""
  unlinkSpotify: Boolean!
}
```

`spotify_client_id` is an ordinary entry of the existing `settings`/`updateSettings` operations,
kind `string` (the catalog's plain-text kind; it has no `text` kind). It is admin-only like every Setting and is not masked, since a Client ID appears in
every authorize URL anyway. The redirect URI is the constant in REQ-1. `web` and `api` both carry
it verbatim, and it is not a Setting.

`SpotifyAccountLink.lastError` reuses the existing `DownloadError` type with `stage: "spotify"`;
`message` is the English text of the key, as for every other `lastError`.

`checkSpotifyLink` does not throw for a failure Spotify caused. It answers the link with `state`
and `lastError` set. It throws only for the conditions in the table that name it.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_enabled` off: `startSpotifyLink`, `completeSpotifyLink`, `checkSpotifyLink` | `ForbiddenException`, `error.media.type_disabled` (`type: "music"`) | `La música está deshabilitada en esta instalación.` |
| `startSpotifyLink` with an empty Client ID | `ForbiddenException`, `error.music.spotify_not_configured` | `Un administrador tiene que cargar el Client ID de Spotify en Configuración → Música.` |
| `completeSpotifyLink`: the address is not REQ-1's redirect URI, or carries no `code`/`state` | `BadRequestException`, `error.music.spotify_link_url_invalid` | `Pegá la dirección completa de la pestaña a la que te mandó Spotify (empieza con http://127.0.0.1:43117/…).` |
| `completeSpotifyLink`: `state` unknown, used, expired or issued to another user | `BadRequestException`, `error.music.spotify_link_expired` | `El intento de vinculación venció. Volvé a tocar Vincular Spotify.` |
| `completeSpotifyLink`: the address carries `error=access_denied` | `BadRequestException`, `error.music.spotify_link_denied` | `No aceptaste el acceso en Spotify.` |
| `completeSpotifyLink`: the Spotify account is linked to another Perceptor user | `ConflictException`, `error.music.spotify_account_taken` | `Esa cuenta de Spotify ya está vinculada a otro usuario de Perceptor.` |
| `completeSpotifyLink`: a 403 on `GET /me` (NFR-3) | `ForbiddenException`, `error.music.spotify_user_not_allowed` | `Tu cuenta de Spotify no está habilitada en la app de esta instalación. Pedile a un administrador que la agregue en el panel de Spotify.` |
| `completeSpotifyLink`: Spotify unreachable, timeout, 5xx, or 429 after retries | `ServiceUnavailableException`, `error.music.spotify_unavailable` | `No se pudo hablar con Spotify. Probá de nuevo más tarde.` |
| `completeSpotifyLink`: 429 with `QUOTA_EXCEEDED` | `ServiceUnavailableException`, `error.music.spotify_quota_exceeded` | `La app de Spotify de esta instalación agotó su cuota. Probá de nuevo más tarde.` |
| `checkSpotifyLink` with no link | `NotFoundException`, `error.music.spotify_not_linked` | `No tenés una cuenta de Spotify vinculada.` |
| Stored on the link (`lastError.key`) after `checkSpotifyLink`, and later after `159`'s sync | `error.music.spotify_reauth_required` (state `EXPIRED`), `spotify_user_not_allowed`, `spotify_unavailable`, `spotify_quota_exceeded` (state `FAILED`) | `La vinculación con Spotify venció. Volvé a vincular tu cuenta.`, or the messages above |

Consumers (`web` only):

- `/music/spotify` shows every error inline:
  - `completeSpotifyLink`'s errors appear under the paste box and keep the pasted text;
  - `spotify_link_expired` also offers to start again;
  - `spotify_not_configured` replaces the button with its message.
- `spotifyLinkAvailable` false hides the Spotify entry on `/music` for non-admins. Admins see it,
  with the hint pointing to Settings → Música.
- `EXPIRED`, or a link within 14 days of `expiresAt`, shows REQ-6's notice on `/music` and
  `/music/spotify`.

`worker` and `music` consume nothing here.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `SpotifyAccountLink` | new: `userId` (unique, cascade), `accountId` (unique), `spotifyUserId`, `displayName`, `refreshToken` (secret, NFR-1), `state` (enum, default `LINKED`), `linkedAt`, `lastCheckedAt`, `lastErrorKey` | `displayName`/`refreshToken` (deleted on `EXPIRED`)/`lastCheckedAt`/`lastErrorKey` nullable | No |
| `SpotifyAccountLinkState` | new enum `LINKED`/`EXPIRED`/`FAILED` | — | No |
| Setting `spotify_client_id` | new, kind `string`, empty | `''` | No |

The PKCE verifier and `state` (REQ-2) live in Redis for 10 minutes, not in the database. The
access token lives in Redis for its lifetime.

## Acceptance Criteria

- [ ] **AC-1**: An administrator enters a Client ID in Settings → Música. The page shows
      `http://127.0.0.1:43117/perceptor/spotify-callback` with a copy button.
      `mediaCapabilities.spotifyLinkAvailable` turns true, and `settings` returns the Client ID
      and no secret.
- [ ] **AC-2**: A user listed in the app's User Management presses **Vincular Spotify**, accepts in
      Spotify, and pastes the `127.0.0.1` address. `/music/spotify` shows their Spotify name,
      `LINKED` and an expiry six months out. No GraphQL response and no `api` log line contains the
      refresh or access token.
- [ ] **AC-3**: Pasting the same address a second time fails with `error.music.spotify_link_expired`
      and changes nothing. So does pasting one 11 minutes after pressing the button, or one whose
      `state` was issued to another user.
- [ ] **AC-4**: A Spotify account *not* in the app's User Management completes Spotify's consent,
      then the paste fails with `error.music.spotify_user_not_allowed`, and no link is stored.
- [ ] **AC-5**: Pressing *Cancel* on Spotify's consent page and pasting the address fails with
      `error.music.spotify_link_denied`.
- [ ] **AC-6**: A second Perceptor user pasting a consent from the same Spotify account fails with
      `error.music.spotify_account_taken`.
- [ ] **AC-7**: Pasting an address that is not the redirect URI (for example
      `https://open.spotify.com/…`) fails with `error.music.spotify_link_url_invalid`.
- [ ] **AC-8**: **Comprobar** on a fresh link reads `LINKED` and updates the last check. After the
      Redis access token is deleted by hand, Comprobar still succeeds by refreshing.
- [ ] **AC-9**: After revoking Perceptor's access from the Spotify account page, **Comprobar**
      turns the link `EXPIRED` with `La vinculación con Spotify venció…`. `bin/mysql` shows its
      refresh token gone, and `/music` shows the notice. Linking again returns it to `LINKED`.
- [ ] **AC-10**: With `api.spotify.com` and `accounts.spotify.com` blocked from the `api`
      container, **Comprobar** reads `FAILED` with `No se pudo hablar con Spotify…`, and the tokens
      stay. After unblocking, Comprobar reads `LINKED`.
- [ ] **AC-11**: A stubbed `QUOTA_EXCEEDED` 429 makes exactly one request and stores
      `error.music.spotify_quota_exceeded`. A stubbed plain 429 is retried 3 times. Both are
      checked by unit test.
- [ ] **AC-12**: A link whose `linkedAt` is set by hand to 5 months and 20 days ago shows the
      advance notice on `/music` and `/music/spotify`.
- [ ] **AC-13**: **Desvincular** removes the link. `spotifyAccount` answers `null`, and the page
      shows Vincular Spotify again.
- [ ] **AC-14**: With `music_enabled` off, `startSpotifyLink` and `checkSpotifyLink` fail with
      `error.media.type_disabled`, and `unlinkSpotify` succeeds. With the Client ID empty,
      `startSpotifyLink` fails with `error.music.spotify_not_configured`.
- [ ] **AC-15**: User B cannot see or check user A's link: B's `spotifyAccount` is B's own or
      `null`.

## Out of Scope

- **Reading the user's library.** Saved albums, followed artists, playlists and Liked Songs are
  `159`. Downloading them is `160`.
- **Perceptor → Spotify.** Nothing is written to Spotify, and the scopes are read-only.
- **HTTPS redirect.** By decision, the link always uses the loopback paste-back, even with `066`'s
  HTTPS on.
- **More than five users per installation, or a shared project app.** That is Spotify's Personal
  tier limit. A project-wide app would break Article XIII and need Spotify's Business tier.
- **Encrypting the tokens at rest.** They are stored as every other secret in this database is
  (YouTube cookies, Discogs token, subtitle provider credentials). Encryption at rest is a
  cross-cutting decision for all of them, not this spec's.

## Amendments

### 0.1.0 (2026-12-11, user decision)

- Split from a single "Spotify account sync" draft into `158` (connection), `159` (bringing the
  library in) and `160` (downloading). Each is tested on a fresh database, and all three ship
  together.
