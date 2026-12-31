@AGENTS.md

# services/web

Rules that outrank this file: `docs/constitution.md`. Agent brief: `.claude/agents/web.md`.
Cross-service boundary: `docs/spec/graphql-contract.md`.

Next 16 App Router, React 19, React Compiler (`reactCompiler: true` in `next.config.ts`),
`output: 'standalone'`, Tailwind 4 via PostCSS. Run everything through `bin/npm web …` from the repo
root (bare `web` is also `bin/npm`'s default service).

## Lint/format: Biome, not ESLint/Prettier

This service uses `@biomejs/biome` exclusively (`biome.json`) — no ESLint or Prettier config here,
unlike `services/api`. `bin/npm web run lint` → `biome check`; `run format` → `biome format --write`.

## Data-access rule: GraphQL only, no Prisma in web

Server actions in `src/actions/` talk to the API exclusively through `fetchGraphQL` in
`src/lib/graphql-client.ts` (which reads `INTERNAL_GRAPHQL_URL`). **`services/web` has no Prisma
client and no direct DB access.** Treat any `@prisma/client` import as a bug to flag, not a working
dependency.

### The server-action pattern

Every file in `src/actions/` has the same shape. Copy `src/actions/media-server.ts`; don't invent a
variant.

```ts
"use server";

import { fetchGraphQL } from "@/lib/graphql-client";

const MEDIA_SERVER_CLIENTS_QUERY = `
  query MediaServerClients { mediaServerClients { id label } }
`;

export async function getMediaServerOptions(): Promise<MediaServerOption[]> {
  const { data, errors } = await fetchGraphQL<{
    mediaServerClients: MediaServerOption[];
  }>(MEDIA_SERVER_CLIENTS_QUERY);

  if (errors && errors.length > 0) {
    throw new Error(
      errors[0]?.message || "Error al obtener los media servers soportados",
    );
  }

  return data?.mediaServerClients ?? [];
}
```

`'use server'` on line 1; the document as a module-level `const NAME_QUERY`/`NAME_MUTATION` in
SCREAMING_SNAKE; the shape as the `fetchGraphQL<T>` type parameter; errors read from
`errors[0].message` with a Spanish fallback. Read functions `throw`; form actions used with
`useActionState` take `(prevState, formData)` and return `{ error?: string } | { success: true }`
(see `updateSettingsAction` in `src/actions/settings.ts`).

**There is no codegen.** That `<T>` is a hand-copy of `api`'s schema and nothing checks it — a
renamed field, a new non-null argument or an unhandled error condition all compile fine here and fail
at runtime. Read `docs/spec/graphql-contract.md` before changing anything that crosses the boundary.

**A server action can enrich its return value with something that never touched GraphQL.**
`createUploadTicketAction` (`src/actions/uploads.ts`) reads `process.env.PUBLIC_UPLOAD_URL`
server-side and adds it as `endpoint` alongside the ticket. The upload modal reads that instead of a
`NEXT_PUBLIC_*` variable: `NEXT_PUBLIC_*` is inlined into the browser bundle at _build_ time, which
would bake whichever `.env` was present during `next build` into the image; resolving at _request_
time keeps the image deployment-agnostic. If the variable is unset the action throws before the modal
constructs the upload, rather than letting `tus.Upload({ endpoint: undefined })` fail silently.

## UI internationalization (`018-ui-i18n`)

`web` owns every string a user reads and is the only service that translates. `src/i18n/request.ts`
(next-intl's `getRequestConfig`) resolves the active locale server-side, once per request, in this
order: `User.uiLocale` (via `getCurrentUserOrNull()`, below) → `defaultUiLocale` (the installation's
default, an admin-only setting set from `/settings`'s General tab — `029-settings-screen-tabs`,
guarded by `isSupportedLocale` and read via `getDefaultUiLocale()`/`redirectToClearSession` since it
runs during render) → the request's `Accept-Language` header, language-range negotiated by
`src/i18n/negotiate.ts` → `en`. This step runs for anonymous requests too — `defaultUiLocale` is
`@Public()` on the `api` side for exactly this reason. `src/i18n/locales.ts`'s
`SUPPORTED_LOCALES`/`DEFAULT_LOCALE` is the **one** list every consumer of the supported set reads
— never hardcode `'es'`/`'en'` anywhere else. `src/app/layout.tsx` is `async`, sets `<html lang>`
from the resolved locale, and wraps the tree in `NextIntlClientProvider` with the server-loaded
catalog. Catalogs live at `messages/en.json`/`messages/es.json`; `es` keeps the existing Rioplatense
register verbatim. `scripts/check-messages.mjs` (a plain script, not a test — this service adds no
test runner) fails non-zero on catalog drift between the two files.

**Every GraphQL/REST error is translated through a key, never rendered as raw API text.**
`src/lib/graphql-error.ts`'s `translateGraphQLError(error)` reads `extensions.i18n.key`, looks it up
in the `errors` catalog namespace (`error.auth.unauthenticated` → `errors.auth.unauthenticated`),
`JSON.parse`s `extensions.i18n.params` when present, and falls back to the error's English `message`
whenever there is no key, no catalog entry, or a parse failure — it must never return the raw key
string. Every `src/actions/*.ts` read/write derives its error text through this helper now; the REST
`/uploads` error body (`services/api/CLAUDE.md`'s uploads section) carries the same `{ message, i18n
}` shape but **not** wrapped in `extensions`, so `importFileModal.tsx` reads it directly rather than
reusing `translateGraphQLError`. See `docs/spec/graphql-contract.md` § "UI internationalization" for
the full envelope and key vocabulary — `api` and `worker` own the keys; `web` never invents one.

**A Server Action `throw` loses `extensions.i18n.key`; branching on the key needs a return value.**
`translateGraphQLError` upgrades the error _text_, but a component that needs to decide _which_ UI
to show (e.g. "already completed, offer to replace" versus "busy, offer to retry") needs the key
itself, and the message survives a `throw new Error(...)` while the key does not. Since
`027-replace-completed-media`, the five acquisition actions (`importMagnetAction`,
`addTorrentToMovieAction`, `addTorrentToEpisodeAction`, `addMagnetToEpisodeAction`,
`createUploadTicketAction`) no longer throw on a GraphQL error — they return
`AcquisitionResult` (`src/types/media.ts`): `{ success: true; id; status } | { error: string;
errorKey?: string }`, built with `toActionError(error)` (`src/lib/graphql-error.ts`), a thin wrapper
around `translateGraphQLError` that additionally passes `extensions.i18n.key` through untouched.
Components compare `errorKey` against catalog keys directly — never against a translated message
substring. This replaced a `message.includes(t("conflictMarker"))` pattern that matched `api`'s
**English** error text regardless of the active locale, which meant the "Reemplazar" affordance
never appeared at all when rendering in `es`.

**Language names are not a catalog entry.** `LanguagePickerField.tsx` renders each option through
`Intl.DisplayNames([activeLocale], { type: 'language' })` and sorts with `localeCompare(...,
activeLocale)` — `api`'s `languages` query returns English names only (display authority moved
here); do not add a language-name list to either catalog. This still holds for regional variant
tags since `030-language-regional-variants`: `Intl.DisplayNames.of('es-419')`/`.of('es-ES')` render
"Latin American Spanish"/"European Spanish" (or the `es` locale equivalents) without either string
ever landing in `messages/en.json`/`es.json` — only the two write-path error keys
(`errors.language.unavailable`/`errors.language.duplicate`) did.

## Auth

The cookie name is never a literal at call sites — it comes from `CONFIG.authCookie`
(`src/lib/config.ts`, value `"auth_token"`), defined in one place. `fetchGraphQL` reads that cookie
and forwards it as `Authorization: Bearer …` on every server-action call; a server action that has a
session and skips this is a defect, not a style choice.

`src/lib/request-scheme.ts` is the one detector of the scheme the browser used (`isSecureRequest()`, from `Origin`, falling back to `x-forwarded-proto`); the login cookie's `Secure` attribute and the upload endpoint's scheme (`withRequestScheme`, `066`) both read it. It is not in a `"use server"` file, since every export of one becomes a callable endpoint.

`src/lib/auth-session.ts`'s `isAuthError(errors)` matches on `error.extensions.i18n.key` against
`error.auth.unauthenticated`/`error.auth.session_expired` — **not** on `error.message` text. Before
`018-ui-i18n` it string-matched the literal Spanish sentences `api` returned, which meant
translating those sentences would have silently broken session handling; the key is stable across
locales by construction, so this now works identically no matter which language is rendering.

Route gating is in `src/proxy.ts`: a cheap **presence check** on the cookie, redirecting
unauthenticated requests away from protected routes and authenticated ones away from `/login`
(`AUTH_ROUTES`/`PUBLIC_ROUTES` define the exceptions). The real enforcement point is `api`'s global
guard — `src/app/(dashboard)/layout.tsx` calls `getCurrentUser()` (the `me` query) server-side.
Since `033-billboard-and-navigation`, `PUBLIC_ROUTES` is `["/perceptor", "/terms", "/privacy"]` —
the original landing hero moved from `/` to `/perceptor`, out of every route group, so it stays
reachable without a session; `/` is now the billboard, inside `(dashboard)`, behind the same guard
as every other authenticated screen. An authenticated request to `/login` bounces to `/`.

### `redirectIfUnauthenticated` vs `redirectToClearSession` — not interchangeable

Both live in `src/lib/auth-session.ts` and both send an unauthenticated caller to `/login`. The
difference is **cookie mutation, which is legal only from a Server Action or a Route Handler**:

- `redirectIfUnauthenticated` deletes the stale cookie, then redirects. Use it from **form actions**.
- `redirectToClearSession` only calls `redirect()`. The deletion happens in
  `src/app/api/auth/clear-session/route.ts`, the Route Handler it redirects to (exempt from
  `proxy.ts`'s matcher, so it always runs). Use it from **any read function a Server Component
  `await`s during its render pass** — `getCurrentUser`, `getSettings`, `getMediaRoots`,
  `getMediaServerOptions`, `getMovieById`, `getShowById`, `getMovies`, `getShows`, `getLanguages`.

Getting this wrong is not a style bug. Cookie mutation _throws_ during a render pass; and without the
real deletion, `proxy.ts`'s presence-only check bounces `/login` straight back to `/` on the
stale cookie — a loop, not a fix. **Pick based on where the call actually happens, not by copying the
nearest example**, and re-derive it if you move a fetch between server and client.

**`Promise.allSettled` needs `unstable_rethrow` on every rejection before you look at it.**
`(dashboard)/page.tsx` (`033-billboard-and-navigation`) fetches both billboard carousels with
`Promise.allSettled([getPopularMedia("movie"), getPopularMedia("show")])`, since one list's TMDB
outage must not blank the other. `redirectToClearSession` (above) throws Next's internal redirect
signal to work — and `allSettled` swallows _any_ rejection into a settled `"rejected"` result,
redirect included, which would strand a stale session on a permanent "catalog unavailable" screen
instead of bouncing it to `/login`. Call `unstable_rethrow(result.reason)` (`next/navigation`) on
every rejected settlement first; only a rejection that survives that call is a real catalog
failure, safe to render as `initialError` in that carousel's strip.

## Admin user management

`src/actions/users.ts` (`getUsers`/`createUserAction`/`updateUserAction`/`deleteUserAction`/
`setUserEnabledAction` — all four mutating actions take direct typed arguments, not
`(prevState, formData)`), `src/app/(dashboard)/users/page.tsx`,
`src/components/users/UsersManager.tsx` (table, owns which of the two dialogs below is open and for
whom via `UsersDialogsContext`), `src/components/users/UsersDialogsContext.tsx`
(`UsersDialogsProvider`/`useUsersDialogs` — shares dialog state between the header button and the
table, which live in separate subtrees), `src/components/users/AddUserButton.tsx` (the header
trigger), `src/components/users/UserModal.tsx` (create/edit, modelled on
`src/components/profile/ProfileModal.tsx`), `src/components/users/DeleteUserDialog.tsx` (delete
confirmation), `src/types/users.ts` (`AdminUser`). The `isAdmin`-gated sidebar entry is wired through
`src/layout/AdminShell.tsx` → `AppSidebar.tsx`.

- `page.tsx` checks `getCurrentUser().isAdmin` and calls `notFound()` **before** calling `getUsers()`,
  **sequentially, never via `Promise.all`** — racing them turns `api`'s `AdminGuard` refusal into a
  500 instead of a clean 404. It wraps its output in `UsersDialogsProvider` and passes
  `<AddUserButton />` as `PageBreadcrumb`'s `children` — the header actions slot (§ Small
  conventions below has the shared-component detail), not a button stacked above the table.
- There is no standing create form. Row actions are icons with visible button chrome (background,
  `ring-1` border, hover state) and a visible text label beside the icon, not a bare color-only
  icon — `user-pen` edit, `user-x`/`user-check` disable/enable, `trash-2` delete in red — each also
  carrying a translated `title`/`aria-label`. The actions `<th>`/`<td>` carry `w-px whitespace-nowrap`
  so the table's auto column-sizing doesn't hand that column unclaimed width. The caller's own row
  renders **none** of the three: not disabled buttons, absent entirely. That is a usability
  affordance only; the real enforcement (self-disable, last-admin, session revocation) is
  server-side in `UsersService`.
- `UserModal` shows four fields (name, username, password, password confirmation) in create mode and
  **only name + username** in edit mode — an admin can never set another user's password from this
  screen; the recovery path for a locked-out user stays `bin/reset-password <username>`. Delete goes
  through `DeleteUserDialog`, never `window.confirm()`.
- `updateUserAction({ id, name, username })` sends exactly those three fields — never `password`,
  `isEnabled` or `isAdmin` — built field by field, not by spreading a form object. `updateUser`'s
  duplicate-username check (`api`'s `UsersService.update()`) now matches `create()`/`updateProfile()`,
  so renaming onto a taken username surfaces `error.user.username_taken`, not `error.user.not_found`.
  `setUserEnabledAction(id, isEnabled)` takes the boolean directly; there is no more
  `formData.get('isEnabled') === 'true'` string parsing to get wrong.
- `errors.user.*` has a full entry in both `en.json` and `es.json` — every `api` user-management
  error, including the pre-existing self-delete/last-admin ones, now translates instead of falling
  back to `api`'s English message in `es`.

## Subtitle translation (`105-subtitle-translation`)

Settings → Subtítulos renders `TranslationPanel` (providers, models and `TranslationRulesForm`, admin). `TranslateSubtitlesButton`
and its modal sit on the film page and on each episode row, and `UploadSubtitlesModal` has a "Traducir a"
per row. `hooks/useTranslationPoll.ts` is the first poll in `web`: it re-reads one translation only while it
is not terminal. Language names come from `lib/language-display-name.ts`.

## Media search

`SearchContainer.tsx` backs both `/movies/add` and `/shows/add`, parameterized by a `type: MediaType`
prop, with `searchAction`/`addAction` passed in by the page (`searchMedia`/`addMedia` from
`src/actions/media.ts`). `handleAdd` never calls `router.push` after a successful add — the user
stays on the search screen and that card changes, tracked in local `addedMediaIds` state until the
next search.

Each `MediaSearchResult` carries `mediaId` (the registered row's id, if _anyone_ has registered it,
else `null`) and `inLibrary` (true only for the caller). **The action is owned by
`MediaResultAction.tsx` (`026-multi-search`), shared by `SearchContainer` and `MultiSearchResults`
so there is exactly one place that decides what a card's action looks like.** It treats a card as
owned when `inLibrary` is true or it was added this session — never when `mediaId !== null` alone,
since a title someone else registered is still addable by the caller (that add only links them, it
never re-downloads). The owned branch is now **one shape for both types**: an `Ir` link to
`/movies/<id>` for a film, `/shows/<id>` for a series — the old non-interactive `Agregada` badge for
an owned series is gone.

## Multi-catalog search (`/search`)

Since `026-multi-search`, the header's search box is a real entry point, not inert: submitting it
(`AppHeader.tsx`) pushes `/search?q=<encoded>` via `useRouter()`, even when the box is empty — the
page's empty state handles that case, so there is no special-cased "don't navigate" branch.
`app/(dashboard)/search/page.tsx` is a Server Component that awaits `searchParams` (a `Promise` in
Next 16), calls `searchAllMedia(query)` (`src/actions/media.ts`) in a `try`/`catch`, and passes a
translated error string down as a prop on failure rather than throwing — there is no
`app/(dashboard)/error.tsx`, so an uncaught throw here would show Next's default error screen instead
of a usable page. `MultiSearchResults.tsx` is the client component: it owns `addingId`/
`addedMediaIds` exactly as `SearchContainer` does, calls `addMedia(item.id, item.type)` per card (the
item's own type, not a screen-level one — this is what lets one page add a film and a series), and
renders the shared `MediaList`/`MediaCard` with the type badge turned on.

`MediaCard.tsx` renders a type badge (opaque pill, top-left over the poster; `bg-brand-500` for a
film, `bg-purple-500` for a series; text from the message catalog) only when asked for — the flag is
threaded through `MediaList.tsx` and **defaults off**, so `/movies`, `/shows`, `/movies/add` and
`/shows/add` are unaffected. The badge reads `item.type`, never the `mediaType` prop, since on a
mixed grid that prop is one value for cards of two kinds.

`MediaCard.tsx` also carries a `showMeta` prop since `033-billboard-and-navigation`, default `true`;
`false` hides the whole title/overview/year block. Nothing threads it through `MediaList.tsx` and no
existing call site passes it — only the billboard's carousel cards (poster, badge and action only, no
text) set it `false`.

## The billboard (`/`, `033-billboard-and-navigation`)

`/` is the app's home screen once signed in — `src/app/(dashboard)/page.tsx`, two carousels fetched
via `getPopularMedia(type)` (`src/actions/media.ts`, backing `popularMedia` — `redirectToClearSession`
since it runs during the page's render pass, per the auth section above). `src/components/media/
MediaCarousel.tsx` is a dependency-free, natively-scrolling strip (`overflow-x-auto` + CSS scroll-snap

- the shared `no-scrollbar` utility) with two arrow buttons that page by whole cards, measured off the
  first child, never hardcoded — **do not add a carousel library**; this component and the
  `Promise.allSettled`/`unstable_rethrow` pairing above are the two things a future carousel screen
  should reuse rather than reinvent. `src/components/billboard/PopularCarousel.tsx` is the client half
  per strip: owns `addingId`/`addedMediaIds` exactly as `MultiSearchResults.tsx` does, computes `owned`
  the same way (`inLibrary` or added this session, never `mediaId` alone), and renders `MediaCard
showMeta={false} showTypeBadge showLink={false}` per item with the shared `MediaResultAction`. A
  failed list renders its translated `errors.media.catalog_unavailable` message in the strip's place
  without affecting the other carousel.

`SearchInput.tsx`'s submit button is the shared `Button` (`src/components/ui/button/Button.tsx`,
`bg-brand-500`), not a hand-rolled element — a `bg-primary` class silently compiles to nothing, since
this service's Tailwind 4 `@theme` only defines `--color-brand-*`. Do not reintroduce a `primary`
token; reuse the shared component.

## Onboarding and `/first-step` (`071-tmdb-key-onboarding`, `078-first-step-tutorial`)

`TmdbKeyOnboarding.tsx` lives in `src/components/onboarding/`, not `src/components/billboard/`
where `071` first placed it — `078` moved it when a second consumer appeared, and its translation
namespace moved with it: `billboard.tmdbOnboarding` is gone from both `messages/{en,es}.json`,
replaced by `onboarding.tmdb`. `(dashboard)/page.tsx` renders it in place of the billboard carousels
when `getMediaCapabilities()`'s `catalogKeyConfigured` is `false`, or the same panel preceded by a
rejected-key notice when `popularMedia` fails with `error.media.catalog_unauthorized` — unchanged
behaviour, only the import path and `t()` namespace changed. The component also takes an
`alreadyConfigured` prop (default `false`, so `/`'s two call sites need no change): when true it
renders a small marker near the title instead of hiding any of the reason or the five steps, since
`/first-step` always shows the whole panel even with a working key.

For admins only, `UserDropdown` carries two new-tab links (indexer, torrent client) whose URLs `(dashboard)/layout.tsx` resolves server-side with the same `resolveServiceUrl` from `getEnvironmentInfo()` (endpoint ids `indexer`/`torrent`; fetch failure resolves to null and hides the item), passed as `indexerUrl`/`torrentUrl` through `AdminShell` -> `AppHeader` -> `UserDropdown`.

`/first-step` (`src/app/(dashboard)/first-step/page.tsx`) is admin-only — `notFound()` from a
sequential `getCurrentUser()` check _before_ the page's `Promise.all`, the same ordering
`users/page.tsx`/`settings/page.tsx` use to keep a non-admin's request a clean 404 rather than a
race into a 500 from a guarded resolver. It repeats the TMDB onboarding block (so a fresh install's
whole setup lives in one place) and adds `IndexerSetupGuide.tsx` (same `onboarding/` directory):
since `112` the guide walks through the in-app catalog (`AddIndexerButton`, rendered inside the guide
right under the status notice) — open it, search, add, add a couple more, then confirm from a title's
detail page; Prowlarr itself is only linked at the end, for trackers that need an account —
fed by the new `getIndexerStatus()` action
(`src/actions/indexer.ts`) and the indexer's URL/port read off `getEnvironmentInfo()`'s `endpoints`
entry with `id === "indexer"` (the link is decided by the shared pure `resolveServiceUrl(endpoint, requestHost)` in `lib/request-host.ts`: the endpoint `url` is used only when the admin reached Perceptor by a name — not an IPv4/IPv6 literal or `localhost` — otherwise, and for port > 0, it builds
`http://<host>:<port>/` server-side from the request's `x-forwarded-host`/`Host` header via
`lib/request-host.ts`'s `parseRequestHostname`, which validates against a conservative hostname/IPv4/
bracketed-IPv6 pattern and falls back to `localhost`, so the link works on an IP or any host; the
bare-port text remains only for port 0). `IndexerSetupGuide` branches on `reachable` before `configuredIndexers`, so
an unreachable Prowlarr never reads as "zero indexers configured". A short `about` paragraph opens
the block explaining what an indexer is and why one is needed, before the reachable/zero/count
notice. The guide carries no screenshots any more; the four Prowlarr captures `078` committed under
`public/images/first-step/` were deleted with the move to the in-app catalog. The sidebar entry sits inside `AppSidebar.tsx`'s existing `isAdmin`
branch, alongside Settings/Users — and, like the Settings help link below, only while setup looks
incomplete (same `!catalogKeyConfigured || configuredIndexers === 0` condition): the page itself
stays reachable by direct URL either way, only the nav entry hides. The admin-only `indexerStatus`
query backing it is fetched once, in `(dashboard)/layout.tsx` — every request through this layout
hits it, admin or not, so the call is gated on `user.isAdmin` (`Promise.resolve(null)` otherwise)
to avoid handing a non-admin's page load an `AdminGuard` refusal it has no reason to see; `null`
threads down through `AdminShell.tsx` to `AppSidebar.tsx` as a plain prop and reads as "indexer
count unknown", which for a non-admin is moot (`isAdmin` already hides the whole nav branch).

`/settings`'s Torrent Manager tab also carries a `CircleHelp` icon next to the "Indexer API key"
field (`TorrentManagerPanel.tsx`), a plain `<a href="/first-step" target="_blank"
rel="noopener noreferrer">` — it opens `/first-step` in a new tab rather than embedding the guide
in a popup. Unlike the sidebar entry above, **this one is unconditional**: an admin can always
reach the tutorial from here, even once TMDB and every indexer are already configured — a
deliberate difference from the sidebar (`settings/page.tsx` fetches no `indexerStatus` and
`TorrentManagerPanel` takes no visibility props for this).

## Choosing indexers in-app (`112-in-app-indexer-setup`)

`src/components/indexers/` holds `IndexerSection.tsx` (Settings → Torrent manager, below the indexer API key field: the configured indexers as the same removable `Badge` chips as the torrent groups, X opens `RemoveIndexerModal` for a confirmation since it deletes in Prowlarr), `AddIndexerButton.tsx` + `AddIndexerModal.tsx` + `IndexerCatalogRow.tsx` (the catalog modal, mounted both in that section and inside `/first-step`'s `IndexerSetupGuide`). Everything is fetched client-side through four result-union actions in `src/actions/indexer.ts` (`getIndexerCatalogAction`, `getConfiguredIndexersAction`, `addIndexerAction`, `removeIndexerAction`), never in a page's `Promise.all`, so an unreachable Prowlarr shows an inline error instead of breaking Settings. The catalog arrives filtered and alphabetical from `api`; `web` neither sorts nor filters it, and the search is a debounced `search` argument. A successful add or remove calls `router.refresh()` so the layout re-reads `indexerStatus` (sidebar entry, `/first-step` notice). No tracker name appears in code or catalogs. Copy lives in `indexers.*` and `errors.indexer.*`.

## Media type availability (`045-media-type-availability`)

The installation-wide `movies_enabled`/`shows_enabled` settings are readable by every signed-in user
through `getMediaCapabilities()` (`src/actions/media.ts`, `cache()`-wrapped like `fetchMe` — one round
trip per request), backing `Query.mediaCapabilities`. It never falls back to
`{ moviesEnabled: false, showsEnabled: false }` on failure: that would render the product as
uninstalled rather than as broken. `src/app/(dashboard)/layout.tsx` reads it once and threads it
through `AdminShell.tsx` to `AppSidebar.tsx` (filters the Movies/Series nav entries) and
`AppHeader.tsx` (picks the search placeholder — `searchPlaceholderMovies`/`searchPlaceholderShows`/
the existing both-enabled `searchPlaceholder`/`searchUnavailable` — and disables the input when both
are off). `(dashboard)/page.tsx`'s billboard and `preferences/page.tsx`'s tab list read it directly
rather than through the shell, since neither needs it plumbed through a shared component.

**`searchMediaForPage(query, type)` exists solely because a Server Component's render pass cannot
mutate cookies.** `/search`'s page component calls it (or `searchAllMedia` when both types are
enabled) instead of the pre-existing `searchMedia`, which ends in the cookie-mutating
`redirectIfUnauthenticated` and is legal only from a Server Action or Route Handler.
`searchMediaForPage` is a third function, not a third query — it reuses `SEARCH_MEDIA_QUERY` and
copies `searchAllMedia`'s `redirectToClearSession` handling. `searchMedia` itself is untouched and
still backs `/movies/add`/`/shows/add`, which are client-driven and legally cookie-mutating.

`/movies`, `/movies/add`, `/shows`, `/shows/add` call `notFound()` when their type is disabled — the
same shape `users/page.tsx` uses for its admin check. **`/movies/[id]` and `/shows/[id]` are
deliberately untouched**: an already-registered title stays reachable by direct link no matter what
the flags say (in-flight work is never refused). `SchedulingPanel.tsx` disables a row's `Switch` and
run button when `ScheduledTask.available` is false, but **keeps rendering the hidden
`schedule_<id>_enabled` input at the task's stored value** — dropping it, or forcing it to `"false"`,
would make saving any unrelated setting silently disable the task for good.

Enforcement itself is `api`-only and system-wide (no admin bypass); this slice is display and
routing only, with the three `errors.media.*`/`errors.schedule.*` catalog keys as its backstop for
the race where an administrator flips a switch between render and submit.

## TMDB lists (`/lists`, `109-tmdb-list-import`)

The sidebar's "Mis listas" entry (`ListVideo`, in `baseNavItems`, every user, never capability-gated)
leads to `/lists`: `components/lists/TmdbListsSection.tsx` attaches by id or list URL and shows one
row per list — the name linking to `/lists/<id>`, TMDB's `itemCount` (`—` while `null`), an "Open on
TMDB" link, the last import through `formatDateTime` behind a `mounted` guard (server and browser
format local time in different zones, which is a hydration mismatch otherwise), the translated
`lastError`, and Unlink behind `RemoveTmdbListModal`. A notice shows while
`mediaCapabilities.listImportEnabled` is false. There is no toast, so a detach
`error.tmdbList.not_found` refreshes and shows the message inline; `removeTmdbListAction` returns
`errorKey` for that check. The listing query never selects `movies`/`shows` (field resolvers).
`/lists/[id]` copies `/movies/[id]`'s param validation, fixed metadata and segment `not-found.tsx`;
`components/lists/ListTitles.tsx` merges `TmdbList.movies` and `shows`, sorts by title and renders
`MediaCard` per item with **its own** `mediaType` (the card's link reads the prop, so one prop for a
mixed grid would send series to `/movies/<id>`), the type badge, the short badge and `showPossession` — a green check over the poster when
the title's own `status` is `COMPLETED` (the file is there), a red cross otherwise, the one signal on
a page where every title is already in the library. The four overlay chips (type, short, check,
cross) share one look: a 75%-opacity background with `backdrop-blur-[2px]`, the text kept opaque. `/preferences` carries nothing of this.

Since 0.3.0 the film and series detail pages render `components/media/AutoAcquireSwitch.tsx` under the
poster — only while the title's `status` is not `COMPLETED` — bound to the caller's own
`Movie.autoAcquire`/`Show.autoAcquire` (selected in the detail queries only; they are field
resolvers). It copies the short switch: `Switch` owns its state, so a refused toggle reverts by
remounting with a new `key` and shows the translated error inline. `setMovieAutoAcquireAction` and
`setShowAutoAcquireAction` return `{ success: true } | { error, errorKey? }`.

## Library file languages (`108-library-track-languages`)

`components/media/FileTrackLanguages.tsx` renders `Movie`/`Episode.fileAudioLanguages` and `fileSubtitleLanguages` (nullable `[String!]`; the `file` prefix keeps them apart from `Movie.audioLanguages`, the caller's `039` preference). `null` hides a line and both `null` hides the block (the file was never read); `[]` shows `—`; codes are upper-cased 3-letter chips. `variant="boxes"` sits under a film's poster in `Movie.tsx`; `variant="compact"` fills the "Pistas" column of `SeasonAccordion.tsx`, which also holds `106`'s `SearchSubtitlesButton`. `web` triggers no read and shows no failure.

## Detail pages are scoped, with a route-segment 404

`/movies/[id]` and `/shows/[id]` are structural twins. `api` returns `null` both for a nonexistent id
and for a title the caller does not own, and **these pages cannot and must not tell the two apart**.

- Validate the route param (`parseMovieId`, positive integers only) **before** fetching, in both the
  page component and `generateMetadata` — a non-numeric id reaches the API as `NaN` and surfaces as
  an uncaught 500, since it isn't one of the auth-error strings `redirectToClearSession` checks for.
- `generateMetadata` returns a fixed `UNAVAILABLE_METADATA` (Spanish, no title-derived text) for both
  an invalid param and a `null` result, so the browser tab cannot leak a title's existence.
- The unavailable page is a **segment-scoped** `not-found.tsx` per route, rendering
  `Recurso no disponible para este usuario` as a real HTTP 404. Deliberately not an app-wide 404 —
  `/users`'s `notFound()` is untouched.

Since `077-title-detail-three-column-layout`, both headers are three columns (stacked below `md`):
poster on the left; on the centre the heading (title, year, original language, `StatusBadge`), then a
film's file and magnet buttons, then the synopsis; on the right Refresh and Remove, then a film's
short switch, `ContentKindSelect`, `GrainModeSelect` (`092-film-grain-optimization`) and
`TitleLanguagesPanel` — grain sits below content kind on both pages. Both pages join `getPreferences()` into
their existing `Promise.all`, wrapped so a rejection yields `null` with `unstable_rethrow(error)` as
the catch's first statement — without it an expired session is swallowed and the panel stays
unmarked forever, with no error anywhere. The rows below the header are unchanged.

`/shows/[id]` renders `src/components/shows/Show.tsx` (`Movie.tsx`'s twin minus the acquisition
buttons — a series has none at that level, so its centre column is the synopsis alone), then one `SeasonAccordion.tsx` per season, the highest
`seasonNumber` expanded by default (computed once via `Math.max`, not per-season inside the loop).
Each episode row carries the same three buttons `Movie.tsx` uses (buscar / importar archivo / añadir
torrent).

**Since `059-season-pack-acquisition-ui`, each season header carries its own three acquisition
buttons beside "Temporada N"** — `src/components/shows/SeasonAcquisitionButtons.tsx`, a single
exported component (search, a **disabled** import-file with no handler at all, magnet — same icons,
sizes and title keys as `EpisodeRow`'s), rendered as a flex sibling of the toggle `<button>`, never
nested inside it — nesting would make a click on any of the three bubble into the toggle and
expand/collapse the accordion. `SeasonAccordion.tsx` builds the season target
(`{ kind: "season", season, showTitle, audioMandatory, audioLanguages }`) the same way it already
built an episode one, and feeds it to the same `SearchTorrentModal`/`ImportMagnetModal` instances —
no second set of modals. No other component was added to this file, which already carries
`EpisodeRow` as a known "one renderable component per file" exception (see that section below).

Since `057-content-kind-classification`, both pages also render
`src/components/media/ContentKindSelect.tsx` — a controlled `<select>` (built on
`src/components/form/Select.tsx`, options ordered from `src/types/media.ts`'s `CONTENT_KINDS`) that
reclassifies a title's `contentKind` (`LIVE_ACTION`/`ANIME`/`CGI`) via
`setMovieContentKindAction`/`setShowContentKindAction`. Unlike the shorts `Switch`, this control does
**not** use the `key`-remount-on-refusal trick (`shortSwitchKey`) — `Select` takes a controlled
`value`, so reverting on a refusal is just setting state back to the previous value; copying the
remount trick onto a controlled component would be dead code from day one.

Since `069-title-refresh` both pages also render `src/components/media/RefreshTitleButton.tsx`, bound to
`refreshMovieAction`/`refreshShowAction` and mounted before `RemoveTitleButton`. A `FAILED` outcome is
not an error: the action returns `{ success: true, catalog, mediaServer, promoted, demoted }`, the page
reloads with `router.refresh()`, and the button shows which step failed inline (`SKIPPED` shows no
warning). Only a thrown key (`error.media.refresh_in_progress`, not found, disabled) arrives as `{ error }`.

Since `022-download-status-tags` both pages also render `src/components/downloads/DownloadsPanel.tsx`
(rows from `getMovieDownloads`/`getShowDownloads` in `src/actions/downloads.ts`, joined into each
page's existing `Promise.all`), with `src/components/downloads/DeleteDownloadModal.tsx` on the
existing `Modal`/`useModal` pair. A row's three buttons (start/stop/delete — no force-start, out of
scope) are gated on `infoHash != null`, never on `kind`: `SourceKind` has two torrent values and
`kind` is hand-retyped with no codegen, so a row for an uploaded `LOCAL_FILE` racing alongside the
show's torrents renders with no buttons at all rather than a wrong one. No polling — a refresh
control re-reads via `router.refresh()`.

Since `053-downloads-panel-repair`, `DownloadsPanel.tsx` is the table shell only (headers, the
per-row map, the fixed-width `w-[14rem]` progress `<th>` that pins the column across every row
regardless of content — REQ-7's cross-row half). The row itself moved to
`src/components/downloads/DownloadRow.tsx` (the panel's only import from that directory) and the
progress bar to `src/components/downloads/DownloadProgressBar.tsx`, a `grid grid-cols-[1fr_auto]`
component the row instantiates twice per row (download, encode) — REQ-7's within-row half: the
track's column always gets whatever width is left after the label's own `auto` column, so the
label can never shrink it, and both instances measure identically by construction. `formatSpeed`,
`formatProgress` and `formatEncodeSpeed` live in `src/lib/format.ts`, not in either component — see
§ "One renderable component per file" below for the rule this split exists to satisfy.

Since `043-pipeline-status-normalization`, `Download.status` (and `Movie.status`/`Episode.status`)
is one of eight normalized values — `MISSING`/`QUEUED`/`DOWNLOADING`/`PAUSED`/`DOWNLOADED`/
`ENCODING`/`COMPLETED`/`ERROR` — derived server-side, never decided in `web`. `src/components/
status/StatusBadge.tsx` is the **single** status pill: `DownloadRow.tsx` and
`SeasonAccordion.tsx` both render it rather than each carrying its own `statusBadgeClass`, and
`Movie.tsx`/`Show.tsx` render it for the title-level status too. It maps a value to a color
(`COMPLETED` green, `ERROR` red, `MISSING` gray, everything else the pulsing in-progress blue) and
to its label via `useTranslations("status")` — the eight keys live in a `status` namespace in
`messages/{en,es}.json`, not under `errors` (they are display copy, not a keyed error). An
unrecognised value renders the raw string rather than crashing. `DownloadRow.tsx` draws two
progress bars per row (via `DownloadProgressBar`) from `download.downloadProgress`/
`download.encodeProgress` (0..100, `null` renders an empty track and `—`, never a spinner), the
second only when `download.compressionEnabled` is `true`. `Download.progress` was renamed to
`downloadProgress` in `043` — there is no back-compat alias.

**Per-file rows, since `095-season-pack-per-file-encode`**: `DownloadRow.tsx` shows a chevron (local, unpersisted state, collapsed by default) when `download.jobs.length >= 2` and then renders one `DownloadJobRow.tsx` per job after its own `<tr>`; the parent labels its overall progress `N de M` (`COMPLETED` over non-`DISCARDED` jobs). `DownloadJobRow` offers Retry on a retryable `ERROR` and Discard on `QUEUED`/`ENCODING`/`ERROR`, both gated on the parent being owned, not retired and not a race loser; Discard opens `DiscardJobModal.tsx`. `web` derives nothing: status, progress and `retryable` come from `api`. A `DISCARDED` parent offers only Delete (`isControllable` excludes it).

**Encode stop/resume, since `097-encode-stop`**: `DownloadRow.tsx` shows Stop on an `ENCODING` row (`canStop`, upload included) and Play on a `PAUSED` one without needing an `infoHash`; `DownloadJobRow.tsx` shows Pause (`stopEncodeJobAction`) on a `QUEUED`/`ENCODING` file and Play on a `PAUSED` one through the existing retry handler. `web` never tells an encode pause from a torrent pause.

**The Speed column, since `053-downloads-panel-repair`**: `DownloadRow.tsx` branches on the
derived `download.status === "ENCODING"` — never on `download.encodeSpeed != null` alone, since
that condition would silently change meaning the day `api` has any reason to populate both fields
at once — rendering `formatEncodeSpeed(download.encodeSpeed)` (FFmpeg's realtime multiplier,
`1.23x`) while encoding, `formatSpeed(download.downloadSpeed)` (bytes per second) otherwise. The
two formatters must never substitute for each other; see `docs/spec/graphql-contract.md`'s
`053-downloads-panel-repair` section for the full reasoning. `0` renders `0.00x`, never `—` — it is
a real multiplier at the start of an encode.

## Global downloads page and sidebar badge (`064-global-downloads-page`)

`/downloads` is a server page over `getDownloads()` rendering `DownloadsPanel` with `grouped`: rows are filtered (`063`), partitioned by `groupByTitle` (`lib/download-groups.ts`, keyed on `movieId`/`showId`, order-preserving, never sorted), sliced by page (10/25/50, default 10, one title = one element, state not persisted, page clamped at render time), and a `DownloadGroupHeader` shows only for groups with 2+ visible rows. Without `grouped` (the detail pages) the panel renders as before. `DownloadRow` gates start/stop/delete on `download.owned` and builds the season label from `download.showTitle`, so no page passes `showTitle` to the panel any more. The Downloads sidebar badge takes `getActiveDownloadCount()` from `(dashboard)/layout.tsx` through `AdminShell` to `AppSidebar`; it returns `0` on a non-auth error so the layout never throws, and it refreshes on `router.refresh()`.

## Last error and resume (`065-pipeline-error-resume`)

`DownloadRow` renders `DownloadErrorLine` when `download.lastError` is set (since `137` it adds a
hint under `error.encode.no_original_audio` pointing at the title's "Cambiar" modal): the stage label
(`downloads.panel.stage.*`) plus the message translated through `translateErrorKey`, the pure helper
extracted from `translateGraphQLError` (`lib/graphql-error.ts`) so the server and the client share one
key/params/fallback rule. `lastError.params` is a JSON string and is parsed inside a `try`, unlike
`extensions.i18n.params`, which is an object. Play on an `ERROR` row shows when
`owned && retryable` — `api`'s `retryable` is the only rule, never derived from `stage` or `key`. After
`error.download.retry_replaced`/`retry_superseded`/`retry_unavailable` the row calls `router.refresh()`
so it picks up `retryable: false`. The `errors` catalog now carries every `error.encode.*` key the
worker exports plus the `source.*` and `processJob.*` keys.

## Downloads panel filters and placement (`063-downloads-panel-filters`)

`DownloadsPanel.tsx` carries three single-select toggles (completed, working, error) left of Refresh, bucketed by `statusTone()` (`progress` is working; `missing` has no bucket). Badge counts come from the full `downloads` prop; a toggle only filters, never sorts, since `api` already orders by last activity. Clicking the active toggle clears it, and the panel is not keyed on its data so the choice survives `router.refresh()`. A season-pack row renders `download.showTitle` (since `064`, off the row itself) plus `seasonAccordion.seasonLabel` from `seasonNumber`, never `download.label`. Both detail pages render the panel inside the card's `space-y-6`, before search (films) and before the seasons (series). `Button` takes an optional `ariaPressed`.

## A replaced source reads as retired, not errored (`090-replaced-source-not-an-error`)

`Download.retiredAt` (non-null once a delivered source was replaced) is read only by `DownloadRow.tsx`
— `lib/status-tone.ts`, `StatusBadge.tsx` and `DownloadsPanel.tsx`'s filter bucketing are untouched by
this feature on purpose: a retired row arrives with whatever `status` it already derives to
(typically still `COMPLETED`/`SCANNED`), so those three already place and paint it correctly with no
new branch. `DownloadRow` adds a neutral `Badge` (`variant="light" color="light"`, never `"error"` or
`"warning"`) reading the new `downloads.panel.replaced` key (`Replaced`/`Reemplazada`) next to the
title when `retiredAt != null`, and both `canStart` and `isControllable` are forced `false` for that
row — no Play, no Stop, Delete still gated on `owned` alone.

## The calendar (`/calendar`, `062-release-calendar`)

`components/calendar/Calendar.tsx` is a read-only FullCalendar `dayGridMonth` (`@fullcalendar/core`,
`react` and `daygrid` only, pinned to 6.x — `react` 7 wants a different `core` than `daygrid`). Month
changes refetch through the `getCalendarEntries` server action via FullCalendar's function-valued
`events`; the URL stays `/calendar` and nothing navigates. The action returns `{ entries } | { error }`
rather than throwing, so the translated message survives a production build. Colours come from
`lib/status-tone.ts`'s `statusTone`, shared with `StatusBadge`, mapped onto the template's `fc-bg-*`
classes in `globals.css`. The page has no capability gate: a disabled media type is filtered by `api`. Since `093`, a film can come back as several entries with the same `mediaId`; the event id keeps `date` and `index`, and nothing is keyed by `mediaId` alone. The `(cine)`/`(digital)`/`(físico)` prefix comes from `releaseTypePrefix` in `lib/calendar-label.ts`, the one helper both the event title and `CalendarEventContent` call; `null` and `[]` give no prefix and an unknown enum value is skipped. The film's detail page renders its typed dates through `components/movies/MovieReleaseDates.tsx`, formatted through `formatDate` (UTC parts).

## The `AcquisitionTarget` union

`SearchTorrentModal.tsx`, `SearchTorrent.tsx`, `importMagnetModal.tsx` and `importFileModal.tsx` all
take a single `target: AcquisitionTarget | null` prop:

```ts
export type AcquisitionTarget =
  | { kind: "movie"; movie: Movie }
  | {
      kind: "episode";
      episode: Episode;
      showTitle: string;
      seasonNumber: number;
      audioMandatory: boolean;
      audioLanguages: Language[];
    }
  | {
      kind: "season";
      season: Season;
      showTitle: string;
      audioMandatory: boolean;
      audioLanguages: Language[];
    };
```

(`src/types/media.ts`.) This makes illegal states unrepresentable: the old `item`/`mediaType` pair
could disagree — an episode paired with `MEDIA_TYPE.MOVIE` — which is exactly how an episode id
reached a film mutation's `movieId` argument with no compile error. Each caller builds a `target`
locally (`Movie.tsx` for a film, `SeasonAccordion.tsx` for an episode or a season, setting
`activeTarget` **before** opening a modal — all three modals early-return `null` on a null target).
Follow this for any new acquisition entry point rather than reintroducing a bare id/type pair.

`Episode` is a single type, re-exported from `src/actions/shows.ts`. Import it from there, never
redeclare it.

**The `"season"` branch, `FileAcquisitionTarget`, and `src/lib/acquisition-target.ts`
(`059-season-pack-acquisition-ui`).** `FileAcquisitionTarget` is the full union since `068-season-multi-file-upload`
(which supersedes `059` REQ-2: a season now has its own upload modal, `ImportSeasonFilesModal.tsx`,
one tus upload per file over an upload session). The single-file `importFileModal.tsx` and
`createUploadTicketAction` (`src/actions/uploads.ts`) still take `SingleFileAcquisitionTarget =
Exclude<FileAcquisitionTarget, { kind: "season" }>` — a season target reaching
`movieId: undefined, episodeId: undefined` is a type error, not a runtime guard. The season modal
runs up to 4 uploads at once with one pause/resume over the whole batch, and sends `mediaSourceId` +
`filename` as tus metadata, never `movieId`/`episodeId`; its actions are
`startSeasonUploadAction`/`createSeasonUploadTicketAction`/`finishSeasonUploadAction`, and cancelling
deletes the session through the existing `deleteDownloadAction`.
`src/lib/acquisition-target.ts` holds the two helpers that used to be a three-way ternary copied
across `SearchTorrent.tsx`/`SearchTorrentModal.tsx`/`importMagnetModal.tsx`/`importFileModal.tsx`:
`isAcquisitionTargetCompleted(target)` (film/episode `status === "COMPLETED"`, season `some episode
COMPLETED`) and a label builder taking a season-label formatter as an argument, since `src/lib`
cannot call `useTranslations`. Both `switch` exhaustively on `kind` with no `default`, so a fourth
kind fails to compile rather than silently falling through. `AcquisitionResult`'s success branch is
`{ success: true }` with no payload — `addTorrentToSeason`/`addMagnetToSeason` return a `Season`,
which has no `status`, and every caller already refreshes the page rather than reading `id`/`status`
off a success.

## Torrent ranking heuristic (`036-torrent-ranking-heuristic`, moved to `api` by `073-automatic-episode-acquisition`)

`web` no longer owns a comparator: `src/lib/torrent-ranking.ts` was deleted. `searchTorrents` now
returns, on every row, a non-null `ranking` (numeric rank plus a human-readable label per
criterion), `candidate` (survived every veto and sits in the best resolution tier) and
`candidateRank` (1-based position among candidates, `null` otherwise — normal data, never an error
and never coerced to 0). Rows arrive in the indexer's order. `SearchTorrent.tsx`'s "Best candidates"
toggle filters on `candidate` and sorts on `candidateRank`; toggled off it shows the response as-is.
It passes the modal's own target (`movieId`, `seasonId` or `episodeId`, at most one) to
`searchTorrentsAction`, and `api` resolves the language requirement, preferred groups and the
cinema-capture veto from that target and the caller's preferences — `web` assembles none of it, and
no longer fetches `/preferences` for the modal. A `*_NOT_FOUND` error from the search lands in
`searchError` with the modal open, never as an empty list.

The algorithm, its vetoes, the lexicographic ordering and the mandatory-audio-language rules
(`036`'s spec, `services/api/src/indexer/ranking.ts`) are documented in `services/api/CLAUDE.md`.
Do not reintroduce a comparator here: the automatic sweep and this modal must agree on "best", and
they can only do so from one implementation. The labels stay format identifiers (`HEVC`, `HDR10`,
`UHD BluRay Remux`), identical in every locale; `sourcePromoted` still renders as the small arrow
next to the source chip.

## Language pickers: `LanguagePickerField`, three call sites

`src/actions/languages.ts` follows the standard server-action shape; `getLanguages` uses
`redirectToClearSession`. The four per-title actions
(`set{Movie,Show}PreferredTrackLanguagesAction`) and the two per-title `audioMandatory` actions
(`set{Movie,Show}AudioMandatoryAction`) use `redirectIfUnauthenticated` (see the auth section).
**`src/components/media/LanguagePicker.tsx` is gone as of `039-per-title-language-split`** — its
`<form>`-per-picker, own-submit-button shape stopped fitting once a single _Guardar_ needed to fire
several mutations at once (`/preferences` first, `021-user-preferences`; a title's two language
lists plus its `audioMandatory` checkbox since `039`). `src/components/preferences/
LanguagePickerField.tsx` is its controlled replacement and now the **only** picker widget in the
codebase: same dual-pane visual (a scrolling left pane of toggle buttons, grouped by shared `iso2`
into a non-selectable heading with its variant rows beneath whenever more than one row shares it —
the grouping is derived from the `options` array, never a hard-coded list of which languages carry
variants — and a right pane showing the chosen set as removable `ui/badge/Badge.tsx` badges, one
state value backing both so a badge removal and an entry untick can never disagree), but it takes
`value`/`onChange` instead of owning a `<form>`, an action, or a save button of its own — the parent
component's single submit owns all of that. Entries are real `<button type="button" aria-pressed>`,
not `role="listbox"` (NFR-5 of `030-language-regional-variants`).
`src/components/form/MultiSelect.tsx`, the control `030` replaced in Settings, stays in the
repository unused — deleting it was explicitly out of scope then and still is.

**Three call sites, all Client Components, all the same "fire N mutations with one `Promise.all`,
revert only the field that failed" shape** (established by `PreferencesForm.tsx`,
`021-user-preferences`):

- `/preferences`'s `downloadLanguages` tab (`PreferencesForm.tsx`) — two `LanguagePickerField`s
  (audio, subtitle) plus, since `039`, a `Checkbox` for `UserPreferences.audioMandatory` inside the
  audio column, saved together with the rest of that screen's now-seven-entry `Promise.all`.
- `src/components/media/TitleLanguagesPanel.tsx` (new in `077`) — where a title's audio and subtitle
  preference is _shown_: read-only effective values, each category marked as inherited from
  `/preferences` on its own flag, language names through `Intl.DisplayNames`, and a Change button that
  opens `TitleLanguagesModal.tsx`, which hosts `TitleLanguagesForm.tsx` (new in `039`, the per-title
  twin of `PreferencesForm`'s tab: two `LanguagePickerField`s under one _Guardar_ plus the
  `audioMandatory` `Checkbox`, submitting `set{Movie,Show}PreferredTrackLanguagesAction` and
  `set{Movie,Show}AudioMandatoryAction` together). Since `137` a second `Checkbox`, "Permitir
  codificar sin el audio original" (`Movie`/`Show.allowMissingOriginalAudio`, the caller's own value),
  is the fourth member of that `Promise.all` (`set{Movie,Show}AllowMissingOriginalAudioAction`); a
  failed save shows the inline error and reverts the box. The form fires `onSaved` only when all
  actions succeed; the modal closes and the panel calls `router.refresh()`. A refusal keeps the modal
  open. Do not lift the form's state above the modal: `Modal` returns `null` when closed, and that
  unmount is what discards an abandoned selection. `Movie.tsx` and `Show.tsx` each render one panel;
  `Show.tsx` stays a Server Component.
- `src/lib/effective-languages.ts` (new in `077`) is the one authority for the effective-language
  merge in `web`: a title with no audio of its own inherits the caller's audio languages _and_
  `audioMandatory` together, subtitles inherit independently, each with its own inherited flag.

**The installation-wide `default_languages` setting is untouched on the `api` side but has no `web`
editor any more**: `021-user-preferences` REQ-6 deleted `DownloadPanel.tsx`, `SettingsForm`'s Descarga
tab, and `updateDefaultLanguagesAction`/`ALWAYS_SENT_STRING_KEYS` from `src/actions/settings.ts` — the
`default_languages` row in `settings` keeps whatever value it already held and keeps feeding
`getEncodeJobDetails`'s merge (`services/api/CLAUDE.md`'s `process-jobs/`), unsplit by kind even after
`039` split everything downstream of it. `SettingsForm` shows six tabs with no Descarga — a sixth,
_Programación_ (`035-scheduled-tasks`), was added after this to hold the four scheduled tasks'
enable toggle and cron field, each saved through the same `updateSettings` as every other tab
(`schedule_<id>_enabled`/`schedule_<id>_cron` in `EDITABLE_KEYS`/`BOOLEAN_KEYS`), plus a
`useTransition` "Ejecutar ahora" per task calling `runScheduledTaskAction` outside the form.

**A seventh tab, _Environment_ (`055-environment-panel`), is read-only and structurally different
from the other six**: it renders `EnvironmentPanel.tsx` as a **sibling of `SettingsForm`'s
`<form>`, not a child**, and the tab-switch logic gives the `<form>` itself `hidden` while
Environment is active — it never conditionally _renders_ the form. The other six panels are all
mounted at once inside one shared `<form>` and switched with `hidden` for exactly the reason this
extends to the form itself: `FormData` reads the DOM, so unmounting the form would silently drop
every unsaved edit on the other six tabs the moment a user visits a tab that isn't one of them.
Hiding the form on this tab is also what removes the _Guardar_ button from a screen with nothing to
save — that button is the form's last child. `EnvironmentPanel` takes the `environmentInfo` query
result plus two values the query deliberately does not carry — `process.env.PUBLIC_UPLOAD_URL` and
`process.env.DOMAIN`, both read directly in `page.tsx`'s Server Component — since comparing this
container's own `PUBLIC_UPLOAD_URL` against `api`'s `expectedUploadEndpoint` is the entire point of
the tab and `api` must not be given that variable (see `docs/spec/graphql-contract.md`'s `055`
section).

**`Movie`/`Show`'s `audioLanguages`/`subtitleLanguages` replace the single `preferredLanguages`
field** `039-per-title-language-split` removed (not deprecated) — see
`docs/spec/graphql-contract.md` for the full contract delta.

**The Media Server tab's "Re-sync" control is the same kind of exception** (`034-jellyfin-library-reconciliation`),
by a different mechanism: `MediaServerFields.tsx`'s `MediaServerIndexPanel` is not a nested `<form>`
(still invalid HTML) but a plain `useTransition` + `@/components/ui/button/Button` click handler
calling `resyncMediaServerIndexAction()` directly — `Button` already defaults to `type="button"`, so
nothing here can accidentally submit `SettingsForm`'s main form the way a raw `<button>` would
(it defaults to `type="submit"`). `getMediaServerIndexStatus()`/`resyncMediaServerIndexAction()` live
in `src/actions/media-server.ts`, beside the existing `getMediaServerOptions()`. The syncedAt
timestamp is rendered only after mount (`useEffect`-gated) — local time depends on the runtime's
timezone, and formatting it during SSR produces a hydration mismatch between the container and the
viewer's own timezone.

## Date format (`096-date-format`)

No component formats a date with `toLocaleDateString`/`toLocaleString`. `lib/format.ts`'s `formatDate`
(UTC parts, for calendar days) and `formatDateTime` (local parts plus 24-hour `HH:mm:ss`, for the
Settings stamps) build `DD/MM/YYYY`/`MM/DD/YYYY` from plain `Date` getters, always zero-padded. The
order is resolved once per request in `(dashboard)/layout.tsx` — `User.dateMonthFirst` →
`getDefaultDateMonthFirst()` (installation, `null` on any error, never redirects) →
`MONTH_FIRST_BY_LOCALE[locale]` in `i18n/locales.ts` — and reaches client components through
`context/DateFormatContext.tsx`'s `useDateMonthFirst()`. The two pickers are in Settings → General
(`date_month_first`, in `BOOLEAN_KEYS`) and `/preferences` (`setDateMonthFirstAction`).

**The listing queries deliberately do not select `audioLanguages`/`subtitleLanguages`/
`audioMandatory`.** They are `api` field resolvers that only run when selected — `getMovieById`/
`getShowById` select them, `getMovies`/`getShows` must not, or 200 rows become hundreds of extra
queries.

## Two per-user settings screens (`021-user-preferences`)

`/settings` ("Ajustes") is installation-wide config, admin-only since `029-settings-screen-tabs`
(`notFound()` for a non-admin, both the sidebar and page level). `/preferences` ("Preferencias") is
per-user, and **deliberately carries no admin check anywhere** — it renders in full for every
signed-in user, admin or not, because everything on it is scoped to the caller by the `api` resolver
(`Query.preferences`/`Mutation.set*` never take a user id). `src/app/(dashboard)/preferences/page.tsx`
is a Server Component fetching `Promise.all([getCurrentUser(), getPreferences(), getLanguages(),
getTorrentGroups()])` and rendering `PreferencesForm.tsx` — **one tabbed Client Component, one shared
_Guardar_, not the one-card-per-section layout this section used to describe.** Four tabs (`general`,
`downloadLanguages`, `movies`, `shows`), all mounted at once and switched with `hidden` (never
unmounted, so tab-switching never resets unsaved edits); pressing _Guardar_ fires every field's
mutation together via one `Promise.all`, reverting only the field whose result carried an error —
seven mutations as of `039-per-title-language-split` (`setUiLocale`, `setPreferredTrackLanguages`
×2, `setAllowCinemaReleases`, `setAudioMandatory`, `setPreferredTorrentGroups` ×2). The `movies` tab
decides between its empty state and `TorrentGroupPickerField` (a sibling of `LanguagePickerField`,
not a generalization of it) on `options.length === 0`, **before** the picker is ever referenced in the
render tree: an empty catalog must never reach a form that could submit an empty "clear my selection"
write by accident. Since `044-settings-screen-polish` the picker itself was never scope-aware — it
only ever read whatever `options`/`value` its caller passed — but the catalog it's fed **is** now one
flat, unscoped list (`torrentGroups` lost its argument; `TorrentGroup` itself lost `scope`), offered
identically on the `movies` and `shows` tabs; only `UserPreferences.movieTorrentGroups`/
`showTorrentGroups` and the `setPreferredTorrentGroups(scope, ids)` write stay scope-specific, so the
same group can be one user's Movies pick and someone else's (or the same user's) Series pick.
Both nav entries — sidebar (`AppSidebar.tsx`'s `baseNavItems`, the array every signed-in user gets,
not the `isAdmin` spread beneath it) and the header (`UserDropdown.tsx`, beside the pre-existing
_Ajustes_ item) — show _Preferencias_ unconditionally and _Ajustes_ only where each surface already
gated it. The header menu's _Ajustes_ item was never admin-gated before this feature and still isn't
— a pre-existing inconsistency with the sidebar's admin-gated copy, deliberately left alone.

## Library listings: two parallel screens, not one parameterized one

`/movies` and `/shows` are deliberately **separate** implementations (`getMoviePage()` +
`components/movies/Movies.tsx`, `getShowPage()` + `components/shows/Shows.tsx`). This is the opposite of
`SearchContainer` above and is not an oversight: `api` exposes `movies` and `shows` as two sibling
queries with two independent types. Do not merge them; the duplication is cheaper than the parameter.

What _is_ shared is the rendering: both pass rows to `src/components/media/MediaList.tsx`, which takes
a `mediaType` prop and already produces the right Spanish empty state for each. Never pass a custom
`emptyMessage` (the one exception, `117`: `media.library.emptyFilter` when the possession filter is not All), never fork `MediaList`/`MediaCard`.

**Paging, filter and view (`117`).** The pages read `moviePage`/`showPage` through `src/actions/library.ts`; the state is `page`/`pageSize`/`filter`/`view` in the URL, parsed by the pure `src/lib/library-params.ts` (`normalize`, `libraryHref`, which is idempotent so a correction never loops). A bad value redirects server-side to the canonical URL, as does a page `api` clamped. View and page size are also kept in the `perceptor_library_display` cookie (`"<view>:<pageSize>"`, written by the `setLibraryDisplay` server action, never from a render). `LibraryToolbar` (client, props only), `LibraryPager` (links) and `MediaTable` (list view) live in `components/media/`; `LanguageChips` is the one chip rendering, shared with `FileTrackLanguages`. A listing selects no per-row field resolver.

**Both list components are Server Components, not client fetches** — `async function` components that
`await` their action during render, no `"use client"`, no `useEffect`. An earlier client-fetching
version served the empty state first and repainted after hydration on every navigation. Consequences:
they call `redirectToClearSession` (see the auth section), and a non-auth error is logged with
`console.error` and swallowed to `[]` rather than thrown — there is no `app/(dashboard)/error.tsx`, so
an uncaught throw would surface Next's default error screen instead of the shared empty state.

**`MediaCard` resolves its detail `href` from the `mediaType` prop, not a payload field.** Neither
`Movie` nor `Show` has ever carried a `type` field; do not add one to solve a routing decision that is
already solved, and do not resolve `href` off `item.type`.

## Music (`/music`, `125-music-catalog`)

Music is a sibling area, not a third `mediaType`. Everything in it is hidden while
`mediaCapabilities.musicEnabled` is false:

- the "Mi música" sidebar entry;
- the Artistas/Álbumes sections on `/search`;
- the `/music`, `/music/artists/[id]` and `/music/albums/[id]` routes, which all call `notFound()`.
  Unlike `/movies/[id]`, the detail pages are gated too.

The removals still work while music is off, but only through the API, since the pages are gone.

**Actions and URL state.**

- **Actions.** Calls go through `src/actions/music.ts`. Render-time reads use
  `redirectToClearSession`. Client-called actions use `redirectIfUnauthenticated` and return a result
  union.
- **Search.** `/search` runs `searchMusicForPage` in parallel with the films/series call, each in its
  own `try`/`catch`. A music failure shows only inside the music area, and `type_disabled` drops the
  sections silently.
- **Library URL.** `/music` keeps `view`/`sort`/`genre`/`page`/`pageSize` in the URL, parsed by
  `src/lib/music-params.ts`. A bad value redirects to the canonical URL. `sort` and `genre` live only
  with `view=ALBUMS`.
- **Cookie.** View, sort and size are remembered in a sibling cookie, `perceptor_music_display`
  (`VIEW:SORT:pageSize`), written only by the `setMusicDisplay` action. It is never shared with
  `117`'s `perceptor_library_display`, which has a different `view` vocabulary.

Since `125` 0.2.0, `/music` lists downloaded albums only (`api` filters; `web` changes just the empty-state copy). The artist page's groups are `ArtistAlbumGroup` client accordions (`src/lib/music-artist-groups.ts` holds `isDownloadedAlbum`, `groupOf`, `groupAlbums`): the header shows `N de M bajados` and a Bajado/Todo filter, open on Bajado when the group has a downloaded album, closed on Todo with Bajado disabled otherwise; the first group is always open.

Since `125` 0.6.0, the artist page orders each group newest first with `compareNewestFirst` (`src/lib/music-artist-groups.ts`: `firstReleaseDate` padded to a day, else `year-01-01`, undated last, then title A to Z, then id; `Aparece en` too). An own-album card shows its genres as small `MusicGenreChips` under the status badge and no artist name; an `Aparece en` card keeps the name. A grid/list switch (`ArtistAlbumView`, a client provider above the groups) is remembered in the `perceptor_music_artist_view` cookie (`src/lib/music-artist-view.ts`): the page reads it with `cookies()` and passes `initialView`, the browser writes it through `document.cookie`, and anything but `list` reads as `grid`. Each `ArtistAlbumGroup` item carries a `card` and a `row` (`AlbumRow`) and renders by the provider's view; open and filter state are untouched.

**No `MediaCard`/`MediaList`/`MediaResultAction` for music.** They route by `mediaType`, and music
has none. Music has its own components in `src/components/music/`:

- `ArtistCard`/`AlbumCard`, with flat props plus an optional `href`/`action`;
- `MusicCover`, which falls back to a placeholder when there is no cover or it fails to load.
  Since `130` it also takes `sources` (ordered `{ src, fit }` candidates, advancing on `onError`), a
  `placeholder` (`disc` or `artist`) and `onExhausted`; a bare `src` behaves exactly as before. Artist
  images (`MusicArtist.logoUrl`/`thumbUrl`) go through `src/lib/artist-image.ts`'s
  `allowedArtistImage` (https on `assets.fanart.tv`/`r2.theaudiodb.com`, both in `next.config.ts`
  `remotePatterns`): `ArtistCard` tries thumb → logo → microphone, and the artist page's
  `ArtistHeader` tries logo with the name as a visible heading below it → thumb beside the name → name only, today's
  `PageBreadcrumb`. Since `130` 0.2.0 the `/search` artist cards pass the same pair from
  `searchMusic` (`null` until `api`'s background lookup lands; no polling). Settings → Música's `MusicArtworkPanel` edits `fanart_client_key`
  (since `133` the one fanart.tv key the installation uses, no project key behind it) and
  `theaudiodb_api_key` (`133`, seeded with TheAudioDB's public `123`), both clearable secrets in
  `actions/settings.ts`'s `CLEARABLE_KEYS` — empty means that provider is never asked;
- `MusicLibraryPager`, a copy of `LibraryPager`'s markup, because its props are tied to
  `LibraryState`;
- `RemoveMusicButton`, with its own confirmation. `RemoveTitleModal` needs `otherOwners`, and music
  has no owner count.

Covers come from `coverartarchive.org`, which redirects to `*.archive.org`. Both hosts are in
`next.config.ts` `images.remotePatterns`. The album page swaps `front-250` for `front-500` through
`src/lib/music-cover.ts`.

Since `128`, Settings → Medios has the `path_music` folder (disabled while music is off) and the Música tab has `MusicLibraryPanel` (the layout `Select`, labelled with an example path, and the compilations folder), and since `138` `MusicTagsPanel` (`music_cover_size` input; "Un género"/"Varios géneros" radio with `name=""` and a hidden `music_genres_max`, 1 or the 2–10 maximum shown only in multi mode); since `153` `MusicTagsPanel` also has the `music_cover_quality` input and the tab ends with `MusicCoverReworkBlock` (outside the settings form; confirmation, then `router.refresh()` every 4 s while the rework is `QUEUED`/`RUNNING`), and `AlbumRetagStatus` labels a `coverOnly` retag as a cover update; `TrackList` shows a track's `artistCredit` when it differs from the album artist and, for an admin, its `libraryPath` (api nulls it for anyone else); the three `error.music.file_*` keys render through `DownloadErrorLine` like `127`'s.

## Music acquisition (`126-youtube-music-acquisition`)

Downloading music from YouTube Music. Every call goes through `src/actions/music.ts`
(`acquireMusic{Album,Track,Artist}Action`, `getMusicTrackCandidatesAction`,
`setMusicTrackYoutubeAction`), `src/actions/downloads.ts` (`retryMusicTrackDownloadAction`,
`discardMusicTrackDownloadAction`) and `src/actions/youtube-cookies.ts`.

- **Triggers.** The album page has `AcquireAlbumButton`, the artist page has `AcquireArtistButton`,
  and `TrackList` has `AcquireTrackButton` on a `MISSING`/`ERROR` track. All three are for owners
  only. Each one first shows `YoutubeNoticeModal`, the REQ-15 terms notice, unless the
  `perceptor_youtube_notice` cookie (`src/lib/youtube-notice.ts`, one year) already reads
  `accepted`. The notice is per browser, not per user.
- **Correction.** `TrackCorrectionButton`/`TrackCorrectionModal` list the stored candidates (score,
  kind, duration, thumbnail) and take a pasted YouTube link. Refusals render inside the modal, and
  the modal stays open.
- **Edition switch.** Since `151` a switch replaces the album: `EditionModal` shows
  `AlbumReplaceWarning` (`variant="switch"`, its own copy) when `libraryFileCount > 0 || acquisitionInFlight` or after
  `album_replace_required`, and only that step's confirm sends `force: true`. Every other refusal is
  inline. `AlbumCleanStatus` reads `lastClean.switchAfter`/`switched` the way it reads
  `removeAfter`/`removed`.
- **`/downloads`.** A music source is one `DownloadRow`, detected by `musicAlbumId != null`. Its
  children are `MusicTrackDownloadRow`, one per track. Retry appears only on a retryable `ERROR`;
  Discard appears for any owner and goes through `DiscardMusicTrackModal`. The parent shows `N de M`.
  While the queue is held, it shows the `error.music.youtube_blocked*` line once, not once per
  track. Stop, Play and Delete reuse the film/series controls, and `DeleteDownloadModal` names the
  album.
- **Settings.** The admin-only Música tab is `MusicPanel`. It uploads the `cookies.txt` as text,
  shows whether cookies are stored and when, and removes them through `RemoveYoutubeCookiesModal`.
  The cookies themselves never come back to `web`. `EnvironmentPanel` shows the running yt-dlp
  version, as reported by `music`.
- **Status.** Track and album status arrive as `String!`, the same as `Movie`/`Episode`
  (spec `126` Amendments 0.1.1). `StatusBadge` renders them unchanged.
- **Conversion (`127-music-audio-format`).** A downloaded track reads `ENCODING` until the worker's
  conversion finishes. It falls to the safe default everywhere: `TrackList` offers no acquire and no
  correction, `DownloadRow`'s `MUSIC_STOPPABLE` leaves it out (Stop never interrupts a conversion),
  and `MusicTrackDownloadRow` shows the badge with no progress bar. `TrackList` shows
  `MusicTrack.audioConversion` under the badge (Convertido / Reempaquetado / Original, an unknown
  value raw) whenever it is non-null. `api` returns it only to an admin, so `web` does not gate it.
  The format and conversion switch live in `MusicFormatPanel`, inside the Settings form on the
  Música tab.

## Spotify playlists (`129-spotify-playlist-import`)

Importing a public Spotify playlist into music. Every call goes through
`src/actions/music-playlists.ts`: `getMusicPlaylists`/`getMusicPlaylist` are render-time reads
(`redirectToClearSession`; `null` on `type_disabled`/`not_available`, which the pages turn into
`notFound()`), and the client actions (`importMusicPlaylistAction`, `syncMusicPlaylistAction`, `downloadMusicPlaylistAction`,
`removeMusicPlaylistAction`, `setMusicPlaylistEntryTrackAction`, `restoreMusicPlaylistEntryAction`)
return `{ success: true, … } | { error, errorKey }`, where `errorKey` is narrowed to the keys
spec `129`'s error table allows for that operation (`MUSIC_PLAYLIST_ERROR_KEYS` in
`src/types/music.ts`) and `null` for anything else.

- **YouTube (`161`).** The same bar routes a YouTube host to `importYoutubeLinkAction`: a playlist link (`isYoutubePlaylistLink`) first asks in `YoutubeListKindModal` whether it is a record (`asAlbum: true`, listed like an album link) or a playlist (opens `/music/playlists/<id>`), an album link (`isYoutubeAlbumLink` in `src/lib/youtube-playlist-link.ts`) registers only and lists under the bar in `YoutubeAlbumImportList` (READING/FAILED, Actualizar, Descartar). The album page shows `DiscYoutubePlaylistInput` under the track list heading or each `Disco N` for owners; a disc with files asks `AlbumReplaceWarning variant="disc"` first and resends with `force`. A playlist card links its source (`music.playlists.source.*`).
- **Review table (`162` 0.4.0).** `DiscYoutubePlaylistInput` opens `DiscVideoReviewModal` from
  `AWAITING_REVIEW` and from `AWAITING_CONFIRMATION` (`Revisar cortes`). The rows come from
  `reviewSegments` (`toleranceMs` only from `api`); parsing, propagation, marks and suggestions
  are pure in `src/lib/disc-video-review.ts`, which imports only `./music-duration`. The ▶ links
  open `youtube.com/watch?v=<id>&t=<s>s` in a new tab; the page makes no request to YouTube.
  `confirmMusicAlbumDiscVideoSegmentsAction` sends every row, with `acceptOutOfWindow` from the
  checkbox; a refusal keeps the modal open and the edits.
- **Import.** `PlaylistImportBar` sits above the library on `/music`. It shows `YoutubeNoticeModal`
  first only for a Spotify track link (`isSpotifyTrackLink` in `src/lib/spotify-link.ts`), the one
  link that still downloads at once. It keeps the pasted text on any error, and navigates to
  `/music/playlists/<id>` on success. `MusicLibraryToolbar` carries the "Playlists" link.
- **Album and track links (0.2.0).** The bar now calls `importSpotifyLinkAction(url)`, which sends
  `importSpotifyLink` and returns `{ success: true, href }` (`/music/playlists/<id>` for `PLAYLIST`,
  `/music/albums/<albumId>` for `ALBUM`/`TRACK`) or the narrowed error plus `artist`/`name` read from
  `extensions.i18n.params` (set for `spotify_album_no_match` and `playlist_no_match`). The button stays
  busy until it answers (an album or track resolves against MusicBrainz first); errors render inline,
  the pasted text is kept, and the two no-match keys add a "Buscarlo a mano" link built with
  `playlistEntrySearchHref(artist, name)`, never from the pasted URL. `importMusicPlaylistAction`
  stays but the bar no longer uses it.
- **List and page.** `/music/playlists` renders `PlaylistCard`s from `musicPlaylists`, which never
  selects `entries`. `/music/playlists/[id]` validates the param like `/lists/[id]` and has its own
  segment `not-found.tsx`. Its header has the sync-state badge (`PlaylistSyncStateBadge`), the stored
  `lastError` through `DownloadErrorLine`, "Ver en Spotify", `DownloadPlaylistButton` (0.3.0: YouTube notice
  first; disabled while `SYNCING` or with nothing left to download), `PlaylistSyncButton` (errors
  inline, the entries stay on screen) and `RemovePlaylistButton` (its confirmation says
  albums and downloads stay). `DiscographyPendingNotice` takes an optional `message` and doubles as
  the "still syncing" notice. Refresh is manual, never polled.
- **Uploaded cover** (`174`). `MusicCover` renders a `/`-relative `src` `unoptimized` (the image optimizer fetches without the user's cookies); `app/(dashboard)/music/albums/[id]/cover/route.ts` answers `image/jpeg` from `musicAlbumUploadedCover(id, 500)` (404 for a non-numeric id, no cover or any error) and is what `MusicAlbum.coverUrl` points at when an upload exists. `AlbumCoverButton` (owner column of the album page) pre-checks size, squareness and the 150 px minimum in the browser, sends the file base64 through `actions/music-album-cover.ts`, shows a keyed API error inline and keeps the dialog open, and offers a confirmed reset while `coverUploaded`.
- **Covers.** Spotify covers come from several CDN hosts, so `MusicCover` takes `unoptimized` for
  them instead of listing hosts in `images.remotePatterns`.
- **Entry rows.** `PlaylistEntryRow` picks one variant: removed from library (the album without a
  link, "Lo sacaste de tu biblioteca", `PlaylistEntryRestoreButton`), matched
  (album link, `StatusBadge`, "Elegido a mano", a refused download's `lastError`), unmatched (`DownloadErrorLine`, plus a `/search`
  link for `playlist_no_match`), or pending. A `MATCHED` entry whose `track` or `album` is `null`
  renders as pending. The `/search` prefill comes from `src/lib/music-playlist.ts`, which collapses
  Spotify's no-break spaces and URL-encodes the text.
- **Correction.** `PlaylistEntryCorrectionModal` searches with `searchMusicForPage`, adds an album the
  caller does not hold with `addMusicAlbumAction`, lists its tracks with `getMusicAlbum` and submits
  the row's own `position` and `spotifyTrackId`. `not_available` and `playlist_entry_not_found` stay inside the dialog, and
  the latter also shows `PlaylistSyncButton`.

## Music by torrent (`131-music-torrent-acquisition`)

An album can also be acquired from a torrent. Every call goes through `src/actions/music-torrents.ts`
(`searchMusicTorrentsAction`, `addTorrentToMusicAlbumAction`, `addMagnetToMusicAlbumAction`,
`getMusicTorrentFilesAction`, `setMusicTorrentFilesAction`), shaped like `actions/music.ts`:
`{ success … } | { error, errorKey }`. `web` ranks, preselects and matches nothing; it only displays
`format`, `pack`, `candidate`/`candidateRank` and `awaitingFileSelection`.

- **Search modal.** `SearchMusicTorrentButton` + `SearchMusicTorrentModal` sit on the album page for
  owners. The layout is copied from the film `SearchTorrentModal`, not shared with it (music rows have
  no `ranking`). The query is prefilled from artist and title; "Mejores candidatos" is on by default;
  a magnet field sits at the bottom. No `YoutubeNoticeModal` here (NFR-8). Errors render inline (there
  is no toast system) and the modal stays open; `album_source_busy` opens `ReplaceMusicSourceModal`,
  whose Confirm repeats the add with `force: true`.
- **File picker.** `MusicTorrentFilesButton` + `MusicTorrentFilesModal` + `MusicTorrentFileTree`
  (tree built by `src/lib/music-torrent-tree.ts`), shown while `awaitingFileSelection`: on the
  `/downloads` row and on the album page, which finds that source by filtering the existing
  `downloads` query (the contract has no per-album field). `torrent_no_audio_selected` stays inline;
  `torrent_selection_closed` closes and refreshes.
- **`/downloads`.** A music row whose `kind` is `TORRENT_SEARCH`/`TORRENT_FILE` is a torrent (since
  `132`; not `infoHash != null`, which reads `null` once the torrent is retired and would hide the
  unmatched list): `DownloadRow` shows the torrent progress bar and speed, the picker button and a
  `<details>` list of `unmatchedFiles`. Controllability still keys on `infoHash != null`.
  Since `165`, a non-empty `assignableFiles` swaps that list for `MusicTorrentManualMatch`: one track
  select per file over the `not_in_torrent` children, a confirmation dialog warning that the length is
  not compared, and `assignMusicTorrentFilesAction`; `web` decides no eligibility and the track row
  shows "Asignado a mano" when `matchedByHand`.
  `MusicTrackDownloadRow` shows the parent's `downloadProgress` while a track is still
  `QUEUED`/`DOWNLOADING`/`PAUSED` (before the scan). The stored keys render through
  `DownloadErrorLine`.
- **YouTube refusals.** `error.music.album_torrent_active` needs no branch: `AcquireAlbumButton`,
  `AcquireTrackButton` and `TrackCorrectionModal` already render any translated refusal inline.
- **Settings.** The Música tab has `MusicTorrentFallbackPanel` (`music_torrent_fallback_enabled`, a
  `Switch` + hidden input in `BOOLEAN_KEYS`, sent on every save). It is disabled while music is off:
  `SettingsForm` owns a live `musicOn` state fed by `MediaManagerPanel`'s `onMusicEnabledChange`, since
  the music switch lives on another tab. Disabling keeps the hidden input at its stored value. The
  indexer catalog labels `IndexerMediaCategory.MUSIC` (`indexers.modal.categories.MUSIC`).
- **Shared albums (`132-music-torrent-shared-albums`).** The artist page has a "Buscar torrent"
  button (followed artists only) opening `SearchMusicTorrentModal` in artist mode: picking a result
  or magnet leads to `MusicAlbumChecklist` (owned, not `COMPLETED` albums, none ticked) and the
  plural `addTorrentToMusicAlbums`/`addMagnetToMusicAlbums`; `albums_source_busy` goes through
  `ReplaceMusicSourceModal`. The file picker groups the tree by `albumTitle` ("Sin asignar" last, no
  header when every file has one album). Since 0.2.0 `api` selects a shared torrent's files by
  itself when every ticked album has its folder, so the picker opens less often; when it does and
  `musicTorrentAlbums` lists two or more albums, every folder `audioFolders` names (holds audio, and
  is not the folder holding the whole torrent) carries `MusicTorrentFolderAlbumSelect` (unscanned
  albums plus "Sin asignar"; disabled, showing the album, for a folder held by a scanned one).
  A change regroups locally through `applyFolderChoices`, ticks that folder's audio and `.cue`
  files for an album, and Confirm sends the changed folders (no trailing slash) as `folderAlbums`;
  `torrent_albums_without_audio`/`torrent_folder_assignment_invalid` stay inline. Each sharing
  album keeps its own `/downloads` row:
  `DownloadRow` shows "Compartido con: …" from `Download.sharedWithAlbums`, and Stop/Play on such a
  row open `SharedMusicTorrentModal` first, since they act on the torrent for every album.

## Additional music catalogs (`140-music-additional-catalogs`)

- **Source badges.** `CatalogSourceBadge` names the catalog a music row comes from (linking to
  `sourceUrl` when there is one) and the other catalogs in `alsoIn`.
- **Add by reference.** `addMusicArtistAction`/`addMusicAlbumAction` take a
  `{ source, sourceId }` (`MusicCatalogReference`, `src/lib/music-catalog.ts`), never a bare MBID.
  `mbid` is `null` outside MusicBrainz; the playlist correction modal lists only rows that have one.
- **`discogs_token` is write-only.** `getSettings` reduces a non-empty value to the mask `stored`,
  so `MusicCatalogsPanel` only knows whether one exists. A blank field is not sent and keeps the
  stored token.

## UI origin: TailAdmin template

`src/layout/`, `src/components/common|form|ui`, and `src/context/` come from the TailAdmin Next.js
template this project was bootstrapped from. A component under those directories that looks unused is
probably template scaffolding, not dead code from this project — check before deleting.

**`src/components/header/UserDropdown.tsx` is no longer template scaffolding** (`019-user-menu`).
Its icons come from `lucide-react` (`UserPen`/`Settings`/`LogOut`, plus `Moon`/`Sun` since
`025-header-redesign`), not inline `<svg>` — do not reintroduce hand-copied SVG path data here.
The trigger button's `.dropdown-toggle` class is load-bearing: `Dropdown.tsx:25`'s outside-click
handler special-cases it so a click on the trigger doesn't immediately re-close the panel it just
opened — losing that class makes the menu appear to never open, with no error anywhere.

**`020-profile-edit`**: _Editar perfil_ is now `onItemClick`-wired to open `ProfileModal`
(`src/components/profile/ProfileModal.tsx`), still with no `href` — there is no `/profile` route
and none is planned. `src/actions/profile.ts`'s `updateProfileAction` follows the standard
server-action shape, with one deliberate addition: the two REQ-4 password-pair messages come from
`useTranslations`/`getTranslations("errors")` rather than being hardcoded, since `018-ui-i18n` had
already migrated this component's siblings by the time this feature landed — `translateGraphQLError`
handles every error `api` returns, exactly like `createUserAction`.

**The header (`src/layout/AppHeader.tsx`) is three elements at every breakpoint** since
`025-header-redesign`: sidebar toggle, search form, avatar — no theme button, no notification
bell, no quick-add icons, no mobile logo, no application-menu row. The theme toggle now lives
inside `UserDropdown`'s dropdown, as a fourth `DropdownItem` wired to the same
`useTheme()`/`ThemeContext`; `ThemeToggleButton` and `NotificationDropdown` were deleted as their
last references went with it. `ThemeTogglerTwo` is untouched — the auth layout still renders it on
the login screen, so don't delete it while cleaning up header remnants. Since `026-multi-search`
the search input navigates to `/search?q=…` on submit (see § Multi-catalog search above) — it is no
longer inert.

## One renderable component per file (`053-downloads-panel-repair`)

A `.tsx` file under `src/components/`, `src/layout/` or `src/app/` exports exactly one thing that
renders. `DownloadsPanel.tsx` used to declare two (`DownloadRow` alongside the default export) —
not a style preference, but how a component nobody can find gets reimplemented by the next screen
instead of reused. It was split into `DownloadRow.tsx` and `DownloadProgressBar.tsx`.

What may still live beside the one component in its file: its own prop types, module-level
constants it alone uses, and a pure helper used only by it. A helper a second file would want goes
to `src/lib/`, not to a sibling component's file — that is why `formatSpeed`/`formatProgress`/
`formatEncodeSpeed` live in `src/lib/format.ts`, not in `DownloadRow.tsx`.

**The cause, so "follow the neighbours" stops reproducing the defect**: `src/components/{common,
form,ui,header}` (and `src/layout/`, `src/context/`) are vendored TailAdmin template scaffolding —
see § UI origin above — and that template _does_ stack several components in one file. It is the
counter-example, not the convention to copy. When in doubt, a new component under
`src/components/downloads/`, `src/components/users/`, etc. gets its own file even if a template
neighbour doesn't.

**Files that still violate this rule**, left untouched by `053` (each is a behaviour-carrying
screen and a blind split risks a regression this service has no test suite to catch — splitting
one is its own task, not a side effect of touching it for something else):

- `src/components/users/UsersManager.tsx` (3 components)
- `src/components/shows/SeasonAccordion.tsx`
- `src/components/settings/SchedulingPanel.tsx`
- `src/components/settings/MediaServerFields.tsx`
- `src/app/perceptor/page.tsx`

Re-run `grep -cE "^(export default )?function [A-Z]" <file>` before trusting this list — it
decays as files change.

## Uploading subtitles (`124-subtitle-upload`)

`UploadSubtitlesButton.tsx` (icon-only, any owner, beside "Buscar subtítulos" in `Movie.tsx` and in each `COMPLETED` episode's "Pistas" cell) opens `UploadSubtitlesModal.tsx`: `.srt` only, 2 MiB and 8 files pre-checked, language preset by `lib/subtitle-file-name.ts`'s `presetFromFileName` (an ambiguous match such as a bare `spa` leaves the language empty), per-row forced/default/replace/offset/"Automático". Files are read with `arrayBuffer()` and sent base64 as raw bytes, never `file.text()`, because `api` owns charset normalization. `next.config.ts` raises the server-action body limit to 24 MB. `SubtitleEmbedOutcome.tsx` (failure/warning of the latest embed) is rendered for every owner; `EmbedSubtitlesButton` no longer shows those lines.

## Embedding Jellyfin subtitles (`101-jellyfin-subtitle-embed`)

`src/components/media/EmbedSubtitlesButton.tsx` and `EmbedSubtitlesModal.tsx`, rendered in
`components/movies/Movie.tsx` full width under the languages panel (its `footer` slot; the panel's Change button sits beside the "Languages" heading) and, icon-only, in `SeasonAccordion.tsx`'s episode
action cell. The button renders nothing unless `externalSubtitles` is non-empty or an embed is in
flight; a `QUEUED`/`RUNNING` embed shows it disabled as "Incrustando…"; `FAILED`/`COMPLETED` with a
`warningKey` show the translated key under it. `externalSubtitles` and `subtitleEmbed` ride on
`GET_MOVIE_QUERY` and each episode of `GET_SHOW_QUERY` (the field is `[]` for a non-admin, so no admin
check lives in `web`). The modal sends each `fileName` back exactly as listed (a base name, never a
path), offers one language per `iso3` preferring the base tag, forces a choice for a `null` language,
bounds the offset to ±600000 ms and keeps the default checkboxes mutually exclusive. Refusals render
inline and keep the modal open; `stale_listing` closes it and `router.refresh()`es. Refresh is manual,
never polled. Copy lives in `media.embedSubtitles.*` and `errors.subtitleEmbed.*`.

Since `113`, each sidecar row has an "Automático" checkbox (checked by default) that disables its offset input; the payload sends `autoOffset` and `offsetMs: 0` for it, and the range bound applies to manual rows only. The button treats any status other than `COMPLETED`/`FAILED` as in flight and labels `SYNCING` "Sincronizando subtítulos…" (`media.embedSubtitles.syncing`).

## Automatic subtitle search (`103-subtitle-search`)

One opt-in switch, disabled unless `mediaCapabilities.subtitleSearchAvailable` is true (Jellyfin is
the media server): the `subtitleSearch` checkbox in `/preferences` (`PreferencesForm.tsx`, disabled
with a hint when unavailable). It applies to every title delivered from then on; since 0.5.0 there is
no per-title checkbox and no per-title field in the queries. The read-only
`components/media/SubtitleSearchStatus.tsx`, rendered in `TitleLanguagesPanel.tsx` for a film and in
`SeasonAccordion.tsx` for an episode. The status shows the latest search's per-language outcome from `latestSubtitleSearch`; a
failed language renders its `reasonKey` through `translateErrorKey` (the `error.subtitleSearch.*`
keys, including `incomplete`), so a new outcome key needs only its two catalog entries. Refresh is
manual, never polled.

`components/media/SearchSubtitlesButton.tsx` (`106-manual-subtitle-search`) is the manual trigger: a
"Buscar subtítulos" button with a confirmation dialog naming the provider's daily quota, rendered beside
`SubtitleSearchStatus` for a film (`Movie.tsx`'s panel footer) and, `compact`, on each episode row of
`SeasonAccordion.tsx`, only when `mediaCapabilities.subtitleSearchAvailable && status === 'COMPLETED'`
(`web` has no possession field, so `COMPLETED` stands in for "holds a file"). It is disabled while the
latest search is non-terminal. The actions `searchMovieSubtitlesAction`/`searchEpisodeSubtitlesAction`
return `{ search } | { error, errorKey? }`; `in_progress` also refreshes the page. There is no season or
series button: the provider's free quota is about 20 downloads a day. Since `119-subtitle-search-replace` the dialog is "Buscar y reemplazar subtítulos": the optional `replaceableLanguages` prop (computed by `lib/replaceable-subtitle-languages.ts` from `fileSubtitleLanguages` and the caller's effective subtitle languages — on a film `effective.subtitleLanguages`, on an episode the show page computes it and passes it to `SeasonAccordion` as `subtitleLanguages`) renders one `Checkbox` per language, unticked on every open, and `onSearch(replaceLanguages)` sends the ticked ones as lower-case ISO 3 only when non-empty. `REPLACED` renders as "Reemplazado"; the two `replace_language_*` error keys are a stale-page case and show inline.

## Audio variant detection preference (`110-audio-variant-detection`)

One opt-in checkbox in `/preferences` (`PreferencesForm.tsx`), `audioVariantDetection` (since `118` also enabled by a subtitle language with variants, and its copy covers subtitles), saved in the
same batch as the rest of the form through `setAudioVariantDetectionAction` and reverted with the
translated error key on failure, like `subtitleSearch`. It is always shown but **enabled** only while
the live audio language selection (`audioTags`, before saving) includes a language whose
`Language.hasRegionalVariants` is true; otherwise it is disabled with
`preferences.form.audioVariantDetectionDisabledHint`. Disabling it never clears the stored value: the
box shows the stored state, greyed. Which languages qualify comes from `api` (`hasRegionalVariants`),
never from a hardcoded Spanish check in `web`. The verdict itself is never shown; it surfaces only as
the output track's title.

## Tests: there are none

No test file, no runner, no `test` script. This is the largest maturity gap of the three services.
The quality gate is the typecheck, Biome on the file you touched, and actually opening the page.

Do **not** add Vitest or Playwright as a side effect of a feature task — introducing a test toolchain
here is its own decision and deserves its own spec. `scripts/check-messages.mjs` (`018-ui-i18n`) is
a plain Node script, not an exception to this rule — it has no framework, no assertions, just a
parity check with an exit code.

## Small conventions that are easy to get wrong

- **`PageBreadCrumb.tsx` has no breadcrumb link anymore.** Since `028-users-screen-refactor`'s
  post-implementation amendments, its `<nav>` ("Home" link) was replaced by an optional `children`
  slot next to the page title, for page-specific action buttons — `/users` is the only current
  consumer (`AddUserButton`). Every other page passing `pageTitle` alone now renders an empty slot
  there; that's expected, not a regression, until that page opts into its own actions.
- **Controlled inputs use a raw `<input>`**, not `@/components/form/input/InputField`. That shared
  component's `InputProps` accepts `defaultValue` and _not_ `value`; every controlled input
  (`PathPicker`, the import modals) uses a raw element with InputField's Tailwind classes copied in.
  Follow that rather than widening the shared component.
- **`id` is a `string`** in this service's types even where the GraphQL argument is `Int!`. Wrap with
  `Number(...)` at the call site, as `SearchTorrent.tsx` and `importMagnetModal.tsx` do.
- **Errors render inline**, never through `alert()` or `window.confirm()`. The import modals are the
  reference.
- **The text scale is closed — only two sizes exist below the display sizes.** Since
  `079-mobile-legibility-pass`, `globals.css`'s `@theme` declares `--text-*: initial` (the same
  namespace-closing idiom as `--font-*: initial`/`--breakpoint-*: initial` four lines above it),
  so a class naming a size outside the declared scale emits **no CSS rule at all** — the element
  silently inherits its ancestor's size, which is `body`'s explicit `text-base` (16px, REQ-1) unless
  something closer overrides it. The scale: `text-base` (16px, the reading floor — REQ-1) and
  `text-theme-sm` (14px, the one accessory step for helper text, badges, table `<th>` labels and
  timestamps — REQ-2), plus the pre-existing display sizes (`text-lg`, `text-theme-xl`,
  `text-title-*`). **`text-xs`, `text-sm` and `text-theme-xs` no longer exist as utilities** —
  do not reintroduce any of them; a stray one compiles silently and just renders at the inherited
  floor rather than failing, which is the point (forgetting yields compliance, not smallness).
  **The one loud exception is `@apply`**: Tailwind 4 errors at build time on an unknown utility
  named inside `@apply` (unlike a class attribute), so a component using `@apply text-xs` fails
  `bin/npm web run build` outright — treat that build failure as the scale working as designed, fix
  the `@apply` site onto `text-theme-sm`, and re-run.
- **Every interactive control needs a 44×44 hit area below `md`** (`--breakpoint-md`, 768px),
  via `max-md:min-h-11 max-md:min-w-11` (or `max-md:min-h-11 max-md:py-2` for a label-driven
  row) — the icon or label inside stays its current size, only the padding/min-size grows
  (`079-mobile-legibility-pass`, REQ-6). This applies to `Button.tsx` and every form primitive
  under `components/form/`, but also caught two vendored/shared elements that are easy to miss
  because no single task's file list names them: the shared modal close button
  (`components/ui/modal/index.tsx`) and `MediaCarousel.tsx`'s prev/next arrows. When adding a new
  icon button or a new carousel/toolbar control, check it against this rule explicitly — it will
  not fail loudly if you don't.
- **`next build` must run under `NODE_ENV=production`** — `package.json`'s `build` script sets it
  explicitly, because the dev container passes `NODE_ENV=development` in. Building under
  `development` resolves React's development export conditions and produces a mismatched React
  instance, failing prerender with `Cannot read properties of null (reading 'useState')` on every
  client component. Do not "fix" that class of error by opting a page out of prerendering or
  suppressing the compiler.
- **`useSearchParams()` needs a `<Suspense>` boundary** to prerender (`/login` wraps `<LoginForm />`
  that way). Next's documented pattern, not a workaround.

## Current state

As of 2026-09-11 (`053-downloads-panel-repair`): `bin/cli web npx --no tsc --noEmit` reports
**0 errors** and `bin/npm web run build` exits 0. Re-run both rather than trusting this — report the
numbers before and after a change to prove you added nothing.

As of 2026-09-14 (`055-environment-panel`): `bin/cli web npx --no tsc --noEmit` reports **0
errors**, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs`
confirms `en.json`/`es.json` match exactly (420 keys).

As of 2026-09-15 (`057-content-kind-classification`): `bin/cli web npx --no tsc --noEmit` reports
**0 errors**, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs`
confirms `en.json`/`es.json` match exactly (422 keys — the new `contentKind` namespace plus
`contentKindLabel` under `movies.detail`/`shows.detail`).

`bin/npm web run lint` is **not** a usable gate: `biome check` reports ~1519 errors and ~65 warnings
across the pre-existing template, with or without any given change. Judge a new file by running Biome
on that file, never on the repo.

As of 2026-09-28 (`079-mobile-legibility-pass`): `bin/cli web npx --no tsc --noEmit` reports **0
errors**, `bin/npm web run build` exits 0, and `bin/cli web node scripts/check-messages.mjs`
confirms `en.json`/`es.json` match exactly (594 keys — this feature added none; the 594 reflects
`078-first-step-tutorial`, landed just before it). `grep -rEn "text-xs|text-theme-xs"
services/web/src` returns nothing tree-wide. This feature touched no message catalog, no schema, no
`api`/`worker` file — presentation-only, per its own contract delta ("None").

As of 2026-10-15 (`092-film-grain-optimization`): `bin/cli web npx --no tsc --noEmit` reports **0
errors** and `bin/cli web node scripts/check-messages.mjs` confirms `en.json`/`es.json` match
exactly (608 keys — the new `grainMode` namespace plus `grainAutoLabel` under
`settings.compression` and `grainModeLabel` under `movies.detail`/`shows.detail`). `bin/npm web run
build` was not re-run for this entry — the dev stack was up (never run a production build while it
is, per this file's own convention above).

## Settings → Compression carries the subtitle format choice (`070-subtitle-format-selection`)

`CompressionPanel.tsx` renders a "no subtitles" checkbox and two groups (text: SRT, ASS/SSA, WebVTT,
MP4 text; image: PGS, VobSub, DVB), each format its own checkbox. Locking (compression off, "no
subtitles", a group's own toggle) only disables controls and never clears state, so re-enabling
restores what the administrator had. The controls carry no `name`; five hidden inputs persist the
values. `actions/settings.ts` sends the two list keys through `LIST_KEYS`, always, the empty string
included — `EDITABLE_KEYS`' blank filter would silently drop an empty list. `web` never selects
`EncodeJobDetails.allowedSubtitleFormats`.

## A per-title grain override, and the installation default it falls back to (`092-film-grain-optimization`)

`GrainModeSelect.tsx` (`src/components/media/`) is `ContentKindSelect.tsx`'s clone — a controlled
`<select>` over `GRAIN_MODES` (`src/types/media.ts`), reverting to the previous value on a refusal
rather than using the shorts `Switch`'s key-remount trick. Both detail pages render it unconditional
(not gated on any capability flag), and no episode row anywhere renders one — there is no
`Episode.grainMode`, so an episode's grain always follows its series. `setMovieGrainModeAction`/
`setShowGrainModeAction` (`src/actions/movies.ts`/`src/actions/shows.ts`) follow
`setMovieContentKindAction`'s shape exactly; the two **detail** queries select `grainMode`, the
listing queries do not.

Settings → Compression gained a sixth control, `grain_auto_enabled` (a plain `Switch` + hidden
input, same idiom as every other boolean row), placed after the resolution radios and before the
subtitle-format controls. It locks — `disabled`, state preserved, hidden input still emitting the
stored value — under the exact same `enabled` (compression-on) condition `070`'s subtitle controls
already lock under, since with compression off the setting it controls never runs on the worker
side (REQ-10). `grain_auto_enabled` is in `BOOLEAN_KEYS`, not `EDITABLE_KEYS` — `actions/
settings.ts`'s boolean path, like the resolution/subtitle rows beside it. `web` never selects
`EncodeJobDetails.grainMode`.

## "No recodificar" (`177-encode-safety`)

`SkipEncodeSwitch.tsx` (`src/components/media/`) sits under `GrainModeSelect` on both detail pages and
reverts a refused change by remounting, as `AutoAcquireSwitch` does. Only the detail queries select
`skipEncode`. The encode bar needed no change: `Download.compressionEnabled` already folds the mark in.
`DownloadErrorLine` adds a hint under `error.encode.output_invalid`.

## Installable PWA (`080-installable-pwa`)

`web` is installable — `src/app/manifest.json` carries `id`/`start_url`/`scope` all `/`, both
`any` and `maskable` icons, and `layout.tsx`'s `metadata`/`viewport` exports cover
`applicationName`/`appleWebApp`/the light-dark `themeColor` pair — but the feature is deliberately
LAN-scoped: `src/components/pwa/ServiceWorkerRegistration.tsx` only registers
`public/sw.js` inside `window.isSecureContext`, so plain HTTP (the default without
`066-https-local-ca`'s `USE_HTTPS`) never shows a worker or a console error.

**The worker caches exactly one document, `/offline`, and nothing else, ever.** No build asset, no
stylesheet, no script, no API response is precached or runtime-cached — a precache of build output
is forbidden here because it is exactly how an updated image would keep serving yesterday's
interface after a deploy, which is the one failure mode this feature's spec explicitly ruled out
(REQ-3). `sw.js`'s `fetch` handler only calls `respondWith` for a navigation; everything else
passes through untouched. Do not add a second cache or a broader `fetch` branch as a "nice to have"
— that is scope creep this spec froze against.

**Staleness bound (NFR-4)**: the cached `/offline` document is refreshed at `activate` (every
worker update) and once more per worker lifetime, on the first successful navigation afterward.
Between those two points a locale switch followed immediately by going offline can show the
previous language's offline copy once — bounded and accepted, not a bug to fix.

`/sw.js`, `/manifest.json` and `/offline` are all exempted in `src/proxy.ts`'s `PUBLIC_ROUTES` —
a manifest or worker fetch carries no session cookie, so without the exemption every one of them
307s to `/login` with no visible error anywhere (this was the feature's actual first task, not an
afterthought). `services/settings/EnvironmentPanel.tsx`'s installability row is pure client-side
`isSecureContext && "serviceWorker" in navigator` detection — it has no GraphQL field of its own
and reuses the tab's existing `EnvironmentInfo.useHttps` fetch only for phrasing the "why not"
reason.

## Settings → Subtítulos (`121-subtitle-providers`)

The `subtitles` tab of `SettingsForm.tsx` renders `components/subtitle-providers/` (`SubtitleProvidersPanel` owning the returned `SubtitleProviderSettings` state, a row per configured provider, an add/edit modal per kind, a remove confirmation and the language editor) as a **sibling** of the `<form>`, like `environment`: its inputs must never be submitted by the shared _Guardar_. Every write goes through `actions/subtitle-providers.ts` (`saveSubtitleProviderAction`, `removeSubtitleProviderAction`, `setSubtitleProviderLanguagesAction`, result-union shape) and the panel calls `router.refresh()` afterwards so the layout re-reads `subtitleSearchAvailable`. `web` decides no chain or validity: a refusal (`language_unsupported`, `language_invalid`, `language_duplicate`, …) renders inline with the edits kept. A blank secret on edit is sent as `null` (keep the stored one). Since `133` the OpenSubtitles modal has a third, password-type "API key" field (`SubtitleProviderInput.appKey`, OpenSubtitles only, blank sent as `null` = keep), with a "saved" hint when `SubtitleProvider.appKeySet` and a link to opensubtitles.com's API consumers page otherwise; the row lists "API key saved"; `error.subtitleProvider.app_key_missing` renders under the form like any other refusal. Because a provider reads as configured only with all three stored, an upgraded installation's OpenSubtitles appears under "Agregar proveedor" until its key is entered. Settings → General no longer holds the OpenSubtitles fields and `actions/settings.ts` no longer has `CLEARABLE_KEYS`, since `api` refuses those keys in `updateSettings`; `103`'s `subtitleSearchAvailable` now means "any provider configured". `SubtitleSearchStatus` shows the provider name beside a `RESOLVED`/`REPLACED` language (`SubtitleSearchLanguage.provider`).

## Music genre edit and retag (`144-music-album-retag`)

The album page's owner column has `RetagAlbumButton` (modal: ordered genre editor, reset, retag) and
`AlbumRetagStatus`, which calls `router.refresh()` every 4 s only while a run is queued or running.
`album.genres` is already the effective list; `web` computes nothing.
`album.title` is the effective title; `catalogTitle` feeds the torrent search prefill (`AlbumAcquisitionButtons`). The retag dialog has a title input with "Restaurar" while `titleEdited`; saving a changed title starts the retag itself (the dialog does not also call `retagMusicAlbum`), and `title_invalid`/`rename_target_exists` show inline. `AlbumRetagStatus` shows the rename line and no counters while `total` is 0 (`144` 0.2.0).
The modal autocompletes from a native `<datalist>` (the artist's and the library's genres) and offers
the artist's genres, its own plus its albums', as one-click chips.

## One cover per album (`182-music-album-one-cover`)

- `components/music/AlbumCoverMismatch.tsx` renders `MusicAlbum.coverMismatch` on the album page; its button is `retagMusicAlbum`,
  offered only when `fixable`. An adopted track is marked as one Perceptor will not change.
- `components/settings/MusicCoverCheckBlock.tsx` (Settings → Música) starts the administrator's check and refreshes every 4 s while it
  is in flight. It shows no count of mixed albums.

## Music discography refresh and calendar albums (`145-music-discography-refresh`)

`components/music/RefreshDiscographyButton.tsx` sits in the artist page's follower-only actions.
`/calendar` has an `ALBUM` kind: `lib/calendar-label.ts` holds both its label (`Artist — Title`) and
`calendarEntryHref` (album page when `inLibrary`, else artist page, else no link). A new scheduled
task also needs its `schedule_<id>_enabled` key in `actions/settings.ts`' `BOOLEAN_KEYS`, or Save
never sends the switch.

## Music library clean (`146-music-library-clean`)

The album page's owner column has `CleanAlbumButton` (`CleanAlbumModal`: track picker, adopted tracks
greyed) and `AlbumCleanStatus`, which refreshes while a run is open. `RemoveMusicButton` offers
"delete the library files too" for an album: it calls `cleanMusicAlbum` with `removeAfter` instead of
removing. With the caller as last owner the album and its run disappear together, so `removed: true`
is only readable when other owners remain.

## Music album replace (`147-music-album-replace`)

The album page's acquisition control is `AlbumAcquisitionButtons`, which reuses `SeasonAcquisitionButtons`: torrent search (`SearchMusicTorrentModal`, album target, no magnet form), files (`ImportSeasonFilesModal`, generalized to a season or a music album session, accepting audio and `.cue` only and refusing any other extension before tus starts) and magnet (`ImportMagnetModal`, `musicAlbum` target). All three end in a whole-album replace, so each shows `AlbumReplaceWarning` and sends `force: true` once accepted; the warning appears up front when `libraryFileCount > 0 || acquisitionInFlight`, and `album_replace_required` opens it otherwise. The artist-page branch of `SearchMusicTorrentModal` is unchanged and still handles `albums_source_busy`. `TrackSourceIcon` has an `UPLOAD` case. `clean_running`/`retag_running` on closing an upload keep the session open with a retry button.

## Music album union (`148-apple-album-musicbrainz-editions`)

`ReenrichAlbumButton` (copied from `RefreshDiscographyButton`) opens `ReenrichAlbumModal` (`167`: one field prefilled with the album's `mbid` release-group link, empty means automatic, sent to `reenrichMusicAlbumAction` as typed, errors inline) on the album page for `ITUNES`/`SPOTIFY` albums, shows errors inline and hints at "Actualizar etiquetas" when files are filed. `EditionButton` also shows for a `SPOTIFY` album with `mbid`, and `EditionModal` prefixes each row with its catalog (`music.edition.source.*`).

## Music compilations (`154-music-compilations-album-artist`)

The album page's `CompilationToggle` (owners) calls `setMusicAlbumCompilationAction`, holds no optimistic value (it reads `compilation`, which changes only once the move succeeded), is disabled while `lastRetag` is `QUEUED`/`RUNNING` (`busy`) and, with `compilationLocked` and `compilation`, shows the Various Artists hint; `compilation_locked`/`rename_target_exists` show inline (`171`). `AlbumRetagStatus` words a `COMPILATION` rename as a move (`music.retag.moveTo*`, `moveRefused`, `moveFailed`). The artist page has the "Aparece en" group and hides "Quitar" unless followed or some album is `inLibrary`; `ArtistHeader`'s `empty` drops the card for an appearance-only artist with nothing to show. `music_compilations_album_artist` is sent even when blank so `api` can refuse it.

## Music new releases (`155-music-new-release-watch`)

- `components/music/NewReleasesCarousel.tsx` sits on the home page below the popular series; it renders `api`'s order as
  received and nothing for an empty list. It also shows beside the TMDB key onboarding.
- `components/music/AlbumAutoAcquireCheck.tsx` is the one "Descargar automáticamente" check (album
  page only; the home cards carry none). Ticking goes through the YouTube notice, unticking does not.

## Music phone sync (`156-music-phone-sync`)

- `/music/devices` ("Mis dispositivos", 404 unless `phoneSyncAvailable`): the server's ID and QR
  (`qrcode`, rendered server-side), the setup steps with `tcp://<request host>:<SYNCTHING_PORT>`,
  and one card per phone.
- `components/music/SendToPhoneButton.tsx` on the artist, album and playlist pages. `deviceIds`
  lists rules, not coverage. The artist page hides it for an artist neither followed nor owned.
- Settings → Música has the two switches (`MusicPhoneSyncPanel`); `path_devices` is beside
  `path_music`.

## Music filing hold (`157-music-filing-awaits-enrichment`)

`MusicTrackDownloadRow` shows `downloads.music.filingHeld` ("Esperando datos del álbum para etiquetar
(hasta las HH:MM)") under the track label while `MusicTrackDownload.filingHeldUntil` is non-null,
on `/downloads` and on the album page alike. `formatTime(iso)` in `lib/format.ts` is the local
24-hour `HH:MM`. The track's status and badge are unchanged; null renders the row as before.

Since `169`, the album page's "Temas" heading carries `ReadableNamesButton` (owners, only while
`album.hasJapaneseNames`), which opens `ReadableNamesModal`: the proposals from
`getMusicReadableNamesAction`, one editable row per Japanese title or artist, saved through
`setMusicReadableNamesAction` (an emptied row is sent as `null`; a refusal keeps the rows as edited).
`title`/`name` are the effective values; `TrackList` and `ArtistHeader` show the catalog value small
under an edited one, and both torrent searches send `catalogName`, never `name`.

Since `173`, each track row's owner cell starts with `TrackEditButton` (a pencil), which opens
`TrackEditModal`: the title, the artists as chips (reorder arrows, remove, "Volver al original"),
and a debounced search (250 ms, 2 characters) through `getMusicArtistChoicesAction`, saved with
`setMusicTrackDetailsAction`. A refusal stays inside the modal with the fields kept; `not_found` closes
it and refreshes. `TRACK_FIELDS` carries `artistsEdited` and `catalogArtists`.

