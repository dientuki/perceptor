---
title: The GraphQL Contract
spec_version: 1.11.0
author: Juan Farias
created_at: 2026-08-09
last_updated: 2026-09-14
status: Approved
target_service: api, web, worker
---

# SPEC: The GraphQL Contract (`graphql-contract.md`)

## Context & Goal

GraphQL is the only way `web`, `worker` and `music` reach `api` (Constitution, Article II). It is
also the only thing the four services share: they have separate `package.json` files, separate toolchains,
separate containers, and no common package.

That makes the schema the single seam of the whole system — and it is a seam **without a
compiler across it**. `api` generates its schema from decorators; `web`, `worker` and `music` retype the
parts they use, by hand, in TypeScript. Nothing checks that the two halves agree.

This document is what an implementer or agent reads before touching that seam. It exists because
the failure mode here is the worst kind: a mismatch compiles cleanly on both sides and fails at
runtime, on a code path that may not run until a torrent finishes an hour later.

## How the schema is produced

`services/api/src/app.module.ts` configures Apollo code-first:

```ts
autoSchemaFile: join(process.cwd(), 'src/schema.gql'),
```

The decorators in each module's `entities/*.entity.ts` and `dto/*.input.ts` are the source of
truth. `services/api/src/schema.gql` is regenerated on every boot and opens with a
generated-file banner. **It is never hand-edited** (Constitution, Article IV) — the next boot
silently reverts the edit, which is exactly the kind of change that looks applied and is not.

To read the current contract:

```bash
bin/cli api cat src/schema.gql
```

## How it is consumed

### Exposed consumers

| Consumer | Client | Errors | Types |
| :-- | :-- | :-- | :-- |
| `web` | `services/web/src/lib/graphql-client.ts` — `fetchGraphQL<T>` | Returned as `{ data, errors }`; **each caller checks** | Hand-written in `src/types/*.ts` and inline |
| `worker` | `services/worker/src/api/graphql-client.ts` — `fetchGraphQL<T>` | **Throws** on `json.errors` | Hand-written in `src/queue/types.ts` and inline |

The two clients differ deliberately, and the reason is written at the top of the worker's:
`web` renders errors to a user, so it must be able to see them; a worker that swallowed an error
would mark the job completed without having written anything.

**Both clients authenticate every call** (`002-auth-login`): `api` requires a credential on every
operation except `login` (`JwtAuthGuard`, registered as `APP_GUARD` in `app.module.ts`). `web`'s
`fetchGraphQL` reads the session cookie via `cookies()` and forwards it as `Authorization: Bearer
<token>`; `worker`'s `fetchGraphQL` forwards `Authorization: Bearer $SERVICE_TOKEN`, a machine
credential distinct from a user session (no `id`, no expiry — see `services/api/CLAUDE.md`'s
`auth/` bullet). A third caller, `services/torrent/commands/on-torrent-completed.sh`, sends the
same `SERVICE_TOKEN` outside either client, straight from `curl`.

**The cookie name is a cross-runtime boundary fact, not just a `web`-internal detail.** `api` reads
it via `AUTH_COOKIE_NAME` in `services/api/src/auth/auth.constants.ts`; `web` writes it via
`CONFIG.authCookie` in `services/web/src/lib/config.ts`. Both currently hold the literal
`"auth_token"`. There is no shared package to enforce this — same seam as the schema itself — so a
change to one without the other silently breaks every browser session while leaving the bearer
carrier (what `web`'s own server actions use) completely unaffected, which makes the failure easy
to miss in testing that only exercises `web`→`api` calls.

### The `web` server-action pattern

Every file in `services/web/src/actions/` follows the same shape. Reproduce it rather than
inventing a variant:

```ts
'use server'

import { fetchGraphQL } from '@/lib/graphql-client';

const MEDIA_SERVER_CLIENTS_QUERY = `
  query MediaServerClients { mediaServerClients { id label } }
`;

export async function getMediaServerOptions(): Promise<MediaServerOption[]> {
  const { data, errors } = await fetchGraphQL<{ mediaServerClients: MediaServerOption[] }>(
    MEDIA_SERVER_CLIENTS_QUERY,
  );

  if (errors && errors.length > 0) {
    throw new Error(errors[0]?.message || 'Error al obtener los media servers soportados');
  }

  return data?.mediaServerClients ?? [];
}
```

- `'use server'` on line 1.
- Document as a module-level `const NAME_QUERY` / `NAME_MUTATION`, SCREAMING_SNAKE.
- The response shape is passed as the `fetchGraphQL<T>` type parameter — **this is the hand-copied
  part**, see the next section.
- Errors: read `errors[0].message`, fall back to a Spanish user-facing string.

Two return conventions coexist, both valid: read functions `throw`; form actions used with
`useActionState` take `(prevState, formData)` and return `{ error?: string } | { success: true }`
(see `updateSettingsAction` in `services/web/src/actions/settings.ts`).

## The gap: no codegen

There is no `@graphql-codegen`, no `graphql` package in `web`, no schema check in CI (there is no
CI). The type parameter on every `fetchGraphQL<T>` call is a human's copy of what `api` returns.

**Consequences an implementer must plan around:**

| Change on `api` | What TypeScript says in `web`/`worker` | What actually happens |
| :-- | :-- | :-- |
| Field renamed | Nothing — the hand-written type still has the old name | Field arrives `undefined` at runtime |
| Field made nullable | Nothing | `null` flows into code that assumed a value |
| Non-null argument added | Nothing | Every call fails with a GraphQL validation error |
| Enum value added | Nothing | Falls through a `switch` with no default |
| New error condition | Nothing | Consumer treats a failure as success |

The last row is the one that matters most, and it is why `spec.md`'s `## GraphQL Contract Delta`
requires an error table and not just SDL. A consumer that implements only the happy path compiles,
lints, and is wrong.

### What to do when the schema changes

1. Write the delta in the feature's `spec.md` **before** implementing (Constitution, Article VIII).
2. On the `api` side, change the decorator and let `schema.gql` regenerate. Confirm the diff
   matches the delta.
3. For each consumer in the feature's `services:` list, grep for the affected operation and update
   the hand-written type **and** the error handling:
   ```bash
   grep -rn "<mutationOrQueryName>" services/web/src services/worker/src
   ```
4. If a consumer is *not* in `services:` but the grep finds a hit there, the spec is wrong. Stop
   and report — do not fix it quietly in a slice that was never scoped for it.

### Additive changes are safe, and are the default

Adding a nullable field or a new mutation breaks no existing consumer. Renaming, removing, or
tightening nullability does. Prefer additive changes; when a breaking change is genuinely right,
it is a requirement in `spec.md`, not a detail in a plan.

## Contracts & Interfaces

### `users` operations are admin-only

Since `003-auth-user-management`, `User` carries `isAdmin: Boolean!` and the five `users`
operations (`users`, `user`, `createUser`, `updateUser`, `removeUser`) require the caller to be an
admin, not just authenticated. `AdminGuard` (`services/api/src/auth/guards/admin.guard.ts`) reads
`isAdmin` fresh from the database on every call — it is deliberately never embedded in the JWT, so
a demoted admin's still-valid session stops working immediately instead of at token expiry. A
non-admin caller gets `No tenés permisos para administrar usuarios` from every one of the five.

No schema shape changed beyond the additive `isAdmin` field — `removeUser` still takes only `id`;
the caller is read server-side via `@CurrentUser()`, not passed as an argument. `createUser` has no
`isAdmin` argument — the `/users` screen can only create ordinary users.

### Users can be disabled (`004-user-disable`)

`User` also carries `isEnabled: Boolean!`, and `UpdateUserInput` gained `isEnabled: Boolean` —
additive, no shape change to `updateUser` itself. `updateUser` now reads its caller via
`@CurrentUser()`, the same way `removeUser` already did — no new GraphQL argument for "who is
asking". `isEnabled` is deliberately not on `CreateUserInput`: a user is always created enabled.

A disabled user's `login` is refused, and disabling revokes every session that user currently
holds (not just their next login attempt) — see `services/api/CLAUDE.md`'s `auth/` bullet for the
per-user Redis SET this uses. `updateUser` refuses two attempts, mirroring `remove()`'s existing
self/last-admin safeguards:

| Condition | Exception | Message |
| :-- | :-- | :-- |
| Correct credentials, account disabled (`login`) | `UnauthorizedException` | `Tu cuenta está deshabilitada` |
| Admin disabling their own account | `BadRequestException` | `No podés deshabilitar tu propio usuario` |
| Admin disabling the last enabled administrator | `BadRequestException` | `No podés deshabilitar al único administrador` |

`Tu cuenta está deshabilitada` is a sixth user-facing string on the login/session boundary that
`002-auth-login`'s `spec.md` froze at five — see that file's dated pointer for why `002` itself was
not reopened.

### `movies` and `addMovie` are scoped to the caller, with unchanged signatures (`005-movie-search`)

A film is a single shared `Movie` row (`tmdbId @unique`, never duplicated) joined to `User` through
`UserMovie` — one movie, many owners, one shared download/encode status. `movies: [Movie!]!` and
`addMovie(tmdbId: Int!): Movie!` kept byte-identical shapes across this change: `movies` now
returns only the films the caller has registered (previously every film in the system), and
`addMovie` now also links the caller to the film in addition to creating/returning it. **Neither
change is visible to a typechecker** — this is exactly the class of risk this document's "gap"
section warns about, and it is why this section exists rather than leaving the semantic shift
implicit in the unchanged SDL. `movie(id)` was originally left unscoped — any authenticated user
could read a single film by internal id, because the catalog itself is shared. **`008-movie-detail`
closed that**; see that section below for the current behaviour.

`MediaSearchResult` (returned by `searchMovies`) gained two additive fields: `movieId: Int`
(`Movie.id` if *any* user has registered this film, `null` otherwise) and `inLibrary: Boolean!`
(true only for the calling user). They answer different questions on purpose — collapsing them into
one nullable id would make "registered, but not by me" unrepresentable. **Never treat `movieId !==
null` as an ownership test**; only `inLibrary` means "mine". `searchMovies` computes both **after**
its best-effort write to the shared, 24-hour Redis cache (`tmdb:movie:<tmdbId>`) — that cache key is
read by every user who searches the same film, so enriching before the cache write would leak one
user's ownership into what every other user sees for a day, with no error anywhere. Any future
change to `searchMovies` must preserve that ordering.

`attachTorrentSource` (backing `addTorrentToMovie`/`addMagnetToMovie`) now also requires the
caller's link, refusing an unowned film with the same `NotFoundException('La película <id> no
existe')` it already used for a missing one — deliberately one string, not a second "no es tuya"
message (see `005-movie-search/spec.md` § Errors for why).

### `searchMovies`/`addMovie` are gone; `searchMedia`/`addMedia` replace them, parameterized by type (`006-media-search`)

`searchMovies(query: String!)` and `addMovie(tmdbId: Int!)` **no longer exist** — the catalog is
searched and registered through `searchMedia(query: String!, type: String!):
[MediaSearchResult!]!` and `addMedia(tmdbId: Int!, type: String!): MediaRef!`, both defined in a
new `src/media/` module that dispatches on `type` to the service that owns that media type
(`MoviesService` for `"movie"`, `ShowsService` for `"show"`). `type` is a plain `String!`, not a
GraphQL enum — the schema has none, and `MEDIA_TYPE` already holds `"movie"`/`"show"` as literals
on both `api` and `web`. An unsupported `type` is refused with `BadRequestException('Tipo de medio
no soportado: <type>')`, thrown by the dispatch itself before any per-type service runs.

`addMedia` returns `MediaRef { id: Int!, type: String! }`, not the created row — `web` only ever
read `.id` from `addMovie`'s response, and a polymorphic return would need a GraphQL union with
hand-written inline fragments and no codegen to check them.

`MediaSearchResult.movieId` is renamed to `mediaId: Int` — the registered row's id in whatever
table `type` names, still `null` when nothing is registered, still never an ownership test (only
`inLibrary` means "mine"). **This is the one rename in the whole feature, and it is scoped
narrowly on purpose**: `movieId` also appears, unrenamed and meaning something else, as an
argument on `addTorrentToMovie`/`addMagnetToMovie`/`createUploadTicket`, as the tus upload
metadata key, and on `MediaSource.movieId` — the last one read by `worker`
(`services/worker/src/jobs/source-ready.job.ts`), a consumer this feature does not touch.
Renaming any of those by matching the string rather than the meaning breaks the download pipeline
with no error anywhere.

**The cache-before-enrich ordering is now an obligation on every per-type service, not a fact
about `searchMovies`.** `search()` must hand its catalog-only results to the shared Redis cache
(`tmdb:<type>:<tmdbId>`, 24h TTL) before computing `mediaId`/`inLibrary` for the caller — that
cache key is read by every user who searches the same item, so enriching first leaks one caller's
ownership into what everyone else sees for a day. Because each per-type service implements this
independently (`MoviesService`, `ShowsService`, and whatever comes next), it can be broken
independently — `services/api/src/shows/shows.service.spec.ts` asserts it exactly the way
`movies.service.spec.ts` already did, and any new per-type service owes the same test.

`show` also registers a series' seasons and episodes, fetched in the background after `addMedia`
returns (never awaited) and marked complete only in `Show.seasonsSyncedAt` — not part of the
GraphQL contract, since no field surfaces it; see `006-media-search/spec.md` for the full shape.

### `shows` is a sibling of `movies`, not a parameterized listing (`007-library-listing`)

A user's series are read back through `shows: [Show!]!` — a second query alongside `movies`, with
its own `Show` type, not `library(type:)` and not a `MediaTypeService.list()`. This is the opposite
choice from `searchMedia`/`addMedia` above, and it is deliberate: search and registration genuinely
*are* the same operation for both media types, while the two listings share fields but not shape
(`Movie` carries `filePath` and `mediaSource`, `Show` carries seasons). Unifying the return type
would either flatten both to a lowest common denominator or force a union every consumer has to
narrow by hand — with no codegen, that narrowing is unchecked. `MediaTypeService` stays at two
methods; the dispatch pattern is scoped to search and registration.

```graphql
type Show {
  id: ID!
  tmdbId: Int!
  title: String!
  overview: String
  posterUrl: String
  releaseDate: DateTime
  originalLanguage: String!
  isLiveAction: Boolean!
  status: String!
  seasonsSyncedAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}
```

**Amended by `057-content-kind-classification`**: `isLiveAction` is replaced by `contentKind:
ContentKind!`, a three-valued enum — see that feature's own section below.

Four things a consumer needs that the SDL does not say:

- **`status` crosses as `String!` although Prisma has it as an enum.** `007-library-listing`
  migrated `shows.status` from a nullable `String` to `MediaStatus @default(MISSING)`, matching
  `Movie` — but like `Movie.status` it is **not** `registerEnumType`'d, so `web` receives one of
  `"MISSING" | "DOWNLOADING" | "ENCODING" | "COMPLETED" | "ERROR"` as a plain string. Introducing a
  GraphQL enum for one of the two types would make the listings structurally different in the one
  place they are kept identical; if the enum should cross, it crosses for both, as its own change.
- **Scoping is by ownership, ordering is by catalog row.** `shows` returns only the caller's series,
  through the `UserShow` join, ordered `shows.createdAt desc` — the *shared catalog row's* creation
  date, not the ownership link's, exactly as `movies` orders on `movie.createdAt`. A user who
  registers a title someone else added months ago therefore sees it at the bottom of their library.
  Both listings behave this way; changing it is a change to both.
- **A service credential is refused, not handed an empty list.** `shows` carries no
  `@AllowService()`, so the global `JwtAuthGuard` rejects a `SERVICE_TOKEN` principal before the
  resolver runs: `errors[0].message` is `No autenticado` and `data` is `null`. The `worker` has no
  business reading a user's library and must not call this query. (The string is `No autenticado`,
  not `Unauthorized` — the latter appears only under `extensions.originalError.error`, and every
  `web` action reads `errors[0].message`.)
- **`Show` carries no `type` field.** A consumer cannot tell a series from a film by payload alone.
  This is not an oversight: `web`'s shared `MediaCard` resolves its href from a `mediaType` prop
  `MediaList` already threads down (not from a payload field) — see `009-show-detail` below for how
  the series card was pointed at `/shows/<id>` without adding one.

An empty library is `{"data":{"shows":[]}}`, never `null` and never an error. `movies`, `Movie`,
`searchMedia` and `addMedia` are unchanged by this feature.

### `movie(id)` is scoped like `movies`; `createUploadTicket` requires the same link (`008-movie-detail`)

`movie(id: Int!): Movie` kept its exact SDL — no new argument, no changed nullability — but stopped
being the one unscoped read in the `movies` module. It now resolves through the same `UserMovie`
join `movies`/`attachTorrentSource` already use: `null` for an id that does not exist, and **the
same `null`** for a film that exists but the caller has no link to. A caller cannot tell those two
apart from the response — same value, no `errors`, no `extensions` code — which is the point:
`005-movie-search`'s `attachTorrentSource` already set the precedent of one shared "does not exist"
answer rather than a second "not yours" string, and this closes the one query that had not followed
it. **`movie(id)`'s `null` therefore means "not available to you", not "does not exist in the
database"** — do not read a non-null result as proof no other user shares the row, and do not read
`null` as proof the row is absent.

`createUploadTicket(movieId: Int!): UploadTicket!` gained the same check: it now calls the same
`findOneFromDb(movieId, userId)` before minting, and refuses with the identical
`NotFoundException('La película <id> no existe')` `attachTorrentSource` already throws for an
unowned film. No new message.

Neither operation gained `@AllowService()`. A `SERVICE_TOKEN` principal is rejected by the global
guard on both with `No autenticado`, exactly as it always was — this feature did not add or remove
that rejection. That rejection is also not a gap for the machine credential: the `worker` never
called `movie(id)` before this feature and still does not. Its actual need for film metadata —
`tmdbId`, `title`, `year`, `originalLanguage`, `contentKind`, `outputRoot` — is served by
`processJob(id)`, which does carry `@AllowService()` and returns those fields pre-joined from
`Movie` (`services/api/src/process-jobs/process-jobs.service.ts`). If a future worker code path
genuinely needs to read a film by internal id, that grant is added then, with its own
justification — not as a side effect of this feature.

### `show(id)` returns seasons and episodes, scoped like `movie(id)` (`009-show-detail`)

`Show` gains `seasons: [Season!]!`, resolved through a new query, `show(id: Int!): Show`:

```graphql
type Episode {
  id: ID!
  episodeNumber: Int!
  title: String
  overview: String
  releaseDate: DateTime
  status: String!
}

type Season {
  id: ID!
  seasonNumber: Int!
  releaseDate: DateTime
  episodes: [Episode!]!
}

type Query {
  show(id: Int!): Show
}
```

- **`Episode.status` crosses as plain `String!`, same reasoning as `Movie.status`/`Show.status`.**
  Not `registerEnumType`'d — introducing an enum for the third structurally-parallel status field
  and not the other two would make them diverge for no reason.
- **No image field on `Season` or `Episode`.** The schema has none — only `Show.posterUrl` exists;
  this query never surfaces a season or episode still.
- **`null` means "not available to you", identical to `movie(id)`'s rule (`008-movie-detail`).**
  `show(id)` resolves through the same `UserShow` join `shows` already uses:
  `findFirst({ where: { id, users: { some: { userId } } }, include: { seasons: { orderBy: {
  seasonNumber: 'asc' }, include: { episodes: { orderBy: { episodeNumber: 'asc' } } } } } })`. A
  nonexistent id and an id the caller has no `UserShow` link to return the exact same `null`, no
  `errors`, no `extensions` code — do not read either outcome as proof of the other's absence.
- **`seasons`/`episodes` arrive pre-ordered.** `seasonNumber` and `episodeNumber` ascending, both
  server-side in the Prisma `include` above, not sorted by any consumer. A consumer that re-sorts
  client-side would mask a future ordering regression instead of surfacing it.
- **No `@AllowService()`.** A `SERVICE_TOKEN` principal is rejected by the global `JwtAuthGuard`
  before the resolver runs, `No autenticado`, matching `shows` and `movie(id)`. The worker has no
  call site for `show(id)` today; add the grant only when one exists, with its own justification.

The series-card link (`MediaCard`) is fixed entirely in `web`, with no schema change: `MediaList`
already receives a `mediaType` prop for its own empty-state text and now forwards it into
`MediaCard`, which resolves its `href` off that prop instead of a nonexistent `item.type` field.
`web` retypes this query by hand in `src/actions/shows.ts`'s `getShowById`, same as every other
query — no codegen.

### Language preferences drive the encode payload, in two different ISO vocabularies (`011-av1-transcode`, revised by `029-settings-screen-tabs`, `030-language-regional-variants`, `039-per-title-language-split`)

```graphql
type Language {
  id: ID!
  tag: String!
  iso2: String!
  iso3: String!
  name: String!
}

type Query {
  languages: [Language!]!
}

type Movie {
  audioLanguages: [Language!]!
  subtitleLanguages: [Language!]!
  audioMandatory: Boolean!
}

type Show {
  audioLanguages: [Language!]!
  subtitleLanguages: [Language!]!
  audioMandatory: Boolean!
}

type UserPreferences {
  audioMandatory: Boolean!
  acquireTheatrical: Boolean!
  acquireDigital: Boolean!
  acquirePhysical: Boolean!
}

type Mutation {
  setMoviePreferredTrackLanguages(movieId: Int!, kind: LanguageTrackKind!, tags: [String!]!): [Language!]!
  setShowPreferredTrackLanguages(showId: Int!, kind: LanguageTrackKind!, tags: [String!]!): [Language!]!
  setMovieAudioMandatory(movieId: Int!, mandatory: Boolean!): Boolean!
  setShowAudioMandatory(showId: Int!, mandatory: Boolean!): Boolean!
  setAudioMandatory(mandatory: Boolean!): UserPreferences!
  setAcquisitionWindows(theatrical: Boolean!, digital: Boolean!, physical: Boolean!): UserPreferences!
}

type EncodeJobDetails {
  # …every existing field, unchanged…
  allowedAudioLanguagesIso3: [String!]!
  allowedAudioLanguageTags: [String!]!
  allowedSubtitleLanguagesIso3: [String!]!
  allowedSubtitleLanguageTags: [String!]!
}
```

As of `076-automatic-movie-acquisition`, `UserPreferences` carries `acquireTheatrical`, `acquireDigital`
and `acquirePhysical`, and `setAcquisitionWindows` replaces all three in one write. All three
arguments are always sent — there is no partial update, because the `/preferences` form saves them
together. `RankingContext.minSourceRank`, the quality floor the sweep arms, is `api`-internal and
deliberately not part of this contract.

As of `039-per-title-language-split`, `Movie.preferredLanguages`/`Show.preferredLanguages` and
`setMoviePreferredLanguages`/`setShowPreferredLanguages` are **gone, not deprecated** —
`audioLanguages`/`subtitleLanguages` and `setMoviePreferredTrackLanguages`/
`setShowPreferredTrackLanguages` (taking `kind: LanguageTrackKind!`) replace them one for one, backed
by the same `UserMovieLanguage`/`UserShowLanguage` join tables, now keyed additionally by `kind`
(`@@id([userId, movieId, languageId, kind])`). `EncodeJobDetails.allowedLanguagesIso3`/
`allowedLanguageTags` are gone the same way, replaced by an audio pair and a subtitle pair built by
one walk over the same merge described below — see that section for the split.

`Language.tag` is the identifier as of `030-language-regional-variants`: a unique BCP-47 tag (`en`,
`ja`, `es-419`, `es-ES`). `iso2` stays on the type and in the table but **is no longer unique** —
three rows now carry `es`, since `es-419` (Latin American Spanish) and `es-ES` (European Spanish) are
ordinary rows that share it. `iso2` remains the join to TMDB's `originalLanguage` and the grouping key
`web` renders its picker's headings from — two or more rows sharing an `iso2` form a group, one row
stands alone, and `web` reconstructs this purely from the rows `languages` returns, never from a
hard-coded list of which languages carry regional variants.

`languages` reads the 22-row seeded `languages` table (`services/api/prisma/seeds/languages.ts`) but
returns only the **pickable** rows: a base-language row is omitted whenever variant rows of it exist.
Today that hides exactly `es` — a title's TMDB `originalLanguage` still resolves through it
server-side, but a user is never offered it directly as a choice. `name` is an English display string
derived server-side from `tag` (`src/languages/language-names.ts`), not stored, and is a fallback
only — `web` renders the localized name through `Intl.DisplayNames`, never through `name` or a message
catalog entry. `languages` is the only source `web` populates its language picker from — never a
hard-coded list.

Two join tables back the per-title preferences: `UserMovieLanguage` and `UserShowLanguage`, each a
composite-key row pointing at `Language`, cascading through the *ownership* row (`UserMovie`/
`UserShow`), not through `Movie`/`Show` directly — a preference has no meaning once the title leaves
the user's library. Both mutations **replace** the whole list; there is no add/remove pair, and `[]`
clears it.

`Movie.audioLanguages`/`Movie.subtitleLanguages` (and the `Show` twins) resolve to the **calling
user's own** list for that title and kind, never the merge across owners — the merge is an
encode-time-only concept. Both mutations are scoped exactly like `movie(id)`/`show(id)` already are:
an unowned title is refused with the existing `La película <id> no existe` / `Recurso no disponible
para este usuario`, reused verbatim, never a new string. Neither mutation carries `@AllowService()`.
`Movie.audioMandatory`/`Show.audioMandatory` are read the same way, off the `user_movies`/
`user_shows` ownership row rather than a join table — see "The *Audio mandatory* flag is inert by
design" below.

Both mutations' list argument is `tags` as of `030-language-regional-variants` — renamed from `iso2`,
since a stored preference is now identified by BCP-47 tag rather than ISO-639-1 code. This is the
one breaking rename in that feature's delta, and it breaks silently: there is no codegen between
`api` and `web`, so a stale `$iso2` variable in `web`'s hand-retyped documents
(`services/web/src/actions/languages.ts`) fails at runtime with no compile error in either service.
The validator behind both mutations (`validateAndResolveLanguageIds` in
`services/api/src/languages/languages.service.ts`) checks the submitted tag against the **whole**
`languages` table, not the filtered/pickable catalog `languages` returns — a directly-submitted `es`
is accepted, because it is a real row meaning "Spanish, no variant preference," even though it is
never offered as a choice. Submitting a tag with no row at all (a malformed or unseeded tag such as
`es-AR`) is rejected with `error.language.unavailable`; a tag repeated in the same call is rejected
with `error.language.duplicate`. Both are **write-path** errors only — they answer "is this a tag we
have a row for," never "does this release contain the track" — nothing in either mutation inspects a
file.

**The old per-user global level (`User.preferredLanguages`, `Mutation.setPreferredLanguages`,
`UserLanguage`) was removed by `029-settings-screen-tabs`**, replaced at the time by the
installation-wide `default_languages` setting (see "Settings become administrator-only" below) —
one value administrators set from the Descarga tab, not a row per user. No backfill: the old
`user_languages` rows were discarded with the table, since the project was still in development
when this shipped.

**A per-user global level came back with `021-user-preferences`**, reshaped:
`UserLanguagePreference`, keyed `@@id([userId, languageId, kind])` and split by
`LanguageTrackKind` from the start (see `Query.preferences`/`Mutation.setPreferredTrackLanguages`
below). Its rows had no encode-time reader until `042-encode-global-language-preferences`.
`collectAllowedLanguages` in `services/api/src/process-jobs/process-jobs.service.ts` now unions the
title's original language ∪ `default_languages` (resolved iso2 → iso3) ∪ each owner's global
`UserLanguagePreference` of that kind ∪ each owner's per-title preference of that kind, original
first, deduplicated. The per-title level is unchanged by `042`; the global level moved from
"stored but unread" to "read at encode time, additively, on the same terms as everything else in
the union."

`EncodeJobDetails.allowedAudioLanguagesIso3`/`allowedSubtitleLanguagesIso3` is where the two
vocabularies meet. Every stored preference is a BCP-47 tag (`es`, `es-419`, `es-ES`, `en`, `ja`) —
`es-419`/`es-ES` share the ISO-639-1 code `es` with the base row, which is the same alphabet
`Movie.originalLanguage`/`Show.originalLanguage` already use, since that's what TMDB returns. But
`ffprobe` reports `tags.language` in ISO-639-2/B (`spa`, `eng`, `jpn`), and that's what the worker
actually compares against. As of `039-per-title-language-split`, this used to be **one** merged list
feeding both the audio and subtitle rule functions; it is now **two**, each built the same way —
`{original} ∪ ⋃(`default_languages`) ∪ ⋃(global preference of every owner, of that kind only) ∪
⋃(per-title preference of every owner, of that kind only)` (the global term added by
`042-encode-global-language-preferences`), deduplicated, original first — resolved server-side into
`iso3` before either ever leaves `api`,
because `Language` (with both codes) only exists on this side of the boundary. `originalLanguageIso3`
stays on the payload alongside the audio pair only, not redundant with either list's first element:
the worker needs to know *which* of the allowed audio languages is the mandatory one, and inferring
that from list position is a rule that breaks the moment someone reorders the list. Both fields are
hand-retyped in **two** places on the worker side with no compiler across either seam —
`src/jobs/encode.job.ts`'s `EncodeJobDetails` and `src/encode/types.ts`'s `EncodeInput` — miss one and
that field silently arrives `undefined`, which the rule function reads as "no preference of that
kind," no error anywhere. **`default_languages` itself is not split** — the same installation-wide
setting seeds both the audio and the subtitle pair, unsplit, exactly as it did before this feature;
only the per-title, per-owner preference is kind-specific.

`EncodeJobDetails.allowedAudioLanguageTags`/`allowedSubtitleLanguageTags` are the same two merges,
expressed in tags instead of resolved to ISO-639-2/B — added by `030-language-regional-variants` (as
one field) and consumed by the worker since `031-worker-language-variants`; split into a pair by
`039-per-title-language-split` alongside the iso3 pair, for the identical reason. They exist because
the collapse to `iso3` is lossy by design: `es-419` and `es-ES` both resolve to `spa`, so the iso3
lists alone cannot tell the worker which Spanish variant, if any, was actually asked for — the tag
lists preserve that. Neither tag list is a superset that makes its iso3 counterpart redundant — the
worker only ever matches `ffprobe`'s ISO-639-2/B output, so neither iso3 list can be dropped or
narrowed without breaking every encode. All four fields are produced by **one walk** over four `Set`s
in `collectAllowedLanguages` (`services/api/src/process-jobs/process-jobs.service.ts`) — the original
language and every `default_languages` entry seed all four unconditionally, and each owner's global
and per-title preference each seed only the pair matching their `kind`, through the same branch — so
the audio and subtitle lists cannot drift apart from being built by two separate passes over the same
data. `EncodeJobDetails` resolves a
title's `originalLanguage` (ISO-639-1) to `{ tag, iso3 }` via `resolveOriginalLanguage`, a single
lookup **keyed by `tag`** rather than `iso2` — a base row's tag is its ISO-639-1 code by construction,
so this is exact, unlike a lookup on the now-non-unique `iso2`, which could return a variant row
instead of the base one and open every Spanish-original title's tag lists with a variant nobody chose.
`031-worker-language-variants` is the follow-up `030` left this to: the worker reads the tags and uses
them to choose *which* Spanish track to keep, routing the audio pair to `getAudioParams` and the
subtitle pair to `getSubtitleParams` in `src/ffmpeg/buildCommand.ts` — two argument pairs into two
functions, never crossed. It resolves `es-419`/`es-ES` → `spa` from a worker-local table
(`services/worker/src/ffmpeg/variants.ts`), in the same spirit as `iso639.ts`, because the payload
carries flat lists and not the tag→`iso3` association — only `api` holds the `languages` table that
links them. Moving `{ tag, iso3 }` pairs onto the wire would remove that duplication and is the right
move the day a third language grows variants; it stayed out of scope here too.

**Track titles are a separate query, keyed by `iso3` (`051-language-track-titles`).**

```graphql
type LanguageTrackTitle {
  iso3: String!
  title: String!
}

type Query {
  trackTitles: [LanguageTrackTitle!]!
}
```

`Language` itself gains no field — `trackTitle` exists as a nullable column on the `languages`
table, but `languages` stays exactly the pickable catalog `web` renders. `trackTitles` is a
separate query for the same reason `languages` cannot answer this need directly: `languages` hides
the base-language row whenever variant rows of it exist (see above), and the base row is precisely
the one carrying the native-script title (`es` → `Español`) — `es-419`/`es-ES` carry no title of
their own, since their display strings (`Latino`, `Español (España)`) come from the worker-local
`variants.ts`, not from the database. `findTrackTitles()` in
`services/api/src/languages/languages.service.ts` reads every row, keeps only the ones with a
non-empty `trackTitle`, and where several rows share an `iso3` (a base language plus its regional
variants), picks the base row (`tag === iso2`) — the collapse happens here, once, so no consumer
ever has to reproduce it. A row with no title contributes no entry; there is no
present-but-null-title case. The worker (`services/worker/src/api/track-titles.ts`) calls this
once per encode job, folds the (unordered) list into a `Record<string, string>` keyed by `iso3`,
and passes it down as `EncodeInput.trackTitles` to `trackLanguageTitle` in `src/ffmpeg/params.ts`,
which still checks the variant override first and falls back to the bare ISO code when a key is
missing — unreachable `api`, a thrown GraphQL error, or an unseeded language all degrade to that
same fallback rather than failing the encode.

**The *Audio mandatory* flag is inert by design (`039-per-title-language-split`, `0.2.0`).**
`UserPreferences.audioMandatory`, `Movie.audioMandatory` and `Show.audioMandatory` are three
independent booleans (`User.audioMandatory`, `UserMovie.audioMandatory`, `UserShow.audioMandatory` —
one column each, default `false`, not per-language and not tri-state), written by
`setAudioMandatory`/`setMovieAudioMandatory`/`setShowAudioMandatory` respectively. **Nothing reads
any of the three** — `EncodeJobDetails` gains no field for it, `collectAllowedLanguages` never touches
it, and `grep -rn "audioMandatory" services/worker/` returns nothing. This is the requirement, not an
oversight left for later: the flag exists in the UI and the database only, as a placeholder for a
future worker rule that does not exist yet. A future change that starts consuming it must add a new
`EncodeJobDetails` field explicitly — reading `UserMovie.audioMandatory` directly from `worker` would
violate Article III (the database belongs to `api`) even once a consumer exists.

A missing original-language audio track is a hard failure (`encodeFailed`, no new GraphQL surface) —
replacing the previous behaviour of silently copying every audio track untranscoded. A missing *extra*
language is not an error; the encode continues with what's present.

### The encode payload carries the downloads root (`012-post-download-processing`)

```graphql
type EncodeJobDetails {
  # …every existing field, unchanged…
  downloadsRoot: String!
}
```

Resolved in `services/api/src/process-jobs/process-jobs.service.ts` with
`mediaRoots.resolveFromRoot('downloads', '.')` — the **root itself**, not the `path_downloads`
setting. Torrents save under `<root>/<path_downloads>/<hash>` while tus uploads stage under
`<root>/imports/<uploadId>`, and the worker's containment check (`REQ-12`) has to cover both, so it
needs the root, not the narrower segment either kind happens to live under.

It is non-null and, like `outputRoot`, an absolute **container** path that reaches `worker` and
stops there — it never crosses into `web`. If the downloads root is not mounted,
`resolveFromRoot` throws and the whole `processJob(id)` query fails with the existing
`La raíz "<label>" no está montada en este container — revisá HOST_DOWNLOADS_DIR en el .env y
volvé a levantar el stack.` — the worker cannot usefully encode into a stack whose volumes are
wrong, so failing loudly here is the intended outcome, not something a consumer should catch.

`downloadRemove(mediaSourceId: Int!): String!` is unchanged, including its
`omitido: mediaSource <id> no es un torrent` response for a source with no infohash. What changed
is on the `worker` side, in `src/jobs/cleanup-source.ts`: that string no longer means "nothing to
delete" — the worker calls `downloadRemove` only for a torrent (branching on `sourceKind`), but
deletes files for every source kind. Reading `omitido: …` as "cleanup is done" would silently
reinstate the bug this feature fixes, where an uploaded file's `imports/<uploadId>` directory was
never removed.

Consumer obligations: `worker` adds `downloadsRoot` to the `processJob(id)` query and to the local
`EncodeJobDetails` type in `src/jobs/encode.job.ts` — both, in the same edit, per the usual
hand-retyped-contract risk this document warns about. `web` has no obligation; it never queries
`processJob`.

### Season packs replace `matchedFilePath` with a fan-out (`013-season-pack-processing`)

```graphql
input SourceFileInput {
  # …existing…
  isVideo: Boolean!
}
input ScannedMatchInput {
  filePath: String!
  seasonNumber: Int
  episodeNumber: Int
}
type MediaSource {
  # …existing…
  seasonId: Int
  hasUnmatchedFiles: Boolean!
}
type EncodeCompletedResult {
  message: String!
  removeTorrent: Boolean!
  deleteInputFile: Boolean!
  deleteDownloadPath: Boolean!
}
type Mutation {
  sourceScanned(mediaSourceId: Int!, files: [SourceFileInput!]!, matches: [ScannedMatchInput!]!): MediaSource!
  encodeCompleted(processJobId: Int!, outputFilePath: String!, ffmpegCommand: String!): EncodeCompletedResult!
  downloadRemove(mediaSourceId: Int!, deleteFiles: Boolean = true): String!
  addMagnetToSeason(seasonId: Int!, magnet: String!, force: Boolean = false): Season!
}
```

**`matchedFilePath: String` → `matches: [ScannedMatchInput!]!` was safe to replace outright**, not
additively, because it had exactly one consumer (`worker`'s `source-ready.job.ts`) and both sides
of the seam changed in the same feature's commits. A source used to report a single winning file;
now it reports every file it resolved to an episode (or, for a film/single episode, still exactly
one). `matches: []` — or every match failing to resolve — reaches the same `ERROR` branch the old
empty-scan case did.

**`SourceFileInput.isVideo`** exists so `api` never has to guess a file's kind from its extension. The
`VIDEO_EXTENSIONS` list lives once, in `services/worker/src/scan/scan-folder.ts`; `api` trusts the
flag the worker reports per file. Duplicating that list into `api` was considered and rejected
during planning — the two lists would drift silently, and the failure mode is invisible: a sidecar
misclassified as video (or a video misclassified as a sidecar) changes `hasUnmatchedFiles`, which
changes whether `deleteDownloadPath` ever fires, with no error anywhere.

**`MediaSource.hasUnmatchedFiles`** is recomputed on every `sourceScanned` call, never accumulated —
true when at least one *video* file of the download resolved to no episode. It does not count
non-video files: a `.nfo`/`.srt` sidecar sitting next to every matched episode does not suppress
cleanup.

**`EncodeCompletedResult`** replaces `encodeCompleted`'s bare `String!` return. The three booleans are
the cleanup verdict for the `ProcessJob` that just finished, computed server-side because only
`api` can see the sibling jobs of a season pack's shared `MediaSource`:

| Flag | True when |
| :-- | :-- |
| `removeTorrent` | No sibling `ProcessJob` of this source is left non-terminal — this is the **last** job to finish, whether it succeeded or not. |
| `deleteInputFile` | The source has **more than one** `ProcessJob` (a season-pack episode; false for a film or a single-episode source). |
| `deleteDownloadPath` | **Every** job of the source ended `COMPLETED` **and** `hasUnmatchedFiles` is `false`. |

A film or single-episode source (one job) always resolves to `(true, false, true)` — today's
behaviour, preserved exactly. A season pack's episodes each get `(false, true, false)` until the
last one finishes, which flips `removeTorrent` (and `deleteDownloadPath`, if nothing went wrong) —
this is intentional, not a race to fix: qBittorrent holds the torrent, showing it as "missing files"
for the duration of the pack, but the download itself completed before any encode started, so no
file the torrent is seeding disappears out from under it mid-download. See `spec.md`'s Risks table.

**`downloadRemove`'s new `deleteFiles` argument** defaults to `true` — unchanged default, unchanged
behaviour for any caller that omits it. The season-pack cleanup pipeline is the one caller that
always passes `false`: the worker's `cleanup-source.ts` now owns every filesystem deletion behind
its own `isInsideRoot` checks, so `downloadRemove` there only has to detach the torrent from
qBittorrent, not touch its files.

**`addMagnetToSeason`** is the minimal trigger this feature needed to create a season-scoped
`MediaSource` at all — nothing else does, and without it the fan-out above would have been
untestable without hand-written SQL (Constitution Article III forbids that as more than
inspection). Its web UI followed later, in `059-season-pack-acquisition-ui`. `Season` itself gains
no new field — its active-source conflict is resolved
server-side in `SeasonsService.attachTorrentSource`, scoped by `MediaSource.seasonId` the same way
`EpisodesService.attachTorrentSource` is scoped by `episodeId`.

Consumer obligations: `worker` adds `seasonId` to the `mediaSource(id)` query and to
`MediaSourceQueryResult` in `source-ready.job.ts`, sends `matches` instead of `matchedFilePath`
with `isVideo` on every file, and reads all four fields of `encodeCompleted`'s result in
`encode.job.ts` — reading a missing field as `false` (silently skipping a deletion) or as `true`
(silently deleting something live) is exactly the bug this document exists to prevent, so a missing
field there is a hard `console.error` and cleanup is skipped entirely, never guessed. `web` had no
obligation as of this feature — it queried none of `sourceScanned`, `encodeCompleted`, or
`addMagnetToSeason`; `059-season-pack-acquisition-ui` below is what gives it its first caller.

### UI internationalization (`018-ui-i18n`)

`User` gained `uiLocale: String` (nullable — `null` means "not set, fall through to
`Accept-Language`"), plus `Query.supportedLocales: [String!]!` and
`Mutation.setUiLocale(locale: String!): User!`. `MediaSource` gained `errorKey: String` and
`errorParams: String` alongside its existing `errorMessage`; `ProcessJob` gained the same two
columns but they are **not** exposed on the GraphQL type — only persisted, read back by nothing
outside `api` itself. `Mutation.encodeFailed` changed arity from `(processJobId, errorMessage):
String!` to `(processJobId: Int!, errorKey: String!, errorParams: String, errorMessage: String!):
Boolean!` — a breaking change, which is why `017`'s note above about the queue payload applies
here too: `worker` and `api` must ship this together, or a failed encode reports nothing and the
`ProcessJob` sits in `ENCODING` forever with no error logged anywhere.

```graphql
type User {
  uiLocale: String
}

type MediaSource {
  errorKey: String
  errorParams: String
}

type Query {
  supportedLocales: [String!]!
}

type Mutation {
  setUiLocale(locale: String!): User!
  encodeFailed(
    processJobId: Int!
    errorKey: String!
    errorParams: String
    errorMessage: String!
  ): Boolean!
}
```

**The error envelope.** Every `api` exception that carries a key now arrives on the wire as:

```json
{
  "message": "Movie 42 does not exist",
  "extensions": {
    "code": "NOT_FOUND",
    "i18n": { "key": "error.movie.not_found", "params": { "id": 42 } }
  }
}
```

`message` is always English and always present — REQ-8's fallback, and the thing that keeps a row
legible from `bin/mysql` with no catalog. `extensions.i18n` is present only when the throw site has
been keyed; an un-migrated or genuinely unexpected error (a 500, a database error) passes through
with no `i18n` extension at all — `web`'s `graphql-error.ts` and `worker`'s `graphql-client.ts` both
fall back to `message` in that case, never rendering a bare key. `params`, when present, is a JSON
object **encoded as a `String`**, not a JSON scalar — both sides `JSON.parse`/`JSON.stringify` it by
hand, since this repo has no custom GraphQL scalars.

The REST `/uploads` route (below) carries the same `{ key, params? }` shape under a top-level
`i18n` field in its JSON error body — **not** wrapped in `extensions`, since it isn't a GraphQL
response. `web`'s uploads modal reads that shape directly rather than reusing the GraphQL-shaped
translator.

**The key vocabulary is split across two hand-synced files**, the same pattern
`services/*/src/queue/types.ts` already uses for the BullMQ payload: `api` owns
`services/api/src/i18n/error-keys.ts`, `worker` owns `services/worker/src/i18n/error-keys.ts`.
Three keys are defined by `api` and reused byte-identical by `worker` — `error.processJob.not_found`,
`error.source.no_target`, `error.source.no_download_path` — because `worker` calls `api`'s
`mediaSource`/`processJob` queries and needs to recognize the same failure, not invent a
worker-local variant. Nothing checks the two lists agree; `worker`'s Docker build context
(`./services/worker`) cannot physically see `../api`. `web` reads keys off the wire, translates
them through its own catalog (`messages/{en,es}.json`, under an `errors.*` namespace with the
leading `error.` stripped — `error.auth.unauthenticated` → `errors.auth.unauthenticated`), and
never needs its own copy of the key *list*, since REQ-8's English fallback covers whatever a
catalog gap leaves untranslated.

The full vocabulary, by owner:

| Owner | Keys |
| :-- | :-- |
| `api` — auth | `error.auth.unauthenticated`, `error.auth.session_expired`, `error.auth.invalid_credentials`, `error.auth.account_disabled`, `error.auth.admin_required` |
| `api` — users | `error.user.username_taken`, `error.user.not_found`, `error.user.cannot_disable_self`, `error.user.cannot_disable_last_admin`, `error.user.cannot_delete_self`, `error.user.cannot_delete_last_admin`, `error.user.unsupported_locale` |
| `api` — movies/shows/seasons/episodes | `error.movie.not_found`, `error.movie.not_in_catalog`, `error.movie.download_in_progress`, `error.show.not_available`, `error.show.not_in_catalog`, `error.season.not_found`, `error.season.download_in_progress`, `error.episode.not_found`, `error.episode.download_in_progress`, `error.magnet.already_attached`, `error.magnet.already_attached_season` (`063`, params `{show, number}`), `error.media.unsupported_type`, `error.media.catalog_unavailable` (`033-billboard-and-navigation`) |
| `api` — magnet parsing | `error.magnet.not_a_magnet`, `error.magnet.invalid_infohash`, `error.magnet.v2_unsupported` |
| `api` — media-roots | `error.mediaRoot.unknown`, `error.mediaRoot.not_mounted`, `error.mediaRoot.invalid_path`, `error.mediaRoot.absolute_path`, `error.mediaRoot.escapes_root`, `error.mediaRoot.folder_not_found`, `error.mediaRoot.not_a_folder` |
| `api` — settings/languages/clients | `error.setting.not_editable`, `error.setting.expected_boolean`, `error.setting.expected_int`, `error.setting.expected_enum`, `error.setting.missing`, `error.language.duplicate`, `error.language.unavailable`, `error.mediaServer.unknown`, `error.mediaServer.not_configured` (`034-jellyfin-library-reconciliation`), `error.indexer.unavailable`, `error.indexer.no_infohash`, `error.indexer.definition_not_allowed`, `error.indexer.test_failed`, `error.indexer.flaresolverr_missing`, `error.indexer.not_found` (`112-in-app-indexer-setup`) |
| `api` — media-sources/process-jobs | `error.source.not_found`, `error.source.no_target`, `error.source.match_not_reported`, `error.source.scan_no_video`, `error.source.no_download_path`, `error.source.replaced`, `error.source.superseded` (`087-force-replacement-arbitration`), `error.processJob.not_found` |
| `api` — downloads (torrent client) | `error.download.torrent_client_rejected` (`{status}`, `0` when unreachable), `error.download.torrent_client_unauthorized` (no params; `401`/`403` from qBittorrent — `104-torrent-api-key-auth`) |
| `api` — ffprobe-logs | `error.ffprobeLog.not_found`, `error.ffprobeLog.empty_payload` |
| `api` — uploads (GraphQL) | `error.upload.target_ambiguous` |
| `api` — uploads (REST) | `error.upload.ticket_expired`, `error.upload.ticket_wrong_movie`, `error.upload.ticket_wrong_episode`, `error.upload.metadata_incomplete` |
| `api` — DTO validation | `error.validation.setting_key_required`, `error.validation.setting_value_required`, `error.validation.user_id_required`, `error.validation.login_username_required`, `error.validation.login_password_required`, `error.validation.user_name_required`, `error.validation.username_min_length`, `error.validation.password_min_length` |
| `worker` — encode pipeline | `error.encode.no_video_stream`, `error.encode.no_original_audio`, `error.encode.original_audio_undetermined` (`{iso3}`, `122`), `error.encode.no_allowed_audio` (`{languages}`, `137`: the per-title switch allowed a missing original, and no audio track is in any allowed language either), `error.encode.probe_failed`, `error.encode.ffmpeg_failed`, `error.encode.no_output`, `error.encode.mkvmerge_failed`, `error.encode.episode_numbers_missing`, `error.encode.unknown_driver`, `error.encode.output_invalid` (`{detail}`, `177`), `error.encode.move_failed` (`032-optional-compression`, the passthrough path used when compression is off), `error.encode.disc_remux_failed` (`{code}`, `{stderr}`; `mkvmerge` could not assemble a Blu-ray playlist into an MKV — `100-bluray-disc-remux`), `error.source.disc_playlist_ambiguous` (`{playlists}`; reported through `sourceScanFailed` when two playlists tie for the main film — `100-bluray-disc-remux`), `error.encode.unexpected` (catch-all for a non-`KeyedError` throw — `encodeFailed`'s `errorKey` is required, so a failure never reports with no key) |
| `worker` — reused from `api` | `error.processJob.not_found`, `error.source.no_target`, `error.source.no_download_path` |

**Locale resolution never crosses the GraphQL boundary as a header or argument.** `web` resolves
the active locale itself, server-side (the exact order gained a step in `029-settings-screen-tabs`,
below). `api` and `worker` never see which locale is active — they only ever produce English
`message`/`errorMessage` text and a key.
`Query.supportedLocales` is the one place the supported set crosses the boundary, and it exists
so `setUiLocale` and any future locale picker have a single source of truth to validate against
instead of a second hardcoded list in `web`.

### Settings become administrator-only, plus the installation default locale (`029-settings-screen-tabs`)

```graphql
type Query {
  """
  The installation's default UI language, or null when unset. Public: `web`
  resolves the request locale before it knows who is asking.
  """
  defaultUiLocale: String

  """Administrator only."""
  settings: [Setting!]!
}

type Mutation {
  """Administrator only."""
  updateSettings(entries: [SettingInput!]!): [Setting!]!
}
```

`Query.settings` and `Mutation.updateSettings` now require an administrator —
`error.auth.admin_required`, the same refusal `users`/`updateUser` already return. `defaultUiLocale`
is the one exception, `@Public()` like `login`, because `web` calls it while rendering `/login`,
before it knows who is asking; `AdminGuard` is applied per method on `SettingsResolver`, never at
class level, or that single query would break for every logged-out visitor.

The settings catalog gained two keys: `ui_locale` (one of `Query.supportedLocales`, validated as an
ordinary `enum` catalog entry — rejecting an unsupported value with `error.setting.expected_enum`,
the same key `media_server_client` already uses) and `default_languages` (a comma-separated,
possibly-empty, ordered list of ISO-639-1 codes, validated through the same
`error.language.unavailable`/`error.language.duplicate` checks `setMoviePreferredLanguages` uses).
`SettingInput.value`'s validation relaxed from `@IsNotEmpty()` to `@IsString()` so the empty string —
"no default languages" — is representable on the wire; the per-kind emptiness rule now lives in the
settings catalog instead.

**Locale resolution order gained a step.** `web` now resolves the active locale as
`User.uiLocale` (via `me`) → `defaultUiLocale` (if set and supported) → the request's
`Accept-Language` header → `en`. This applies to every request, including an anonymous one — the
installation default is what lets an administrator set the language once for every user who never
picked their own.

### The ffprobe log is written before the encode, not after (`023-ffprobe-log`)

```graphql
type FfprobeLog {
  id: Int!
  file: String!
  ffprobe: String!
  createdAt: DateTime!
}

type Query {
  ffprobeLogs(file: String, take: Int! = 50, skip: Int! = 0): [FfprobeLog!]!
  ffprobeLog(id: Int!): FfprobeLog!
}

type Mutation {
  recordFfprobe(file: String!, ffprobe: String!): FfprobeLog!
  deleteFfprobeLog(id: Int!): Boolean!
}
```

Purely additive — no existing type, field or argument changed, so `web` needed no change at all and
consumes none of this.

`ffprobe` is the raw `ffprobe` stdout as a `String`, **not** a JSON scalar: this repo has no custom
scalars, and `errorParams` above already travels hand-encoded the same way. That is not just
consistency — the stored bytes must stay byte-identical to what `ffprobe` emitted, because a row is
meant to be pasted straight into the case corpus at `services/worker/ffmpeg/`, which is verbatim
probe output. A scalar that round-trips through `JSON.parse`/`JSON.stringify` reorders keys and
reformats numbers, and the corpus would quietly drift from reality. For the same reason
`getMetadata` in `services/worker/src/ffmpeg/metadata.ts` returns `{ metadata, raw }` rather than
re-serializing its parsed value.

`ffprobeLogs` orders `createdAt` descending then `id` descending, so paging stays stable when
several probes land inside the same second; `file` filters on **exact equality**, never a prefix or
a `LIKE`. `take`/`skip` are non-null with defaults — Nest emits `Int! = 50` for an argument carrying
a `defaultValue`, so the generated SDL reads `Int!` where `spec.md`'s delta wrote `Int`. Same
behaviour for every caller; the shipped `schema.gql` above is the authority.

**The authorization split is per method, and it is load-bearing.** `recordFfprobe` carries
`@AllowService()` — it is the worker's write path, called with `SERVICE_TOKEN`. The other three
carry `@UseGuards(AdminGuard)` **individually**. `AdminGuard` rejects any principal whose
`type !== 'user'`, so the class-level placement `UsersResolver` uses would also reject the worker on
`recordFfprobe` — and the worker swallows that rejection by design (below), so the table would stay
empty forever with no error anywhere except one line in the worker log. `services/api/src/ffprobe-logs/ffprobe-logs.resolver.spec.ts`
asserts the wiring off the metadata Nest actually sees, because no runtime test would catch it.

Consumer obligations: `worker` calls **only** `recordFfprobe`, selects `{ id }` and discards the
result. It treats **every** error in this feature as non-fatal — `error.ffprobeLog.empty_payload`, a
stale `SERVICE_TOKEN` giving `error.auth.unauthenticated`, a transport failure, anything unforeseen:
`console.error` and the encode continues. This is the second documented exception to the worker's
"errors must not be swallowed" rule, and the reasoning is `cleanupSource`'s from
`012-post-download-processing` — a diagnostic write must never demote a job that produced a good
file. The `try/catch` therefore wraps the `fetchGraphQL` call **only**; widening it to cover the
probe would turn a real `ffprobe` failure into a silent skip and let the encode run with no
metadata.

**Timing is part of the contract, not an implementation detail.** The mutation is sent after
`ffprobe` returns and **before** FFmpeg starts, not when the encode finishes. An encode that fails,
or a container killed mid-transcode, is exactly the case worth having evidence for. Mechanically
this is why `EncodeFn` (`services/worker/src/encode/types.ts`) gained a required `onProbe(file, ffprobe)`
callback alongside `onProgress`: the encode driver is a documented no-GraphQL seam, so the driver
invokes the callback and `jobs/encode.job.ts` owns the network call. Returning the probe out of the
driver would have been simpler and wrong — the driver only returns once the encode has finished.

`web` consumes none of these keys and gets no `messages/{en,es}.json` entry for them; the English
`message` is the fallback anyone reading them sees, which is REQ-8 of `018-ui-i18n` working as
designed.

### Download status and torrent tags (`022-download-status-tags`)

```graphql
# `movieDownloads`/`showDownloads` order by last activity, newest first (`063`)
type Download {
  mediaSourceId: Int!
  infoHash: String          # null for a LOCAL_FILE upload racing alongside torrents
  kind: String!             # SourceKind, plain String! — for display, not for branching
  label: String!            # "Transformers" | "Reacher S03E08" | "Reacher S03" (language-neutral, `063`)
  releaseTitle: String
  movieId: Int
  seasonId: Int
  seasonNumber: Int         # season packs only (`063`); web builds the localized label from it
  showId: Int               # set for season and episode rows (`064`)
  showTitle: String         # the series title, verbatim (`064`); web builds the season label from it
  owned: Boolean!           # the caller holds the title (`064`); gates row controls, never `kind`
  episodeId: Int
  status: String!           # SourceStatus, plain String! like every other status field
  torrentState: String      # raw qBittorrent state; null when the torrent is not in the client
  progress: Float           # 0..100; null when the torrent is not in the client
  downloadSpeed: Float      # bytes per second; null when the torrent is not in the client
  readAt: DateTime!
}

type Query {
  movieDownloads(movieId: Int!): [Download!]!
  showDownloads(showId: Int!): [Download!]!
  downloads: [Download!]!            # installation-wide (`064`)
  activeDownloadCount: Int!          # installation-wide (`064`)
}

type Mutation {
  downloadStart(mediaSourceId: Int!): Download!
  downloadStop(mediaSourceId: Int!): Download!
  downloadDelete(mediaSourceId: Int!): Boolean!
}
```

`Movie.mediaSourceId: Float` is **removed** from the schema — a consequence of inverting the
`Movie` ↔ `MediaSource` relation (below), not an independent decision. No consumer selected it.

**`downloadDelete` is not `downloadRemove`, and the names are close enough to be dangerous.** The
existing `downloadRemove(mediaSourceId: Int!, deleteFiles: Boolean = true): String!` is unchanged —
`@AllowService()`, called only by the worker's `cleanup-source.ts`, always with `deleteFiles: false`.
`downloadDelete` is the user-facing sibling: ownership-scoped, no `deleteFiles` argument, always
deletes files, returns a boolean rather than `downloadRemove`'s `omitido: …` string.

**`downloadRemove`'s behaviour grew without its signature changing.** When it removes a winner's
torrent it now also removes that source's losing siblings — the "race" below. The worker's call
site, arguments and return type are identical, so no typechecker on either side sees this; it is
recorded here for exactly that reason.

**The list is DB-first, joined to qBittorrent on `infoHash`.** Rows come from `media_sources`
filtered by the caller's owned title; a tag only narrows the `torrents/info` read on the qBittorrent
side. A tag is a title string with no ownership and no identity — deriving the list from it would
leak one user's downloads to another and pick up torrents a human tagged by hand. A torrent missing
from the client is still a row: `torrentState`/`progress`/`downloadSpeed` come back `null`, `status`
and `label` still come from the database.

**`infoHash != null` is the controllability test; `kind` is display-only.** `infoHash: null` means
the row is an upload with no torrent to start, stop or delete. `SourceKind` has two torrent values
(`TORRENT_SEARCH`, `TORRENT_FILE`), and both consumers hand-retype it with no codegen — branching on
`kind === 'TORRENT'` would compile, render, and silently strip the buttons off every row.

**`progress` is 0..100 over GraphQL, not qBittorrent's 0..1.** Converted once, server-side, in
`DownloadsService`; `TorrentClientInfo.progress` at the adapter boundary stays 0..1, passed through
unrescaled. A consumer that multiplies again renders 1%.

**A title may now race several acquisitions at once.** `Movie.mediaSourceId Int? @unique` — a
database-level 1:1 — is replaced by `MediaSource.movieId Int?`, making all four owner relations
(`movieId`/`episodeId`/`seasonId`, plus the existing torrent linkage) symmetric. The seven guards
that used to refuse a second acquisition with `…_DOWNLOAD_IN_PROGRESS` now refuse only a
**`COMPLETED`** target; a target that is merely downloading accepts a second, third, or Nth source
with no prompt. `force` and the three `…_ALREADY_COMPLETED` keys are unchanged —
`027-replace-completed-media`'s authorisation to replace a *completed* title, not this feature's to
touch. The `…_DOWNLOAD_IN_PROGRESS` keys themselves are deleted, not narrowed: `error-keys.ts`,
`messages.en.ts` and both `services/web/messages/*.json` catalogs, plus the key arrays in
`importMagnetModal.tsx`/`SearchTorrent.tsx`.

**`087-force-replacement-arbitration` broadens the three `…_ALREADY_COMPLETED` conditions, not
their names, status or copy.** Each of `attachTorrentSource` (movies/episodes/seasons),
`startSeasonUpload` and `createUploadTicket`/`handleUploadFinish` (uploads) now refuses without
`force` when the target's stored status is `COMPLETED` **or** the target holds a *delivered
source* — a `MediaSource` in `SCANNED` with no `ProcessJob` in `WAITING`/`QUEUED`/`ENCODING` and at
least one in `COMPLETED` (`isDeliveredSource`, `pipeline-status.ts`, beside `isRaceWinner`). This
closes the gap where a film replaced through a torrent/magnet, not an upload, never demoted its old
delivered source and stalled in `DOWNLOADING` forever with no error anywhere — `027`'s REQ-1 for
films, which the torrent/magnet path never actually implemented. `force` itself still means nothing
but "the user was shown the replacement warning and accepted it" (REQ-1); the demotion it now
authorises everywhere runs through the shared `DownloadsService.demoteDeliveredSources`.

**Correction (`088-acquisition-path-unification`):** the paragraph above, and every other mention
in this file of `attachTorrentSource` (movies/episodes/seasons) as three independent
implementations, is no longer accurate about the body — only about the names and the error
conditions, which are unchanged. `088` moved the one shared attach body (resolve `infoHash`, the
no-op/reactivation branch, the `COMPLETED`/delivered refusal, `add()` before any write, demote on
`force`, the update-or-create) onto `src/acquisition/attach-source.service.ts`'s
`AttachSourceService.attach()`, parameterized by a four-member `AttachTarget` descriptor per
target kind (`resolve`, `refuse`, `labels`, `column`). `MoviesService`/`EpisodesService` still
expose a thin private `attachTorrentSource` wrapper that builds the descriptor and delegates;
`SeasonsService` calls `AttachSourceService.attach()` directly from each public method with no
wrapper at all. The three error conditions, their keys, and every mutation's signature are exactly
as this file already describes — only "their own copy of the logic" is now false. `088` also added
two refusals (an `infoHash` already attached to a season, refused on a film or episode target) and
corrected one (an episode-to-episode collision now names the holder, not the target) — see
`spec.md`'s § GraphQL Contract Delta for the exact table.

**The race arbiter is one shared method on `DownloadsService`, entered from two places.** A torrent
announces completion through the existing `torrentCompleted` webhook; a tus upload announces its own
completion through `UploadsService.onUploadFinish`, which never passes through `DownloadsService`
otherwise. Both call the same `resolveRace(mediaSourceId)`, which since `087` returns
`{ outcome: 'WON' | 'SUPERSEDED' | 'IGNORED', message }` rather than a message string alone: if a
sibling of the same target already reached `READY`/`SCANNED` first, the call no longer swallows the
loser in silence — it writes the loser to `ERROR`/`error.source.superseded` and stops its torrent
when it has one, then returns `SUPERSEDED` (`IGNORED` covers the other no-op branches, e.g. no
winner found). Otherwise every other non-terminal sibling is stopped in qBittorrent and moved to
`PAUSED`, and the winner is left running to keep seeding (`outcome: 'WON'`). `message` stays
byte-identical to what each branch returned before `087` — it is still `torrentCompleted`'s response
body. Siblings are
always selected by `movieId`/`episodeId`/`seasonId`, never by tag — a tag is a title string two
different shows can share. When the winner's post-encode cleanup runs, `downloadRemove` sweeps the
losing siblings too: removed from the client with their files, rows deleted outright. This holds
**regardless of whether the winner itself has an `infoHash`** — an upload can win, and
`downloadRemove`'s pre-existing `!infoHash` early return no longer sits in front of the sweep, only
in front of the winner's own `torrentClient.remove` call.

**`torrentCompleted` is service-only and is believed only when qBittorrent agrees** (`135`). A user
principal is refused with `error.auth.unauthenticated` before anything is read. For the service
principal, `api` reads that one torrent from qBittorrent (`hashes` filter) before any write: a
torrent qBittorrent does not hold, or does not report finished (`READY`), gets the success body
`ignorado: <infoHash> no figura terminado en el cliente de torrents` and nothing changes; a
qBittorrent that cannot be read is logged and the completion is accepted unverified, as before.
The internal callers (`writeBackLiveStates`, `AttachSourceService`, the music progress sync) do not
re-read. Every other response body is unchanged.

Consumer obligations:

- **`web`**: retypes `Download` by hand in `src/types/downloads.ts` and `src/actions/downloads.ts`;
  keeps `force` on the acquisition actions and `createUploadTicket` untouched (027's); branches the
  panel's three row buttons on `infoHash != null`, never on `kind`; treats `progress`/`downloadSpeed`/
  `torrentState` arriving `null` as a normal, renderable state, not a loading state.
- **`worker`**: no obligation. `cleanup-source.ts` keeps calling `downloadRemove(mediaSourceId,
  deleteFiles: false)` for the winner with an unchanged signature and receives an unchanged
  `omitido: …` shape; it does not see the sweep happening beside its own call.

### `downloadDelete` accepts every source and cancels what it can (`047-source-deletion`)

The SDL is unchanged:

```graphql
type Mutation {
  downloadDelete(mediaSourceId: Int!): Boolean!
}
```

What changed is which sources it accepts and which errors it can raise, not its shape.

**`error.download.not_a_torrent` is no longer reachable from `downloadDelete`.** Before this
feature, `downloadDelete` called the same `requireTorrent` guard as `downloadStart`/`downloadStop`,
so an uploaded file (`infoHash: null`) could not be deleted at all — the exact gap `web`'s panel
worked around by hiding the button for that row. `requireTorrent` is now only called by
`downloadStart`/`downloadStop`, which remain torrent-only and still raise the key; it stays in
`error-keys.ts`/`messages.en.ts` for that reason. `downloadDelete` now accepts any `MediaSource` the
caller owns, torrent or upload, and only two errors can leave it:

| Condition | Error | Message |
| :-- | :-- | :-- |
| `mediaSourceId` missing, or owned by another user | `error.source.not_found` | `El medio {id} no existe` |
| The torrent client rejects the delete, or is unreachable | `error.download.torrent_client_rejected` | `El cliente de torrents rechazó la solicitud ({status})` |

**One delete now unwinds the whole pipeline, not just the torrent and the row.** In order:
`callTorrentClient` (only if `infoHash` is set — the sole step that can fail the mutation, per
`022-download-status-tags` NFR-6, so nothing is removed from disk or the database if it fails); a
Redis pub/sub cancellation published per `ProcessJob` of the source (below); every queue entry
withdrawn (`process`'s `media-source-<id>`, `encode`'s `job-<id>` for each job); the source's
downloads-side residue deleted from disk, confined to the downloads root
(`MediaRootsService.isInsideRoot`); the row deleted (Prisma cascades take `SourceFile`/`ProcessJob`
with it); the target's status recomputed from what remains, never walking a title with a `filePath`
already set (an already-completed source) backwards. **The library is never touched** — this is now
Article XII of the constitution, not just this feature's scope note.

**`web`'s controllability split.** `infoHash != null` remains the test for Play/Stop (unchanged from
`022-download-status-tags`); the delete button no longer sits behind that gate and renders for every
row, with kind-dependent confirmation copy (`messages.deleteModal.messageTorrent` /
`.messageUpload`) and an `encodingWarning` line when `status === "ENCODING"`.

Consumer obligations:

- **`web`**: no signature change to retype. `deleteDownloadAction` now gets called for rows with no
  `infoHash`; the confirmation modal branches on `infoHash != null`, the same test as the row
  buttons, never on `kind`.
- **`worker`**: subscribes to the cancellation channel below; no GraphQL obligation.

### Compression becomes optional (`032-optional-compression`)

```graphql
type EncodeJobDetails {
  """
  Whether this job must be re-encoded by FFmpeg. Resolved from the
  `compression_enabled` setting when this query is answered, not when the
  ProcessJob was enqueued. False means: skip ffprobe, ffmpeg and mkvmerge, and
  move the input file to the destination path instead. Everything else about
  the job — output path, completion report, cleanup — is unchanged.
  """
  compressionEnabled: Boolean!
}
```

No other type, field, argument or mutation changed. `Mutation.updateSettings` already accepts
arbitrary `SettingInput` entries validated against the server-side catalog, so persisting the new
key needed no signature change.

The settings catalog gained one key, beside `movies_enabled`/`shows_enabled`: `compression_enabled`
(`boolean`, seeded `"true"`, editable from Settings → Compression). Same
`error.setting.expected_boolean` validation as the other two booleans — a value that is not exactly
`"true"`/`"false"` is rejected and the row keeps its previous value.

**`compressionEnabled` is resolved when the worker asks, not when the job was enqueued.** An
administrator can flip the switch mid-download; the job that starts encoding afterward reads
whatever the setting says at that moment. `ProcessJobsService.getEncodeJobDetails` reads it off
`SettingsService.getMap()` alongside every other field already flattened onto `EncodeJobDetails`,
and a missing row (a fresh install predating this feature, or the row deleted by hand) resolves to
`true` — the exact string `"false"` is the only value that means "skip compression". `worker` must
mirror that rule: `undefined` on the wire also means compress, never `false`. Reading either the
missing-row case or a wire skew as falsy would compress nothing an administrator ever asked to
leave uncompressed only by accident of a stale deploy — the failure mode this field exists to
avoid working the other way is silent, not loud.

`false` does not mean "skip this job" — it means "skip only the FFmpeg/mkvmerge step". The worker
still moves the input file to its final destination path, under the library name, with the
**source's own extension** (not the `.mkv` `buildOutputPath` assumes for a compressed output),
still stops the seed and runs the same cleanup, and still reports `encodeCompleted` with a real
output path and progress reaching 100 — only `ffmpegCommand` comes back the empty string, which is
the contract for "this job was moved, not encoded", not a placeholder for a command that failed to
record.

Consumer obligations:

- `web` sends `compression_enabled` explicitly (`"true"`/`"false"`) on every save of the main
  settings form, the same `BOOLEAN_KEYS` idiom as `movies_enabled`/`shows_enabled`. It never reads
  `EncodeJobDetails.compressionEnabled` — that field is worker-only.
- `worker` retypes `compressionEnabled` into its local `EncodeJobDetails` type and adds it to the
  `processJob` selection set. The passthrough path is a third `EncodeFn`
  (`services/worker/src/encode/passthrough.ts`) selected directly by `encode.job.ts` on
  `details.compressionEnabled === false` — **not** registered in `src/encode/index.ts`'s `DRIVERS`,
  so it cannot be reached through `ENCODE_DRIVER` and an operator's stored switch always wins over a
  developer's `mock`/`ffmpeg` choice.

The error vocabulary gained one worker-owned key, added to the "encode pipeline" row below:
`error.encode.move_failed` (`No se pudo mover el archivo al destino: {detail}`), reported through
`encodeFailed` exactly like any other encode failure — the job ends `FAILED`, the source file is
left in place, and no final-named file exists at the destination.

### The billboard's popular lists (`033-billboard-and-navigation`)

```graphql
type Query {
  """
  Page 1 of TMDB's popular list for `type` ("movie" | "show"), 20 items, in the
  order TMDB returns them. Cached for 24h per type and UI language; `mediaId`
  and `inLibrary` are computed per caller, after the cache write.
  """
  popularMedia(type: String!): [MediaSearchResult!]!
}
```

`popularMedia` returns `MediaSearchResult` — the same type `searchMedia`/`searchAllMedia` already
return — rather than a leaner, purpose-built type. The billboard card renders only a poster, a type
badge and the existing add/go action, but reusing the search result type means `web` retypes
nothing new and the carousel card reuses `MediaResultAction` unchanged; a narrower type would still
carry `mediaId`/`inLibrary` (the fields the action needs) plus whatever else it took to describe a
poster, at which point it is the same shape by another name. Fields the card does not render
(`title`, `releaseDate`, `overview`, `status`) are still populated — the card choosing not to show
them is a `web` decision, not a contract one.

**`popularMedia` takes no `language` argument.** Unlike `searchMedia`, which searches whatever the
caller typed, the popular list is resolved entirely server-side: `api` reads the calling user's
effective UI language (`User.uiLocale` → `defaultUiLocale` → `en`, the same order `018-ui-i18n`/
`029-settings-screen-tabs` already established) and requests TMDB in that language itself. A
client-supplied language argument was considered and rejected — it would let any caller mint an
arbitrary cache key (`tmdb:popular:<type>:<anything>`), unbounding the cache-key space the 24-hour
TTL is meant to keep small (REQ-12). The set of languages actually cached stays exactly the set of
`uiLocale`/`defaultUiLocale` values in use on the installation.

**The result is cached in Redis for a day, keyed `tmdb:popular:<type>:<lang>`** — `<type>` is
`movie`/`show`, `<lang>` is the resolved UI language, so `es` and `en` (or any other supported
locale) each keep their own entry and their own TTL, alongside the existing per-title
`tmdb:movie:<tmdbId>`/`tmdb:<type>:<tmdbId>` caches `006-media-search` established. The same
catalog-only invariant applies: what is written to Redis carries no `mediaId` and no `inLibrary` —
those are computed per caller **after** the cache write, exactly the cache-before-enrich ordering
`005-movie-search`/`006-media-search` already owe on `searchMedia`. Enriching before the write would
leak one user's library into what every other user (and every other day's visitors, for the rest of
the TTL) sees for that language. A cache miss, an expired entry, or an unreachable Redis falls
through to a live TMDB call rather than failing the screen — a Redis failure here is invisible to
the caller, logged, and never turns into a GraphQL error.

`popularMedia` requires an ordinary user credential like `searchMedia`; it is not exempted for the
`SERVICE_TOKEN` principal, and adds no anonymous surface — `defaultUiLocale` stays the only
`@Public()` field.

One key is added to the error vocabulary, in the "movies/shows/seasons/episodes" row below:
`error.media.catalog_unavailable`, thrown as a `ServiceUnavailableException` when TMDB is
unreachable, rejects the configured key, or answers something that is not the JSON popular-list
shape. `error.media.unsupported_type` — already in the vocabulary from `006-media-search` — covers
the same refusal `popularMedia` gives a `type` outside `"movie"`/`"show"`, thrown before any TMDB or
Redis call is made. `web` fetches the two lists independently, so a failing list renders the
translated `error.media.catalog_unavailable` copy inside that carousel's strip while the other
carousel renders normally; an `UnauthorizedException` goes through `redirectToClearSession`, not
`redirectIfUnauthenticated` — the billboard's fetch runs during a Server Component render pass,
where mutating cookies is illegal, so it hands off to the Route Handler instead, exactly as
`searchAllMedia` already does in `src/actions/media.ts`.

Consumer obligations: `web` adds a `popularMedia` server action alongside `searchMedia`'s, retyping
the same `MediaSearchResult` shape it already has in `src/actions/media.ts`, using
`redirectToClearSession` for the same render-pass reason, and renders each list's own error
independently rather than failing the whole billboard on one carousel. `worker` has no obligation;
it never queries `popularMedia`.

### The media-server index is admin-only and rebuilt out of band (`034-jellyfin-library-reconciliation`)

```graphql
type MediaServerIndexStatus {
  """never | syncing | ready | failed — `never` also covers a media server set to `none`."""
  state: String!
  itemCount: Int!
  syncedAt: DateTime
}

type Query {
  mediaServerIndexStatus: MediaServerIndexStatus!
}

type Mutation {
  resyncMediaServerIndex: MediaServerIndexStatus!
}
```

Both operations carry their own `@UseGuards(AdminGuard)`, the `ffprobe-logs.resolver.ts` per-method
precedent — the existing `mediaServerClients` query stays unguarded, so the guard is not lifted to
class level. `state` is a plain `String!`, not a GraphQL enum, for the same reason `Movie.status`
and `Show.status` already cross as strings: a value the client doesn't recognize yet must not fail
to parse.

`resyncMediaServerIndex` returns **immediately** — it starts the rebuild detached and answers with
`readState()` as it stands at that moment, not after the rebuild finishes. A rebuild already in
flight is not an error: calling it again while `state` is `syncing` simply returns the in-progress
status a second time. Calling it while the configured client is `none` or has no host throws
`error.mediaServer.not_configured`.

**`addMedia` is unchanged**, and `Movie`, `Show` and `Episode` gain no field. The reconciliation
this index exists to support is invisible on the wire — a newly registered title's status reflects
what the media server already holds, but there is no new field a consumer reads to find that out;
it is the same `status` column `addMedia`'s caller already re-fetches. Nothing in `web` or `worker`
observes `MediaServerIndexStatus` except the Settings screen's own read/resync round trip.

### `TorrentResult` survives a missing infoHash instead of dropping the row (`037-indexer-result-loss`)

```graphql
type TorrentResult {
  id: String!
  infoHash: String
  title: String
  size: Float
  seeders: Int!
  leechers: Int!
  items: [TorrentLink!]!
  infoUrl: [TorrentLink!]!
}

type Mutation {
  addTorrentToMovie(movieId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean): Movie!
  addTorrentToEpisode(episodeId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean): Episode!
}
```

Before this feature, `searchTorrents`' `filterData` resolved every hash-less release's `infoHash` at
search time, firing one HTTP fetch per row with an 8s abort each; whatever did not settle in time
was silently dropped from the response — measured at 227 of 780 raw Prowlarr rows on one real
query. `TorrentResult.infoHash` is now nullable and every row survives: grouped by uppercased
`infoHash` when the indexer supplied one, else by a 40-hex hash pulled from `guid`, else by a key
derived from the normalized title and size. No HTTP call happens during a search any more.

**`TorrentResult.id` is display identity only — never sent back to the API.** It is the grouping
key above, stable within one search response and unique across it, but **not** stable across two
searches (a hash-less key is derived from title+size, not a persistent identifier). It exists so
`web` has a React key and an in-flight marker that survives a null `infoHash` without re-deriving
the same normalization independently — two implementations of "normalize this title" with no
codegen between them is exactly the drift this document exists to prevent.

**`infoHash` resolution moved from the search path to the add path.** `addTorrentToMovie`/
`addTorrentToEpisode` now accept a nullable `infoHash`; when the caller (`web`) sends `null` — the
row it clicked never had one — `api` resolves it lazily, once, only for the release the user
actually chose, via the same three-step ladder `filterData` used to run eagerly on all 250+
hash-less rows. If resolution fails, the mutation throws `error.indexer.no_infohash` rather than
writing an empty-string hash: `attachTorrentSource`'s own `infoHash: string` parameter stayed
non-null on purpose, so an unresolvable release surfaces as a visible error instead of a
`MediaSource` row whose hash qBittorrent will never report, stuck in `DOWNLOADING` forever with no
error anywhere.

`error.indexer.no_infohash` already existed in `api`'s key list (see the vocabulary table above);
this feature is the first to give it a `web` translation, since a Spanish user previously saw the
raw English fallback for it.

Consumer obligations: `web` selects `id` alongside `infoHash` in `searchTorrents`, sends `infoHash`
as `string | null` on both add mutations with **no `?? ''` coercion**, and keys/tracks
in-flight-add state off `id` instead of `infoHash`. `worker` has no obligation; it never queries
`searchTorrents` or either add mutation.

### Shorts are a flag on `Movie`, not a third media type (`048-shorts-category`)

```graphql
type MediaCapabilities {
  moviesEnabled: Boolean!
  showsEnabled: Boolean!
  shortsEnabled: Boolean!
}

type Movie {
  isShort: Boolean!
}

type MediaSearchResult {
  isShort: Boolean!
}

type Query {
  movies(isShort: Boolean): [Movie!]!
}

type Mutation {
  addMedia(tmdbId: Int!, type: String!): MediaRef!
  setMovieShort(movieId: Int!, isShort: Boolean!): Movie!
}
```

**Amended by `056-shorts-runtime-classification`**: `addMedia` lost its `asShort` argument.

**`MediaCapabilities.shortsEnabled` is the effective capability, never the raw stored row.** `api`
computes `movies_enabled && shorts_enabled` once, in `MediaCapabilitiesService.read()`, and ships one
boolean; no consumer re-derives the `&&`. Turning `movies_enabled` off turns `shortsEnabled` off with
it, without touching the stored `shorts_enabled` value — the same subordination `045` established
for scheduled tasks.

**The absent-row default is inverted from its two twins.** `movies_enabled`/`shows_enabled` read an
absent Settings row as *enabled* (`!== 'false'`); `shorts_enabled` reads an absent row as *disabled*
(`=== 'true'`), so an install that predates this feature does not grow a category nobody turned on.

**`isShort` never enters the shared TMDB cache shape.** `MediaSearchResult.isShort` is populated in
`MoviesService.enrichWithOwnership`/`ShowsService`'s equivalent, the per-request step that runs
*after* `cacheAndEnrich` writes the catalog-only row to the shared Redis key `tmdb:movie:<id>` (24h,
read by every user). It is `false` for a series and for any title nobody has registered; `false` on
the cached object is never written at all — the field simply does not exist on
`src/clients/types.ts`'s `MediaSearchResult`, the interface that shape is typed against.

**`movies(isShort: Boolean)` is optional and tri-state.** `null`/omitted means "every film the caller
owns" — the value `web`'s `/movies` sends while shorts are disabled, so a library never appears to
shrink just because an administrator turned the category off. `true`/`false` are real filters, not a
client-side `.filter()` over the full list.

**`isShort` at registration is derived, not chosen (`056-shorts-runtime-classification`).**
`addMedia` no longer takes an `asShort` argument at all — the caller has no say in it. Instead
`MoviesService.register()` asks `MediaCapabilitiesService.isShortsEnabled()` first, and only when
that is true does it read (or, on a cache miss, fetch and cache) the film's TMDB runtime and
classify anything under 40 minutes as a short; a `runtime` that is absent, `null` or `0` is never a
short. With shorts disabled, registration sets `isShort: false` outright and makes no TMDB detail
call at all — the cost of the derivation is paid only by installations that turned the category on.
Re-registering an already-registered film never rewrites its `isShort` flag — the detail-page toggle
(`setMovieShort`) is the only way to reclassify one already in the library, before or after this
change.

**`setMovieShort` reuses the existing ownership gate.** It runs through `MoviesService.findOneFromDb`
the same as every other per-title mutation, so an unowned or nonexistent film id both return
`error.movie.not_found`, indistinguishable from each other. Guarded by `assertEnabled('movie')` then
`assertShortsEnabled()`, in that order, so a caller with movies disabled sees `error.media.type_disabled`
rather than a shorts-specific message.

**Flipping `isShort` is never a file move.** It takes effect on the *next* encode of that film, at the
moment `ProcessJobsService.getEncodeJobDetails` resolves `outputRoot` from `path_shorts` instead of
`path_movies` when `movie.isShort && shortsEnabled`. No lock, no snapshot: a job whose details were
already handed out finishes at the root it was given. Nothing already written to the library moves,
copies or gets deleted (Constitution, Article XII).

| Condition | HTTP / GraphQL error |
| :-- | :-- |
| `setMovieShort` while shorts are not effectively enabled | `error.media.shorts_disabled` (403) |
| `movies(isShort: …)` / `setMovieShort` while movies are disabled | `error.media.type_disabled` (403, existing) |
| `setMovieShort` for a film id the caller does not own, or that does not exist | `error.movie.not_found` (404, existing) |
| `getEncodeJobDetails` for a short while `path_shorts` is missing from Settings | `error.setting.missing` (404, existing) |

Consumer obligations: `web` reads `capabilities.shortsEnabled` once per render (the existing
`cache()`-wrapped `getMediaCapabilities()`) and threads it down — the sidebar entry, the `/movies`
↔ `/shorts` split, the search badge and the detail toggle all gate on that one value. There is no
"add as short" affordance any more (`056-shorts-runtime-classification`) — the search-results add
button is a single action, and the badge is the only thing `shortsEnabled` still gates on that
screen. `worker` has no obligation at all: `EncodeJobDetails.outputRoot` is already a resolved
string by the time the worker sees it, and the worker cannot tell a short from a feature film.

Note: `mediaCapabilities`/`MediaCapabilities` itself was introduced by `045-media-type-availability`,
which has no section of its own in this document — that gap predates this feature and is not closed
here.

### Deselected torrent files are excluded before selection, not after (`052-deselected-torrent-files`)

```graphql
type MediaSource {
  # …existing…
  downloadedFiles: [String!]
}

input SourceFileInput {
  # …existing…
  isDownloaded: Boolean!
}
```

**`MediaSource.downloadedFiles` is resolved on demand, never stored.** A `null`/non-null list means
two different things and must never collapse into each other: `null` is "nobody knows" — no
`infoHash` (a tus upload, a local folder), the client doesn't recognise the hash, or it is
unreachable or rejecting; `[]` is "the client answered, and nothing was downloaded". Entries are
paths **relative to `MediaSource.downloadPath`** (Constitution, Article V) — the worker owns the
join against the `downloadPath` it already has. It is a `worker`-facing field only: `web` has no
obligation and must not add it to any query, since asking for it costs one torrent-client round
trip per source (`movieDownloads`/`showDownloads` already issue their own `torrents/info?tag=` read
and must not gain a second).

**`SourceFileInput.isDownloaded` is required, not optional with a default.** The worker reports it
for *every* enumerated file, following the `isVideo` precedent exactly: `api` trusts the flag rather
than re-deriving it. `true` when `downloadedFiles` was `null` (nothing to narrow by — a non-torrent
source behaves exactly as it did before this feature) or when the file's path appears in the list;
`false` otherwise. Making it required and non-null means a `worker` image older than this feature
fails `sourceScanned`'s validation loudly instead of silently reinstating the bug this feature fixes
— an accepted breaking change, since `PERCEPTOR_TAG` is one version for all five images (root
`CLAUDE.md`).

The inventory the worker sends never shrinks because of narrowing (REQ-5): every file it found on
disk is still reported, each carrying its own `isDownloaded` verdict, so
`MediaSource.hasUnmatchedFiles` and a human reading the source afterwards both see the whole
picture.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Scan resolved no match and at least one reported video file has `isDownloaded: false` | stored on the row: `MediaSource.status = ERROR`, `errorKey = error.source.scan_no_downloaded_video` | `Ninguno de los archivos de video de esta descarga tiene contenido — revisá qué archivos seleccionaste en el cliente de torrents.` |
| Scan resolved no match and every reported video file has `isDownloaded: true` | unchanged — `error.source.scan_no_video` | unchanged |
| Torrent client unreachable or rejecting while resolving `downloadedFiles` | **no error** — the field resolves to `null` and one line is logged | none |

Neither key is rendered by `web` yet — `services/web/messages/*.json` carries no `errors.source.*`
entries at all, and no `web` screen reads `MediaSource.errorMessage`. The Spanish copy above is
fixed here so that work, when it happens, does not reinvent it.

Consumer obligations — `worker`: add `downloadedFiles` to the existing `mediaSource(id)` query in
`src/jobs/source-ready.job.ts` **and** to its local `MediaSourceQueryResult` type, in the same edit
— a field added to one and not the other arrives `undefined` and reads as "no narrowing" with no
error anywhere, the standing hazard of a hand-retyped contract with no codegen. `markDownloaded`
(`src/scan/mark-downloaded.ts`) narrows the candidate set `select-matches.ts` sees before either
selection rule runs, and the same flags ride along on every file object sent back to
`sourceScanned`. `web`: none.

### `Download.encodeSpeed` is a multiplier, not a rate (`053-downloads-panel-repair`)

```graphql
type Download {
  # ...unchanged fields...
  downloadSpeed: Float
  encodeSpeed: Float          # FFmpeg's realtime multiplier (1.23 means 1.23x).
                              # null unless an encode is running right now.
  readAt: DateTime!
}

type Mutation {
  encodeProgress(processJobId: Int!, progress: Int!, speed: Float): String!
}
```

Two things the schema itself cannot express, both load-bearing:

- **`encodeSpeed` and `downloadSpeed` are different units on the same type, and must never share a
  formatter.** `downloadSpeed` is bytes per second (the torrent client's read); `encodeSpeed` is a
  dimensionless multiplier (FFmpeg's own `speed=` from the `-progress pipe:1` stream — `1.0` means
  the encode is keeping pace with realtime). A consumer that formatted them through the same
  function would render `1.23 B/s`. `web`'s `formatSpeed`/`formatEncodeSpeed` are two functions in
  `src/lib/format.ts` for exactly this reason — see `services/web/CLAUDE.md`.
- **`encodeSpeed` is non-null only while a job is actually `ENCODING`.** It is derived server-side
  in `api`'s `pipeline-status/` (`043-pipeline-status-normalization`'s `deriveSourceStatus`), Rule 3
  only, from the mean of the non-null speeds of jobs whose own `status === 'ENCODING'` — not the
  whole `ACTIVE_ENCODE_STATUSES` set, since a `WAITING`/`QUEUED` job has nothing to report. A
  completed, failed, cancelled or not-yet-started job's stored `ProcessJob.encodeSpeed` is never
  read by any other rule, so a speed reading can never outlive the encode that produced it — this
  holds by construction, not by a consumer remembering to clear a field.

`speed` on `encodeProgress` is **optional**, deliberately — not a convenience. A `worker` image
that predates this feature keeps calling the two-argument form and keeps working; `api` accepts an
omitted, `null`, negative or non-finite `speed` and stores `null`, never rejecting the report
(a bad or missing speed must never fail or slow an encode — the reading is decoration on top of a
report that already works). `worker` sends `null` explicitly rather than omitting the variable when
FFmpeg reported nothing parseable, so the two cases stay distinguishable in the log
(`src/jobs/encode.job.ts`).

`0` is a real multiplier — the start of an encode, before FFmpeg has ramped up — and must reach the
UI as `0.00x`, never as `—`; a falsy check anywhere on this path (worker, api, or web) launders a
real reading into "no speed" and is a bug, not a simplification.

Consumer obligations — `web`: retypes both fields in `src/types/downloads.ts` and re-selects
`encodeSpeed` in `DOWNLOAD_FIELDS` (`src/actions/downloads.ts`); branches its Speed cell on the
derived `download.status === "ENCODING"`, never on `encodeSpeed != null` alone, since that
condition would silently change meaning the day `api` has any reason to send both fields non-null
at once. `worker`: passes `speed` on every `encodeProgress` call it already makes, riding the
existing `PROGRESS_STEP` throttle — no new network call, no new cadence.

### `encodeWorkerStarted` is the first service-only operation in the schema (`054-interrupted-encode-recovery`)

```graphql
type Mutation {
  encodeWorkerStarted: Int!
}
```

No arguments — a worker id, hostname or timestamp would all look like they make the call safer, but
the fact it carries is "the encode consumer just started," and the caller's credential (`SERVICE_TOKEN`)
is the proof. Returns the number of `ProcessJob` rows `api` reconciled; `worker` logs it and never
branches on it.

Every other `@AllowService()` operation in this schema (`encodeStarted`, `encodeProgress`,
`recordFfprobe`, …) is reachable by **both** a service principal and a signed-in user —
`@AllowService()` widens the guard's default (every operation requires a credential) to admit a
service principal, it does not narrow anything away from a user. This is the first mutation where
that matters: a user calling `encodeWorkerStarted` would reset any `ProcessJob` currently `ENCODING`
back to `WAITING`/`QUEUED`, mid-encode, with no confirmation. The resolver adds an explicit
`principal.type !== 'service'` check before delegating, raising `error.auth.unauthenticated` — the
same key `JwtAuthGuard` raises for the mirror-image rejection — since `@AllowService()` alone would
not exclude a user here.

Called once, by `worker`'s `main()`, before either BullMQ `Worker` is constructed
(`services/worker/src/api/encode-worker-started.ts`), wrapped in the existing `deliverReport` so an
unreachable `api` is retried rather than treated as a bootstrap failure — anything else `api`
answers (including the unauthorized case, which cannot actually occur with `SERVICE_TOKEN`) fails
the bootstrap loudly. See `services/worker/CLAUDE.md` and `services/api/CLAUDE.md` for the
reconciliation this triggers.

Because the mutation carries no arguments and every worker presents the same `SERVICE_TOKEN`, `api`
cannot tell one caller from another — which is why the one-worker invariant this mutation rests on
(`054`'s NFR-4) is enforced on the **worker** side, by the Redis lease in
`services/worker/src/lease/worker-lease.ts`, and not here. An `api` that wanted to validate it
itself would need the mutation to carry a worker identity and `ProcessJob` to record which worker
took it; that is a contract change nobody has needed, since Perceptor runs one encode at a time by
design.

### The environment panel is read-only (`055-environment-panel`)

```graphql
type EnvironmentEndpoint {
  id: String!
  port: Int
  url: String
}

type EnvironmentInfo {
  useTraefik: Boolean!
  useHttps: Boolean!
  domain: String
  endpoints: [EnvironmentEndpoint!]!
  expectedUploadEndpoint: String
}

type Query {
  environmentInfo: EnvironmentInfo!
}
```

Carries its own `@UseGuards(AdminGuard)`, the `ffprobe-logs.resolver.ts` per-method precedent — there
is only one method on this resolver, but class-level would still be the wrong habit to start.

Every URL-shaped field is nullable, and `null` is the specified answer, not a placeholder for one:
without Traefik there is no domain-based routing to derive a URL from, and no container can know
which address a browser can actually reach it at — the host's LAN address is chosen by whoever
installed the stack, not detectable from inside a container. A `?? 'localhost'` (or any other
guessed host) would make the panel confidently recommend a value that breaks uploads for every
device that is not the host itself, which is the exact bug `055` exists to make visible instead of
hidden. `endpoints[].url` and `expectedUploadEndpoint` are `null` together, in the same condition
(`useTraefik && domain !== null`) — never one without the other.

`066-https-local-ca` adds `useHttps: Boolean!`. It reports whether HTTPS is **in effect**, never the raw
`USE_HTTPS` variable: true only when `USE_HTTPS=true` and `useTraefik` and `domain !== null`. Under that
same condition the non-null `endpoints[].url` and `expectedUploadEndpoint` use `https://`; nullability is
unchanged. `web` never reads `USE_HTTPS` and compares the upload endpoint ignoring its scheme, because the
endpoint it hands the browser takes the scheme of the page (`src/lib/request-scheme.ts`).

`EnvironmentEndpoint` carries no `label`. Its neighbour `MediaRoot` has one, but that field predates
`018-ui-i18n` and is a hardcoded Spanish string — adding a label here would put user-facing copy back
into a service that produces English-plus-a-key and nothing else. `web` maps each endpoint's `id`
(`web`/`api`/`torrent`/`indexer`, always in that order) to a catalog entry.

`PUBLIC_UPLOAD_URL` is deliberately absent from this query. `api` does not have it, must not be
given it, and does not compare against it — `expectedUploadEndpoint` is what `api` computes it
*should* be from its own `DOMAIN`; `web` already has the real value as its own environment variable
and is the one that compares the two and renders a consistency verdict. Giving `api` a second copy
of the same setting would create two sources for one value, able to disagree with each other the
same way `DOMAIN` already can between containers — precisely the class of bug this feature reports.

### `contentKind` replaces `isLiveAction` as a three-valued enum (`057-content-kind-classification`)

```graphql
enum ContentKind {
  LIVE_ACTION
  ANIME
  CGI
}

type Movie {
  contentKind: ContentKind!
}

type Show {
  contentKind: ContentKind!
}

type EncodeJobDetails {
  contentKind: ContentKind!
}

type Mutation {
  setMovieContentKind(movieId: Int!, contentKind: ContentKind!): Movie!
  setShowContentKind(showId: Int!, contentKind: ContentKind!): Show!
}
```

`isLiveAction: Boolean!` is gone from all three types above — it was never write-only in name but was
in practice: no code path ever wrote it, so the encoder's animated branch had never run. `contentKind`
replaces it with a real, TMDB-derived classification and a reclassification path.

**Derived once, at registration, from TMDB catalog facts already fetched for another reason.**
`MoviesService.register()`/`ShowsService.register()` read the title's genre ids (piggybacked on the
same `details()` call `056-shorts-runtime-classification` already makes for `runtime`, so an
animated-or-not answer costs nothing extra on the common path) and, only when genre id `16`
("Animation") is present, a second TMDB `keywords` call to disambiguate: keyword `210024` (`anime`) or
`6513` (`cartoon`) → `ANIME`; keyword `278823` (`3d-animation`) → `CGI`, checked **before** the
anime/cartoon check, so a title tagged with both lands on `CGI`; animated with no matching keyword
(including a lookup that fails) also lands on `CGI`. A non-animated title is `LIVE_ACTION` with no
keyword lookup at all. None of this touches the shared `tmdb:<type>:<tmdbId>` Redis cache's shape —
`genreIds`/`keywordIds` are cached (catalog facts, safe to share across users), the derived
`contentKind` itself never is, exactly as `056` already treats `isShort`.

**Existing rows before this feature carry no signal to convert** — the Prisma migration drops
`isLiveAction` and adds `contentKind ContentKind @default(LIVE_ACTION)` with no backfill logic; every
pre-existing film and series lands on `LIVE_ACTION` regardless of what it actually is, correctable
only through the manual reclassification below.

**`ANIME` and `CGI` are two mutations' worth of encoder tuning that happen to agree today.** The SVT-AV1
parameter branch each drives in `services/worker/src/ffmpeg/params.ts` is written as two independent
`switch` cases with identical bodies, not one shared `ANIME`/`CGI` arm — the two are expected to
diverge as encoder tuning is tested against each other, and collapsing them now would make that future
edit touch a shared branch instead of one arm.

**Manual reclassification is a mutation, not an admin-only escape hatch.** `setMovieContentKind`/
`setShowContentKind` follow each side's own existing neighbour rather than a new shared shape: the film
mutation gates ownership *inside the service* (`MoviesService.findOneFromDb`, `error.movie.not_found`),
matching `setMovieShort`; the series mutation gates *in the resolver*
(`ShowsResolver.setShowContentKind`, `error.show.not_available`), matching `setShowAudioMandatory`.
Both call `assertEnabled` for the relevant type first — there is no shorts-style capability flag for
content kind, since it is never disabled, only ever wrong.

| Condition | HTTP / GraphQL error |
| :-- | :-- |
| `setMovieContentKind`/`setShowContentKind` while the type is disabled | `error.media.type_disabled` (403, existing) |
| `setMovieContentKind` for a film id the caller does not own, or that does not exist | `error.movie.not_found` (404, existing) |
| `setShowContentKind` for a series id the caller does not own, or that does not exist | `error.show.not_available` (404, existing) |
| no session | `error.auth.unauthenticated` (401, existing) |
| `contentKind` argument outside the three enum values | GraphQL's own argument validation, no `api` error key |

No new error key was added anywhere in this feature.

**An episode inherits its series' classification, never its own.** `processJob(id)` for an episode
resolves `contentKind` from `Episode.show.contentKind`, not a per-episode value — there is no
per-episode override anywhere in this feature.

**The worker trusts nothing it reads off the payload.** `normalizeContentKind()` in
`services/worker/src/encode/content-kind.ts` maps an absent, `null`, or unrecognised `contentKind` to
`LIVE_ACTION` and logs, rather than throwing — the one place in the worker's encode path where a
missing contract field is deliberately defended instead of left to fail loudly, because an older `api`
or a malformed payload must never turn a routine encode into a failed job.

Consumer obligations: `web`'s two detail queries (`src/actions/movies.ts`, `src/actions/shows.ts`) both
select `contentKind` instead of `isLiveAction` — selecting the removed field fails the whole query at
runtime, with no compile error, since neither service has codegen against `api`'s schema. A
`ContentKindSelect` control on both detail pages calls the two mutations above, sending the enum
argument as an unquoted `ContentKind!` variable, never a quoted string. `worker` never calls either
mutation and never reports a kind back — the classification and its correction are entirely `api`'s
and `web`'s.

### `compressionResolution` is the worker's downscale ceiling, a string with a safe default (`058-compression-resolution`)

```graphql
type EncodeJobDetails {
  compressionResolution: String!
}
```

One field added to an existing type; `compressionEnabled`'s shape and behaviour are unchanged.
`compression_resolution` already existed as a setting (`044-settings-screen-polish`) and already
persisted through `updateSettings` — this feature only adds a fifth accepted value (`480p`, between
`720p` and `360p`) and, for the first time, hands the stored value to the worker.

**Deliberately `String!`, not a GraphQL enum**, unlike `contentKind` above. An enum would turn a
hand-edited invalid row into a serialization error on the whole `processJob` query, failing an
encode over a setting that has a perfectly safe fallback. Instead `api` normalizes the value itself
before it ever reaches the resolver, and `worker` normalizes again defensively on the way in — the
same belt-and-suspenders posture `contentKind` uses, applied to a field that cannot afford to be an
enum.

Valid values are exactly `"4k"`, `"1080p"`, `"720p"`, `"480p"`, `"360p"` — lowercase `k`, the stored
setting values verbatim. `ProcessJobsService.getEncodeJobDetails` resolves
`compressionResolution` from the same `SettingsService.getMap()` result it already reads
`compressionEnabled` from — no second settings read — checking the raw value against the catalog and
substituting `"1080p"` when the row is missing or holds anything else (only reachable by editing the
database by hand). Resolved **at query time, not when the `ProcessJob` was enqueued** — the same
timing `compressionEnabled` already uses — so a job enqueued under one resolution and picked up after
an administrator changed the setting encodes at the new value, including a job requeued by `054`'s
crash recovery or a BullMQ retry.

**The worker decides everything about scaling and codecs from this one string** — `api` contributes
nothing beyond handing it over. Every video stream in a recognized codec (`h264`, `hevc`/`h265`,
`vc1`, `av1`) is re-encoded to AV1; the chosen resolution is a ceiling a source is downscaled to fit
when it exceeds the box by more than 2% (independently on width and height, measured on ffprobe's
coded dimensions) and never upscaled to. Stream copy is now a fallback with exactly two triggers: an
AV1 source that already fits the ceiling, and a codec the worker does not recognize — both previously
much larger categories (HEVC below 4K, VC-1, everything but H264/VC-1/HEVC-4K) are now encoded. HDR
colour tags (Dolby Vision/HDR10 `smpte2084`, HLG `arib-std-b67`) are preserved on every AV1 output
regardless of codec or scaling, and every AV1 encode now carries explicit colour tags, SDR included.
The full decision table lives in `services/worker/src/ffmpeg/params.ts`, owned by the `ffmpeg` agent
(`.claude/agents/ffmpeg.md`), not in this contract.

**The worker trusts nothing it reads off the wire, same posture as `contentKind`.**
`normalizeCompressionResolution()` (`services/worker/src/encode/compression-resolution.ts`) maps an
absent, `null`, or unrecognised value to `"1080p"` and logs a warning, never throwing — an older
`api` or a wire skew must never turn a routine encode into a failed job. `passthrough.ts` never reads
the field at all: with `compressionEnabled` false the file is moved untouched, so there is nothing
for a ceiling to apply to.

No new error key. Any FFmpeg failure while encoding or scaling goes through the existing
`encodeFailed` path exactly as today; a failed AV1 encode is not retried as a copy.

| Condition | HTTP / GraphQL error |
| :-- | :-- |
| `compression_resolution` row missing or outside the five catalog values | none — resolves to `"1080p"` |
| `compressionResolution` absent or unrecognised on the worker side | none — defaults to `"1080p"`, logged |
| `updateSettings` with `compression_resolution` outside the five values (existing, `044`) | `BadRequestException`, `error.setting.expected_enum`, now listing `480p` |

Consumer obligations:

- `worker` retypes `compressionResolution` into its local `EncodeJobDetails` type
  (`src/jobs/encode.job.ts`) and adds it to the `processJob` selection set; the normalized value rides
  `EncodeInput` (`src/encode/types.ts`) into `getVideoParams`.
- `web` does not select `EncodeJobDetails.compressionResolution` at all — it only ever reads and
  writes the setting through `settings`/`updateSettings`, exactly as it did before this feature, with
  one more radio option in Settings → Compression.

### `allowedSubtitleFormats` is the already-effective list of subtitle formats to keep (`070-subtitle-format-selection`)

```graphql
type EncodeJobDetails {
  allowedSubtitleFormats: [String!]!
}
```

One field added to an existing type; nothing else on it changes. Five settings back it
(`subtitles_enabled`, `subtitles_text_enabled`, `subtitles_text_formats`, `subtitles_image_enabled`,
`subtitles_image_formats`), all written through the existing `updateSettings` and never exposed on
`EncodeJobDetails` themselves.

**`[String!]!`, not an enum**, for the reason `compressionResolution` is a string: a hand-edited
stored id must not turn into a serialization error on the whole `processJob` query. Valid ids are
exactly `srt`, `ass`, `webvtt`, `mov_text` (text group) and `pgs`, `vobsub`, `dvb` (image group).

**The list is already effective.** `api` resolves it: `subtitles_enabled` off gives `[]`; otherwise
the text ids (when the text group is on, and its list is non-empty) followed by the image ids (when
the image group is on). The worker never sees the group switches and never re-derives them. `[]`
means "keep no subtitles". Resolved **at query time**, from the same `getMap()` call the other
compression fields use, so a job enqueued before a change encodes under the new one. A missing row
resolves to that setting's default; ids outside the group's catalog are dropped.

**The worker trusts nothing it reads.** `normalizeSubtitleFormats()`
(`services/worker/src/encode/subtitle-formats.ts`) maps an absent, `null` or non-array value to the
default text formats and logs; unknown ids are dropped and logged; `[]` stays `[]`. `passthrough.ts`
never reads the field.

| Condition | HTTP / GraphQL error |
| :-- | :-- |
| a subtitle row missing or holding unknown ids | none — resolves to the default / drops the ids |
| `allowedSubtitleFormats` absent or malformed on the worker side | none — default text formats, logged |
| `updateSettings` with an id outside the group's catalog in either list | `BadRequestException`, `error.setting.expected_enum_list`, params `{ key, options }` |
| `updateSettings` with `subtitles_*_enabled` not `true`/`false` | existing `error.setting.expected_boolean` |

Consumer obligations:

- `worker` adds the field to its `processJob` selection and normalizes it once beside
  `compressionResolution`; the result rides `EncodeInput` into `getSubtitleParams`.
- `web` never selects the field; it writes the five settings, sending both lists on every save,
  the empty string included.

### A season pack reaches the web, and its episodes read `QUEUED` while it's in flight (`059-season-pack-acquisition-ui`)

```graphql
type Mutation {
  """Envía un release elegido a qBittorrent y lo asocia a la temporada"""
  addTorrentToSeason(seasonId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): Season!
}
```

`addTorrentToSeason` is the season twin of `addTorrentToEpisode`: the same lazy `infoHash`
resolution (`resolveInfoHash` when the row supplied none), the same conflict/`force`/demotion rules
and qBittorrent tagging that `addMagnetToSeason` already applies, via the existing private
`SeasonsService.attachTorrentSource` — unchanged (as of `088-acquisition-path-unification`,
`SeasonsService` calls the shared `AttachSourceService.attach()` directly from each public method,
with no private `attachTorrentSource` wrapper of its own; `MoviesService`/`EpisodesService` still
keep theirs). `Season` gains no field; `web` selects only `id` and refreshes the page rather than
patching state from the response.

`013-season-pack-processing`'s `addMagnetToSeason` gets its first consumer here — `web`'s season
accordion header now has search, import-file (rendered disabled — a season file import is a
different upload shape and stays out of scope) and magnet buttons, wired the same way an episode
row's three buttons already are.

**`Episode.status` can now read `QUEUED` for an episode with no source or job of its own.** This is
a read-time projection, never a stored value: `ShowsService` feeds `deriveTitleStatus`
(`043-pipeline-status-normalization`) one extra synthetic `{ status: 'QUEUED' }` source, computed by
`isLiftedBySeasonPack` (`src/pipeline-status/pipeline-status.ts`), whenever the episode's season has
a non-`ERROR`, not-yet-`SCANNED` `MediaSource` and the episode's own `releaseDate` is non-null and
not after now. A future or null `releaseDate` is never lifted; a stored `ERROR` still wins only from
the column, unaffected by the lift; an episode already `DOWNLOADING`/`ENCODING`/`COMPLETED` through
its own rows is never lowered — `deriveTitleStatus`'s existing max-ladder absorbs all of this
unmodified. Nothing is written: once the season's source is `SCANNED` (or deleted, or `ERROR`), the
lift stops and each episode reads only its own sources and jobs again, which is what makes deleting
an in-flight pack (`047-source-deletion`) undo the lift with no un-write anywhere. `web` already
renders every pipeline status through `StatusBadge`, so no consumer change follows from the new
value alone.

No new error key — every refusal from `addTorrentToSeason` (and, now that it has a `web` caller,
`addMagnetToSeason`) surfaces through keys that already existed: `error.season.not_found` (`{ id }`,
newly translated in `web`), `error.season.already_completed`, `error.magnet.already_attached`
(`{ title }`), `error.magnet.not_a_magnet` / `invalid_infohash` / `v2_unsupported`,
`error.download.torrent_client_rejected` (true only since `104`: before it, the client's error escaped
these mutations unkeyed), and `addTorrentToSeason`-only `error.indexer.no_infohash`.

Consumer obligations: `web` sends `infoHash` as `string | null` with no `?? ''` coercion, exactly
like the episode twin; on `error.season.already_completed` it switches to the replace flow and
resends with `force: true`, the same pattern `error.episode.already_completed` already has. `worker`
has no obligation — it calls neither mutation and reads no episode status.

### qBittorrent is called with an API key, and a rejected one has its own error (`104-torrent-api-key-auth`)

No type, field, argument or operation changes. `api` now sends `Authorization: Bearer
<TORRENT_API_KEY>` on every qBittorrent request instead of relying on a subnet whitelist, and one
error key is new:

| Condition | Error | `extensions.i18n` |
| :-- | :-- | :-- |
| qBittorrent answered `401`/`403` to `api`'s credential | `ServiceUnavailableException` | `error.download.torrent_client_unauthorized`, no params |
| Any other qBittorrent failure, or unreachable | `ServiceUnavailableException` | `error.download.torrent_client_rejected` `{ status }` (`0` when unreachable) |

Both apply to `downloadStart`, `downloadStop`, `downloadDelete` and the per-job controls that reach
the torrent client, **and** to `addTorrentToMovie`, `addTorrentToEpisode`, `addTorrentToSeason`,
`addMagnetToMovie`, `addMagnetToEpisode` and `addMagnetToSeason`. Those six used to let the client's
error escape with no key; they now raise the keyed pair above, and a rejected `add()` creates no
`MediaSource`. Live-status reads (`downloads`, `movieDownloads`, `showDownloads`,
`MediaSource.downloadedFiles`) still degrade silently to empty/`null`, but `api`'s log names the
rejected credential. The message names `TORRENT_API_KEY`, never its value; the key is read from
`api`'s environment, never exposed by `settings` or `environmentInfo`.

Consumer obligations: `web` adds `errors.download.torrent_client_unauthorized` to both catalogs and
renders it wherever it renders `torrent_client_rejected`; no retry, since the condition clears only
when an administrator fixes `.env`. `worker` has no obligation — it never talks to qBittorrent.

### The release calendar is one read-only query over calendar days (`062-release-calendar`)

```graphql
enum CalendarEntryKind { MOVIE SHORT EPISODES }

type CalendarEntry {
  kind: CalendarEntryKind!
  mediaId: Int!
  title: String!
  date: String!
  status: String!
  seasonNumber: Int
  firstEpisodeNumber: Int
  lastEpisodeNumber: Int
  episodeTitle: String
  episodeCount: Int
  completedCount: Int
}

type Query {
  calendar(from: String!, to: String!): [CalendarEntry!]!
}
```

- `from`, `to` and `date` are `String` calendar days (`YYYY-MM-DD`), not `DateTime`: a release date is
  stored at UTC midnight, and a timestamp would let a viewer's timezone move a film to the neighbouring
  day. `to` is inclusive; the range may span at most 62 days.
- Episodes arrive already grouped by series, season and day. `episodeCount` and `completedCount` are
  non-null on every `EPISODES` entry, including a group of one; hiding the count for a single episode is
  `web`'s display rule. `completedCount` counts only the episodes of that day's group.
- `status` is the same `String!` as everywhere else (`043`); a group's status is `ERROR` over any
  in-progress value over all-`COMPLETED` over `MISSING`.
- A disabled media type is filtered out of the result, never refused, unlike `searchMedia`.
- Errors: `error.calendar.invalid_date` (params `{ value }`) and `error.calendar.invalid_range`.
- `worker` does not consume this query.

### A second media server, and the library layout the worker names its files by (`072-plex-media-server`)

```graphql
type MediaServerOption {
  id: ID!
  label: String!
  defaultPort: Int
  credentialLabel: String
  credentialHelpUrl: String
}

type EncodeJobDetails {
  libraryLayout: String!
}
```

`MediaServerOption`'s three new fields are nullable because `none` is a real row of the list and has no
connection settings. `web` leaves the port alone on a null `defaultPort` and falls back to its own
credential label on a null `credentialLabel`. All three arrive from `api` as literals, like `label` —
product nouns and URLs, not i18n keys.

`EncodeJobDetails.libraryLayout` is a layout name (`jellyfin` or `plex`), never a client id and never
rendered path tokens: the worker knows naming conventions, not media servers. It is a `String!`, not an
enum, for the same reason as `compressionResolution` and `contentKind` — an enum breaks a `worker`
that predates a new value at query validation. It is resolved at query time from the configured
client and never snapshotted onto the `ProcessJob`; `none`, an unset or an unknown client resolve to
`jellyfin`.

- **`worker`** retypes `libraryLayout` by hand and adds it to the `processJob` selection set in the same
  edit — asking for a field the schema does not yet expose is a validation error that fails every
  encode. It defaults an absent or unrecognised value to `jellyfin` and logs, never throwing.
- **`web`** does not select `libraryLayout`.
- The Plex token travels only in the `X-Plex-Token` header, never in a GraphQL response.

### The one non-GraphQL route

`POST/PATCH/HEAD /uploads` on `api` (`services/api/src/uploads/`) is the project's only REST
endpoint, and the exception is closed (Constitution, Article II). The browser talks to `api`
directly, bypassing `web`, because a resumable multi-gigabyte tus upload fits neither a GraphQL
mutation nor a Next Server Action (1 MB body limit by default).

`onUploadFinish` closes its own loop — creates the `MediaSource`, updates the `Movie`, enqueues
`bull:process` — inside the request that receives the last chunk, so there is no window in which a
file exists but is unregistered.

Since `002-auth-login`, the route also authenticates — separately from the GraphQL guard, which
never reaches non-GraphQL contexts. A signed-in user mints a short-lived, single-use ticket via the
`createUploadTicket` GraphQL mutation; the browser sends it as `Authorization: Bearer <ticket>` on
the tus `POST`; `onUploadCreate` verifies and spends it. See `services/api/CLAUDE.md`'s `uploads/`
bullet for the mechanism.

### The queue payload is a second, parallel contract

`api` → `worker` also communicates through BullMQ, and that payload is **not** covered by the
GraphQL schema. Both ends declare it, and both files say so in their opening comment:

- `services/api/src/queue/types.ts` — producer
- `services/worker/src/queue/types.ts` — consumer

They must be changed together. Nothing enforces it. A feature touching the queue declares that
payload in its `spec.md` the same way it declares the GraphQL delta.

**A second such contract, added by `047-source-deletion`: `encode:cancel`.** Unlike the BullMQ
payload this one is a Redis pub/sub channel, not a queue — a cancellation is only meaningful to a
worker running that job *right now* and must never be persisted for one to pick up later.

```
channel: encode:cancel
message: {"processJobId": <Int>}   // JSON, one job per message
```

`api`'s `EncodeQueueService.publishCancel` publishes once per `ProcessJob` when its source is
deleted; `worker`'s `src/index.ts` subscribes for the process's lifetime and calls
`cancelEncode(processJobId)` (`src/encode/cancellation.ts`), which aborts the `AbortSignal` threaded
through the `EncodeFn` driver seam (`services/worker/src/encode/types.ts`) the same way `onProbe`
was added by `023-ffprobe-log` — a required parameter, so a driver that forgets it fails to compile
rather than silently never cancelling. There is no ack channel: the api does not wait, and a message
for a `processJobId` the worker is not currently encoding is a logged no-op. Declared in both
`services/api/src/queue/types.ts` and `services/worker/src/queue/types.ts`, same hand-sync
obligation as the queue payload above.

**The encode queue gained a retry policy (`054-interrupted-encode-recovery`).** `addEncode`
(`services/api/src/queue/encode-queue.service.ts`) now sets `attempts: 2` with a fixed 5-minute
`backoff` on every job it adds — deliberately small, since one retry on this queue is potentially
hours of re-encoded CPU, not the near-free retry a typical short job affords. This is a narrow
safety net for the case BullMQ's own stall detection catches while the worker's container survives
(the far more common "the whole process died" case is instead recovered by `encodeWorkerStarted`
above, which runs before the retry budget ever applies). The policy only does what it should because
`worker`'s classification in `src/jobs/encode.job.ts` rethrows both an `EncodeCancelledError` and a
`KeyedError` as BullMQ's own `UnrecoverableError`, bypassing the attempts budget entirely — an
unclassified throw is the only kind BullMQ actually retries. Without that classification landing
first, a source deleted mid-encode (`047-source-deletion`) would have its cancellation retried as if
it were a transient failure, restarting the exact encode it was meant to stop. If BullMQ exhausts
the budget on an unclassified error, the encode worker's own `failed` listener
(`services/worker/src/index.ts`) reports `encodeFailed` with `error.encode.unexpected` — guarded so
it never reports a job an `UnrecoverableError` already resolved, and never reports one BullMQ still
plans to retry (`job.attemptsMade < job.opts.attempts`).

### The downloads queue is installation-wide (`064-global-downloads-page`)

```graphql
type Download {
  # ...unchanged fields...
  showId: Int
  showTitle: String
  owned: Boolean!
}

type Query {
  downloads: [Download!]!
  activeDownloadCount: Int!
}
```

Four things the schema itself cannot express, all load-bearing:

- **`downloads` and `activeDownloadCount` are not scoped to the caller.** Any authenticated user
  reads every source of every title. `movieDownloads`/`showDownloads` and the three mutations keep
  their ownership refusal (`error.source.not_found` for a foreign source).
- **`downloads` is unpaginated and takes no arguments.** Grouping, filtering and pagination are
  `web`'s, over the full list, so the filter counts and the pages cannot disagree.
- **`activeDownloadCount` counts titles, not rows.** A film counts once by `movieId`, a series once
  by show, whatever the number of its sources, over rows in `QUEUED`/`DOWNLOADING`/`DOWNLOADED`/
  `ENCODING` (`PAUSED` excluded). It is computed from the same row list as `downloads`, so the
  badge cannot drift from the page.
- **`owned` — not `kind`, not which query returned the row — gates controls.** It is non-null on
  every `Download`, mutation results included.

### A failed download shows its last error and Play resumes it (`065-pipeline-error-resume`)

```graphql
type DownloadError {
  stage: String!     # DOWNLOAD | SCAN | ENCODE | REPLACED
  key: String!
  params: String     # JSON-encoded string, or null
  message: String!   # English, as stored
}

type Download {
  # ...unchanged fields...
  lastError: DownloadError   # non-null iff status == "ERROR"
  retryable: Boolean!        # false whenever status != "ERROR"
}

type Mutation {
  downloadStart(mediaSourceId: Int!): Download!   # signature unchanged, behaviour widened
  sourceScanFailed(mediaSourceId: Int!, errorKey: String!, errorParams: String, errorMessage: String!): Boolean!
}
```

Things the schema cannot express, all load-bearing:

- **`lastError.params` is a JSON-encoded string, unlike `extensions.i18n.params`, which is a plain
  object.** It is the stored column passed through; `web` parses it, `api` never re-encodes it.
- **`retryable` is the only rule for showing Play on an `ERROR` row.** `web` never derives it from
  `stage` or `key`: a `SCAN` error can be non-retryable (superseded, no `downloadPath`).
- **`downloadStart` on an `ERROR` source resumes from the stage that failed** (`ENCODE`: the failed
  jobs are reset and re-enqueued; `SCAN`: the scan is re-enqueued; `DOWNLOAD`: the torrent is
  resumed). On any other source it behaves exactly as before, including `error.download.not_a_torrent`
  for an upload. Four keys are new, all raised before any write except the last:
  `error.download.retry_replaced` (409), `error.download.retry_superseded` (409),
  `error.download.retry_unavailable` (400), `error.download.retry_enqueue_failed` (503, the source
  and jobs are left `ERROR` with their original error).
- **`lastError.key` can also be** `error.download.torrent_client_error` (`{state}`, a live
  qBittorrent `error`/`missingFiles` with nothing stored) and `error.source.scan_failed`
  (`{detail}`, also used for a stored error with no key).
- **`sourceScanFailed` is the second service-only operation** (after `encodeWorkerStarted`,
  `054`): `@AllowService()` plus an explicit `principal.type === 'service'` check. It returns `true`
  for a source that is missing or no longer `READY`: that is success, never something to retry.

### A title's refresh reports outcomes, not errors (`069-title-refresh`)

```graphql
type Mutation {
  refreshMovie(id: Int!): TitleRefresh!
  refreshShow(id: Int!): TitleRefresh!
}

type TitleRefresh {
  catalog: RefreshCatalogOutcome!
  mediaServer: RefreshMediaServerOutcome!
  promoted: Int!   # MISSING -> COMPLETED; 0 unless mediaServer is DONE
  demoted: Int!    # COMPLETED -> MISSING; 0 unless mediaServer is DONE
}

enum RefreshCatalogOutcome { DONE FAILED }
enum RefreshMediaServerOutcome { DONE SKIPPED FAILED }
```

Things the schema cannot express, all load-bearing:

- **A TMDB or media-server failure is a `FAILED` outcome on a successful response, never an
  error.** The two steps are independent, so `web` can report one while the other succeeded. A
  `FAILED` step wrote nothing on the media-server side; a catalog `FAILED` may have written part of
  a series (never blanking or deleting anything). `SKIPPED` means no media server is configured and
  is not a problem.
- **Only four things throw:** `error.movie.not_found` (missing or another user's film),
  `error.show.not_available` (the same, for a series), `error.media.type_disabled`, and the new
  `error.media.refresh_in_progress` (`409`, a refresh or a background hydration already holds the
  title's Redis claim).
- **The mutation returns counts, not the title.** `web` reloads the page (`router.refresh()`).
- **The media server is the source of truth for `COMPLETED`/`MISSING`, but only for a title with
  nothing in flight.** A title with a live source or job, or a source in `ERROR`, is never promoted
  or demoted. A demotion also clears `filePath`; the `ProcessJob` history is left as it was.
- **REQ-17 changes what a title's `status` means.** A finished pipeline run (a `SCANNED` source, a
  `COMPLETED` job) no longer lifts the derived status: the stored column decides it, and only live
  work lifts it. `Download.status` per source row is unchanged.
- **`isShort` and `contentKind` are never re-derived by a refresh.**

### `Show.status` moves off `MISSING`, and a column replaces a projection (`089-status-materialization`)

No schema change — `Show.status` was already `String!` since `007-library-listing`; this feature
only changes where its value comes from and, for the first time, moves it off `MISSING` in
practice. Beside the `Episode.status` note from `059` above: a series now reads `COMPLETED` once
every **aired** episode outside season 0 is `COMPLETED` (an unaired next episode never holds it
back, and neither does an unacquired special — season 0 is excluded from the aggregation entirely,
`089` REQ-14; a special keeps its own `Episode.status`), and drops to a
ladder maximum — never back to `COMPLETED` by an older episode's own completion — the moment a new
episode airs with nothing acquired for it yet. This is visible on any screen rendering a series'
`StatusBadge`, with no consumer change owed. Since `089` REQ-15, a title that already holds a file
(`filePath` or `mediaServerPresentAt`) no longer reads `COMPLETED` while work is in flight on it: a
replacement reads `DOWNLOADING`/`ENCODING` per the source or job, an aired episode also reads its
season's unscanned pack, and a series reads the highest of its episodes, returning to `COMPLETED`
when the work ends. A failed replacement leaves the title `COMPLETED`. The field is still
`String!`, still the same eight-value vocabulary (`MISSING`/`QUEUED`/`PAUSED`/`DOWNLOADING`/`DOWNLOADED`/`ENCODING`/
`COMPLETED`/`ERROR`) `Movie`/`Episode` already use.

`Movie.status`/`Episode.status`/`Show.status` are now written once, by `api`'s internal
`TitleStatusService`, instead of being re-derived from sources/jobs on every read (`043`'s REQ-17
posture — a finished pipeline run doesn't lift the stored value — is superseded: the column is no
longer fed a finished-run signal at read time at all, because nothing derives at read time for
these three fields any more). The two acquisition sweeps (`acquire_movies`/`acquire_episodes`) are
the one deliberate exception: they still call the pure derivation fresh from live rows rather than
trust the column, since a momentarily stale `MISSING` would make a sweep double-acquire with no
error anywhere.

**`mediaServerPresentAt` (new `Movie`/`Episode` column) never crosses the boundary.** It exists
only so a demotion (`069`'s media-server reconciliation) and the derivation agree on possession
without reading the status column back into its own derivation — not exposed on any GraphQL type,
not read by `web` or `worker`.

### A replaced delivered source is retired, not errored (`090-replaced-source-not-an-error`)

```graphql
type Download {
  # ...unchanged fields...
  retiredAt: DateTime   # non-null once this source delivered a file and was then replaced
}
```

Things the schema cannot express, all load-bearing:

- **`status`/`lastError`/`retryable` are unaffected.** A retired source keeps reading whatever its
  status already derives to (`COMPLETED` via the title's possession, `SCANNED` via `pipeline-
  status/`'s Rule 2) — `retiredAt` is the only new signal, answered alongside the existing fields,
  never folded into them. There is no ninth `SourceStatus`/`MediaStatus` value.
  `MediaSource.status` itself never becomes `ERROR` for this case; `demoteDeliveredSources` writes
  `retiredAt` instead of the `error.source.replaced` key it used to write.
- **Only a *delivered* source is retired.** A source still mid-encode or never-delivered when it
  loses a race or is replaced still goes to `ERROR`/`error.source.replaced` exactly as before —
  `uploads/`'s `demoteSupersededSources` splits its candidates by `isDeliveredSource` and routes
  only the delivered ones through the shared retirement write.
- **A retired source is never a race winner and never counts as delivered again.**
  `isRaceWinner`/`isDeliveredSource` (`pipeline-status/`) both read `retiredAt` and answer `false`
  for a retired row — closing the case where a retired sibling looked like a live blocking winner
  to a brand-new replacement's own race resolution.
- **No live controls.** `downloadStart` on a retired source throws `error.download.retry_replaced`
  (`409`, reusing the existing key rather than inventing one) before any torrent-client call; `web`
  withholds both Play and Stop for a retired row (`DownloadRow.tsx`'s `canStart`/`isControllable`).
  Delete is unaffected — it is still the way to remove what the torrent client holds for a retired
  row.
- **Re-adding the same release reactivates it.** Attaching the same `infoHash` to a retired row's
  target (`060`'s reactivation path) clears `retiredAt` in the same write that flips `status` back
  to `QUEUED` — the one way back from retirement, and it is atomic with the status flip so the row
  is never live while still excluded from its own race.

### Two enums, one for the title and one for the worker (`092-film-grain-optimization`)

```graphql
enum GrainMode {
  INHERIT
  ON
  OFF
}

"""The value the worker consumes — already resolved, never INHERIT."""
enum EffectiveGrainMode {
  AUTO
  ON
  OFF
}

type Movie {
  grainMode: GrainMode!
}

type Show {
  grainMode: GrainMode!
}

type EncodeJobDetails {
  grainMode: EffectiveGrainMode!
}

type Mutation {
  setMovieGrainMode(movieId: Int!, grainMode: GrainMode!): Movie!
  setShowGrainMode(showId: Int!, grainMode: GrainMode!): Show!
}
```

**Two enums on purpose, not one reused for both ends.** `GrainMode` is what a title stores —
`INHERIT`, meaning "defer to the installation setting", plus the two explicit overrides. `INHERIT`
is a stored value with no meaning to the worker, so it never crosses into `EncodeJobDetails`:
`api` resolves it away first, onto `EffectiveGrainMode` (`AUTO`/`ON`/`OFF`), the tri-state the
worker actually consumes. A single shared enum would force the worker to special-case a value it
can never act on — a defensive branch for a condition that should be structurally unreachable.

**Resolution happens in two places, deliberately split across two services, with `AUTO`
unresolved in between.** `api`'s `resolveEffectiveGrainMode(titleGrainMode, settingsMap)`
(`src/settings/grain-mode.ts`) does the *first* resolution — a title's own `ON`/`OFF` wins outright;
`INHERIT` becomes `AUTO` only when the installation's `grain_auto_enabled` setting reads the literal
string `"true"` (never `!== "false"` — an absent or malformed row must read as off, the same idiom
`058`/`070` already use), otherwise `OFF`. `AUTO` crosses the wire as-is and reaches the worker's
`resolveFilmGrain(mode, metadata)` (`src/encode/grain-mode.ts`) unresolved: in this feature that
function is a stub that always answers `false` for `AUTO`, deliberately — the heuristic that gives
`AUTO` real meaning is the next spec's entire subject, and keeping the *where* vs the *what* split
across the api/worker boundary now is what confines that next spec to one function in one service.
`resolveFilmGrain` already accepts a `metadata` parameter, unused today, as that spec's seam.

**An episode inherits its series' value, never its own** — there is no `Episode.grainMode` anywhere
in the schema. `processJob(id)` for an episode job resolves `grainMode` from `Episode.show.grainMode`,
the same pattern `057` already established for `contentKind`.

**Compression off means grain is never resolved, not just never applied (REQ-10).** With
`compressionEnabled: false` the worker takes the `passthrough` path, which never calls
`buildFfmpegCommand` and never reads `EncodeInput.grainMode` at all — `encode.job.ts` gates its own
`normalizeGrainMode` call on the same `compressing` boolean that already decides the FFmpeg-or-not
branch, so an unconditional call that would print `NFR-3`'s degradation warning for a job that was
never going to reach FFmpeg cannot happen. `web`'s Settings switch for `grain_auto_enabled` mirrors
this at the control level: it locks (disabled, state preserved, hidden input still emitting the
stored value) exactly the way `070`'s subtitle-format controls already lock when compression is off,
rather than letting its own switch disagree with a setting that no longer does anything.

| Condition | HTTP / GraphQL error |
| :-- | :-- |
| `setMovieGrainMode` for a film id the caller does not own, or that does not exist | `error.movie.not_found` (404, existing) |
| `setShowGrainMode` for a series id the caller does not own, or that does not exist | `error.show.not_available` (404, existing) |
| `setMovieGrainMode`/`setShowGrainMode` while the type is disabled | `error.media.type_disabled` (403, existing) |
| `updateSettings` with `grain_auto_enabled` set to anything but `"true"`/`"false"` | `error.setting.expected_boolean` (400, existing) |

No new error key was added anywhere in this feature — all four above pre-date it.

**The worker trusts nothing it reads off the payload**, the same posture `057`/`058`/`070` already
take: `normalizeGrainMode()` maps an absent, `null`, or unrecognised value — including the literal
`'INHERIT'`, which `api` must never send and which the worker must not try to interpret — to `OFF`
and logs once, never throwing. An `api` that has not shipped this field yet yields `undefined`,
which resolves to `OFF`: byte-identical to the worker's behaviour before this feature.

Consumer obligations: `web`'s two detail queries (`src/actions/movies.ts`, `src/actions/shows.ts`)
select `grainMode`; the listing queries must not. `GrainModeSelect` sends the enum argument as an
unquoted `GrainMode!` variable, never a quoted string, and reverts to the previous value on a
refusal rather than using the shorts `Switch`'s key-remount trick — the same controlled-`<select>`
shape `057`'s `ContentKindSelect` already uses. `worker` adds `grainMode` to `encode.job.ts`'s
hand-written `processJob` query and never calls either mutation.

### The raw short flag, for the grain probe (`094-automatic-grain-detection`)

```graphql
type EncodeJobDetails {
  isShort: Boolean!
}
```

`092`'s stub is gone: `AUTO` now resolves in the worker's encode driver through a metadata gate and,
only when it passes, an encode probe. `isShort` exists for one reason — a short film skips the probe
and resolves on the gate alone (REQ-11), since minutes of probing on a ten-minute title cost more
than the bitrate they could save.

**Raw, not effective.** A film job carries `Movie.isShort` exactly as stored, **regardless of
`shorts_enabled`**. Inside `getEncodeJobDetails` the tempting value is `movie.isShort &&
isShortsEnabled()`, because `outputRoot` already computes it a few lines above — but that expression
decides a destination folder, and the probe is skipped on runtime, not on folder. A short in an
installation with shorts disabled still files under `path_movies` and still reports `isShort: true`.

**Non-null, `false` for every episode job.** Not nullable, not omitted. The worker must not infer
"episode" from `isShort` or read `kind` to decide REQ-11; `isShort: false` alone is what lets an
episode probe.

No error condition: the field is a column read on a row the query already loaded, and a job with
neither a film nor an episode already throws before either arm returns.

The worker trusts nothing it reads off the payload: an absent, `null` or non-boolean `isShort`
normalizes to `false` with one warning (REQ-12), so the title probes and the encode never fails.
That fallback covers a **response** missing the field — never a **query** asking for one the schema
lacks. Selecting `isShort` against an `api` that predates this feature is a GraphQL validation error
that fails the whole `processJob` query, which is why the worker's query change ships after `api`'s,
never before.

Consumer obligations: `worker` adds `isShort` to `encode.job.ts`'s hand-written `processJob` query
and local `EncodeJobDetails` type in the same edit. `web` never selects it.

### A film's typed release dates, and one calendar entry per release day (`093-movie-release-dates-display`)

```graphql
type Movie {
  theatricalReleaseDate: DateTime
  digitalReleaseDate: DateTime
  physicalReleaseDate: DateTime
}

enum MovieReleaseType {
  THEATRICAL
  DIGITAL
  PHYSICAL
}

type CalendarEntry {
  releaseTypes: [MovieReleaseType!]
}
```

The three `Movie` fields expose what `075` already stores: the earliest day across every country for
each release type, `null` when TMDB lists none. `releaseDate` keeps its meaning (the earliest date of
any type, often a premiere). No new argument, no new error.

**`releaseTypes` is `null` for episodes and `[]` for the fallback.** A film or short with at least one
typed date yields one entry per distinct typed day in range, each carrying the types whose date is that
day, ordered `THEATRICAL`, `DIGITAL`, `PHYSICAL`. A film with all three typed dates `null` keeps the
single entry on `releaseDate` with `releaseTypes: []`. A film with typed dates is never also listed on
`releaseDate`. `web` renders `null` and `[]` identically (no prefix) and skips an enum value it does not
know.

**A film can now yield several entries in one response.** Same `kind`, `mediaId`, `title` and `status`,
different `date`. `(mediaId, date)` is unique for `MOVIE`/`SHORT` entries; a consumer must not key by
`mediaId` alone. `api` returns enum values only; the `(cine)`/`(digital)`/`(físico)` labels are `web`
copy.

Additive: an un-updated `web` keeps working against the new `api`.

### A date order per user and per installation (`096-date-format`)

```graphql
type User {
  """
  Date order chosen by this user: true = MM/DD/YYYY, false = DD/MM/YYYY.
  Null means unset — fall through to defaultDateMonthFirst, then the UI language.
  """
  dateMonthFirst: Boolean
}

type Query {
  """
  Installation-wide date order: true = MM/DD/YYYY, false = DD/MM/YYYY.
  Null when the date_month_first setting is unset — fall through to the UI language.
  Any authenticated user; not public.
  """
  defaultDateMonthFirst: Boolean
}

type Mutation {
  """Sets the caller's own date order. Never another user's."""
  setDateMonthFirst(monthFirst: Boolean!): User!
}
```

The settings catalog gains `date_month_first` (kind `boolean`), seeded `""` (unset), written through
the existing admin-only `updateSettings` and read through the existing admin-only `settings`. A write
must be `"true"` or `"false"`; anything else, `""` included, is refused with the existing
`error.setting.expected_boolean`. Like `ui_locale`, it cannot be returned to unset from the UI.

**The boolean means "month first".** `true` is `MM/DD/YYYY`. `web` resolves the order in effect as
`User.dateMonthFirst` → `defaultDateMonthFirst` → the active UI language (`en` month first, `es` day
first); `api` never resolves it.

**`defaultDateMonthFirst` is authenticated, not `@Public()`, and answers `null` for an unset or
unrecognised value, never `false`.** Non-admins cannot read `settings`, which is why this query exists.
A failed read falls through to the language order in `web`. No new error key.

Additive: an un-updated `web` keeps working against the new `api`.

### A multi-file source lists one job per file, and a file can be retried or discarded (`095-season-pack-per-file-encode`)

```graphql
type DownloadJob {
  processJobId: Int!
  label: String!
  episodeId: Int
  seasonNumber: Int
  episodeNumber: Int
  status: String!
  progress: Float!
  encodeSpeed: Float
  lastError: DownloadError
  retryable: Boolean!
}

type Download {
  jobs: [DownloadJob!]!
}

type Mutation {
  """Retries the encode of a single failed file"""
  encodeJobStart(processJobId: Int!): Download!
  """Discards one file of a source: cancels its encode and deletes its input"""
  encodeJobDiscard(processJobId: Int!): Download!
}
```

**`DownloadJob.status` is a projected `String`, not the `EncodeStatus` enum.** Its vocabulary is
`QUEUED` / `ENCODING` / `COMPLETED` / `ERROR` / `DISCARDED`: the stored `WAITING` is folded into
`QUEUED`. `097` will add `STOPPED` as `PAUSED` in the same projection; a consumer must tolerate an
unknown value.

**`DISCARDED` is a `Download.status` value only at the source altitude**, when every job of the source
is discarded. It never surfaces on a `Movie`/`Episode`/`Show`: a discarded episode derives as if the
source never brought it.

**Both mutations return the parent `Download`**, freshly derived, never the job. Errors:
`error.processJob.not_found`, `error.download.retry_replaced`, `error.download.retry_superseded`,
`error.processJob.not_resumable` (start) and `error.processJob.not_discardable` (discard);
`error.download.retry_enqueue_failed` when the retried job does not land in the queue.

**`encodeStarted` now refuses a discarded job with `error.encode.discarded`.** That key travels
`api` → `worker` only: the worker abandons the job silently, reports nothing and does not retry. It
never reaches `web`.

**`encodeStarted` also refuses a `COMPLETED` job with `error.encode.already_completed`, and
`encodeFailed` ignores one.** BullMQ redelivers a job whose lock expired (a host stall longer than
the lock) even after the encode delivered; the rerun's input is already deleted, and its probe
failure used to overwrite `COMPLETED` with `ERROR`. Same handling as `error.encode.discarded`: the
worker abandons silently, reports nothing, never retries. A worker that predates the key reports the
refusal as an ordinary `encodeFailed`, which `api` now ignores for a `COMPLETED` row.

Additive: an un-updated `web` or `worker` keeps working against the new `api`, except that a `web`
that does not know `DISCARDED` paints it with the default gray tone.

### What never crosses the boundary

- **Absolute container paths.** Constitution, Article V — `web` sees host paths, `worker` receives
  a resolved `outputRoot`, and `MediaRootsService` owns every translation.
- **Prisma types.** `grep -rn "@prisma/client" services/web/src services/worker/src` must return
  nothing. Enums crossing the boundary are re-declared as GraphQL enums or plain string unions
  (`services/web/src/types/media.ts`).

### The dub-card trim switch, for the worker (`098-dub-card-tail-trim`)

```graphql
type EncodeJobDetails {
  dubTrimEnabled: Boolean!
}
```

One field added to an existing type. It is the raw `dub_trim_enabled` setting (a boolean catalog key,
seeded `"false"`, editable from Settings → Compression): `ProcessJobsService.getEncodeJobDetails`
sets it from the same `SettingsService.getMap()` result as `compressionEnabled`, and only the exact
string `"true"` reads as `true` — a missing row or any other value is `false`. It is **not** combined
with `compressionEnabled` by `api`; the worker gates it on compression (with compression off the file
is moved untouched and detection never runs). `web` never selects it. Resolved at query time, not at
enqueue time.

No new error key and no new mutation: a non-boolean write goes through the existing
`error.setting.expected_boolean`, and a failed detection never leaves the worker.

### The stream-end trim switch, for the worker (`099-stream-end-trim`)

```graphql
type EncodeJobDetails {
  streamEndTrimEnabled: Boolean!
}
```

One field added to an existing type. It is the raw `stream_end_trim_enabled` setting (a boolean
catalog key, seeded `"false"`, editable from Settings → Compression), resolved from the same
`SettingsService.getMap()` result as `dubTrimEnabled`; only the exact string `"true"` reads as
`true`. It is **not** combined with `compressionEnabled` or `dubTrimEnabled` by `api`: the worker
gates it on compression, and the two switches are independent. `web` never selects it. Resolved at
query time, not at enqueue time.

No new error key and no new mutation: a non-boolean write goes through the existing
`error.setting.expected_boolean`, and a failed analysis never leaves the worker.

### Embedding sidecar subtitles into a library MKV (`101-jellyfin-subtitle-embed`)

The authority is `docs/spec/features/101-jellyfin-subtitle-embed/spec.md` § GraphQL Contract Delta
(v0.2.0). This section records what a consumer must know; the types are in `schema.gql`.

```graphql
enum SubtitleEmbedStatus { QUEUED RUNNING COMPLETED FAILED }

type ExternalSubtitle { fileName: String!  languageIso3: String  isForced: Boolean!  title: String! }
type SubtitleEmbed { id: Int!  status: SubtitleEmbedStatus!  errorKey: String  warningKey: String  createdAt: DateTime!  finishedAt: DateTime }
input SubtitleEmbedInput { fileName: String!  languageIso3: String!  isDefault: Boolean!  offsetMs: Int! }

extend type Movie   { externalSubtitles: [ExternalSubtitle!]!  subtitleEmbed: SubtitleEmbed }
extend type Episode { externalSubtitles: [ExternalSubtitle!]!  subtitleEmbed: SubtitleEmbed }

type Mutation {
  embedMovieSubtitles(movieId: Int!, subtitles: [SubtitleEmbedInput!]!): SubtitleEmbed!    # admin
  embedEpisodeSubtitles(episodeId: Int!, subtitles: [SubtitleEmbedInput!]!): SubtitleEmbed! # admin
  subtitleEmbedStarted(id: Int!): Boolean!                              # service only
  subtitleEmbedCompleted(id: Int!, warningKey: String): Boolean!        # service only
  subtitleEmbedFailed(id: Int!, errorKey: String!): Boolean!            # service only
}
type Query { subtitleEmbedDetails(id: Int!): SubtitleEmbedDetails! }    # service only
```

- **`fileName` is a base name, never a path** (Article V). It is the sidecar's identity: `web` copies
  it from the listed entry and sends it back unchanged. `api` refuses a value carrying a separator
  or `..` as `error.subtitleEmbed.stale_listing`. Container paths appear only in
  `subtitleEmbedDetails`, which the worker alone reads.
- **There is no Jellyfin stream index anywhere in the contract.** Jellyfin is a directory of
  sidecars; the new tracks are appended after whatever the MKV already holds.
- `externalSubtitles` is `[]` for a non-administrator, an unreachable Jellyfin, or a media server
  that is not Jellyfin; it never errors. An episode's list comes from one series-wide read.
- `languageIso3` for a track is resolved to the base `Language` row (`Español`, never a regional
  variant's title).
- The worker reports through `subtitleEmbedStarted` (`false` means abandon silently),
  `subtitleEmbedCompleted` (`warningKey` is `null` or `error.subtitleEmbed.sidecar_delete_failed`)
  and `subtitleEmbedFailed`. Both outcome reports are safe to repeat, as `038`'s are.
  `error.subtitleEmbed.jellyfin_refresh_failed` is written by `api` only.
- Every refusal and failure key is `error.subtitleEmbed.*`; the full tables are in the spec and the
  catalogs are `api` `messages.en.ts`, `worker` `messages.en.ts` and `web` `messages/{en,es}.json`.

**Second queue contract** (parallel to the one above). Queue `subtitle-embed`, job `subtitle-embed`,
payload `{ subtitleEmbedId: number }`, declared in `services/api/src/queue/types.ts` and copied by
hand into `services/worker/src/queue/types.ts`. Producer options: `jobId: embed-<id>`, `attempts: 1`.
Cancelling a queued or running embed is out of scope, so there is no cancel channel.

### Searching subtitles online and embedding them (`103-subtitle-search`)

> **Superseded by `107`:** the Jellyfin wait, `media_server_client === jellyfin` availability and
> Jellyfin's remote provider search described below no longer exist; `subtitleSearchAvailable` and the
> `unsupported_media_server` refusal changed meaning. See the `107-opensubtitles-direct` section.

```graphql
type MediaCapabilities { subtitleSearchAvailable: Boolean! }        # media_server_client === jellyfin
type UserPreferences { subtitleSearch: Boolean! }
type Movie { latestSubtitleSearch: SubtitleSearch }
type Episode { latestSubtitleSearch: SubtitleSearch }
type SubtitleSearch { id: Int!, status: SubtitleSearchStatus!, errorKey: String,
                      languages: [SubtitleSearchLanguage!]!, createdAt: DateTime!, finishedAt: DateTime }
type SubtitleSearchLanguage { languageIso3: String!, outcome: SubtitleSearchLanguageOutcome!, reasonKey: String }
enum SubtitleSearchStatus { WAITING SEARCHING VALIDATING EMBEDDING COMPLETED FAILED }
enum SubtitleSearchLanguageOutcome { PENDING ALREADY_PRESENT EMBEDDED NOT_FOUND REJECTED FAILED }  # Superseded by 114: EMBEDDED → RESOLVED, + MISSING
enum SubtitleSyncReference { SUBTITLE AUDIO }
type SubtitleSyncDetails { id: Int!, filePath: String!, candidatePath: String! }
type SubtitleEmbedTrack { isSidecar: Boolean! }                      # 101 delta
type Mutation {
  setSubtitleSearch(enabled: Boolean!): UserPreferences!
  subtitleSyncStarted(id: Int!): Boolean!                              # service only
  subtitleSyncCompleted(id: Int!, offsetMs: Int!, framerateRatio: Float!,
                        reference: SubtitleSyncReference!, score: Float!,
                        mediaDurationMs: Int!, lastChapterStartMs: Int): Boolean!   # service only
  subtitleSyncFailed(id: Int!, errorKey: String!): Boolean!            # service only
}
type Query { subtitleSyncDetails(id: Int!): SubtitleSyncDetails! }     # service only
```

- **The worker reports measurements, never a verdict.** `api` applies the acceptance rule
  (framerate ratio within 1 ± 0.0005, `|offsetMs|` ≤ 600000, coverage of the last cue over 85 % of
  a qualifying last chapter or else 60 % of the duration (`0.4.0`), score at or above the per-reference
  threshold) and stores the reason key. `offsetMs` follows `101`'s convention: the correction that
  undoes the delay, so a subtitle delayed by 2 s measures about -2000.
- `setSubtitleSearch` refuses only on the capability (`error.subtitleSearch.unsupported_media_server`),
  even for `false`. There is no per-title flag (`0.5.0`): the preference is the only switch.
- `latestSubtitleSearch.languages` is derived from the attempt rows, never stored: `NOT_FOUND` has no
  row of its own.
- Candidate subtitles are staged under `<downloads root>/.perceptor/subtitle-search/` and `filePath`
  and `candidatePath` are container paths readable by the worker alone (Article V).
- Every failure key is `error.subtitleSearch.*` (plus the reused `error.subtitleEmbed.busy`); the
  catalogs are `api` and `worker` `messages.en.ts` and `web` `messages/{en,es}.json`.
- `SubtitleEmbedTrack.isSidecar` is `true` for a `101` track and `false` for a staged one; the worker
  deletes only sidecars after the rename, and treats an absent value as `true`.

**Third queue contract.** Queue `subtitle-sync`, job `subtitle-sync`, payload
`{ subtitleSyncId: number }`, declared in `services/api/src/queue/types.ts` and copied by hand into
`services/worker/src/queue/types.ts`. A second queue, `subtitle-search`, is `api`-internal (produced and
consumed by `api`, idempotent wake-ups `{ searchId }`) and is not part of the boundary.

### Searching subtitles by hand (`106-manual-subtitle-search`)

```graphql
type Mutation {
  searchMovieSubtitles(movieId: Int!): SubtitleSearch!
  searchEpisodeSubtitles(episodeId: Int!): SubtitleSearch!
}
```

- Both are user-authenticated, never `@AllowService`, and return the new `WAITING` search. There is
  no season, series or library trigger.
- Refusals, in this order: `error.subtitleSearch.unsupported_media_server`, `error.movie.not_found` /
  `error.episode.not_found` (the caller must own the title), `error.subtitleEmbed.no_file`,
  `error.subtitleEmbed.not_mkv` or `outside_library`, `error.subtitleEmbed.busy`,
  `error.subtitleSearch.in_progress`, `error.subtitleSearch.no_languages`. The first five reuse `101`'s
  keys and checks; `in_progress` (Conflict) and `no_languages` (BadRequest) are new.
- A press never supersedes a running search: it refuses with `in_progress`. A delivery still supersedes.
- A press wants the caller's own subtitle languages whatever their `subtitleSearch` preference, plus the
  opted-in owners'. The press is the consent.
- A search's `errorKey` may now be `error.subtitleEmbed.not_mkv` or `error.subtitleEmbed.outside_library`
  (a title with no `filePath` is checked when the search leaves `WAITING`).
- `SubtitleSearch.libraryPath` is `api`-internal and is not exposed.

### Searching subtitles on OpenSubtitles directly (`107-opensubtitles-direct`)

Supersedes `103`'s Jellyfin-based search: `api` talks to OpenSubtitles.com itself and the worker probes
the library file. The delta, as frozen in `spec.md`:

```graphql
extend type MediaCapabilities {
  """True while Perceptor's OpenSubtitles application key is present and the OpenSubtitles username and password Settings are set (107 REQ-2). Never exposes any of them."""
  subtitleSearchAvailable: Boolean!
}

type SubtitleProbeDetails {
  id: Int!
  """Absolute container path of the library file to probe."""
  filePath: String!
}

type Query {
  """Service-only (worker). Same standing as SubtitleSyncDetails."""
  subtitleProbeDetails(id: Int!): SubtitleProbeDetails!
}

type Mutation {
  """Service-only (worker). Records that the probe started (107 NFR-2); false if the search is no longer WAITING, and the worker then abandons silently."""
  subtitleProbeStarted(id: Int!): Boolean!
  """Service-only (worker). Safe to receive more than once; false if the search is no longer WAITING."""
  subtitleProbeCompleted(
    id: Int!
    """ISO 639-2 codes of the non-forced embedded subtitle tracks (107 REQ-3)."""
    embeddedLanguagesIso3: [String!]!
    """Language tags of the non-forced sidecars, as written in their names (`es`, `es-419`, `spa`, `Spanish`); api resolves them (107 REQ-3)."""
    sidecarLanguageTags: [String!]!
    """File size in bytes. Float: a library file exceeds Int's 2^31."""
    fileSizeBytes: Float!
    """OpenSubtitles hash of the file, 16 lowercase hex digits."""
    movieHash: String!
  ): Boolean!
  """Service-only (worker). Safe to receive more than once."""
  subtitleProbeFailed(id: Int!, errorKey: String!): Boolean!
}
```

- `subtitleSearchAvailable` keeps its name and type; its meaning is now "key resolves AND both
  Settings are non-empty". `web` changes only its hint copy. The two Settings
  (`opensubtitles_username`, `opensubtitles_password`) travel through the existing `settings` /
  `updateSettings`. The application key crosses no service boundary: only `api` reads it, and no
  Setting holds it.
- **Fourth queue contract.** Queue `subtitle-probe`, job `subtitle-probe`, payload
  `{ subtitleSearchId: number }`, concurrency 1, declared in `services/api/src/queue/types.ts` and
  copied by hand into `services/worker/src/queue/types.ts`. `id` in the query and mutations above is
  the `SubtitleSearch` id.
- **Provenance tags (amendment 0.4.0, REQ-14).** `101`'s `SubtitleEmbedTrack` gains one field, read
  by the worker through the existing `subtitleEmbedDetails` query:

  ```graphql
  extend type SubtitleEmbedTrack {
    """Value of the PERCEPTOR_SOURCE track tag (107 REQ-14): the OpenSubtitles file name for a searched track, `user` for a sidecar embedded by hand. Written verbatim after sanitizing; never empty."""
    provenance: String!
  }
  ```

  The worker writes `PERCEPTOR_SOURCE` (the sanitized `provenance`) and `PERCEPTOR_OFFSET` (the signed
  `offsetMs`) on the new subtitle track through `mkvmerge --tags 0:<xml>`; a track with no
  `provenance` (an older `api`) gets no tags, and existing tracks are never rewritten. `api` serves
  `user` for a stored sidecar track and `opensubtitles` for a stored staged track that predates the field.
- **Errors.**
  - Thrown: `error.subtitleSearch.provider_not_configured` (replaces `unsupported_media_server`),
    `no_library_path`, `media_server_unavailable` (kept, now thrown only when a title with no
    `filePath` cannot be located), `probe_not_found` (`subtitleProbeDetails` for an unknown id).
  - Outcome keys shown in the panel, never thrown: `provider_unauthorized`, `provider_unavailable`,
    `quota_exhausted`, `probe_failed`.
  - Retired but kept in the catalog for old rows: `unsupported_media_server`, `item_not_found`.
- **The worker abandons silently** on `subtitleProbeDetails` → `probe_not_found` or
  `subtitleProbeStarted` → `false`; a probe that throws reports `subtitleProbeFailed` with
  `error.subtitleSearch.probe_failed`, and `api` ends the search `FAILED` with that key. A second
  worker crash on the same search ends it `FAILED` with `error.subtitleSearch.interrupted`.
- `Jellyfin`'s `searchRemoteSubtitles` / `fetchRemoteSubtitle` are removed from the client; `101`'s
  sidecar listing stays.

### Which languages a library file carries (`108-library-track-languages`)

```graphql
extend type Movie {
  """ISO 639-2 audio languages of the library file (108 REQ-1); null while the file has never been read."""
  fileAudioLanguages: [String!]
  """ISO 639-2 subtitle languages of the library file, embedded and sidecar (108 REQ-1); null while the file has never been read."""
  fileSubtitleLanguages: [String!]
}

extend type Episode {
  """ISO 639-2 audio languages of the library file (108 REQ-1); null while the file has never been read."""
  fileAudioLanguages: [String!]
  """ISO 639-2 subtitle languages of the library file, embedded and sidecar (108 REQ-1); null while the file has never been read."""
  fileSubtitleLanguages: [String!]
}

input LibraryProbeTarget {
  movieId: Int
  episodeId: Int
}

type LibraryProbeDetails {
  """Absolute container path of the library file to read."""
  filePath: String!
}

type Query {
  """Service-only (worker). Exactly one of movieId/episodeId is set."""
  libraryProbeDetails(target: LibraryProbeTarget!): LibraryProbeDetails!
}

type Mutation {
  """Service-only (worker). Safe to receive more than once; false when filePath is no longer the title's file and the report was discarded (108 REQ-5)."""
  libraryProbeCompleted(
    target: LibraryProbeTarget!
    """The path that was read, as libraryProbeDetails returned it."""
    filePath: String!
    """ISO 639-2 codes of the audio tracks, und and untagged left out."""
    audioLanguagesIso3: [String!]!
    """ISO 639-2 codes of the embedded subtitle tracks (108 REQ-1)."""
    embeddedSubtitleLanguagesIso3: [String!]!
    """Language tags of the sidecars, as written in their names; api resolves them."""
    sidecarLanguageTags: [String!]!
  ): Boolean!
}
```

`fileAudioLanguages`/`fileSubtitleLanguages` are `null` for "never read" and `[]` for "read, nothing found";
`web` hides the boxes for the first and shows `—` for the second (REQ-6). There is no failure
mutation: a failed read changes nothing (NFR-3), so the worker only logs it.

Queue: `library-probe` / `library-probe`, payload `{ movieId?: number; episodeId?: number }` with
exactly one set, concurrency 1, declared in `services/api/src/queue/types.ts` and copied by hand
into `services/worker/src/queue/types.ts`. `api` produces it with a job id per title
(`library-probe-movie-<id>` / `library-probe-episode-<id>`) so a second request while one is queued
is a no-op (REQ-3), and `attempts: 1`.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `libraryProbeDetails` for a target with neither or both ids | `BadRequestException` `error.libraryProbe.invalid_target` | not user-facing (worker logs and abandons) |
| `libraryProbeDetails` for a title that no longer exists, or has no file it can locate (REQ-2) | `NotFoundException` `error.libraryProbe.not_found` | not user-facing (worker logs and abandons, reports nothing) |
| `libraryProbeDetails` for a title the media server holds while the media server is unreachable | `ServiceUnavailableException` `error.libraryProbe.media_server_unavailable` | not user-facing (worker logs and abandons) |
| Either service-only operation with a user token | the existing service-guard key | the existing message |
| `libraryProbeCompleted` for a target that no longer exists | none: resolves `false` | — |

`web` reads two new nullable fields per type. They are prefixed `file` because `Movie.audioLanguages`/`subtitleLanguages` already exist (`039`: the caller's per-title preferred languages, `[Language!]!`) and mean something else; `Show` is not extended. `web` handles no new error. The worker abandons silently on every
`libraryProbeDetails` error above.

### Importing public TMDB lists (`109-tmdb-list-import`)

```graphql
type TmdbList {
  id: Int!
  tmdbListId: Int!
  name: String!
  lastImportedAt: DateTime
  lastError: String
  """Items TMDB reported for the list at its last successful read; null until then (109 0.2.0)."""
  itemCount: Int
  """Films of this list the caller owns today (seen by the list), ordered by title."""
  movies: [Movie!]!
  """Series of this list the caller owns today (seen by the list), ordered by title."""
  shows: [Show!]!
}

extend type MediaCapabilities {
  """True while the import_lists scheduled task is enabled (109 REQ-12). Never exposes its cadence."""
  listImportEnabled: Boolean!
}

extend type Query {
  tmdbLists: [TmdbList!]!
  """One of the caller's lists; null for an id that is not theirs (109 0.2.0)."""
  tmdbList(id: Int!): TmdbList
}

extend type Mutation {
  addTmdbList(reference: String!): TmdbList!
  removeTmdbList(id: Int!): Boolean!
}
```

`TmdbList.lastError` is an i18n key (one of `error.tmdbList.unreadable`,
`error.media.catalog_unauthorized`, `error.media.catalog_unavailable`), never English prose; `web`
translates it through its message catalog. `lastImportedAt` is null until the first successful run.
`tmdbLists` returns the caller's lists ordered by attach time, oldest first. All three operations
require a user principal; the service principal is refused with the existing authorization error.
The task appears in the admin-only scheduled-task query as one more row, id `import_lists`.
Since 0.2.0, `tmdbList(id)` answers `null` both for a missing id and for another user's list (the
`movie(id)` posture), and `movies`/`shows` are field resolvers run only when selected: `web`'s
`/lists` listing does not select them, `/lists/<id>` does. `Movie.isShort` tells a short apart.


Since 0.3.0 each user also chooses, per title, whether the daily sweeps may acquire it for them:

```graphql
extend type Movie {
  """Whether the caller lets acquire_movies pick this film; false when the caller has no row (109 0.3.0)."""
  autoAcquire: Boolean!
}

extend type Show {
  """Whether the caller lets acquire_episodes pick this series' episodes (109 0.3.0)."""
  autoAcquire: Boolean!
}

extend type Mutation {
  setMovieAutoAcquire(movieId: Int!, autoAcquire: Boolean!): Boolean!
  setShowAutoAcquire(showId: Int!, autoAcquire: Boolean!): Boolean!
}
```

Both setters require a user principal and refuse a title the caller does not own with
`error.movie.not_found` / `error.show.not_available`, changing nothing. The sweeps count only
owners whose switch is on; manual search is unaffected.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `reference` is neither a positive integer nor a `themoviedb.org` `/list/<id>` URL | `BadRequestException` `error.tmdbList.invalid_reference` | `No es un ID ni un enlace de lista de TMDB.` |
| TMDB says the list does not exist or is private (404, or a 401 whose body is not `status_code` 7) | `BadRequestException` `error.tmdbList.unreadable` | `TMDB no encontró la lista, o no es pública.` |
| The caller already has that TMDB list attached | `ConflictException` `error.tmdbList.already_attached` | `Ya tenés esta lista vinculada.` |
| Catalog key empty, or TMDB rejects it (401, `status_code` 7) | `BadRequestException` `error.media.catalog_unauthorized` (reused from `071`) | its existing message |
| Any other TMDB failure (network, 5xx, 429) | `ServiceUnavailableException` `error.media.catalog_unavailable` (reused) | its existing message |
| `removeTmdbList` with an id that is not one of the caller's lists | `NotFoundException` `error.tmdbList.not_found` | `La lista no existe.` |

What `web` does with each: on attach, every key above is shown inline under the input and the input
keeps its value; on detach, `not_found` refreshes the list (it was already gone) and the message is
shown on the section (there is no toast mechanism); `lastError` on a row is translated and shown on
that row, which stays usable.

### Telling two Spanish dubs apart from the audio (`110-audio-variant-detection`)

```graphql
type Language {
  """Two or more region-subtagged Language rows share this iso3 (110 REQ-3)."""
  hasRegionalVariants: Boolean!
}

type UserPreferences {
  """Gate for audio variant detection (110 REQ-1). False for every user until they say otherwise."""
  audioVariantDetection: Boolean!
}

type EncodeJobDetails {
  """Effective opt-in for this job (110 REQ-4)."""
  audioVariantDetection: Boolean!
}

type Mutation {
  setAudioVariantDetection(enabled: Boolean!): UserPreferences!
}
```

- `hasRegionalVariants` is data-driven: `LanguagesService.regionalVariantIso3s()` returns every
  `iso3` shared by two or more region-subtagged rows. Today that is `spa` (`es`, `es-419`, `es-ES`);
  a seeded `pt-BR`/`pt-PT` pair would make Portuguese qualify with no code change.
- `setAudioVariantDetection` has no refusal of its own: `true` is accepted and stored even when the
  caller has no audio language with variants, and is simply inert (REQ-2/REQ-4). The only error is
  the existing `error.auth.unauthenticated`. `web` reverts the checkbox and shows the translated key on
  any error, like `setSubtitleSearch`.
- `EncodeJobDetails.audioVariantDetection` is resolved at query time by
  `ProcessJobsService`: `true` when at least one owner of the job's title has the preference on and
  that owner's audio languages (global merged with per-title, the same rows that feed
  `allowedAudioLanguageTags`) include a language with regional variants. It is **not** combined with
  `compressionEnabled` by `api`; the worker gates it on compression. A worker reading a details
  payload without the field treats it as `false` and logs.
- The verdict never crosses the boundary: it lives in the worker's Redis verdict store (`111`, kind
  `audio-variant`) and shows up only as the output track's title.

### Choosing indexers from Prowlarr's own catalog (`112-in-app-indexer-setup`)

```graphql
enum IndexerMediaCategory {
  MOVIES
  TV
  ANIME
}

type IndexerDefinition {
  "Prowlarr's definition identifier (definitionName). Opaque to web."
  definitionName: String!
  name: String!
  "As Prowlarr reports it (e.g. en-US). Null when Prowlarr reports none."
  language: String
  categories: [IndexerMediaCategory!]!
  "Prowlarr marks this site as Cloudflare-fronted; addIndexer will attach the flaresolverr tag."
  needsFlareSolverr: Boolean!
  "This Prowlarr already holds an indexer of this definition."
  configured: Boolean!
}

type ConfiguredIndexer {
  id: Int!
  name: String!
  definitionName: String!
  enabled: Boolean!
  usesFlareSolverr: Boolean!
}

type Query {
  indexerCatalog(search: String): [IndexerDefinition!]!
  configuredIndexers: [ConfiguredIndexer!]!
}

type Mutation {
  addIndexer(definitionName: String!): ConfiguredIndexer!
  "Removes the indexer from Prowlarr. True on success."
  removeIndexer(id: Int!): Boolean!
}
```

All four operations are admin-only (`error.auth.admin_required` otherwise).

| Error | Raised by | What `web` does |
| :-- | :-- | :-- |
| `error.indexer.unavailable` | all four, when Prowlarr is unreachable or answers an unexpected status (an error here, unlike `indexerStatus`) | Inline in the section or modal; the page stays rendered |
| `error.indexer.definition_not_allowed` | `addIndexer` for an unknown, private, semi-private, usenet or non-film/TV definition | That row shows the message |
| `error.indexer.test_failed` | `addIndexer` when Prowlarr's own test of the site fails (nothing is saved) | That row shows the message |
| `error.indexer.flaresolverr_missing` | `addIndexer` for a Cloudflare-fronted definition when the `flaresolverr` tag does not exist | That row shows the message |
| `error.indexer.not_found` | `removeIndexer` for an id Prowlarr no longer holds | Message in the section, list reloaded |

- The catalog is filtered server-side to public torrent definitions with a film or TV category
  (2000-2999, 5000-5999, subcategories included) and sorted alphabetically; there is no argument to
  widen it. No site name is committed anywhere in the repository.
- `addIndexer` of a definition already held is not an error: it returns the existing indexer.
- Prowlarr answers `DELETE` of an unknown id with `200 {}`, so `removeIndexer` checks the list first
  and raises `not_found` itself.
- `ConfiguredIndexer` carries no URL, fields or tag list, only `usesFlareSolverr`.

### Automatic offset for a hand embed (`113-embed-auto-offset`)

The authority is `docs/spec/features/113-embed-auto-offset/spec.md` § GraphQL Contract Delta. The
types are in `schema.gql`.

```graphql
enum SubtitleEmbedStatus { SYNCING QUEUED RUNNING COMPLETED FAILED }

input SubtitleEmbedInput {
  fileName: String!  languageIso3: String!  isDefault: Boolean!  offsetMs: Int!
  autoOffset: Boolean! = false     # true: api measures the offset and ignores offsetMs
}

type SubtitleEmbedSyncDetails { subtitleEmbedId: Int!  fileName: String!  filePath: String!  candidatePath: String! }

type Query {
  subtitleEmbedSyncDetails(subtitleEmbedId: Int!, fileName: String!): SubtitleEmbedSyncDetails!   # service only
}
type Mutation {
  subtitleEmbedSyncCompleted(
    subtitleEmbedId: Int!, fileName: String!, offsetMs: Int!, framerateRatio: Float!,
    reference: SubtitleSyncReference!, score: Float!, mediaDurationMs: Int!, lastChapterStartMs: Int
  ): Boolean!                                                                                       # service only
  subtitleEmbedSyncFailed(subtitleEmbedId: Int!, fileName: String!, errorKey: String!): Boolean!   # service only
}
```

- **Queue contract.** Job `subtitle-embed-sync` on the existing queue `subtitle-sync`, payload
  `{ subtitleEmbedId: number, fileName: string }`, declared in `services/api/src/queue/types.ts` and
  copied by hand into `services/worker/src/queue/types.ts`. `103`'s `subtitle-sync` job is unchanged.
- **The worker reports measurements, never a verdict.** It sends `subtitleEmbedSyncCompleted` with
  the raw measurement, or `subtitleEmbedSyncFailed` with `error.subtitleEmbed.sync_failed` only.
  `api` applies `103`'s `accept()` and owns every `sync_*` verdict key.
- **All or nothing.** The first rejected track sets the embed `FAILED` and nothing is written to the
  library. The embed is `SYNCING` until every automatic track has an accepted measurement, then
  `QUEUED` and the `101` remux runs as before. The worker never sees `SYNCING`.
- **`web`** must treat any status other than `COMPLETED`/`FAILED` as in flight, so an unknown status
  never reads as idle.
- Both reports are safe to repeat; `false` means the embed is no longer `SYNCING`. A
  `subtitleEmbedSyncDetails` for an embed not `SYNCING` or a non-automatic file is refused with
  `error.subtitleEmbed.sync_not_found`, and the worker drops the job.

| Key | Meaning |
| :-- | :-- |
| `error.subtitleEmbed.sync_failed` | Measurement could not run (reported by the worker) |
| `error.subtitleEmbed.sync_framerate_mismatch` | Framerate ratio outside 1 ± 0.0005 |
| `error.subtitleEmbed.sync_offset_too_large` | Offset over 600 s |
| `error.subtitleEmbed.sync_incomplete` | Last cue does not cover the file |
| `error.subtitleEmbed.sync_low_score` | Score under the reference's threshold |
| `error.subtitleEmbed.sync_not_found` | Service-only refusal; the worker reports nothing |

`busy`, `offset_out_of_range` (manual rows only) and `interrupted` (also raised for a `SYNCING` embed
when the worker restarts) are the existing keys.

### A language's outcome follows the current file (`114-subtitle-search-current-file`)

```graphql
enum SubtitleSearchLanguageOutcome {
  PENDING
  ALREADY_PRESENT
  RESOLVED   # replaces EMBEDDED: the wanted language is in the file, by the search or any other way
  MISSING    # the search had it (resolved or already present) and the current file does not
  NOT_FOUND
  REJECTED
  FAILED
}
```

`EMBEDDED` is removed, not deprecated: `web` is the only consumer and ships in the same release.
The outcome is still derived at read time and never stored. While a search is `WAITING`,
`SEARCHING`, `VALIDATING` or `EMBEDDING` its languages are derived from its own rows, as `103` set
it. Once it is `COMPLETED` or `FAILED`, and the title's `fileSubtitleLanguages` (`108`) is not
`null`, the current file decides first: a wanted language the file holds reads `ALREADY_PRESENT` if
the search found it present, otherwise `RESOLVED`; one the file lacks reads `MISSING` when the
search's own outcome was `RESOLVED` or `ALREADY_PRESENT`, and that outcome unchanged otherwise.
`fileSubtitleLanguages` `null` means no override. `Movie.latestSubtitleSearch` and
`Episode.latestSubtitleSearch` each read their own parent row, with no extra query. `reasonKey` is
non-null only for `FAILED` and `REJECTED`; it is `null` for `RESOLVED` and `MISSING`. No new error
key.

### Library lists are read one page at a time (`117-library-list-paging-views`)

The authority is `docs/spec/features/117-library-list-paging-views/spec.md` § GraphQL Contract Delta.
Two queries beside the untouched `movies(isShort)`/`shows`, each returning one page plus the counts a
pager needs. `page`/`pageSize` are clamped by `api`, never rejected.

```graphql
enum LibraryPossession {
  """Every title in the caller's library."""
  ALL
  """status COMPLETED (117 REQ-4)."""
  DOWNLOADED
  """Any status other than COMPLETED (117 REQ-4)."""
  ADDED
}

type MoviePage {
  items: [Movie!]!
  """Titles matching the filter, across every page."""
  totalCount: Int!
  """The page actually returned, after clamping to [1, totalPages] (117 REQ-11)."""
  page: Int!
  pageSize: Int!
  """ceil(totalCount / pageSize), and 1 when totalCount is 0."""
  totalPages: Int!
}

type ShowPage {
  items: [Show!]!
  totalCount: Int!
  page: Int!
  pageSize: Int!
  totalPages: Int!
}

extend type Show {
  """
  ISO 639-2 audio languages present in every episode in scope (117 REQ-7); null when no episode is in scope.
  """
  fileAudioLanguages: [String!]
  """
  ISO 639-2 subtitle languages present in every episode in scope (117 REQ-7); null when no episode is in scope.
  """
  fileSubtitleLanguages: [String!]
}

type Query {
  """
  One page of the caller's films, newest registration first (117 REQ-8). isShort behaves exactly as on movies(isShort).
  """
  moviePage(isShort: Boolean, possession: LibraryPossession! = ALL, page: Int! = 1, pageSize: Int! = 24): MoviePage!

  """One page of the caller's series, newest registration first (117 REQ-8)."""
  showPage(possession: LibraryPossession! = ALL, page: Int! = 1, pageSize: Int! = 24): ShowPage!
}
```

Clamping (`api`): `pageSize` outside `{12, 24, 48, 96}` becomes 24; `page` below 1 becomes 1; a `page`
above `totalPages` becomes `totalPages`; `totalPages` is 1 for an empty result. The response's `page`
and `pageSize` name what was actually returned, which `web` uses to correct the URL. `ADDED` means any
status other than `COMPLETED`. `Show.fileAudioLanguages`/`fileSubtitleLanguages` are stored columns,
recomputed whenever an episode's file languages are written, and `null` means no downloaded episode
is in scope (`[]` means they share no language).

| Condition | Result |
| :-- | :-- |
| No valid session | the existing auth guard error; `web` clears the session |
| Service token | no error: an empty page (`items: []`, `totalCount: 0`, `page: 1`, `totalPages: 1`) |
| `possession` not an enum value | GraphQL validation error (`web` never sends one) |
| Any other failure | `INTERNAL_SERVER_ERROR`; `web` logs it and renders the empty state |

**Consumers.** `web` only; `web` no longer calls `movies`/`shows` for its listings. The `worker` never
calls either query.

### Telling two Spanish subtitles apart, and checking downloaded ones (`118-subtitle-variant-detection`)

```graphql
type UserPreferences {
  # …existing fields unchanged…
  """Gate for audio and subtitle variant detection (110 REQ-1, 118 REQ-1). False for every user until they say otherwise."""
  audioVariantDetection: Boolean!
}

type EncodeJobDetails {
  # …existing fields unchanged, audioVariantDetection included…
  """Effective opt-in for subtitle variant detection on this job (118 REQ-3)."""
  subtitleVariantDetection: Boolean!
}

type SubtitleSyncDetails {
  id: Int!
  filePath: String!
  candidatePath: String!
  """iso3 of the candidate's language when the variant check must run (118 REQ-12); null means do not run it."""
  variantDetectionIso3: String
}

type Mutation {
  subtitleSyncCompleted(
    id: Int!, offsetMs: Int!, framerateRatio: Float!,
    reference: SubtitleSyncReference!, score: Float!,
    mediaDurationMs: Int!, lastChapterStartMs: Int,
    """Variant tag the check decided (`es-ES`, `es-419`); null when undecided, failed or not run (118 REQ-14 REQ-17)."""
    variantTag: String
  ): Boolean!                                                          # service only
}
```

`api` rejects a candidate whose decided `variantTag` differs from the wanted variant stored in
`SubtitleSearch.wantedVariants` before it applies `103`'s `accept()`. The rejection travels in the
existing `SubtitleSearchLanguage.reasonKey` as `error.subtitleSearch.wrong_variant` with
`outcome: REJECTED`; it is not an error. A `variantTag` that is no registered variant of the
candidate's language is logged and treated as undecided. `worker` reads a missing
`subtitleVariantDetection` as `false` and a missing `variantDetectionIso3` as `null`, logging both,
and reports `variantTag: null` for anything other than a decided verdict. The encode verdict never
crosses the boundary: it lives in `111`'s worker-only Redis store.

New catalog entry in `web/messages/{en,es}.json`, and new values for the three existing
`preferences.form.audioVariantDetection{Label,Help,DisabledHint}` keys (see the spec's copy table):

| Key | `es` | `en` |
| :-- | :-- | :-- |
| `error.subtitleSearch.wrong_variant` | `El subtítulo encontrado es de la otra variante del idioma.` | `The subtitle found is in the other variant of the language.` |

### Replacing subtitles from the manual search (`119-subtitle-search-replace`)

```graphql
type Mutation {
  searchMovieSubtitles(movieId: Int!, replaceLanguages: [String!]): SubtitleSearch!
  searchEpisodeSubtitles(episodeId: Int!, replaceLanguages: [String!]): SubtitleSearch!
}

enum SubtitleSearchLanguageOutcome {
  PENDING
  ALREADY_PRESENT
  RESOLVED
  REPLACED
  MISSING
  NOT_FOUND
  REJECTED
  FAILED
}

type SubtitleEmbedDetails {
  """ISO 3 languages whose existing non-forced text subtitle tracks the remux drops (119 REQ-5). Empty for a hand embed or a search without replace; never null."""
  replaceLanguagesIso3: [String!]!
}
```

`replaceLanguages` holds lower-case ISO 3 codes. `api` lower-cases and dedupes the list, refuses a
code that is not one of the search's wanted languages with `error.subtitleSearch.replace_language_not_wanted`,
then one the title's stored `fileSubtitleLanguages` does not hold with
`error.subtitleSearch.replace_language_not_present` (both `BadRequest`, both before any row is
created), and snapshots the list on `SubtitleSearch.replaceLanguages`. An absent or empty list is
`106`'s search. Only the two manual mutations carry it; the automatic search never does.

`api` treats a ticked language as missing for the whole search and, when it embeds, passes the
embed only the ticked languages that have an `ACCEPTED` attempt, so a language nothing was found for
keeps its tracks. `worker` drops, in the same `mkvmerge` call, every text subtitle track of a listed
language that is not forced; image tracks, forced tracks, other languages and sidecars are never
touched, and an unknown language drops nothing. `worker` reads a missing `replaceLanguagesIso3` as
`[]` and logs. `REPLACED` means a ticked language's accepted candidate was embedded; `api` never
learns how many tracks the worker dropped, and an older `web` would show the raw key, which is why
`api` and `web` ship together.

New catalog entries in `web/messages/{en,es}.json`:

| Key | `es` | `en` |
| :-- | :-- | :-- |
| `error.subtitleSearch.replace_language_not_wanted` | `Ese idioma no está entre los que se buscan en este título.` | `That language is not one of the languages searched for this title.` |
| `error.subtitleSearch.replace_language_not_present` | `El archivo no tiene subtítulos en ese idioma para reemplazar.` | `The file has no subtitle in that language to replace.` |

### Subtitle providers, languages and the Subtitles tab (`121-subtitle-providers`)

```graphql
enum SubtitleProviderKind { OPENSUBTITLES SUBDIVX }

type SubtitleProvider {
  kind: SubtitleProviderKind!
  configured: Boolean!
  isDefault: Boolean!
  username: String
  secretSet: Boolean!
  languageTags: [String!]
}

type SubtitleProviderLanguage { languageTag: String!, provider: SubtitleProviderKind! }
type SubtitleProviderSettings { providers: [SubtitleProvider!]!, languages: [SubtitleProviderLanguage!]! }

input SubtitleProviderInput { kind: SubtitleProviderKind!, username: String, secret: String }
input SubtitleProviderLanguageInput { languageTag: String!, provider: SubtitleProviderKind! }

type Query {
  subtitleProviders: SubtitleProviderSettings!
}

type Mutation {
  saveSubtitleProvider(input: SubtitleProviderInput!): SubtitleProviderSettings!
  removeSubtitleProvider(kind: SubtitleProviderKind!): SubtitleProviderSettings!
  setSubtitleProviderLanguages(defaultProvider: SubtitleProviderKind!, languages: [SubtitleProviderLanguageInput!]!): SubtitleProviderSettings!
}

type SubtitleSearchLanguage {
  provider: SubtitleProviderKind
}
```

All four operations are admin-only. Credentials no longer travel through `settings` /
`updateSettings`: this supersedes `107`'s note that `opensubtitles_username` and
`opensubtitles_password` do. `updateSettings` now refuses `opensubtitles_username`,
`opensubtitles_password` and `subdivx_api_key` with `error.setting.not_editable`, and the `settings`
query omits both secrets. The three stored rows are `subdivx_api_key`, `subtitle_provider_default`
and `subtitle_provider_languages`. `MediaCapabilities.subtitleSearchAvailable` is now true while at
least one provider is configured. `SubtitleSearchLanguage.provider` is non-null only on `RESOLVED`
and `REPLACED`. A blank `secret` keeps the stored one. Because an older `web` would still send
`opensubtitles_*` through `updateSettings`, `api` and `web` ship together.

| Condition | Error |
| :-- | :-- |
| `saveSubtitleProvider` leaves the provider incomplete | `BadRequest` `error.subtitleProvider.incomplete` |
| `username` (or, since `133`, a non-empty `appKey`) sent for `SUBDIVX` | `BadRequest` `error.subtitleProvider.field_not_allowed` |
| `saveSubtitleProvider(OPENSUBTITLES)` with no `appKey` given and none stored (since `133`: the administrator entered no API key) | `BadRequest` `error.subtitleProvider.app_key_missing` |
| `removeSubtitleProvider` of an unconfigured kind, or a default that is not configured | `NotFound` / `BadRequest` `error.subtitleProvider.not_configured` |
| A language entry to a provider that does not serve its language | `BadRequest` `error.subtitleProvider.language_unsupported` |
| A language entry to the default or to an unconfigured provider | `BadRequest` `error.subtitleProvider.language_invalid` |
| Two languages for one tag | `BadRequest` `error.subtitleProvider.language_duplicate` |
| An unknown language tag | `error.language.unavailable` |
| A key moved out of the catalog sent to `updateSettings` | `error.setting.not_editable` |

Search outcome keys (never thrown): `error.subtitleSearch.no_provider` and
`error.subtitleSearch.archive_unusable`. Subdivx is reached through the SubX API
(`https://subx-api.duckdns.org/`); `web` and `worker` never call it.

#### Amendment — the OpenSubtitles API key is a Setting (`133-installation-provided-keys`)

```graphql
type SubtitleProvider {
  """OPENSUBTITLES only: true when its API key is stored. Never the value. False for SUBDIVX."""
  appKeySet: Boolean!
}

input SubtitleProviderInput {
  """OPENSUBTITLES only. The API key; null or empty keeps the stored value."""
  appKey: String
}
```

The OpenSubtitles API key is no longer baked into the `api` image (constitution Article XIII): the
administrator enters it beside the username and password, stored as `opensubtitles_api_key`.
OpenSubtitles reads as configured only with all three. `opensubtitles_api_key` stays outside the
Settings catalog, so `settings` never returns it and `updateSettings` refuses it with
`error.setting.not_editable`. `removeSubtitleProvider(OPENSUBTITLES)` clears it too. `web` shows
`app_key_missing` as `Falta la clave de API de OpenSubtitles.` / `The OpenSubtitles API key is
missing.`

## 124 — Subtitle upload

An owner of a film or episode uploads `.srt` files to embed in the library `.mkv`. Not admin-only.

```graphql
input SubtitleUploadInput { fileName contentBase64 languageTag isForced isDefault replace offsetMs autoOffset }
uploadMovieSubtitles(movieId: Int!, subtitles: [SubtitleUploadInput!]!): SubtitleEmbed!
uploadEpisodeSubtitles(episodeId: Int!, subtitles: [SubtitleUploadInput!]!): SubtitleEmbed!
```

- `contentBase64` carries the file's **raw bytes**, never text decoded by `web`: `api` normalizes the
  charset to UTF-8 (`121`'s `toUtf8`). `languageTag` is a `Language.tag`, not an ISO 3 code. Limits:
  2 MiB per file, 8 files per request; `/graphql` accepts a 32 MB body, every other route keeps 2 MB.
- The upload is a staged embed (`embedStaged`): `SYNCING` with any `autoOffset`, else `QUEUED`. Files
  are staged under `.perceptor/subtitle-upload/<embedId>/` in the downloads root and removed when the
  embed is `COMPLETED` or `FAILED`.
- Refusals, in order: not found/owned, `empty_selection`, `upload_too_many`, `upload_not_srt`,
  `duplicate_subtitle`, `multiple_defaults`, `unknown_language`, `offset_out_of_range`,
  `replace_forced`, `subtitleSearch.replace_language_not_present`, `upload_too_large`/`upload_not_srt`
  (body), `charset_undetected`, `no_file`, `media_server_unavailable` (ServiceUnavailable), `not_mkv`,
  `outside_library`, `busy`, `subtitleSearch.in_progress`, `upload_staging_failed` (InternalServerError).
  New keys: `error.subtitleEmbed.{upload_too_many,upload_not_srt,upload_too_large,replace_forced,upload_staging_failed}`.
- The worker surface is unchanged: no new field on `SubtitleEmbedDetails`, `SubtitleEmbedTrack` or
  `SubtitleEmbedSyncDetails`.

## 125 — Music catalog and registration

Music is a sibling of films and series, not a third `MediaType`: its ids are MusicBrainz UUIDs
(`mbid`) and it has its own types and operations. The full SDL is
`features/125-music-catalog/spec.md` § GraphQL Contract Delta.

```graphql
enum MusicLibraryView { ARTISTS ALBUMS GENRES }
enum MusicAlbumSort { ARTIST TITLE YEAR }
type MediaCapabilities { musicEnabled: Boolean! }   # added field
searchMusic(query: String!): MusicSearchResults!
musicLibraryPage(view: MusicLibraryView! = ALBUMS, sort: MusicAlbumSort! = ARTIST, genre: String, page: Int! = 1, pageSize: Int! = 24, search: String): MusicLibraryPage!   # 125 0.4.0: `search` matches artist, album title or genre; 0.2.0: only the caller's downloaded (COMPLETED) albums, and the artists and genre counts derived from them; no SDL change
musicArtist(id: Int!): MusicArtist
musicAlbum(id: Int!): MusicAlbum
musicAlbumEditions(albumId: Int!): [MusicEdition!]!
addMusicArtist(mbid: String!): MusicArtist!
addMusicAlbum(mbid: String!): MusicAlbum!
setMusicAlbumEdition(albumId: Int!, editionMbid: String!): MusicAlbum!
removeMusicArtist(id: Int!): TitleRemoval!
removeMusicAlbum(id: Int!): TitleRemoval!
```

- **Ids.** `add…` takes a MusicBrainz `mbid`. `remove…`, `setMusicAlbumEdition` and the reads take
  Perceptor ids. `web` sends ids as `Number(...)` for `Int!` and never mixes the two.
- **Gate.** Every operation except the two removals refuses with `error.media.type_disabled`
  `{ type: "music" }` while `music_enabled` is off.
- **Scope.** `musicArtist`/`musicAlbum` return `null` for an id the caller does not hold. A caller
  holds an artist they follow or one of whose albums they own. Mutations on such an id answer
  `error.music.not_available`.
- **Search.** Raw MusicBrainz rows are cached for 600 s under `music:search:<normalized query>`, and
  `inLibrary`/`artistId`/`albumId` are computed per caller after the cache. An empty query returns
  empty lists without a request. A release group with no artist credit is dropped, because
  `artistMbid` is non-null.
- **Discography.** `addMusicArtist` returns at once with `discographyPending: true`. A detached fetch
  registers every release group except those with a `Spokenword`/`Interview`/`Audiobook`/
  `Audio drama` secondary type, and links each album to every current follower.
  `discographyPending` is true while `discographySyncedAt` is null and someone follows the artist.
- **Edition.** One per album, shared by every owner: `Official` first, then most tracks, then
  earliest date, then lowest mbid. `MusicAlbum.tracks` is a plain list grouped by `discNumber`, not
  paginated.
- **No status.** `125` itself adds no acquisition status. `126` (below) does.
- **Edition switch (`126` 0.1.3).** `setMusicAlbumEdition` deletes the album's music source before
  replacing its tracks instead of refusing. `error.music.edition_locked` remains only for a download
  that started during the switch.
- **New keys:** `error.music.catalog_unavailable` (`ServiceUnavailable`), `error.music.not_found`,
  `error.music.not_available`, `error.music.edition_not_in_album` (`BadRequest`). An empty query
  is not an error.

## 126 — Music acquisition from YouTube Music

This is an additive change. The full SDL and error table are in
`features/126-youtube-music-acquisition/spec.md` § GraphQL Contract Delta.

The `music` service is a third GraphQL consumer, beside `web` and `worker` (constitution
Articles II and VIII, v1.10.0). It retypes its own slice of the schema by hand.

```graphql
type MusicTrack    { status: String!  youtubeVideoId: String  youtubeChosenByUser: Boolean!  audioContainer/audioCodec: String  audioBitrateKbps: Int  lastError: DownloadError }   # added fields
type MusicAlbum    { status: String!  otherOwners: Int! }                                    # status derived from its tracks; otherOwners advisory (0.1.3)
enum MusicCandidateKind { SONG VIDEO UPLOAD }
type Download      { musicAlbumId: Int  musicTracks: [MusicTrackDownload!]! … }             # film/series fields null, jobs []
type EnvironmentInfo { ytDlpVersion: String }
# The api image's PERCEPTOR_VERSION build-arg, "dev" on a source build (never PERCEPTOR_TAG)
extend type EnvironmentInfo { perceptorVersion: String! }
musicTrackCandidates(trackId: Int!): [MusicTrackCandidate!]!
youtubeCookiesStatus: YoutubeCookiesStatus!                       # admin
acquireMusicAlbum(albumId: Int!): Download!
acquireMusicTrack(trackId: Int!): Download!
acquireMusicArtist(artistId: Int!): [Download!]!
setMusicTrackYoutube(trackId: Int!, youtube: String!): MusicTrack!
musicTrackDownloadRetry(id: Int!): Download!
musicTrackDownloadDiscard(id: Int!): Download!
setYoutubeCookies(content: String!): YoutubeCookiesStatus!        # admin
clearYoutubeCookies: YoutubeCookiesStatus!                        # admin
```

**Status as a string.** Every status field is `String!`, never a `MediaStatus` enum, the same as
`Movie`, `Show`, `Episode` and `Download` (spec Amendments 0.1.1). A track uses `MISSING`, `QUEUED`,
`DOWNLOADING`, `PAUSED`, `DOWNLOADED` and `ERROR`; `COMPLETED` waits for M4.

**One source per album.** An album has one `MediaSource`, with one `MusicTrackDownload` per track.
`downloadStart`, `downloadStop` and `downloadDelete` keep their signatures and accept that source.
`downloads` and `activeDownloadCount` now include music sources.

**Service-only operations.** There are eight. Each one rejects a signed-in user with
`error.auth.unauthenticated`:

- `musicTrackDownloadDetails(id)`. It carries the artist, album, title and duration, the
  `youtubeVideoId`, the `outputDir` (a resolved container path inside the downloads root) and
  `youtubeCookies`.
- `musicServiceStarted(ytDlpVersion): Int!`. It requeues every track still `DOWNLOADING` and
  returns how many it requeued.
- `musicTrackMatched(id, candidates, chosenVideoId)`. A `null` choice means no match, and `api`
  writes `error.music.no_match` itself.
- `musicTrackDownloadStarted` and `musicTrackDownloadProgress`.
- `musicTrackDownloaded(id, relativePath, container, codec, bitrateKbps, durationMs)`.
- `musicTrackDownloadFailed(id, errorKey, retryable)`.
- `musicServiceBlocked(id, errorKey)`. It holds the whole queue; see `149` below for how.

Every report is idempotent. A report about a row that was discarded, deleted or superseded is
answered `error.music.download_gone` (`Gone`), and `music` abandons that job silently.

**The second contract: the queue.** It runs between `api` and `music`. It is hand-copied on both
sides (`services/api/src/queue/types.ts` and `services/music/src/queue/types.ts`), and it changes
only through a spec:

| Queue / channel | Job | Payload |
| :-- | :-- | :-- |
| `music` | `music-track` (`jobId` `music-track-<id>`, one attempt) | `{ trackDownloadId: number }` |
| Redis pub/sub `music:cancel` | — | `{ trackDownloadId: number }`, published on Stop, Delete and Discard |

**New keys.**

- Thrown: `error.music.invalid_youtube_link`,
  `error.music.edition_locked` (thrown by `125`'s `setMusicAlbumEdition` while the album has a
  source), `error.music.invalid_cookies` and `error.music.download_gone`.
- Stored on a track: `error.music.no_match`, `error.music.youtube_blocked`,
  `error.music.youtube_blocked_with_cookies`, `error.music.video_unavailable`,
  `error.music.download_failed` and `error.music.interrupted`.

`error.media.type_disabled` (`type: "music"`) also covers the acquisition operations. It does not
cover Stop, Delete or Discard.

## 127 — Music audio format

This is an additive change. The full SDL and error table are in
`features/127-music-audio-format/spec.md` § GraphQL Contract Delta.

A downloaded music track is no longer final. The `worker` converts it downward-only, in the
downloads root, to the installation's chosen format, and the track reads `ENCODING` until the final
file is in place. `music` is unchanged.

```graphql
type MusicTrack { audioConversion: String }   # CONVERTED | REMUXED | KEPT; null while no final file; admin-only, null for other callers
type MusicConvertDetails { id: Int!  inputPath: String!  targetFormat: String!  conversionEnabled: Boolean! }   # service-only
musicConvertDetails(id: Int!): MusicConvertDetails!
musicConvertStarted(id: Int!): Boolean!
musicTrackConverted(id: Int!, relativePath: String!, conversion: String!, container: String!, codec: String!, bitrateKbps: Int, durationMs: Int, sourceCodec: String, sourceBitrateKbps: Int, sourceBitrateMode: String, sourceBitDepth: Int, sourceSampleRateHz: Int): Boolean!   # source* since 136
musicConvertFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
```

**Settings.** Two catalog keys, read and written through the existing `settings`/`updateSettings`
(admin-only): `music_format` (enum `flac`/`opus`/`mp3`, default `opus`, `error.setting.expected_enum`
otherwise) and `music_conversion_enabled` (boolean, default `"false"`,
`error.setting.expected_boolean` otherwise). `web` sends both on every save of the Música tab.

**Status.** `MusicTrack.status`, `MusicAlbum.status` and `MusicTrackDownload.status` stay `String!`
and may now read `ENCODING`, shown with the same label films use. `DOWNLOADED` now means "in its
final format". `audioContainer`/`audioCodec`/`audioBitrateKbps` describe the final file.

**Service-only operations.** The four above reject a signed-in user with
`error.auth.unauthenticated`. `musicConvertDetails` does not check `music_enabled`, so a track never
stays in `ENCODING` because music was turned off. `inputPath` is a resolved container path inside the
downloads root. `relativePath` is relative to the directory of `inputPath`. Every report is
idempotent, and a report about a row discarded, deleted or superseded is answered
`error.music.download_gone`, which the worker takes as "abandon and delete what it wrote".

Two cross-service rules are not in the SDL:

- the worker writes to `<input file name>.convert.part` beside the input and renames it into place;
  `api` deletes that name on requeue, Discard and Delete;
- the worker never deletes the downloaded input: `api` does, inside `musicTrackConverted`, after
  recording the final file.

**The queue.** Hand-copied in `services/api/src/queue/types.ts` and `services/worker/src/queue/types.ts`:

| Queue / channel | Job | Payload |
| :-- | :-- | :-- |
| `music-convert` | `music-convert` (`jobId` `music-convert-<id>`) | `{ trackDownloadId: number }` |
| Redis pub/sub `music-convert:cancel` | — | `{ trackDownloadId: number }`, published on Delete, Discard, correction and (`143`) Stop |

**New keys**, stored on a track as `lastError`, all `retryable: true`:

- `error.music.convert_failed`: FFmpeg failed. Retry converts again.
- `error.music.convert_unreadable`: the downloaded file has no readable audio. Retry downloads again.
- `error.music.convert_interrupted`: orphaned by a worker crash twice in a row. Retry converts again.

`api`, not `web`, decides from the key whether Retry converts or downloads again.

## 128 — Music library filing

This is an additive change. The full SDL and error table are in
`features/128-music-library-filing/spec.md` § GraphQL Contract Delta.

After `127`'s conversion, the `worker` tags the final file, embeds the album cover and places it in
the music library under the destinations root. The track reads `COMPLETED` once filed. `api`
computes every path; the worker knows no layout. `music` is unchanged.

```graphql
type MusicTrack {
  libraryPath: String    # host path of the filed or adopted file; admin-only, null for other callers
  artistCredit: String   # MusicBrainz artist credit; null when the catalog has none
  source: String         # YOUTUBE | TORRENT: where the held file was downloaded from (the download row's videoId); null with no file or for an adopted track; any caller. Additive, no spec (web album page icon)
}
type MusicFileDetails { id: Int!  inputPath: String!  outputRoot: String!  relativeStem: String!  heldPrefixes: [String!]!  coverPath: String  coverSize: Int!  tags: MusicFileTags! }   # service-only (coverSize since 138)
type MusicFileTags { title: String!  artist: String!  albumArtist: String!  album: String!  trackNumber: Int!  trackTotal: Int!  discNumber: Int!  discTotal: Int!  year: Int  genres: [String!]!  compilation: Boolean!  recordingMbid: String!  releaseMbid: String!  releaseGroupMbid: String!  artistMbids: [String!]!  albumArtistMbid: String! }   # service-only
musicFileDetails(id: Int!): MusicFileDetails!
musicFileStarted(id: Int!): Boolean!
musicTrackFiled(id: Int!, relativePath: String!, adopted: Boolean!): Boolean!
musicFileFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
```

**Settings.** Three catalog keys, read and written through the existing `settings`/`updateSettings`
(admin-only):

- `path_music`: a path segment relative to the library root, default `Music`, with the existing
  path-setting errors;
- `music_library_layout`: enum `perceptor`/`album_year`/`disc_folders`, default `perceptor`,
  `error.setting.expected_enum` otherwise;
- `music_compilations_folder`: a new `folder_name` kind, default `Recopilaciones`. It must be one
  segment with no `/` or `\`, not `.`/`..`, with no leading or trailing spaces and at most 255 bytes,
  else `error.setting.expected_folder_name` (`{ key }`).

`web` sends the layout and the compilations folder on every save of the Música tab, and `path_music`
with the other folder paths. A changed layout or folder applies only to albums with nothing filed
yet.

**Status.** `MusicTrack.status` and `MusicAlbum.status` stay `String!` and may now read `COMPLETED`,
shown with the label films use. A track whose file is already in the library (filed or adopted)
reads `COMPLETED` whatever its download rows say.

**Service-only operations.** The four above reject a signed-in user with
`error.auth.unauthenticated`. `inputPath`, `outputRoot` and `coverPath` are resolved container
paths; `relativeStem` is relative to `outputRoot`, already safe, with no extension, and starts with
the album's library folder. `relativePath` in `musicTrackFiled` is relative to `outputRoot`, with the
extension. `adopted: true` means a held file was kept and nothing was written. Every report is
idempotent, and a report about a row discarded, deleted or superseded is answered
`error.music.download_gone`, which the worker takes as "abandon and remove its `.part`".

Cross-service rules not in the SDL:

- the worker writes `<final>.part.<ext>` beside the destination and places it with a rename that
  never replaces an existing file (constitution Article XII);
- the worker never deletes the converted input or the staged cover: `api` does, inside
  `musicTrackFiled`;
- the worker never computes a path or a folder name.

**The queue.** Hand-copied in `services/api/src/queue/types.ts` and `services/worker/src/queue/types.ts`:

| Queue / channel | Job | Payload |
| :-- | :-- | :-- |
| `music-convert` | `music-file` (`jobId` `music-file-<id>`) | `{ trackDownloadId: number }` |
| Redis pub/sub `music-convert:cancel` | — | `{ trackDownloadId: number }`, also cancels a running `music-file` |

**New keys**, stored on a track as `lastError`, all `retryable: true`:

- `error.music.file_failed`: writing, tagging or renaming failed. Retry files again.
- `error.music.file_input_missing`: the converted input is gone. Retry downloads again.
- `error.music.file_interrupted`: orphaned by a worker crash twice in a row. Retry files again.

`api`, not `web`, decides from the key whether Retry files or downloads again.

## 129 — Spotify playlist import

This is an additive change. The full SDL and error table are in
`features/129-spotify-playlist-import/spec.md` § GraphQL Contract Delta.

A user pastes a public Spotify playlist link. `api` reads Spotify's public embed page once (no
OAuth, no Web API, at most 100 entries), stores the list, and in the background matches each entry
to a MusicBrainz recording and registers and owns its album (`125`). Since 0.3.0 nothing is acquired
until `downloadMusicPlaylist`, which acquires only the matched tracks (`126`). `web` is the only consumer; `worker` and `music` consume nothing here.

```graphql
enum MusicPlaylistSyncState { SYNCING  READY  FAILED }
enum MusicPlaylistEntryMatch { PENDING  MATCHED  UNMATCHED }
type MusicPlaylistEntry { position: Int!  spotifyTrackId: String!  title: String!  artistLine: String!  durationMs: Int  match: MusicPlaylistEntryMatch!  track: MusicTrack  album: MusicAlbum  lastError: DownloadError  matchChosenByUser: Boolean!  removedFromLibrary: Boolean! }
type MusicPlaylist { id: Int!  spotifyId: String!  spotifyUrl: String!  name: String!  ownerName: String  coverUrl: String  syncState: MusicPlaylistSyncState!  possiblyTruncated: Boolean!  entryCount: Int!  matchedCount: Int!  completedCount: Int!  lastSyncedAt: DateTime  lastError: DownloadError  entries: [MusicPlaylistEntry!]! }
musicPlaylists: [MusicPlaylist!]!
musicPlaylist(id: Int!): MusicPlaylist
importMusicPlaylist(url: String!): MusicPlaylist!
syncMusicPlaylist(id: Int!): MusicPlaylist!
downloadMusicPlaylist(id: Int!): MusicPlaylist!
removeMusicPlaylist(id: Int!): Boolean!
setMusicPlaylistEntryTrack(playlistId: Int!, position: Int!, spotifyTrackId: String!, trackId: Int!): MusicPlaylistEntry!
restoreMusicPlaylistEntry(playlistId: Int!, position: Int!, spotifyTrackId: String!): MusicPlaylistEntry!
```

Cross-service rules not in the SDL:

- **`downloadMusicPlaylist` (0.3.0) answers the playlist, never one error per track.** Either source,
  idempotent. A track whose album refuses keeps the refusal in its entry's `lastError`, so a
  `MATCHED` entry can carry one, and the rest go on. Import, Sync, correction and restore acquire
  nothing.
- **An entry is named by `position` and `spotifyTrackId` together.** A Sync between page load and
  click can shift positions, and a correction (`setMusicPlaylistEntryTrack`) replaces the shared
  match for **every** user, so a pair that no longer agrees is refused with
  `error.music.playlist_entry_not_found`, never applied to whatever entry now sits there. `web`
  always sends the `spotifyTrackId` of the row the user clicked.
- **`match` is derived**, never stored: `MATCHED` when a shared match exists for the entry's
  Spotify track, `UNMATCHED` when none exists and the entry's key is `playlist_no_match` or
  `playlist_track_not_in_album`, `PENDING` otherwise (including `catalog_unavailable`). A
  `MATCHED` entry whose `track`/`album` resolves `null` (a removal race) is rendered as `PENDING`.
- **`musicPlaylists` returns `entries: []`**; `web` reads entries only from `musicPlaylist(id)`.
- `track` and `album` resolve while the album row exists even after the caller removed it;
  `removedFromLibrary` is then true and `web` shows the album with no link.
- `matchChosenByUser` is true when the shared match was set by hand; an automatic match never
  overwrites it.
- `syncState` is `SYNCING` while the background run holds the playlist; nothing pushes — `web`
  offers a manual refresh.

**New keys** (`api` English + `web` catalogs):

| Key | Raised by | `web` does |
| :-- | :-- | :-- |
| `error.music.playlist_url_invalid` | `importMusicPlaylist` | inline under the paste bar, text kept |
| `error.music.playlist_not_found` | import / sync, or `MusicPlaylist.lastError` | inline under the bar or the Sync button |
| `error.music.playlist_unavailable` | import / sync, or `MusicPlaylist.lastError` | inline; stored entries stay on screen |
| `error.music.playlist_entry_not_found` | both entry mutations | inside the correction dialog, which offers Sync |
| `error.music.playlist_no_match` | entry `lastError` | on the row, with a `/search` prefill link |
| `error.music.playlist_track_not_in_album` | entry `lastError` | on the row, plain text |

Reused: `error.music.not_available` (a playlist or track the caller does not hold; the query answers
`null`), `error.music.catalog_unavailable` (an entry stays `PENDING`), and
`error.media.type_disabled` (`type: "music"`, every operation except `removeMusicPlaylist`).

### 0.2.0 — album and track links

The paste bar takes a Spotify playlist, album or track link through one more mutation.
`importMusicPlaylist` is unchanged and still refuses anything but a playlist.

```graphql
enum SpotifyLinkKind { PLAYLIST  ALBUM  TRACK }
type SpotifyLinkImport { kind: SpotifyLinkKind!  playlist: MusicPlaylist  album: MusicAlbum  track: MusicTrack }
importSpotifyLink(url: String!): SpotifyLinkImport!
```

- **Filled by kind.** `PLAYLIST` fills `playlist` only (exactly what `importMusicPlaylist` returns,
  and it returns at once); `ALBUM` fills `album` only; `TRACK` fills `album` and `track`. `web`
  opens the playlist page for `PLAYLIST` and the album page otherwise.
- **Album and track answer inside the request** (they cost a handful of catalog requests): an
  album is registered and owned, and since `152` nothing is acquired; a track goes through the same
  per-track path as a playlist entry, shares `SpotifyTrackMatch`, acquires that track and clears the
  caller's removal mark for it.
- **`152`: an `ALBUM` link acquires nothing.** No SDL change, only two descriptions. The owner
  downloads from the album page, so `acquireAlbum`'s errors (a YouTube block, a torrent active on
  the album) can no longer reach `web` from an album link; a track link can still raise them.
- **Artist links are refused** with `playlist_url_invalid`.
- **No-match params.** When raised by `importSpotifyLink`, `error.music.spotify_album_no_match`
  and `error.music.playlist_no_match` carry `extensions.i18n.params = { artist, name }`, verbatim
  from Spotify. `web` builds the `/search` link from them, never from the pasted URL.

| Key | Raised by | `web` does |
| :-- | :-- | :-- |
| `error.music.spotify_album_no_match` (new) | `importSpotifyLink`, album with no qualifying release group | inline under the bar, with a `/search` link from `params` |
| `error.music.playlist_no_match` | also `importSpotifyLink`, track | same, with a `/search` link from `params` |
| `error.music.playlist_track_not_in_album` | also `importSpotifyLink`, track | inline, plain text |
| `error.music.catalog_unavailable` | also `importSpotifyLink`, album or track | inline |

The copy of `playlist_url_invalid`, `playlist_not_found` and `playlist_unavailable` now speaks of a
link rather than a playlist; the keys keep their names.

## 130 — Music artist images

This is an additive change. The full SDL is in `features/130-music-artist-images/spec.md`
§ GraphQL Contract Delta.

`api` looks up an artist's band logo and photo by its MBID, from fanart.tv first and TheAudioDB
only for a kind fanart.tv lacked, and stores the URLs. The browser hotlinks them; nothing is
downloaded. `web` is the only consumer; `worker` and `music` consume nothing here.

```graphql
type MusicArtist { … logoUrl: String  thumbUrl: String }
type MusicArtistSearchResult { … logoUrl: String  thumbUrl: String }  # 0.2.0
```

Cross-service rules not in the SDL:

- **`logoUrl` / `thumbUrl` are `null` or an `https` URL on `assets.fanart.tv` or
  `r2.theaudiodb.com`, never `""`.** `null` means "unknown", whether the lookup has not run yet
  (`addMusicArtist` always returns `null` for both) or found nothing.
- **`web` treats `null`, a URL on any other host and a URL that fails to load the same way:** skip
  to the next candidate. The artist card tries thumb → logo → microphone placeholder; the artist
  page header tries logo → thumb beside the name → the name alone. The name always stays the
  heading's text. A search result's artist card follows the same thumb → logo → placeholder order (0.2.0): `api` fills the two fields from the stored artist when registered, else from a Redis cache keyed by MBID (90 days with an image, 7 without, a 10-minute marker after a failed lookup), and `null` until that lookup finishes, so `web` never waits or polls for them.
- **The Settings key `fanart_client_key`** (kind `secret`, default `''`, admin) is an optional
  personal fanart.tv key, read and written through `settings` / `updateSettings` like
  `movie_db_api_key`, and clearable to `''`.
- **The task id `refresh_artist_images`** joins the scheduler, with
  `schedule_refresh_artist_images_enabled` (default `false`) and
  `schedule_refresh_artist_images_cron` (default `0 7 * * *`).
- The internal `imagesCheckedAt` column never crosses the boundary.

**No new error key.** Every image failure is absorbed and logged in `api`.

## 131 — Music acquisition by torrent

This is an additive change. The full SDL and error table are in
`features/131-music-torrent-acquisition/spec.md` § GraphQL Contract Delta.

An owner can search the indexers for a music release from the album page, or paste a magnet, and
the album then downloads by torrent instead of YouTube. `api` ranks releases by audio format, picks
the files, matches the downloaded files to tracks and enqueues `127`'s conversion and `128`'s filing
per matched track. The `worker` gains one read-only scan job. An opt-in fallback sends an album
YouTube cannot cover fully to the best torrent automatically.

```graphql
enum IndexerMediaCategory { MOVIES  TV  ANIME  MUSIC }
enum MusicReleaseFormat { LOSSLESS_HIRES  LOSSLESS  MP3_320  MP3_V0  LOSSY_OTHER  UNKNOWN }
type MusicTorrentResult { id: String!  infoHash: String  title: String  size: Float  seeders: Int!  leechers: Int!  items: [TorrentLink!]!  infoUrl: [TorrentLink!]!  format: MusicReleaseFormat!  pack: Boolean!  candidate: Boolean!  candidateRank: Int }
type MusicTorrentFile { path: String!  sizeBytes: Float!  audio: Boolean!  selected: Boolean! }
type Download {
  awaitingFileSelection: Boolean!   # a music torrent waits for the user's file selection
  unmatchedFiles: [String!]!        # music torrent files that matched no track; empty otherwise
}
type MusicTrackDownloadDetails { matchOnly: Boolean! }
type MusicTorrentScanDetails { mediaSourceId: Int!  inputDir: String!  files: [String!]! }   # service-only
input MusicScannedFileInput { relativePath: String!  readable: Boolean!  durationMs: Int  codec: String  discTag: Int  trackTag: Int  titleTag: String  cueTrackCount: Int }
searchMusicTorrents(albumId: Int!, query: String): [MusicTorrentResult!]!
musicTorrentFiles(mediaSourceId: Int!): [MusicTorrentFile!]!
addTorrentToMusicAlbum(albumId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): Download!
addMagnetToMusicAlbum(albumId: Int!, magnet: String!, force: Boolean = false): Download!
setMusicTorrentFiles(mediaSourceId: Int!, paths: [String!]!): Download!
musicTorrentScanDetails(mediaSourceId: Int!): MusicTorrentScanDetails!   # service-only
musicTorrentScanStarted(mediaSourceId: Int!): Boolean!                   # service-only
musicTorrentScanned(mediaSourceId: Int!, files: [MusicScannedFileInput!]!): Boolean!   # service-only
musicTorrentScanFailed(mediaSourceId: Int!, errorKey: String!): Boolean!               # service-only
```

**`Download`.** A music torrent source fills the music fields of `126` (`musicAlbumId`,
`musicAlbumTitle`, `musicArtistName`, `musicTracks`) plus the existing torrent fields (`infoHash`,
`releaseTitle`, `torrentState`, `downloadProgress`, `downloadSpeed`), and `kind` reads
`TORRENT_SEARCH` or `TORRENT_FILE`. `web` tells it from a YouTube album by `infoHash != null`.
`downloadStart`/`downloadStop`/`downloadDelete`, `musicTrackDownloadRetry`/`Discard` and
`torrentCompleted` keep their signatures and accept it.

**Ranking.** `api` computes `format`, `pack`, `candidate` and `candidateRank`; `web` only displays
them and filters on `candidate` for "Mejores candidatos". `paths` in `setMusicTorrentFiles` are as
`musicTorrentFiles` lists them; `web` never sends a file index.

**One active source per album.** `add*ToMusicAlbum` without `force` on an album with an active
source answers `album_source_busy`; `force` (sent only by `web`, after the user accepted the
replacement warning) unwinds the active source first. While a torrent source is active, the YouTube
entry points (`acquireMusicAlbum`, `acquireMusicTrack`, `setMusicTrackYoutube`) answer
`album_torrent_active`.

**`matchOnly`.** For `music`, `matchOnly: true` means "search, report `musicTrackMatched`, then end
the job": no yt-dlp, no progress, no `musicTrackDownloadStarted`/`Downloaded`/`Failed`. `api`
decides what follows. A `music` build that ignores the flag downloads the album from YouTube while
the torrent covers it too, so `music` ships in the same release. Torrent rows never reach `music`:
their details answer `error.music.download_gone`.

**Service-only operations.** The four above reject a signed-in user with
`error.auth.unauthenticated`. `inputDir` is a resolved container directory inside the downloads
root; `files` (the selected audio files and the `.cue` files, `.cue` by extension,
case-insensitive) and every `relativePath` are relative to it. The worker reports facts only: it
sends `null`, never `0`, for anything unknown, never omits a field, and writes, moves and deletes
nothing. `musicTorrentScanned` is where `api` refuses unsplittable CUE images (see § 141) and matches files to tracks. Every
report is idempotent, and one about a deleted or replaced source is answered
`error.music.download_gone`.

**Setting.** `music_torrent_fallback_enabled` joins the catalog read and written through
`settings`/`updateSettings` (admin-only): kind boolean, `"true"`/`"false"`, default `"false"`.
`web` sends it on every save of the Música tab.

**The queue.** Hand-copied in `services/api/src/queue/types.ts` and
`services/worker/src/queue/types.ts`:

| Queue | Job | Payload | Job id |
| :-- | :-- | :-- | :-- |
| `music-convert` | `music-torrent-scan` | `{ mediaSourceId: number }` | `music-torrent-scan-<mediaSourceId>` |

There is no cancel channel: the scan only reads. `music`'s queue and payload are unchanged.

**New thrown keys:**

| Key | From | Consumer |
| :-- | :-- | :-- |
| `error.music.album_source_busy` | `add*ToMusicAlbum` without `force` | `web` shows the replacement warning and repeats with `force: true` |
| `error.music.album_torrent_active` | the YouTube entry points | `web` toast on the buttons, inline in the correction modal |
| `error.music.torrent_selection_closed` | `musicTorrentFiles`/`setMusicTorrentFiles` | `web` closes the picker and refreshes |
| `error.music.torrent_no_audio_selected` | `setMusicTorrentFiles` | `web` inline, the picker stays open |

Existing keys also thrown here: `error.media.type_disabled`, `error.music.not_available`,
`error.indexer.unavailable`, the three `error.magnet.*` keys, `torrent_client_rejected`/
`unauthorized`, `error.music.download_gone`, `error.auth.unauthenticated`.

**New stored keys** (`lastError`, never thrown), rendered by `web` with Retry only when `retryable`:

| Key | On | Retryable |
| :-- | :-- | :-- |
| `error.music.torrent_no_metadata` | source | yes (re-adds) |
| `error.music.cue_image_unsupported` | source | no |
| `error.music.torrent_no_match` | source | no |
| `error.music.scan_failed` | source | yes (re-scans); the only key the worker sends |
| `error.music.scan_interrupted` | source | yes (re-scans) |
| `error.music.not_in_torrent` | track | no |

The worker abandons the scan on `download_gone`, retries a report on a network error or a 5xx, and
on any other error logs and fails the job without retrying.

## 132 — Music torrents from the artist page, shared across albums

This is an additive change. The full SDL and error table are in
`features/132-music-torrent-shared-albums/spec.md` § GraphQL Contract Delta (with § Amendments
0.1.1, which changes no contract, and 0.2.0, which adds the folder choices below).

An owner can search the indexers from a followed artist's page, pick a release (a discography
included) and tick the albums it should feed. One torrent then backs several albums, one
`MediaSource` per album. `131`'s singular mutations keep their signatures but now **join** a music
torrent already live for another album instead of answering `error.magnet.already_attached`.

```graphql
type MusicTorrentFile { albumId: Int  albumTitle: String }   # assigned by folder; null when unassigned
type Download { sharedWithAlbums: [String!]! }               # the other albums sharing this torrent, by title; empty otherwise
searchMusicArtistTorrents(artistId: Int!, query: String): [MusicTorrentResult!]!
addTorrentToMusicAlbums(albumIds: [Int!]!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): [Download!]!
addMagnetToMusicAlbums(albumIds: [Int!]!, magnet: String!, force: Boolean = false): [Download!]!
```

**Shared torrent.** `musicTorrentFiles`/`setMusicTorrentFiles` called with any sharing album's
`mediaSourceId` act on the torrent's one selection; `paths` are still as `musicTorrentFiles` lists
them. Stop/Play on any sharing row act on the torrent for every album; Delete removes only that
album's source until the last one, which removes the torrent. `musicTorrentScanDetails.files` holds
the album's assigned files plus the unassigned ones; the scan payload and the worker are unchanged.

**`Download.infoHash`.** A music torrent's hash now comes from the torrent, and reads `null` once
that torrent is retired (finished and removed from the client). `web` tells a music torrent row from
a YouTube album by `kind` (`TORRENT_SEARCH`/`TORRENT_FILE`), no longer by `infoHash != null`;
controllability still follows `infoHash != null`.

**Ordering.** `add*ToMusicAlbums` returns one `Download` per album, in `albumIds` order; with one id
it behaves as the singular mutation except that busy albums are refused with the plural key.

**New thrown keys:**

| Key | From | Consumer |
| :-- | :-- | :-- |
| `error.music.albums_required` | `add*ToMusicAlbums` with an empty `albumIds` or a duplicate id | `web` prevents it (Add disabled), inline if it arrives |
| `error.music.albums_source_busy` (`{ albums }`, the busy titles comma-separated) | `add*ToMusicAlbums` without `force` | `web` shows the replacement warning naming `{albums}` and repeats with `force: true` |

Existing keys also thrown here: `error.media.type_disabled`, `error.music.not_available`,
`error.indexer.unavailable`, `error.magnet.already_attached`/`already_attached_season` (also when a
film, episode or season add names a hash a live music torrent holds), the three invalid-magnet keys,
`torrent_client_rejected`/`unauthorized`. No new stored key.

**0.2.0: automatic selection and folder choices.** A torrent backing more than one album selects
its files by itself when every unscanned album has its folder; otherwise the picker opens and lets
the user assign each folder holding audio to an album, or to "Sin asignar".

```graphql
musicTorrentAlbums(mediaSourceId: Int!): [MusicTorrentAlbum!]!   # the albums sharing this source's torrent, by title
type MusicTorrentAlbum { id: Int!  title: String!  trackCount: Int!  scanned: Boolean! }   # scanned: no folder can be assigned to or taken from it
input MusicTorrentFolderAlbumInput { folder: String!  albumId: Int }   # folder as it prefixes MusicTorrentFile.path, no trailing slash; null albumId = unassigned
setMusicTorrentFiles(mediaSourceId: Int!, paths: [String!]!, folderAlbums: [MusicTorrentFolderAlbumInput!]): Download!
```

`folderAlbums` omitted or empty keeps the stored choices; a folder listed replaces its earlier
choice, and the choices apply before the selection is checked. `MusicTorrentFile.albumId`/
`albumTitle` reflect the stored choices, so the picker reopens showing them.

| Key | From | Consumer |
| :-- | :-- | :-- |
| `error.music.torrent_albums_without_audio` (`{ albums }`, comma-separated titles) | `setMusicTorrentFiles`: audio selected, but some unscanned sharing album gets none | `web` inline, the picker stays open |
| `error.music.torrent_folder_assignment_invalid` | `setMusicTorrentFiles`: a folder not in the torrent, an album not sharing it, an album already scanned, or a folder held by a scanned album | `web` inline, the picker stays open |

`musicTorrentAlbums` on a source the caller cannot see, or not a music torrent, answers
`error.music.not_available`. Both new keys are thrown only, never stored.

## 165 — Music torrent manual match

Additive, `api` ↔ `web`. The full SDL and error table are in
`features/165-music-torrent-manual-match/spec.md` § GraphQL Contract Delta.

```graphql
type MusicUnmatchedFile { path: String!, durationMs: Int }
# Download.assignableFiles: [MusicUnmatchedFile!]!          (empty unless an owner may assign)
# MusicTrackDownload.trackDurationMs: Int, .matchedByHand: Boolean!
input MusicTorrentFileAssignmentInput { path: String!, trackId: Int! }
assignMusicTorrentFiles(mediaSourceId: Int!, assignments: [MusicTorrentFileAssignmentInput!]!): Download!
```

Owner only, all or nothing. It sits beside `unmatchedFiles`/`setMusicTorrentFiles`; the assigned row is
written exactly as an automatic match writes it, plus `matchedByHand`.

| Key | From | Consumer |
| :-- | :-- | :-- |
| `error.music.not_available` | non-owner or unknown source | `web` inline, refreshes |
| `error.music.manual_match_unavailable` | not a scanned music torrent, retired | `web` inline, refreshes |
| `error.music.manual_match_invalid` | empty list, repeated path or track | `web` inline, keeps the choices |
| `error.music.manual_match_file_unavailable` | path not assignable | `web` inline, refreshes |
| `error.music.manual_match_track_unavailable` | track not `not_in_torrent` | `web` inline, refreshes |
| `error.music.torrent_file_gone` | file no longer on disk | `web` inline, refreshes |
| `error.music.retag_running` / `error.music.clean_running` | album busy | `web` inline, refreshes |

## 136 — Music provenance tags

This is an additive, service-only change between `api` and `worker`. The full SDL and error table
are in `features/136-music-provenance-tags/spec.md` § GraphQL Contract Delta. `web` and `music` are
not involved.

```graphql
musicTrackConverted(
  # 127's arguments unchanged, plus, all nullable ("not measured"):
  sourceCodec: String         # codec of the downloaded input, as ffprobe names it
  sourceBitrateKbps: Int      # average bitrate of the input, kbit/s
  sourceBitrateMode: String   # CBR | VBR when the input declares it, else null
  sourceBitDepth: Int         # bits per sample of a lossless input
  sourceSampleRateHz: Int     # sample rate of the input, Hz
): Boolean!
type MusicFileTags {          # 128's fields unchanged, plus, all nullable (null = omit the tag):
  provenanceProvider: String        # youtube | torrent -> PERCEPTOR_PROVIDER
  provenanceSource: String          # YouTube watch URL or downloads-root-relative path -> PERCEPTOR_SOURCE
  provenanceEncodedAt: DateTime     # -> PERCEPTOR_ENCODED_AT
  provenanceSourceQuality: String   # already formatted -> PERCEPTOR_SOURCE_QUALITY
}
```

Cross-service rules not in the SDL:

- the worker measures the source on the downloaded **input**, never the converted output, and sends
  `sourceBitrateMode` only as `CBR`, `VBR` or `null`. It never sends a codec default: the default
  table (Opus/Vorbis VBR, AAC/MP3 CBR) lives only in `api`;
- `api` stores any other `sourceBitrateMode` as null and **accepts** the report. A report with no
  `source*` arguments (an older worker) is valid and stores nulls. No new error key exists;
- `provenanceSource` arrives already built. The worker never builds a URL or joins a path, and the
  torrent source is never a magnet, a `.torrent` URL or a hash;
- `PERCEPTOR_VERSION` does not cross the boundary: the worker writes its own image's version;
- the five tag names are exact and upper case in every container: Vorbis fields, ID3v2.3 `TXXX`
  frames and `----:com.apple.iTunes:` MP4 atoms.

## 137 — Latin-tagged Spanish tracks and encoding without the original audio

```graphql
type Movie {
  """The caller's own switch (137 REQ-5)."""
  allowMissingOriginalAudio: Boolean!
}

type Show {
  """The caller's own switch (137 REQ-5)."""
  allowMissingOriginalAudio: Boolean!
}

type EncodeJobDetails {
  """True when any owner allows encoding without the original audio (137 REQ-6)."""
  allowMissingOriginalAudio: Boolean!
}

type Mutation {
  setMovieAllowMissingOriginalAudio(movieId: Int!, allow: Boolean!): Boolean!
  setShowAllowMissingOriginalAudio(showId: Int!, allow: Boolean!): Boolean!
}
```

Cross-service rules not in the SDL:

- `Movie`/`Show.allowMissingOriginalAudio` is the **caller's own** value (`UserMovie`/
  `UserShow.allowMissingOriginalAudio`, default `false`). `EncodeJobDetails.allowMissingOriginalAudio`
  is the OR over every current owner (an episode reads its series' owners), resolved on every details
  query and never snapshotted, so a change applies to the next encode or retry.
- Both mutations are user principal only, call `assertEnabled` for their media type, and check
  ownership in the resolver: `error.movie.not_found` / `error.show.not_available`. They return the
  stored value.
- The worker treats a missing or non-boolean `allowMissingOriginalAudio` as `false` and logs.
- With the flag on, the worker never raises `error.encode.no_original_audio` or
  `error.encode.original_audio_undetermined`; when no audio track is in any allowed language it raises
  `error.encode.no_allowed_audio` (`{languages}`, a comma-joined iso3 string) and writes nothing.
- The `lat` → `spa` reading of a track whose title carries a Latin American marker (`LAS` among them)
  is worker-local and never crosses the boundary: `api`'s allowed-language lists are not widened.
- Unlike `audioMandatory` (inert, see above), this switch is read by the worker.

## 138 — Music cover size and genre count settings

```graphql
type MusicFileDetails {
  """Side, in pixels, of the square cover to embed (music_cover_size at resolution time)."""
  coverSize: Int!
}
```

Cross-service rules not in the SDL:

- `coverSize` is the stored `music_cover_size` (or 500 when the stored value is not an in-range
  integer), never the staged image's side, and never null. The worker crops the staged cover to a
  centred square and scales it to `min(coverSize, shorter source side)`, never enlarging.
- The worker treats a missing, non-integer or out-of-range (100–3000) `coverSize` as 500 and logs.
- `MusicFileTags.genres` arrives already cut to `music_genres_max` in vote order; the worker never
  re-cuts it. MP3 keeps writing only the first genre.
- Two installation-wide settings travel through the existing `settings`/`updateSettings`, no new
  SDL: `music_cover_size` (`int`, 100–3000, default `500`) and `music_genres_max` (`int`, 1–10,
  default `3`; `1` means one genre).

| Condition | Error key | Params |
| :-- | :-- | :-- |
| `music_cover_size` or `music_genres_max` is not an integer | `error.setting.expected_int` (existing) | `{ key }` |
| `music_cover_size` outside 100–3000, `music_genres_max` outside 1–10 | `error.setting.out_of_range` | `{ key, min, max }` |

Either error writes no entry of the `updateSettings` call.

## 139 — YouTube Music matching false negatives

```graphql
type MusicTrackDownloadDetails {
  """MusicBrainz recording disambiguation, e.g. "live, 1995-01-31: …". Null when MusicBrainz has none or it was never read."""
  recordingDisambiguation: String

  """The track's own artist when it differs from the album artist; null for a compilation, an equal name or a MusicBrainz placeholder."""
  trackArtistName: String
}
```

Cross-service rules not in the SDL:

- `recordingDisambiguation` is MusicBrainz's raw string, `null` when absent, never `""` from `api`.
  `music` treats `null` and `""` the same: no disambiguation. Its words are allowed as version
  markers when scoring (a `live, …` disambiguation lets a `(Live at …)` candidate pass).
- `trackArtistName` (since 0.6.0) is `matchingArtist` (first credited artist, else `artistCredit`),
  `null` for a compilation, for a name equal to `artistName` ignoring case and for a placeholder
  (`[…]`, *Various Artists*), never `""` from `api`. `music` accepts either artist, asks with the
  track artist first and, only when nothing passes, once with `artistName`. The album lookup keeps
  `artistName`. An older `music` that does not request it is unaffected (additive).
- Read only by `music`, through the service-only `musicTrackDownloadDetails(id)`. An older `music`
  that does not request the field is unaffected (additive).
- `music` reports an age-gated video with the existing `musicTrackDownloadFailed(id,
  'error.music.age_restricted', true)` and never sends the `_with_cookies` variant; `api` stores
  `error.music.age_restricted_with_cookies` instead when YouTube cookies are configured, as it does
  for `error.music.youtube_blocked`.
- `error.music.no_match` stays `retryable: false`. The `music-track` queue payload is unchanged.

Stored keys (on `MusicTrackDownload` / `MusicTrack.lastError`, never thrown):

| Condition | Key | `retryable` |
| :-- | :-- | :-- |
| yt-dlp: sign in to confirm age / age-restricted, no YouTube cookies stored | `error.music.age_restricted` | `true` |
| Same, with cookies stored | `error.music.age_restricted_with_cookies` | `true` |

## 140 — Discogs and iTunes as music catalogs

```graphql
enum MusicCatalogSource {
  MUSICBRAINZ
  DISCOGS
  ITUNES
}

"""How an artist got linked to a catalog (REQ-9, REQ-11)."""
enum MusicCatalogLinkReason {
  REGISTRATION
  URL_RELATION
  DISCOGRAPHY_OVERLAP
}

type MusicCatalogLink {
  source: MusicCatalogSource!
  sourceId: String!
  """The artist's page in that catalog."""
  sourceUrl: String
  linkedBy: MusicCatalogLinkReason!
}

type MusicArtistSearchResult {
  """Null when MusicBrainz does not know this artist (was String!)."""
  mbid: String
  """The catalog this row's identity comes from (REQ-5)."""
  source: MusicCatalogSource!
  """The artist's id in `source` (the MBID when source is MUSICBRAINZ)."""
  sourceId: String!
  """The artist's page in `source`."""
  sourceUrl: String
  """Other catalogs where the same artist was found (REQ-5)."""
  alsoIn: [MusicCatalogSource!]!
  # name, disambiguation, artistType, country, artistId, logoUrl, thumbUrl, inLibrary unchanged
}

type MusicAlbumSearchResult {
  """Null when MusicBrainz does not know this album (was String!)."""
  mbid: String
  """Null when the album's artist is not a MusicBrainz artist (was String!)."""
  artistMbid: String
  source: MusicCatalogSource!
  sourceId: String!
  """The album's artist id in `source`. Null when the source's search does not give it (Discogs)."""
  artistSourceId: String
  sourceUrl: String
  alsoIn: [MusicCatalogSource!]!
  # title, artistName, primaryType, secondaryTypes, year, coverUrl, albumId, inLibrary unchanged
}

type MusicSearchResults {
  artists: [MusicArtistSearchResult!]!
  albums: [MusicAlbumSearchResult!]!
  """Enabled sources that failed or timed out for this search (REQ-6, NFR-2)."""
  unavailableSources: [MusicCatalogSource!]!
}

type MusicArtist {
  """Null for an artist registered from another catalog (was String!)."""
  mbid: String
  """The catalog the artist was registered from."""
  source: MusicCatalogSource!
  """Every catalog the artist is linked to, its own source included (REQ-9)."""
  catalogLinks: [MusicCatalogLink!]!
  # every other field unchanged
}

type MusicAlbum {
  """Null for an album registered from another catalog (was String!)."""
  mbid: String
  """Null for an album registered from another catalog (was String!)."""
  editionMbid: String
  source: MusicCatalogSource!
  sourceId: String!
  sourceUrl: String
  """Catalogs that filled fields its own source left empty (REQ-12, REQ-13)."""
  enrichedFrom: [MusicCatalogSource!]!
  # every other field unchanged
}

type MusicTrack {
  """Null for a track of an album registered from another catalog (was String!)."""
  recordingMbid: String
  # every other field unchanged
}

"""Read by worker's music-file job."""
type MusicFileTags {
  recordingMbid: String      # was String!
  releaseMbid: String        # was String!
  releaseGroupMbid: String   # was String!
  albumArtistMbid: String    # was String!
  artistMbids: [String!]!    # unchanged; empty when unknown
  # every other field unchanged
}

type Mutation {
  """Exactly one of `mbid` or (`source` + `sourceId`) (REQ-7)."""
  addMusicArtist(mbid: String, source: MusicCatalogSource, sourceId: String): MusicArtist!
  addMusicAlbum(mbid: String, source: MusicCatalogSource, sourceId: String): MusicAlbum!
}
```

The new Settings (`discogs_token` secret, the two `music_catalog_*_enabled` booleans) go through
the existing `settings`/`updateSettings` surface, exactly as `fanart_client_key` and
`theaudiodb_api_key` do. They add no operation.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `searchMusic` and every enabled source failed or timed out | `ServiceUnavailableException`, `error.music.catalog_unavailable` (text changes) | `No se pudo consultar ningún catálogo de música. Probá de nuevo en un rato.` |
| `searchMusic` and only some sources failed | none — `unavailableSources` lists them | notice: `No se pudo consultar {sources}; se muestran los demás resultados.` (`web` catalog key `music.search.sources_unavailable`) |
| `addMusicArtist`/`addMusicAlbum` with neither `mbid` nor `source`+`sourceId`, with both, or with only one of `source`/`sourceId` | `BadRequestException`, `error.music.invalid_catalog_reference` | `Referencia de catálogo inválida.` |
| `addMusicArtist`/`addMusicAlbum` with a `source` that is disabled, or `DISCOGS` with no token stored | `BadRequestException`, `error.music.catalog_source_disabled` | `Ese catálogo no está habilitado en esta instalación.` |
| `addMusicArtist`/`addMusicAlbum` and the source answers that the id does not exist | `NotFoundException`, `error.music.not_found` (text changes) | `El catálogo no tiene ese artista o álbum.` |
| `addMusicArtist`/`addMusicAlbum` and Discogs or iTunes is unreachable or errors after retries | `ServiceUnavailableException`, `error.music.catalog_source_unavailable` (param `source`) | `No se pudo consultar {source}. Probá de nuevo en un rato.` |
| `addMusicArtist`/`addMusicAlbum` with `source: DISCOGS` and Discogs rejects the token (401) | `ServiceUnavailableException`, `error.music.discogs_unauthorized` | `Discogs rechazó el token configurado en Settings → Música.` |
| `musicAlbumEditions`/`setMusicAlbumEdition` on an album not registered from MusicBrainz | `BadRequestException`, `error.music.edition_unsupported` | `Este álbum no viene de MusicBrainz y no tiene otras ediciones.` |

A failure while linking (REQ-11) or merging (REQ-12) a discography reaches no client: it happens in
the background, is logged, and is retried on the next fetch.

What each consumer does with them:

- `web`: in search, it renders partial results with the `unavailableSources` notice and the full
  error state only for `catalog_unavailable`. The add buttons show the error key's text inline and
  leave the row addable, except `catalog_source_disabled`, which hides the add button for that row.
  The album page hides the edition switch when `source` is not `MUSICBRAINZ`, so
  `edition_unsupported` is only a guard. The artist page lists `catalogLinks`. Every `mbid` read
  in `web` (`types/music.ts`, `actions/music.ts`, the music components) handles `null`. The add
  action sends `source` + `sourceId` for every result, an MBID only for a `MUSICBRAINZ` one.
- `worker`: it treats the four `MusicFileTags` MBID fields as optional and omits the matching tag
  when one is null (REQ-16). No new error.

Cross-service rules not in the SDL:

- `mbid` stays on every type, nullable, and is never removed.
- `addMusicArtist`/`addMusicAlbum` keep their names. `source: MUSICBRAINZ, sourceId: <mbid>` is
  equivalent to `mbid: <mbid>`.
- `sourceId` is opaque. `web` never parses it and only renders `sourceUrl`.
- `unavailableSources` is non-null; `[]` on a clean search is not a failure.
- `MusicFileTags.artistMbids` is `[]` when unknown, never `null` or `[null]`.
- The `source` param of `error.music.catalog_source_unavailable` is the display name (`Discogs`,
  `Apple Music`), interpolated as is.
- `settings`/`updateSettings` return `stored` for a stored `discogs_token` (empty otherwise), and
  `updateSettings` ignores an entry whose value is `stored`.

## 141 — Split CUE disc images

```graphql
input MusicCueTrackInput {
  """The cue's TRACK number."""
  number: Int!

  """The cue's TITLE for this track."""
  title: String

  """REM DISCNUMBER of the sheet, when present."""
  discNumber: Int

  """INDEX 01 in CD frames (1/75 s) from the start of the file."""
  startFrame: Int!

  """The next track's INDEX 01; null for the last track (to the end of the file)."""
  endFrame: Int

  """Length of the cut."""
  durationMs: Int!
}

input MusicScannedFileInput {
  # existing fields unchanged, cueTrackCount included

  """
  The cuttable tracks of a FLAC image; null for every other file, and for an image whose cue
  cannot be cut (REQ-10): `cueTrackCount` > 1 with null here.
  """
  cueTracks: [MusicCueTrackInput!]
}

type MusicSegment {
  startFrame: Int!
  endFrame: Int

  """The cue's TRACK number, for the output's name."""
  trackNumber: Int!
}

type MusicConvertDetails {
  # existing fields unchanged

  """Set when `inputPath` is a disc image and only this range is the track."""
  segment: MusicSegment
}
```

`musicTrackConverted` keeps its signature. For a segment, `relativePath` is a new file beside the
image, `conversion` is `CONVERTED` (lossy target) or `REMUXED` (FLAC output), `durationMs` is the
cut's, and the `source*` facts are the image's.

| Condition | Where | Retryable | Message the user sees |
| :-- | :-- | :-- | :-- |
| Image that is not FLAC | `error.music.cue_image_unsupported` on source and tracks | no | `Este torrent trae el disco en un solo archivo que no es FLAC. Solo se pueden separar imágenes FLAC: elegí otro torrent.` |
| FLAC image with a cue that cannot be cut | `error.music.cue_invalid` on source and tracks (new) | no | `El .cue de este torrent está incompleto o no coincide con el audio: elegí otro torrent.` |
| Cutting or converting one track fails | `127`'s existing conversion errors on that track | as `127` | unchanged |

`worker` sends `cueTracks` from the scan and honours `segment` on conversion. `web` only translates
the two keys.

## Known debt

- **No codegen.** The whole "gap" section above exists because of this. Fixing it means adding
  `@graphql-codegen` against `services/api/src/schema.gql` in both consumers — it touches two
  `package.json` files and both build pipelines, so it is a feature in its own right and a good
  candidate for the first real `/specify`.

Both items formerly logged here — `fetchGraphQL` logging full request bodies (including the
plaintext login password) and the `CONFIG.authTtoken` typo — were fixed by `002-auth-login`
(REQ-2, REQ-7). See `services/web/CLAUDE.md`'s Auth section for the current shape.

## 142: Apple Music as the primary music catalog

`MusicCatalogSource` gains `SPOTIFY`. `MusicEdition.mbid` is nullable and the type gains `source`,
`sourceId` and `storefront`. `MusicAlbum.editionSourceId` is new. `setMusicAlbumEdition` takes
exactly one of `editionMbid` (`MUSICBRAINZ`) or `editionSourceId` (`ITUNES`), else
`error.music.invalid_catalog_reference`. `importSpotifyLink` no longer raises
`error.music.spotify_album_no_match` for an album link. Detail:
`features/142-apple-music-primary-catalog/spec.md`.

## 143 — Stop and resume a music conversion

No SDL change. `downloadStop` and `downloadStart` on a music source now also reach its conversions:
Stop cancels or withdraws every queued or running one and the track reads `PAUSED` (its input is
kept); Play requeues it on `music-convert` without downloading it again. Per album: on a shared
torrent only the pressed album's conversions are touched.

| Condition | GraphQL error | What the consumer does |
| :-- | :-- | :-- |
| `musicConvertStarted`/`musicTrackConverted`/`musicConvertFailed` for a track paused during its conversion | `error.music.download_gone` (existing key) | `worker`: abandon, remove what it wrote, report nothing (`127`) |
| `downloadStop`/`downloadStart` with nothing to stop or resume | none, the `Download` is returned unchanged | `web`: refreshes the row |

Detail: `features/143-music-conversion-stop/spec.md`.

## 144 — Music album genre edit and retag

```graphql
enum MusicAlbumRetagStatus { QUEUED RUNNING COMPLETED }

enum MusicRetagOutcome { RETAGGED MISSING FAILED }

type MusicAlbumRetagFailure {
  trackId: Int!
  discNumber: Int!
  position: Int!
  title: String!
  reasonKey: String!
}

type MusicAlbumRetag {
  id: Int!
  status: MusicAlbumRetagStatus!
  total: Int!            # tracks with a file, adopted ones included
  processed: Int!
  retagged: Int!
  skippedAdopted: Int!
  missing: Int!
  failed: Int!
  failures: [MusicAlbumRetagFailure!]!
  startedAt: DateTime!
  finishedAt: DateTime
}

type MusicAlbum {
  # every existing field unchanged; `genres` now returns the effective genres (REQ-2)
  """True while the album has a hand genre list (REQ-1)."""
  genresEdited: Boolean!
  """The latest retag of the album, null when it was never retagged."""
  lastRetag: MusicAlbumRetag
}

"""Worker only (service token). Claims the item, like libraryTagMigrationItem."""
type MusicRetagItemDetails {
  id: Int!
  outputRoot: String!
  relativePath: String!      # the track's filePath, relative to outputRoot
  coverPath: String          # null = keep the embedded picture (REQ-7)
  coverSize: Int!
  tags: MusicFileTags!       # provenance* fields always null: the worker keeps the file's own
}

type Query {
  musicRetagItem(id: Int!): MusicRetagItemDetails!                # service only
}

type Mutation {
  """Null restores the catalog genres (REQ-4). Returns the album with its effective genres."""
  setMusicAlbumGenres(albumId: Int!, genres: [String!]): MusicAlbum!
  retagMusicAlbum(albumId: Int!): MusicAlbumRetag!
  musicRetagItemStarted(id: Int!): Boolean!                        # service only
  musicRetagItemFinished(id: Int!, outcome: MusicRetagOutcome!, reasonKey: String): Boolean!   # service only
}
```

Cross-service rules not in the SDL:

- `setMusicAlbumGenres` and `retagMusicAlbum` are user principal only, call `assertMusicEnabled`,
  and check that the caller owns the album.
- `retagMusicAlbum` creates one item per filed, non-adopted track and enqueues them; adopted tracks
  are counted into `skippedAdopted` at creation and never reach the worker. An album with no
  retaggable track finishes immediately as `COMPLETED` with `retagged: 0`.
- The worker writes the tags it receives and, for every `PERCEPTOR_*` tag, the value it read from the
  file before writing. It never builds a tag value itself, as in `128`.
- `musicRetagItem` answers `error.music.download_gone` for an item whose album was removed; the
  worker takes it as "abandon silently" (`126`'s posture).
- `musicRetagItemFinished` is idempotent: a second report of the same item is accepted and changes
  nothing. `reasonKey` is required for `FAILED`, ignored otherwise.
- The worker treats a missing or out-of-range `coverSize` as 500 and logs (`138`).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Either user mutation while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Either user mutation on an album the caller does not own, or that does not exist | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `setMusicAlbumGenres` with 0 or more than 10 names, or a name empty after trim or longer than 191 characters | `BadRequestException`, new `error.music.genres_invalid` | `La lista de géneros tiene que tener entre 1 y 10 nombres, de hasta 191 caracteres.` |
| `retagMusicAlbum` while a retag of the album is queued or running | `ConflictException`, new `error.music.retag_running` | `Ya se están actualizando las etiquetas de este álbum.` |
| `retagMusicAlbum` while a track of the album is downloading, converting or being filed | `ConflictException`, new `error.music.retag_busy` | `Hay pistas de este álbum en proceso. Esperá a que terminen para actualizar las etiquetas.` |
| An acquisition entry point or edition switch of an album with a retag queued or running | `ConflictException`, `error.music.retag_running` | `Ya se están actualizando las etiquetas de este álbum.` |
| Item outcome: pre-check failed (not a regular file, not writable, does not probe as audio) | `reasonKey` `error.music.retag_unwritable` | `No se pudo escribir el archivo.` |
| Item outcome: audio packets changed after writing | `reasonKey` `error.music.retag_audio_changed` | `El audio del archivo cambió al escribir las etiquetas; revisalo a mano.` |
| Item outcome: tag write failed (mutagen error, timeout) | `reasonKey` `error.music.retag_failed` | `No se pudieron escribir las etiquetas.` |
| Item outcome: worker crashed twice on the item | `reasonKey` `error.music.retag_interrupted` | `La actualización de etiquetas se interrumpió.` |

What each consumer does with them:

- `web`: `genres_invalid` is shown inline in the genre editor and nothing is saved;
  `retag_running`/`retag_busy` are shown as a notice beside the button, which stays disabled while
  `lastRetag.status` is `QUEUED`/`RUNNING`; failure `reasonKey`s are translated in the outcome list.
  `not_available` and `type_disabled` follow the album page's existing handling.
- `worker`: `download_gone` abandons the item and reports nothing; any other refusal of a report is
  logged and the item stops, as in `128`'s `music-file` job.

Also: `genres: null` resets to the catalog (an empty list is `genres_invalid`); `provenance*` null means
"keep the file's"; there is no cancel message; `retag_running` is the one key for acquisition entry
points; `total` counts adopted tracks. Job: `music-retag`, `{ retagItemId }`, on `music-convert`.
Detail: `features/144-music-album-retag/spec.md`.

### 0.2.0 — hand album title

```graphql
type MusicAlbumRetag {
  # every 0.1.x field unchanged
  """Set when this retag is a title change (REQ-21); null for a plain retag."""
  rename: MusicAlbumRename
}

enum MusicAlbumRenameOutcome { RENAMED UNCHANGED FAILED }

type MusicAlbumRename {
  fromTitle: String!
  toTitle: String!
  """Null while the rename has not run."""
  outcome: MusicAlbumRenameOutcome
  reasonKey: String
}

type MusicAlbum {
  # `title` now returns the effective title (REQ-17)
  """The catalog's title, whatever the hand title says."""
  catalogTitle: String!
  """True while the album has a hand title (REQ-16)."""
  titleEdited: Boolean!
}

"""Worker only (service token)."""
type MusicAlbumRenameDetails {
  retagId: Int!
  outputRoot: String!
  fromRelative: String!     # the current libraryFolder
  toRelative: String!       # same parent, recomputed last segment
}

type Query {
  musicAlbumRename(retagId: Int!): MusicAlbumRenameDetails!       # service only
}

type Mutation {
  """Null restores the catalog title (REQ-20). Returns the album; when it has a library folder
  the title changes only once the rename succeeds, so read `lastRetag`."""
  setMusicAlbumTitle(albumId: Int!, title: String): MusicAlbum!
  musicAlbumRenamed(retagId: Int!, outcome: MusicAlbumRenameOutcome!, reasonKey: String): Boolean!   # service only
}
```

- `title: null` resets to the catalog title. The title changes only inside `musicAlbumRenamed`'s
  transaction (`libraryFolder`, every track `filePath` under it and the hand title together); an
  album with no library folder stores or drops it at once and creates no retag.
- A retag with `rename` set has no items until `musicAlbumRenamed` reports `RENAMED` or `UNCHANGED`;
  `api` settles `UNCHANGED` itself (same last segment) with no worker job. `FAILED` finishes the
  retag with no item and changes nothing; `reasonKey` is required for it.
- Job: `music-album-rename`, `{ retagId: number }`, on `music-convert`. `musicAlbumRenamed` is
  idempotent. `musicAlbumRename` answers `error.music.download_gone` for a removed album; the worker
  abandons silently.
- `api` checks the target does not exist before creating the retag (a `stat`; the root is read-only
  there); the worker checks again (NFR-8).

| Condition | Error | Message the user sees |
| :-- | :-- | :-- |
| `setMusicAlbumTitle` with a title empty after trim or longer than 512 characters | `BadRequestException`, `error.music.title_invalid` | `El título tiene que tener entre 1 y 512 caracteres.` |
| `setMusicAlbumTitle` whose recomputed folder already exists | `ConflictException`, `error.music.rename_target_exists` | `Ya existe una carpeta con ese nombre en la biblioteca.` |
| `setMusicAlbumTitle` while a retag is queued or running, or a track is in flight | `retag_running` / `retag_busy` (existing) | as above |
| Rename outcome: target appeared, source missing or a symbolic link, outside the music folder | `reasonKey` `error.music.rename_refused` | `No se pudo renombrar la carpeta del álbum; no se cambió nada.` |
| Rename outcome: the `rename` itself failed (`EXDEV`, `EACCES`, …) | `reasonKey` `error.music.rename_failed` | `No se pudo renombrar la carpeta del álbum.` |

Detail: `features/144-music-album-retag/spec.md` § 0.2.0 delta.

## 145 — Music discography refresh

```graphql
enum CalendarEntryKind {
  MOVIE
  SHORT
  EPISODES
  ALBUM
}

type CalendarEntry {
  # existing fields unchanged; mediaId is MusicAlbum.id when kind is ALBUM
  """Null unless kind is ALBUM. The album's artist name."""
  artistName: String
  """Null unless kind is ALBUM. MusicArtist.id, for the artist page link."""
  artistId: Int
  """Null unless kind is ALBUM. True when the caller owns the album."""
  inLibrary: Boolean
}

type Mutation {
  """Starts a discography re-read of a followed artist and returns at once (spec 145, REQ-9)."""
  refreshMusicArtist(id: Int!): MusicArtist!
}
```

| Condition | Error |
| :-- | :-- |
| A sync of that artist already holds the claim | `ConflictException`, `error.music.discography_refresh_in_progress` (new) |
| The caller does not follow the artist, or it does not exist | `NotFoundException`, `error.music.not_available` |
| `music_enabled` is off | `ForbiddenException`, `error.media.type_disabled`, `{ type: 'music' }` |
| Manual run of `refresh_artists` while music is off | `error.schedule.task_unavailable` |

Rules both sides rely on:

- `mediaId` is `MusicAlbum.id` for an `ALBUM` entry. There is no `albumId` field.
- `artistName`, `artistId` and `inLibrary` are null, never `false`/`0`, for every other kind.
- `refreshMusicArtist` returns before the re-read finishes, with `discographyPending: true`.
- An `ALBUM` entry links to the album page when `inLibrary`, otherwise to the artist page.
- `refresh_artists` appears in `scheduledTasks` with no new field.

## 146 — Music library clean

```graphql
enum MusicAlbumCleanStatus { QUEUED RUNNING COMPLETED }

enum MusicCleanOutcome { DELETED MISSING REFUSED FAILED }

type MusicAlbumCleanFailure {
  trackId: Int!
  discNumber: Int!
  position: Int!
  title: String!
  reasonKey: String!
}

type MusicAlbumClean {
  id: Int!
  status: MusicAlbumCleanStatus!
  total: Int!              # chosen tracks with a file, adopted ones included
  processed: Int!
  deleted: Int!
  skippedAdopted: Int!
  missing: Int!            # REQ-6: already gone, counts as cleaned
  failed: Int!             # REFUSED + FAILED
  failures: [MusicAlbumCleanFailure!]!
  """True when the album is to be removed once the clean succeeds (REQ-11)."""
  removeAfter: Boolean!
  """True once that removal ran. False while pending, or when it was abandoned."""
  removed: Boolean!
  startedAt: DateTime!
  finishedAt: DateTime
}

type MusicAlbum {
  # every existing field unchanged
  """The latest clean of the album, null when it was never cleaned."""
  lastClean: MusicAlbumClean
  """Tracks holding a file Perceptor filed, the ones a whole-album clean would delete."""
  cleanableTrackCount: Int!
}

type MusicTrack {
  # every existing field unchanged
  """True when the track holds a file Perceptor filed (not adopted): a clean would delete it."""
  cleanable: Boolean!
}

"""Worker only (service token). Claims the item, like musicRetagItem."""
type MusicCleanItemDetails {
  id: Int!
  outputRoot: String!
  relativePath: String!    # the track's filePath, relative to outputRoot
  albumFolder: String!     # the album's library folder, relative to outputRoot (REQ-3)
}

type Query {
  musicCleanItem(id: Int!): MusicCleanItemDetails!                 # service only
}

type Mutation {
  """Null trackIds cleans the whole album (REQ-1), else those tracks (REQ-2)."""
  cleanMusicAlbum(albumId: Int!, trackIds: [Int!], removeAfter: Boolean = false): MusicAlbumClean!
  musicCleanItemStarted(id: Int!): Boolean!                        # service only
  musicCleanItemFinished(id: Int!, outcome: MusicCleanOutcome!, reasonKey: String): Boolean!   # service only
}
```

`removeMusicAlbum` is unchanged. The Remove dialog's checkbox (REQ-11) calls
`cleanMusicAlbum(albumId, null, removeAfter: true)` instead; `api` runs `removeMusicAlbum`'s logic
for the requesting user when the clean completes with `failed: 0`.

Cross-service rules not in the SDL:

- `cleanMusicAlbum` is user principal only, calls `assertMusicEnabled` and checks that the caller
  owns the album.
- It creates one item per chosen track that is filed and not adopted, and enqueues one
  `music-clean` job per item, `{ cleanItemId }`, on `music-convert`. Adopted tracks are counted into
  `skippedAdopted` at creation and never reach the `worker`.
- `musicCleanItem` answers `error.music.download_gone` for an item whose album was removed; the
  `worker` abandons it silently (`126`'s posture).
- The `worker` checks REQ-3 against `outputRoot`/`albumFolder`/`relativePath` before deleting and
  reports `REFUSED` with `error.music.clean_refused` on any mismatch. A file already absent is
  reported `MISSING`.
- `musicCleanItemFinished` is idempotent, as in `144`. On `DELETED` or `MISSING`, `api` clears the
  track (REQ-5) and recomputes its status in the same call. `reasonKey` is required for `REFUSED`
  and `FAILED` and ignored otherwise.
- After the last item, `api` notifies the media server once when `deleted > 0` (REQ-10), then runs
  the removal when `removeAfter` and `failed: 0` (REQ-11).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Album not owned by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| A track id is not of this album | `BadRequestException`, new `error.music.clean_track_invalid` | `Uno de los temas no pertenece a este álbum.` |
| Nothing deletable among the chosen tracks | `BadRequestException`, new `error.music.clean_nothing` | `No hay archivos de Perceptor para borrar en esta selección.` |
| A clean of the album is queued or running | `ConflictException`, new `error.music.clean_running` | `Ya se están borrando archivos de este álbum.` |
| A track of the album is downloading, converting or being filed | `ConflictException`, new `error.music.clean_busy` | `Hay pistas de este álbum en proceso. Esperá a que terminen para borrar archivos.` |
| A retag of the album is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` |
| An acquisition entry point, edition switch or retag of an album with a clean queued or running | `ConflictException`, `error.music.clean_running` | `Ya se están borrando archivos de este álbum.` |
| Item outcome: path outside the album folder, not a regular file, a symbolic link | `reasonKey` `error.music.clean_refused` | `El archivo no está donde Perceptor lo dejó; no se borró.` |
| Item outcome: the delete itself failed (permissions, I/O) | `reasonKey` `error.music.clean_failed` | `No se pudo borrar el archivo.` |
| Item outcome: `worker` crashed twice on the item | `reasonKey` `error.music.clean_interrupted` | `El borrado se interrumpió.` |

What each consumer does with them:

- `web`: thrown keys are shown inline in the confirmation, which stays open; the "Limpiar" button
  stays disabled while `lastClean.status` is `QUEUED`/`RUNNING`; failure `reasonKey`s are translated
  in the outcome list; a `removeAfter` clean whose removal was abandoned says so beside the outcome.
- `worker`: `download_gone` abandons the item and reports nothing; any other refusal of a report is
  logged and the item stops, as in `144`.

Also: `removeMusicAlbum` keeps its signature; `failed` counts `REFUSED` + `FAILED`; `MISSING` is
success and does not block `removeAfter`; `total` counts adopted tracks; the `worker` never sends
`clean_interrupted`; there is no cancel message; `clean_running` is the one key for acquisition entry
points, the edition switch and the retag during a clean. Job: `music-clean`,
`{ cleanItemId: number }`, on `music-convert`. Since `0.1.2`, an absent album folder is `REFUSED`,
never `MISSING`. Detail: `features/146-music-library-clean/spec.md`.

## 147 — Music album replace

The album page offers the same three acquisition buttons as an episode (torrent search, files, magnet). Whatever the user uses, the album is replaced as a whole. `force` means "the user accepted the replacement warning" (`087`). Frozen delta (0.2.0); detail in `features/147-music-album-replace/spec.md`.

```graphql
type MusicAlbum {
  # every existing field unchanged
  """Tracks holding a library file, filed or adopted: what a replace would delete (REQ-7)."""
  libraryFileCount: Int!
  """True while the album has an acquisition in flight that a replace would cancel (REQ-7)."""
  acquisitionInFlight: Boolean!
}

type MusicAlbumUploadSession {
  mediaSourceId: Int!
  albumId: Int!
}

type Mutation {
  """
  Unchanged signatures. Since 147, an accepted call (force: true, or nothing to replace) replaces the
  whole album (REQ-6). Without force on an album with files or work in flight it is refused with
  error.music.album_replace_required.
  """
  addTorrentToMusicAlbum(albumId: Int!, infoHash: String, urls: [String!]!, releaseTitle: String, force: Boolean = false): Download!
  addMagnetToMusicAlbum(albumId: Int!, magnet: String!, force: Boolean = false): Download!

  """Opens an upload session for the album (REQ-4). Same force rule as above."""
  startMusicAlbumUpload(albumId: Int!, force: Boolean = false): MusicAlbumUploadSession!
  """
  Closes it, replaces the album (REQ-6, REQ-12) and starts the scan (REQ-5). Refused when no file
  was uploaded, and under REQ-10's conditions, with the session left open.
  """
  finishMusicAlbumUpload(mediaSourceId: Int!): MusicAlbum!
}
```

```graphql
type Mutation {
  """Mints a tus ticket for an open album upload session the caller owns (REQ-4)."""
  createMusicAlbumUploadTicket(mediaSourceId: Int!): UploadTicket!
}

type MusicTrack {
  # every existing field unchanged
  """Where the file came from: YOUTUBE, TORRENT or, since 147, UPLOAD. Null as before."""
  source: String
}
```

The tus upload uses the existing session metadata key, `mediaSourceId`, exactly as a season upload
session does (`068`); no new metadata key. `createUploadTicket` and `createSeasonUploadTicket` are
unchanged.

`MusicAlbum.lastClean` (`146`) is how the album page shows the replace's clean (REQ-9): a
replace creates an ordinary `MusicAlbumClean` with `removeAfter: false`. `146`'s
`MusicCleanItemDetails` is unchanged: `api` decides whether an adopted file may be deleted before it
answers the `worker`, so the `worker` needs no new field.

`addTorrentToMusicAlbums`/`addMagnetToMusicAlbums` (`132`, artist page) are unchanged and do not
replace.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Album not owned by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| Album holds files or work in flight and `force` is not set | `ConflictException`, new `error.music.album_replace_required` `{ files, inFlight }` | `Este álbum ya tiene {files} archivos en la biblioteca. Si seguís, se borran y se cancela lo que esté en curso.` |
| A clean of the album is queued or running (also on `finishMusicAlbumUpload`) | `ConflictException`, `error.music.clean_running` (existing, `146`) | `Ya se están borrando archivos de este álbum.` |
| A retag of the album is queued or running (also on `finishMusicAlbumUpload`) | `ConflictException`, `error.music.retag_running` (existing, `144`) | `Ya se están actualizando las etiquetas de este álbum.` |
| Upload: a file whose extension is not audio or `.cue` | tus `415` before the upload starts, new `error.music.upload_not_audio` | `Solo se aceptan archivos de audio y .cue.` |
| Upload: the session is missing or not the caller's | `error.upload.session_not_found` (existing, `068`) | as today |
| Upload: the ticket was minted for another session | tus `403`, `error.upload.ticket_wrong_source` (existing, `068`) | as today |
| Upload: the session is already closed | `error.upload.session_closed` / `session_not_open` (existing, `068`) | as today |
| Upload: more than one target key in the metadata | `error.upload.target_ambiguous` (existing) | as today |
| `finishMusicAlbumUpload` with no file uploaded | `BadRequestException`, `error.upload.session_empty` (existing, `068`) | as today |
| Torrent/magnet: every existing refusal of `131`/`132` | unchanged (`error.magnet.*`, `torrent_client_unauthorized`, `torrent_client_rejected`, hash held by a video title) | as today |

`error.music.album_source_busy` is no longer answered by `addTorrentToMusicAlbum`/
`addMagnetToMusicAlbum`. `album_replace_required` takes its place there, and the artist-page
mutations keep `albums_source_busy`.

What each consumer does with them:

- `web`: `album_replace_required` shows the replacement warning (REQ-7) in the open modal, and
  accepting it repeats the call with `force: true`. The two counts come from `libraryFileCount` and
  `acquisitionInFlight` so the warning can be shown before the first call. Every other key is shown
  inline in the modal, which stays open. The files modal refuses a wrong extension before calling
  tus and shows the same message.
- `worker`: nothing changes. A clean item reaches it only when `api` allowed it, and an uploaded set
  reaches it as an ordinary `music-torrent-scan` job (`api` lists the files).

Also: `acquisitionInFlight` ignores the album's own open upload session; `MusicCleanItemDetails` is unchanged (the `worker` is not part of this feature).

## 148 — Apple and MusicBrainz album union

Source: `features/148-apple-album-musicbrainz-editions/spec.md`.

```graphql
type Query {
  """For an ITUNES or SPOTIFY album with a release group, also every MusicBrainz release of it (148 REQ-1)."""
  musicAlbumEditions(albumId: Int!): [MusicEdition!]!
}

type Mutation {
  """Exactly one of editionMbid or editionSourceId. editionMbid is accepted for a MUSICBRAINZ album
  and, since 148, for an ITUNES or SPOTIFY album with a release group (REQ-3)."""
  setMusicAlbumEdition(albumId: Int!, editionMbid: String, editionSourceId: String): MusicAlbum!

  """Runs MusicBrainz enrichment again for an ITUNES or SPOTIFY album (148 REQ-8). Any owner."""
  reenrichMusicAlbum(albumId: Int!): MusicAlbum!
}
```

```graphql
type MusicAlbum {
  """Readable name of the MusicBrainz edition in `editionMbid`, e.g. `Limited Edition - CD - Europe`.
  Null with no edition or when MusicBrainz cannot be read (148 REQ-11). Cached in Redis for 30 days."""
  editionLabel: String
}
```

Only `reenrichMusicAlbum` and, since 0.2.0, `MusicAlbum.editionLabel` are new SDL. `MusicEdition.source` can now be `SPOTIFY` (the single own
edition of a `SPOTIFY` album) and `MUSICBRAINZ` inside an `ITUNES` or `SPOTIFY` album's list.
`MusicAlbum.editionMbid` keeps meaning "the MusicBrainz release this album's data comes from": it is
set both when enrichment matched an own edition and when the user selected a release.
`MusicEdition.selected` is the only field that says which edition is selected (REQ-2).

| Condition | GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `musicAlbumEditions`/`setMusicAlbumEdition` on a `DISCOGS` album, or a `SPOTIFY` album with no release group | `BadRequestException`, `error.music.edition_unsupported` (unchanged) | its existing message |
| `setMusicAlbumEdition` with `editionMbid` on an `ITUNES` album with no release group, with a release outside the album's release group or unknown to MusicBrainz, or with `editionSourceId` on a `SPOTIFY` album other than its Spotify id | `BadRequestException`, `error.music.edition_not_in_album` (existing key, new cases) | its existing message |
| `setMusicAlbumEdition` with both or neither argument | `BadRequestException`, `error.music.invalid_catalog_reference` (unchanged) | its existing message |
| A switch, or a search again, with MusicBrainz unreachable | `ServiceUnavailableException`, `error.music.catalog_unavailable` (existing key, new cases) | its existing message |
| Switching a `SPOTIFY` album back when its embed page cannot be read | `ServiceUnavailableException`, `error.music.playlist_unavailable` (existing key, new case) | its existing message |
| `reenrichMusicAlbum` on an album the caller does not own | `NotFoundException`, `error.music.not_available` (existing key) | `Recurso no disponible para este usuario` |
| `reenrichMusicAlbum` on a `MUSICBRAINZ` or `DISCOGS` album | `BadRequestException`, `error.music.enrichment_unsupported` (new) | `Este álbum no se completa desde MusicBrainz.` |
| `reenrichMusicAlbum` while a MusicBrainz release is the selected edition | `BadRequestException`, `error.music.enrichment_not_applicable` (new) | `La edición elegida ya viene de MusicBrainz.` |
| `reenrichMusicAlbum` while another search or an edition switch of the album runs | `ConflictException`, `error.music.enrichment_in_progress` (new) | `Ya se está buscando este álbum en MusicBrainz.` |
| `setMusicAlbumEdition` while a search of the same album runs | `ConflictException`, `error.music.enrichment_in_progress` (new) | same message |
| `reenrichMusicAlbum` on an `ITUNES` album while Apple Music is unreachable | `ServiceUnavailableException`, `error.music.catalog_source_unavailable` `{ source: ITUNES }` (existing key, new case) | its existing message |
| A track in flight, or a retag or clean running, during a switch | `error.music.edition_locked` and `144`'s and `146`'s keys (unchanged) | their existing messages |

What `web` does with them: the edition modal shows every switch error inline and stays open; the
search-again button shows its errors inline beside the button; the three new keys get `en` and `es`
copy in `services/web/messages/`.

Frozen (plan § Contract Freeze): no `editionSource` argument and no `editionSource` field on the
GraphQL types; a `SPOTIFY` album without a release group stays `edition_unsupported`; "no match" on a
search again is not an error, the album comes back without a release group.

## 149 — YouTube pacing, automatic block retry and age-only cookies

No SDL change. What changed is the meaning of two service-only operations and of one stored key.

| Condition | Sent by `music` | Stored by `api` |
| :-- | :-- | :-- |
| Anonymous request blocked | `musicServiceBlocked(id, 'error.music.youtube_blocked')` | While waits remain (60, 120, 240 s): held rows `QUEUED`, no key. Then `PAUSED` with the key |
| Age retry (with cookies) blocked | `musicServiceBlocked(id, 'error.music.youtube_blocked_with_cookies')` | As above with that key. `api` no longer rewrites `youtube_blocked` |
| Anonymous attempt age-restricted, no cookies | `musicTrackDownloadFailed(id, 'error.music.age_restricted', true)` | The key as sent |
| Age retry still age-restricted | the same call | `error.music.age_restricted_with_cookies`, because cookies are configured |

`musicServiceBlocked`'s answers are unchanged, and `music` never learns of the wait: it ends the job.
`musicTrackDownloadDetails.youtubeCookies` is still delivered on every job; `music` sends them to
YouTube only on the age retry.

## 150 — Music album de-duplication

No SDL change. What changed is which row `addMusicAlbum` can answer with, and one case in which it no
longer errors.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `addMusicAlbum` with a reference already registered, whatever its catalog | none: links the caller and returns the row | — |
| `addMusicAlbum` with an unregistered reference whose catalog is not enabled (unchanged) | `BadRequestException`, `error.music.catalog_source_disabled` | `Ese catálogo no está habilitado en esta instalación.` (existing key) |
| `addMusicAlbum` with an unregistered reference that matches a registered row | none: links the caller and returns the existing row | — |

The returned row's `source`/`sourceId` may differ from the reference sent: one album is one row
whatever catalog offered it. `web` keeps navigating by the returned `id`, never by the reference.

## 151 — Music edition switch replaces the album

```graphql
type Mutation {
  """
  Since 151, switching to a different edition replaces the album (REQ-1). With files or work in
  flight and force not set it is refused with error.music.album_replace_required. With force, it
  returns the album still on its current edition while the clean runs; lastClean.switchAfter is true.
  """
  setMusicAlbumEdition(albumId: Int!, editionMbid: String, editionSourceId: String, force: Boolean = false): MusicAlbum!
}

type MusicAlbumClean {
  # every existing field unchanged
  """True when the album switches edition once the clean succeeds (151 REQ-3)."""
  switchAfter: Boolean!
  """True once that switch ran. False while pending, or when it was abandoned (REQ-3, NFR-3)."""
  switched: Boolean!
}
```

`MusicAlbum.libraryFileCount` and `MusicAlbum.acquisitionInFlight` (`147`) give the edition dialog
the counts for its warning before the first call.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Album holds files or work in flight and `force` is not set | `ConflictException`, `error.music.album_replace_required` `{ files, inFlight }` (existing, `147`) | `Este álbum ya tiene {files} archivos en la biblioteca. Si seguís, se borran y se cancela lo que esté en curso.` |
| A clean of the album is queued or running, a previous switch's included | `ConflictException`, `error.music.clean_running` (existing, `146`) | `Ya se están borrando archivos de este álbum.` |
| A retag of the album is queued or running | `ConflictException`, `error.music.retag_running` (existing, `144`) | `Ya se están actualizando las etiquetas de este álbum.` |
| Enrichment of the album is running | `ConflictException`, `error.music.enrichment_in_progress` (existing, `148`) | as today |
| Target edition not in the album, or the album has no release group | `BadRequestException`, `error.music.edition_not_in_album` / `edition_unsupported` / `invalid_catalog_reference` (existing) | as today |
| Catalog unreachable while reading the target edition | existing catalog errors of `setMusicAlbumEdition` | as today |
| Album not owned by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| Music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |

A pending switch that ends without switching is not a GraphQL error; it is an outcome on
`lastClean`, where `switchAfter` is true, `switched` is false and `failures` names what was not
deleted. When the cause is NFR-3's concurrent download, `failures` is empty and `web` shows
`error.music.edition_locked`'s message: `El álbum empezó a descargarse mientras cambiabas la edición.
Probá de nuevo.`

What each consumer does with them:

- `web`: `EditionModal` shows `147`'s replacement warning when `libraryFileCount > 0` or
  `acquisitionInFlight`, or when the call answers `album_replace_required`, and accepting it repeats
  the call with `force: true`. Every other key is shown inline in the modal, which stays open. After
  an accepted call the album page shows `lastClean`'s progress with "La edición cambia cuando termine
  la limpieza", and on finish either the new edition or the failure and the kept edition.
- `worker`: nothing changes. A switch's clean items reach it as ordinary `music-clean` items, and
  `api` decides whether an adopted one may be deleted.

Frozen (plan § Contract Freeze):

- `force: true` is sent only after the user accepted the warning, and is irrelevant when the album
  holds no file and nothing is in flight.
- When a clean starts, the mutation returns the album still on its old edition.
- There is no "abandoned" state or reason field: `switched` stays false, and `web` tells pending from
  abandoned by polling for a bounded time after `COMPLETED`.
- The stored target edition is never exposed over GraphQL.

## 153 — Music cover quality and library cover rework

Spec: `docs/spec/features/153-music-cover-quality-rework/spec.md`. Consumers: `worker`, `web`.

`music_cover_quality` travels through the existing generic `settings` / `updateSettings`
operations (`int`, 1–100, default `75`), like `138`'s two settings, with no SDL there. Everything
else:

```graphql
enum MusicRetagOutcome { RETAGGED MISSING FAILED NO_COVER }   # NO_COVER is new

enum MusicCoverReworkStatus { QUEUED RUNNING COMPLETED }

type MusicCoverRework {
  id: Int!
  status: MusicCoverReworkStatus!
  albumsTotal: Int!
  albumsProcessed: Int!
  albumsSkippedBusy: Int!
  reworked: Int!
  skippedAdopted: Int!
  missing: Int!
  noCover: Int!
  failed: Int!
  startedAt: DateTime!
  finishedAt: DateTime
}

type MusicAlbumRetag {
  # …existing fields unchanged…
  """True for a cover-only retag created by the library cover rework (REQ-8)."""
  coverOnly: Boolean!
  """Files left untouched because no picture source existed (REQ-7)."""
  noCover: Int!
}

type MusicFileDetails {
  # …existing fields unchanged…
  """JPEG quality, 1–100, of the cover to embed (music_cover_quality at resolution time)."""
  coverQuality: Int!
}

type MusicRetagItemDetails {
  # …existing fields unchanged…
  coverQuality: Int!
  """True: write only the cover; `tags` is ignored and every existing tag is kept (REQ-6).
  For a cover-only item `coverPath` is always null; the worker asks for one with
  `stageMusicRetagCover` only when it needs it (REQ-7)."""
  coverOnly: Boolean!
  """
  Cover-only items: path, relative to outputRoot, of a file of the album this same run already
  rewrote. Its embedded picture is written as it is (REQ-14). Null for the first file of the run
  and for any item that is not cover-only.
  """
  coverCopyFrom: String
  """
  Cover-only items: paths, relative to outputRoot, of every file of the album Perceptor filed, this
  one included, by disc and position. The worker takes the largest embedded picture among them when
  it has nothing to copy (REQ-14). Empty for an item that is not cover-only.
  """
  coverCandidates: [String!]!
}

type Query {
  """Administrator only. The latest rework, null when none ever ran."""
  musicCoverRework: MusicCoverRework
}

type Mutation {
  """Administrator only."""
  startMusicCoverRework: MusicCoverRework!

  """Worker only (service token). Stages the album's catalog cover for a claimed cover-only
  item and returns its path, or null when the album has no catalog cover or it cannot be
  fetched."""
  stageMusicRetagCover(id: Int!): String
}
```

Cross-service rules not in the SDL:

- `startMusicCoverRework` and `musicCoverRework` are behind `AdminGuard` and call
  `assertMusicEnabled` (the query does not: an administrator can read the last outcome with music
  off).
- `startMusicCoverRework` with no reworkable album finishes immediately as `COMPLETED` with every
  count 0.
- The source picture of a cover-only item is chosen by the worker, the only side that can read an
  embedded picture, in this order (`153` 0.2.0, REQ-14; one picture per album, the largest it holds):
  1. `coverCopyFrom` is set: that file's picture, as it is, with no re-encode.
  2. else the largest picture among `coverCandidates` (longest shorter side, the first on a tie),
     when its shorter side is at least `coverSize`;
  3. else the path `stageMusicRetagCover` returns;
  4. else that largest candidate, at any size;
  5. else `NO_COVER`.

  It calls `stageMusicRetagCover` only at step 3. Decided 2026-12-10: on demand, never up front, so
  an already-large library makes no external request (NFR-4).
- A candidate that is missing or unreadable is skipped and logged. A `coverCopyFrom` that cannot be
  read, or holds no picture, is logged and the worker goes on with step 2. A missing or unrecognised
  `coverCandidates` means the item's own file alone, logged.
- The worker's query names both fields, so `api` must be deployed before, or with, the `worker`: an
  older `api` fails every retag.
- `stageMusicRetagCover` reuses a cover already staged for the album (`138`'s tiers) when it is
  large enough, so the album's other items cost no further fetch; a fetch that fails returns
  null, never an error, and the worker goes on with REQ-7's next source. It is behind the
  service-token guard, like `musicRetagItem`.
- With `coverOnly: true` the worker writes no tag but the front cover and keeps every other tag
  byte for byte; `NO_COVER` writes nothing and requires no `reasonKey`.
- `stageMusicRetagCover` on an item that no longer exists answers `error.music.download_gone`,
  which the worker takes as "abandon", as it does for the other retag reports.
- `musicRetagItemFinished` accepts `NO_COVER` with the same idempotency as the other outcomes.
- The worker treats a missing or out-of-range `coverQuality` as 75 and logs (NFR-6).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `music_cover_quality` is not an integer | `BadRequestException`, `error.setting.expected_int` `{ key }` (existing) | `El valor de {key} tiene que ser un número entero` |
| `music_cover_quality` outside 1–100 | `BadRequestException`, `error.setting.out_of_range` `{ key, min, max }` (existing) | `El valor de {key} tiene que estar entre {min} y {max}` |
| `startMusicCoverRework` or `musicCoverRework` by a non-administrator | `ForbiddenException` (existing `AdminGuard` refusal) | existing copy |
| `startMusicCoverRework` while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| `startMusicCoverRework` while a rework is queued or running | `ConflictException`, new `error.music.cover_rework_running` | `Ya se están rehaciendo las portadas de la biblioteca.` |
| An acquisition, edition switch or `retagMusicAlbum` on an album whose cover-only retag is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` |
| Item outcome `NO_COVER` | no `reasonKey`; counted in `noCover` | `Sin portada disponible; el archivo no se tocó.` (outcome label) |
| `stageMusicRetagCover` on a deleted item | `error.music.download_gone` (existing) | none: the worker abandons the item silently |

## 154 — Music compilations, track artists and "Aparece en"

```graphql
type MusicAlbum {
  # every existing field unchanged
  """True when the album files as a compilation (REQ-1)."""
  compilation: Boolean!
}

type MusicTrackArtist {
  """The name as credited on this track (REQ-10)."""
  name: String!
  """The linked artist, null when REQ-11 could not resolve one (ambiguous name)."""
  artist: MusicArtist
}

type MusicTrack {
  # every existing field unchanged
  """Separated artists of the track, credit order (REQ-10). Empty for a track of a
  non-compilation or with no credit."""
  artists: [MusicTrackArtist!]!
}

type MusicArtistAppearance {
  album: MusicAlbum!
  """The album's tracks linked to this artist (REQ-14)."""
  tracks: [MusicTrack!]!
}

type MusicArtist {
  # every existing field unchanged
  """Compilations the caller owns with a track linked to this artist (REQ-14)."""
  appearsOn: [MusicArtistAppearance!]!
}

type MusicFileTags {
  # every existing field unchanged
  """One entry per separated artist, credit order (REQ-15). Empty writes no ARTISTS."""
  artists: [String!]!
}

type Mutation {
  """Marks or unmarks an owned album as a compilation (REQ-4). Starts a retag when the album
  holds a filed file (REQ-7). Returns the album."""
  setMusicAlbumCompilation(albumId: ID!, compilation: Boolean!): MusicAlbum!
}
```

`settings`/`updateSettings` gain the key `music_compilations_album_artist` (string, REQ-5); `web`
sends it on every save of the Música tab together with `music_library_layout` and
`music_compilations_folder`. `MusicFileTags` (`worker`'s `musicFileDetails`/`musicRetagDetails`)
gains `artists`, which `worker` must select in both queries; `albumArtist` and `compilation` now
carry REQ-3's values. The `musicArtists` library query and `musicArtist(id)` keep their signatures;
what changes is which artists they answer for (REQ-13), so an artist reachable only through a
compilation no longer answers `error.music.not_available`.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `setMusicAlbumCompilation` while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| `setMusicAlbumCompilation` on an album the caller does not own, or that does not exist | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `setMusicAlbumCompilation` while a retag of the album is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` |
| `setMusicAlbumCompilation` while a track of the album is downloading, converting or being filed | `ConflictException`, `error.music.retag_busy` (existing) | `Hay pistas de este álbum en proceso. Esperá a que terminen para actualizar las etiquetas.` |
| `setMusicAlbumCompilation` while a clean of the album's files is running | `ConflictException`, `error.music.clean_running` (existing; added during implementation, the same condition `144`'s retag already refuses) | the existing `error.music.clean_running` copy |
| `updateSettings` with `music_compilations_album_artist` empty after trim or over 255 characters | `BadRequestException`, new `error.setting.expected_album_artist` | `El valor de {key} tiene que ser un texto de entre 1 y 255 caracteres` |

`web` shows each error inline beside the switch (album page) or the field (Settings), leaving the
switch at its previous value; a `setMusicAlbumCompilation` that returns normally re-renders the
album with its new flag and, when a retag started, `144`'s retag progress.

**Setting.** `music_compilations_album_artist` (seeded `Various Artists`), 1 to 255 characters after
trimming, written through `updateSettings` like the other Música keys.

**Consumers.** `worker` selects `tags { artists }` in both `musicFileDetails` and
`musicRetagDetails`, writes the names as given and never splits a credit. `MusicTrack.artists` is
empty on an album that is not a compilation, while `MusicFileTags.artists` is filled for every track
that has separated artists.
`musicTrackDownloadDetails.artistName` (`music`) is, for a compilation, the track's own first artist
rather than the album artist; its type is unchanged. `MusicTrackDownloadDetails.compilation:
Boolean!` (spec 154, Amendments 0.1.2) is the album's stored flag: `music` uses it only to look the
album up under YouTube's *Various Artists*.

**Amendments 0.2.0.** `MusicAlbum` gains `compilationArtistName: String`: the
`music_compilations_album_artist` Setting (default `Various Artists`) when `compilation` is true,
null otherwise. `web` shows it as a compilation's album artist on the album page, linked to
`compilationArtistId: Int`: the *Various Artists* artist row the caller can open (by MBID, MusicBrainz
catalog link or exact name), null when the album is not a compilation or no such row is reachable.
`MusicArtist.appearsOn` no longer lists an album whose own artist is that artist.

## 155 — Music new release watch

Owner: `api`. Consumer: `web`. No `worker` or `music` change: the sweep calls the existing album
acquisition.

```graphql
type MusicAlbum {
  # existing fields unchanged
  """The caller's "Descargar automáticamente" check (spec 155, REQ-3). False when the caller does not own the album."""
  autoAcquire: Boolean!
  """True while the album is a new release for the caller (spec 155, REQ-1)."""
  isNewRelease: Boolean!
}

type MediaCapabilities {
  # existing fields unchanged
  """True when the acquire_music task is enabled (spec 155, REQ-4)."""
  musicAutoAcquireEnabled: Boolean!
}

type Query {
  """The caller's new releases, ordered for the home carousel (spec 155, REQ-1 REQ-2). The `artist` field is resolved as today."""
  newMusicReleases: [MusicAlbum!]!
}

type Mutation {
  """Ticks or unticks the caller's automatic download of a new release; ticking owns the album (spec 155, REQ-3)."""
  setMusicAlbumAutoAcquire(albumId: Int!, enabled: Boolean!): MusicAlbum!
}
```

`acquire_music` appears in the existing `scheduledTasks` list with no new field.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `enabled: true` on an album that is not a new release for the caller | `ConflictException`, new `error.music.not_new_release` | `Este álbum ya no es un lanzamiento nuevo.` |
| The album does not exist, or `enabled: true` on one whose artist the caller neither follows nor owns an album of | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| `enabled: false` on an album the caller does not own | none: answers the album with `autoAcquire: false`, writes nothing | — |
| `music_enabled` is off (query or mutation) | `ForbiddenException`, `error.media.type_disabled` (existing, `{ type: 'music' }`) | existing copy |
| Manual run of `acquire_music` while music is off | `error.schedule.task_unavailable` (existing) | existing copy |

**Consumers.** `newMusicReleases` arrives ordered and `web` never re-sorts it. The artist comes
through the existing `MusicAlbum.artist` field. `autoAcquire` is `false`, never null, for a
non-owner. The mutation succeeds while `acquire_music` is disabled; `web` shows a hint from
`musicAutoAcquireEnabled`. `web` does not call `newMusicReleases` while
`MediaCapabilities.musicEnabled` is false.

## 156 — Music phone sync

Copied from `docs/spec/features/156-music-phone-sync/spec.md` § GraphQL Contract Delta.

Job payload, queue `music-convert`, job name `music-device-rebuild`:

```ts
{ rebuildId: number }
```


```graphql
enum MusicDeviceRuleKind { ALL ARTIST ALBUM PLAYLIST }

enum MusicDeviceRebuildState { QUEUED RUNNING DONE FAILED }

type MusicDeviceRule {
  id: Int!
  kind: MusicDeviceRuleKind!
  """Filled for ARTIST."""
  artist: MusicArtist
  """Filled for ALBUM."""
  album: MusicAlbum
  """Filled for PLAYLIST."""
  playlist: MusicPlaylist
  createdAt: DateTime!
}

"""From Syncthing. Null fields when Syncthing did not answer (REQ-10)."""
type MusicDeviceSyncStatus {
  reachable: Boolean!
  connected: Boolean
  lastSeenAt: DateTime
  """0–100."""
  completion: Float
  needBytes: Float
}

type MusicDevice {
  id: Int!
  name: String!
  syncthingDeviceId: String!
  rules: [MusicDeviceRule!]!
  """Files and bytes the rules cover now (REQ-10)."""
  fileCount: Int!
  totalBytes: Float!
  rebuildState: MusicDeviceRebuildState!
  lastRebuiltAt: DateTime
  lastErrorKey: String
  syncStatus: MusicDeviceSyncStatus!
  createdAt: DateTime!
}

"""Perceptor's own Syncthing identity (REQ-2). Null deviceId when Syncthing did not answer."""
type MusicSyncServer {
  reachable: Boolean!
  deviceId: String
}

type MediaCapabilities {
  # every existing field unchanged
  """REQ-1: music enabled and music_phone_sync_enabled on. Never exposes the Syncthing key."""
  phoneSyncAvailable: Boolean!
}

type MusicArtist {
  # every existing field unchanged
  """Ids of the caller's devices holding an ARTIST rule for it (REQ-5)."""
  deviceIds: [Int!]!
}

type MusicAlbum {
  # every existing field unchanged
  """Ids of the caller's devices holding an ALBUM rule for it (REQ-5)."""
  deviceIds: [Int!]!
}

type MusicPlaylist {
  # every existing field unchanged
  """Ids of the caller's devices holding a PLAYLIST rule for it (REQ-5)."""
  deviceIds: [Int!]!
}

"""Worker only (service token). What one rebuild must make the device folder hold."""
type MusicDeviceRebuildFile {
  """Library file, relative to outputRoot."""
  libraryPath: String!
  """Target inside the device folder, relative to it."""
  devicePath: String!
}

type MusicDeviceRebuildPlaylist {
  """File name at the device folder root, already made safe and unique."""
  fileName: String!
  """Paths relative to the device folder, in playlist order."""
  entries: [String!]!
}

type MusicDeviceRebuildDetails {
  rebuildId: Int!
  outputRoot: String!
  """The device folder, relative to outputRoot."""
  deviceFolder: String!
  """True only for a removed device: after emptying the folder, remove it too (REQ-9)."""
  deleteFolder: Boolean!
  files: [MusicDeviceRebuildFile!]!
  playlists: [MusicDeviceRebuildPlaylist!]!
}

type Query {
  musicDevices: [MusicDevice!]!
  musicSyncServer: MusicSyncServer!
  musicDeviceRebuild(rebuildId: Int!): MusicDeviceRebuildDetails!          # service only
}

type Mutation {
  addMusicDevice(name: String!, syncthingDeviceId: String!): MusicDevice!
  renameMusicDevice(id: Int!, name: String!): MusicDevice!
  removeMusicDevice(id: Int!): Boolean!
  """targetId is the artist, album or playlist id; null for ALL."""
  addMusicDeviceRule(deviceId: Int!, kind: MusicDeviceRuleKind!, targetId: Int): MusicDeviceRule!
  removeMusicDeviceRule(id: Int!): Boolean!
  """REQ-7: "Sincronizar ahora"."""
  rebuildMusicDevice(id: Int!): MusicDevice!
  musicDeviceRebuildStarted(rebuildId: Int!): Boolean!                     # service only
  musicDeviceRebuildFinished(rebuildId: Int!, linked: Int!, removed: Int!, errorKey: String): Boolean!   # service only
}
```

Cross-service rules not in the SDL:

- Every user operation is user principal only, checks REQ-1 and acts on the caller's own devices
  (REQ-12). The three `service only` operations refuse any principal but the service.
- `api` computes the full target set and enqueues one `music-device-rebuild` job, `{ rebuildId }`,
  on `music-convert`. The `worker` diffs the folder against `musicDeviceRebuild`'s answer, applies
  it under NFR-1's guard and reports. After `musicDeviceRebuildFinished` without `errorKey`, `api`
  asks Syncthing to rescan the folder.
- `musicDeviceRebuild` answers `error.musicSync.device_gone` for a rebuild whose device was
  removed. The `worker` abandons it silently (`126`'s posture). `musicDeviceRebuildFinished` is
  idempotent.
- `removeMusicDevice` enqueues the folder's deletion as a rebuild with an empty target set and
  `deleteFolder: true`; the `worker` empties the folder and then removes it. A live device with
  nothing to cover also gets an empty set, with `deleteFolder: false`, and keeps its folder. The
  mutation returns once Syncthing has been told, or once Syncthing failed to answer, in which case
  `api` retries the unshare on its next contact.
- `syncthingDeviceId` and `deviceId` are Syncthing's own public identifiers, not credentials.
  No path from `outputRoot` onwards ever reaches `web` (Article V).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Music disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| Phone sync not available (REQ-1) | `ForbiddenException`, new `error.musicSync.unavailable` | `La sincronización con celulares no está habilitada en esta instalación.` |
| Device ID malformed or bad check digits | `BadRequestException`, new `error.musicSync.device_id_invalid` | `El ID de dispositivo de Syncthing no es válido.` |
| Device ID already linked (to anyone) | `ConflictException`, new `error.musicSync.device_taken` | `Ese dispositivo ya está vinculado.` |
| Device ID is Perceptor's own | `BadRequestException`, new `error.musicSync.device_is_server` | `Ese es el ID de Perceptor, no el del celular.` |
| Empty or overlong name | `BadRequestException`, new `error.musicSync.device_name_invalid` | `Poné un nombre para el celular.` |
| Device missing or not the caller's | `NotFoundException`, new `error.musicSync.device_not_found` | `Recurso no disponible para este usuario` |
| `targetId` missing for ARTIST/ALBUM/PLAYLIST, or given for ALL | `BadRequestException`, new `error.musicSync.rule_invalid` | `La regla no es válida.` |
| Target not owned or followed by the caller, or missing | `NotFoundException`, `error.music.not_available` (existing) | `Recurso no disponible para este usuario` |
| Same rule already on that device | `ConflictException`, new `error.musicSync.rule_exists` | `Ese celular ya tiene esto.` |
| Rule missing or not the caller's | `NotFoundException`, new `error.musicSync.rule_not_found` | `Recurso no disponible para este usuario` |
| Syncthing refused or did not answer while linking a device | `ServiceUnavailableException`, new `error.musicSync.syncthing_unavailable` | `No se pudo contactar a Syncthing. Probá de nuevo en un rato.` |
| `path_devices` overlaps a library folder (NFR-2) | `BadRequestException`, new `error.settings.path_devices_overlap` | `La carpeta de dispositivos no puede estar dentro de la biblioteca ni contenerla.` |
| `path_devices` changed while a device is linked (NFR-2) | `BadRequestException`, new `error.settings.path_devices_in_use` | `No se puede cambiar la carpeta de dispositivos mientras haya celulares vinculados.` |
| Rebuild outcome: a link could not be made (NFR-3) | `errorKey` `error.musicSync.link_failed` | `No se pudieron enlazar los archivos para este celular.` |
| Rebuild outcome: a path failed the guard (NFR-1) | `errorKey` `error.musicSync.rebuild_refused` | `La carpeta del celular tiene algo que Perceptor no puso; no se tocó.` |
| Rebuild outcome: `worker` crashed twice (NFR-8) | `errorKey` `error.musicSync.rebuild_interrupted` | `La preparación de la carpeta del celular se interrumpió.` |

What each consumer does with them:

- `web`: thrown keys appear inline in the form or dialog that caused them, which stays open.
  `lastErrorKey` is translated beside the device's rebuild state. `syncStatus.reachable: false`
  shows "Syncthing no responde" with Perceptor's own figures still visible.
  `syncthing_unavailable` on `addMusicDevice` leaves nothing created.
- `worker`: `device_gone` abandons the rebuild and reports nothing; any other refusal of a report is
  logged and the rebuild stops, as in `146`.

## 157 — Music filing awaits enrichment

One read-only field on an existing type. No mutation, query, argument, error or error key is added
or changed.

```graphql
type MusicTrackDownload {
  """
  While this track is converted but its filing waits for the album's MusicBrainz enrichment (157),
  the moment the wait ends at the latest. Null otherwise.
  """
  filingHeldUntil: DateTime
}
```

- The field is non-null only while the row is held and its album still holds; it is valued at the
  album's deadline (the first held filing plus 10 minutes).
- It is null once the track is filed, discarded or failed, or once the album's hold has ended.
- A held track's `status` stays `DOWNLOADED`; the field is the only signal.
- `web` shows a translated line when it is non-null. `worker` and `music` read nothing new.

## 161 — YouTube playlist import

Full SDL and error table: `docs/spec/features/161-youtube-playlist-import/spec.md` § GraphQL Contract Delta.

- Enums `MusicPlaylistSource`, `YoutubeLinkKind`, `YoutubePlaylistReadKind`, `YoutubeAlbumImportState`.
- `MusicPlaylist` gains `source`, `youtubePlaylistId`, `sourceUrl`; `MusicPlaylistEntry` gains
  `youtubeVideoId` (the Spotify fields read `""` for the other source).
- `importYoutubeLink(url, asAlbum = false)` returns `YoutubeLinkImport` (`asAlbum`, 0.9.0: a playlist
  link is imported as one record and answers kind `ALBUM`; ignored for an album link); `youtubeAlbumImports`, `youtubeAlbumImport(id)`,
  `dismissYoutubeAlbumImport(id)` serve album links.
- `setMusicAlbumDiscYoutubePlaylist(albumId, discNumber, url, force)` and `MusicAlbum.discYoutubePlaylists`.
- `setMusicPlaylistEntryTrack` and `restoreMusicPlaylistEntry` take `spotifyTrackId` or `youtubeVideoId`.
- Service only (`music`): `youtubePlaylistReadDetails`, `youtubePlaylistRead`, `youtubePlaylistReadFailed`
  on the queue job `music-youtube-playlist` (`{ youtubePlaylistReadId }`). An unavailable item travels
  as an entry with `videoId ""`.
- New keys: `youtube_album_no_match`, `youtube_disc_track_count_mismatch`,
  `youtube_disc_replace_clean_failed`, `album_disc_not_found`.

## 167 — Manual MusicBrainz link for an album's re-enrichment

Full SDL and error table: `docs/spec/features/167-music-musicbrainz-link/spec.md` § GraphQL Contract Delta.

- `reenrichMusicAlbum(albumId: Int!, musicBrainzUrl: String): MusicAlbum!`: the argument is optional
  and nullable. Absent, `null`, `""` or whitespace only behaves exactly as the call did before.
- New keys:

  | Key | Exception | What `web` does |
  | :-- | :-- | :-- |
  | `error.music.musicbrainz_link_invalid` | `BadRequestException` | Shows it inline, dialog stays open, text kept |
  | `error.music.musicbrainz_link_not_found` | `BadRequestException` | Same |
  | `error.music.musicbrainz_link_no_match` | `BadRequestException` | Same |
  | `error.music.musicbrainz_link_taken` | `ConflictException` | Same |

- Frozen points: `musicBrainzUrl` is a raw string and `api` is its only parser; no fit is an error
  with a link and a plain return without one; the album's own current release group is never
  "taken"; no fit never forgets a stored match.
- `web` builds the prefilled link from the existing `MusicAlbum.mbid`. `worker` and `music` read
  nothing new.

## 169 — Readable music track titles and artist names

Full SDL and error table: `docs/spec/features/169-music-readable-track-titles/spec.md` § GraphQL Contract Delta.

- `MusicTrack.title` and `MusicArtist.name` now return the **effective** value (the hand one when
  set, else the catalog's), as `MusicAlbum.title` has since `144` 0.2.0. New read-only fields:
  `MusicTrack.catalogTitle`/`titleEdited`, `MusicArtist.catalogName`/`nameEdited`,
  `MusicAlbum.hasJapaneseNames`. `MusicTrack.artistCredit` and each track artist's `name` are the
  effective ones too. Since `180`, the name shown per credit follows `180`'s rule (below), so a
  linked artist's readable name no longer replaces every printed one.
- Since `180` (no SDL change), `MusicTrack.artistCredit` and the tags' `ARTIST`/`ARTISTS` read the
  artist's effective name on every album, compilation or not, when the credit is identified by
  catalog id (by unique name only with no id) and the two names are equal once normalized, or the
  printed one is Japanese (MusicBrainz and Discogs credits only). Otherwise the printed name stays.
  `MusicTrack.artists` is still empty on a non-compilation with no hand list.
- `musicReadableNames(albumId: Int!): MusicReadableNames!` proposes a romaji value for each
  Japanese track title and artist name, writes nothing, and calls no outside service.
- `setMusicReadableNames(albumId, tracks: [MusicReadableTrackInput!]!, artists:
  [MusicReadableArtistInput!]!): MusicAlbum!` saves the owner's reviewed values. Null, empty or
  equal to the catalog value removes the readable one. All or nothing.
- New keys:

  | Key | Exception | What `web` does |
  | :-- | :-- | :-- |
  | `error.music.track_not_in_album` | `BadRequestException`, `{ trackId }` | Shows it in the table, rows kept as edited |
  | `error.music.artist_not_in_album` | `BadRequestException`, `{ artistId }` | Same |
  | `error.music.readable_name_too_long` | `BadRequestException`, `{ name }` | Same |

  A busy album (clean, retag, edition switch, rename) answers `144`'s existing
  `error.music.retag_busy`.
- Frozen points: every matcher (YouTube and torrent search, enrichment, catalog match, dedup,
  `MusicTrackDownloadDetails`) keeps the catalog value, so `web` sends `catalogName`, never `name`,
  to a torrent search. An already filed file gets its tags rewritten by the owed retag and is never
  renamed. `worker` and `music` read nothing new.

## 170 — One acquisition modal per music track, with a file upload

Full SDL and error table: `docs/spec/features/170-music-track-acquire-modal/spec.md` § GraphQL Contract Delta.

- `startMusicTrackUpload(trackId: Int!, force: Boolean = false): MusicTrackUploadSession!` opens a
  one-file upload session for one track (a `LOCAL_FOLDER` `MediaSource` with `musicAlbumId` and
  `musicTrackId`) and mints its tus ticket. A second call for the same track deletes the first
  unfinished session. `MusicTrackUploadSession { mediaSourceId, trackId, token, expiresAt }`; the
  token lives on the session, so there is no separate ticket mutation.
- There is no `finish` mutation: the session closes when its one file finishes uploading. tus
  metadata is `mediaSourceId` and `filename` only, as for `147`; a track session also refuses a
  non-audio file and a `.cue` with `415`.
- `setMusicTrackYoutube(trackId, youtube, force: Boolean = false)` gains `force`. `acquireMusicTrack`
  is unchanged.
- `force` means what it means everywhere since `087`: the user accepted the replacement warning. For
  an upload it is carried by the signed ticket's replace marker, not by tus metadata.
- New keys:

  | Key | Exception | What `web` does |
  | :-- | :-- | :-- |
  | `error.music.track_replace_required` | `ConflictException` | Opens the replacement warning; its confirm resends the same action with `force: true` |
  | `error.music.album_upload_open` | `ConflictException` | Shows it in the modal |

  Existing keys reused: `type_disabled`, `not_available`, `album_torrent_active`, `retag_running`,
  `clean_running`, `invalid_youtube_link`, `upload_not_audio`, `ticket_expired`,
  `ticket_wrong_source`, `session_not_open` (a tus `409`: `web` refreshes the page),
  `convert_unreadable` (stored on the track).
- Frozen points: an album-level reader (`finishMusicAlbumUpload`, the scan backfill) never sees a
  track session (`musicTrackId` is null for album sessions only). A replacing upload or pick runs
  `146`'s clean for that one track before the new file is filed.

## 171 — Music compilation switch moves the album folder

Full SDL and error table: `docs/spec/features/171-music-compilation-folder-move/spec.md` § GraphQL Contract Delta.

- `enum MusicAlbumRenameKind { TITLE COMPILATION }`. `MusicAlbumRename` gains `kind:
  MusicAlbumRenameKind!` (`TITLE` for `144`'s title change) and `toCompilation: Boolean` (the flag a
  switch asked for; null for a `TITLE` rename). For a `COMPILATION` move `fromTitle` and `toTitle`
  both hold the album's current effective title.
- `MusicAlbumRenameDetails` (worker only) gains `musicRelative: String!` (the music folder, relative
  to `outputRoot`) and `moveParent: Boolean!` (true for a `COMPILATION` move; false keeps `144`'s
  same-parent check).
- `MusicAlbum.compilationLocked: Boolean!` is true when the album artist is the catalog's *Various
  Artists* in any catalog: the album cannot be unmarked.
- `setMusicAlbumCompilation(albumId, compilation)` keeps its signature. On an album with a library
  folder the flag changes only once the move succeeds, so `web` reads `lastRetag`. With no library
  folder the flag is stored at once.
- New key:

  | Key | Exception | What `web` does |
  | :-- | :-- | :-- |
  | `error.music.compilation_locked` | `ConflictException` | Shows it inline; the checkbox returns to the stored value |

  Existing keys reused: `rename_target_exists` (shown inline beside the switch), `retag_running`,
  `retag_busy`, and the outcome `reasonKey`s `rename_refused`/`rename_failed`, which `web` words as
  a move when `kind` is `COMPILATION` (`music.retag.moveRefused`, `music.retag.moveFailed`).
- Frozen point: a worker that reads `moveParent: false` runs `144`'s check unchanged.

## 173 — Edit a music track's title and artists by hand

Full SDL and error table: `docs/spec/features/173-music-track-edit/spec.md` § GraphQL Contract Delta.

- `MusicTrack.artists` and `artistCredit` now return the **effective** artists while a hand list is
  stored (otherwise what they returned before); a hand list fills `artists` on any album, not only
  a compilation. New read-only fields: `MusicTrack.artistsEdited: Boolean!` and
  `MusicTrack.catalogArtists: [MusicTrackArtist!]!` (the catalog's credits whatever the hand list
  says; on a non-compilation each credit is linked to the album artist's row when the names are
  equal case-insensitively, otherwise a plain name; no credit yields the album artist alone). `180`
  does not change this field: it keeps the printed names.
- `MusicArtist.appearsOn` keeps its type and now covers a hand entry on any album, not only a
  compilation's catalog link.
- `input MusicTrackArtistInput { artistId: Int, name: String }`, exactly one set.
- `musicArtistChoices(query: String!): [MusicArtist!]!` searches every registered artist,
  installation-wide: at most 20, exact match first, under 2 characters returns `[]`.
- `setMusicTrackDetails(trackId: Int!, title: String, artists: [MusicTrackArtistInput!]): MusicTrack!`
  saves both at once, all or nothing. `title` follows `169`; `artists: null` resets to the catalog,
  otherwise 1 to 10 entries in order.
- New keys:

  | Key | Exception | What `web` does |
  | :-- | :-- | :-- |
  | `error.music.track_artists_count` | `BadRequestException` | Shows it in the modal, fields kept |
  | `error.music.track_artist_invalid` | `BadRequestException` | Same |
  | `error.music.artist_not_found` | `BadRequestException`, `{ artistId }` | Same |
  | `error.music.track_artist_duplicate` | `BadRequestException` | Same |

  A busy album answers `144`'s existing `error.music.retag_busy`; an unknown track answers
  `error.music.not_found`, and the modal closes and the page refreshes.
- Frozen points: every matcher keeps the catalog value; the YouTube match uses the first hand
  entry's catalog name inside the unchanged `MusicTrackDownloadDetails` payload, so `music` and
  `worker` read nothing new. A filed file gets its tags through the owed retag.
- Amendment 0.2.0: a title change on a filed, not adopted, track also renames its file (constitution
  1.23.0). `MusicRetagItemDetails.renameTo: String` (nullable, the full relative path `api` computed;
  null when no rename is owed) is read by the `worker`'s `music-retag` job, and
  `musicRetagItemFinished(id, outcome, reasonKey, renamedTo: String)` takes the path the file holds
  after (null or absent when it kept its name). A refused rename (taken target, link, other folder)
  finishes as a success with `renamedTo` null; there is no new error key. `MusicTrack.filePath`
  follows the rename.

## Music album cover (`174-music-album-cover`)

```graphql
type MusicAlbum {
  """Since 174, `/music/albums/<id>/cover?v=<uploadedAt epoch ms>` while an upload exists."""
  coverUrl: String
  coverUploaded: Boolean!
}

input MusicAlbumCoverInput {
  contentBase64: String!      # at most 15 MiB decoded; JPEG, PNG or WebP
}

type Query {
  """The uploaded cover as a base64 JPEG whose side is at most `size` (100-3000, clamped), or null."""
  musicAlbumUploadedCover(albumId: Int!, size: Int!): String
}

type Mutation {
  """Owner only. `cover: null` resets to the automatic cover. Marks the album owed a retag."""
  setMusicAlbumCover(albumId: Int!, cover: MusicAlbumCoverInput): MusicAlbum!
}
```

| Condition | Error | Params |
| :-- | :-- | :-- |
| caller does not own the album | `error.music.not_available` | |
| music disabled | `error.media.type_disabled` | |
| not a JPEG, PNG or WebP, or bad base64 | `error.music.cover_not_image` | |
| over 15 MiB | `error.music.cover_too_large` | |
| sides differ by more than 5 px | `error.music.cover_not_square` | `width`, `height` |
| shorter side under 150 px | `error.music.cover_too_small` | `side` |

### Encode safety and "do not re-encode" (`177-encode-safety`)

```graphql
type Movie {
  skipEncode: Boolean!
}

type Show {
  skipEncode: Boolean!
}

type Mutation {
  setMovieSkipEncode(movieId: Int!, skipEncode: Boolean!): Movie!
  setShowSkipEncode(showId: Int!, skipEncode: Boolean!): Show!
}
```

- Both mutations are owner-only. Refusals: `error.movie.not_found`, `error.show.not_available` and the
  disabled-type error, as for `setMovieGrainMode`/`setShowGrainMode`.
- `EncodeJobDetails.compressionEnabled` and `Download.compressionEnabled` keep their names and types
  but now mean "the installation setting is on **and** the title is not marked" (an episode reads its
  series' mark). Both are resolved at query time. Music rows are unchanged.
- `worker` reports a rejected output through `encodeFailed` with `error.encode.output_invalid`
  (`{detail}`, technical English). `api` stores it like any other encode failure.

## 105 — Subtitle translation and adaptation

A translation of a title's embedded subtitle, run by `api` against a local Ollama and embedded in the
library `.mkv` through `124`'s `embedStaged`. Error keys live under `error.llm.*` and
`error.subtitleTranslation.*`.

```graphql
enum LlmProviderKind {
  OLLAMA
}

enum SubtitleTranslationStatus {
  """Only for a translation requested with an upload (REQ-19)."""
  WAITING_EMBED
  QUEUED
  EXTRACTING
  TRANSLATING
  EMBEDDING
  COMPLETED
  FAILED
}

"""Admin-only."""
type LlmProvider {
  id: Int!
  kind: LlmProviderKind!
  name: String!
  baseUrl: String!
  enabled: Boolean!
  models: [LlmModel!]!
}

"""Admin-only."""
type LlmModel {
  id: Int!
  providerId: Int!
  model: String!
  label: String
  """REQ-2. True for at most one model in the installation."""
  inUse: Boolean!
}

type LlmModelTestResult {
  ok: Boolean!
  elapsedMs: Int!
  """One of REQ-9's keys when ok is false, else null."""
  errorKey: String
}

"""Admin-only (REQ-20). One rule per line, "from -> to (note)"; an empty string is no rules."""
type TranslationRules {
  vocabulary: String!
  grammar: String!
  """Perceptor's own rules, read-only, shown beside the administrator's."""
  baseVocabulary: String!
  baseGrammar: String!
}

extend type MediaCapabilities {
  """REQ-6. True while a model is in use and its provider is enabled. Never exposes any provider detail."""
  subtitleTranslationAvailable: Boolean!
}

type SubtitleTranslationSource {
  """Opaque; sent back unchanged in RequestSubtitleTranslationInput.sourceId."""
  id: String!
  """Null when the language does not resolve; such a source cannot be requested (REQ-7)."""
  languageIso3: String
  title: String
  """The stream codec (subrip, ass, webvtt, mov_text)."""
  codec: String!
}

type SubtitleTranslation {
  id: Int!
  status: SubtitleTranslationStatus!
  sourceLanguageIso3: String!
  sourceTitle: String
  targetTag: String!
  cuesDone: Int!
  """Null until the source is staged."""
  cuesTotal: Int
  """i18n key when status is FAILED, else null."""
  errorKey: String
  createdAt: DateTime!
  finishedAt: DateTime
}

extend type Movie {
  latestSubtitleTranslation: SubtitleTranslation
}

extend type Episode {
  latestSubtitleTranslation: SubtitleTranslation
}

input LlmProviderInput {
  kind: LlmProviderKind!
  name: String!
  baseUrl: String!
  enabled: Boolean!
}

input LlmModelInput {
  model: String!
  label: String
}

input TranslationRulesInput {
  vocabulary: String!
  grammar: String!
}

"""124's input, unchanged except for one new optional field (REQ-19)."""
extend input SubtitleUploadInput {
  """A Language.tag to translate this file into, besides embedding it. Null or absent: do not translate."""
  translateToTag: String
}

input RequestSubtitleTranslationInput {
  """Exactly one of movieId / episodeId."""
  movieId: Int
  episodeId: Int
  sourceId: String!
  targetTag: String!
}

type Query {
  """Admin-only."""
  llmProviders: [LlmProvider!]!
  """Admin-only (REQ-20)."""
  translationRules: TranslationRules!
  """Owner of the film / the episode's series (REQ-16's poll target). Null when the id is unknown or not the caller's."""
  subtitleTranslation(id: Int!): SubtitleTranslation
  """Owner of the film / the episode's series. From the latest library read (REQ-17); null while the file was never read."""
  movieTranslationSources(movieId: Int!): [SubtitleTranslationSource!]
  episodeTranslationSources(episodeId: Int!): [SubtitleTranslationSource!]

  """Service-only (worker). Container paths, same standing as SubtitleEmbedDetails."""
  subtitleTranslationDetails(id: Int!): SubtitleTranslationDetails!
}

type SubtitleTranslationDetails {
  id: Int!
  """Absolute container path of the library file (the path stored at request time, REQ-7)."""
  filePath: String!
  """The subtitle-relative stream ordinal in filePath (0:s:N)."""
  sourceOrdinal: Int!
  sourceLanguageIso3: String!
  """Absolute container path under the downloads root the worker writes the staged source to."""
  stagedSourcePath: String!
}

input LibrarySubtitleSourceInput {
  """Subtitle-relative stream ordinal (0:s:N)."""
  ordinal: Int!
  """Stream codec as ffprobe names it."""
  codec: String!
  """Normalized ISO 639-2, null when untagged or und."""
  languageIso3: String
  """The track's title tag."""
  title: String
  forced: Boolean!
}

type Mutation {
  """Admin-only."""
  createLlmProvider(input: LlmProviderInput!): LlmProvider!
  updateLlmProvider(id: Int!, input: LlmProviderInput!): LlmProvider!
  deleteLlmProvider(id: Int!): Boolean!
  createLlmModel(providerId: Int!, input: LlmModelInput!): LlmModel!
  updateLlmModel(id: Int!, input: LlmModelInput!): LlmModel!
  deleteLlmModel(id: Int!): Boolean!
  """Admin-only. Puts this model in use and takes the mark from any other (REQ-2)."""
  useLlmModel(id: Int!): LlmModel!
  """Admin-only, synchronous (REQ-4). Stores nothing."""
  testLlmModel(id: Int!): LlmModelTestResult!
  """Admin-only (REQ-20). Replaces both lists, or refuses and stores nothing."""
  saveTranslationRules(input: TranslationRulesInput!): TranslationRules!

  """Owner (REQ-7)."""
  requestSubtitleTranslation(input: RequestSubtitleTranslationInput!): SubtitleTranslation!

  """Service-only (worker). Safe to receive more than once (038's posture)."""
  subtitleTranslationSourceStaged(id: Int!): Boolean!
  subtitleTranslationWorkerFailed(id: Int!, errorKey: String!): Boolean!

  """108's mutation, unchanged except for one new optional argument (REQ-17). Absent leaves the stored sources untouched."""
  libraryProbeCompleted(
    target: LibraryProbeTarget!
    filePath: String!
    audioLanguagesIso3: [String!]!
    embeddedSubtitleLanguagesIso3: [String!]!
    sidecarLanguageTags: [String!]!
    subtitleSources: [LibrarySubtitleSourceInput!]
  ): Boolean!
}
```

**Change to `108`'s worker contract**: `libraryProbeCompleted` gains the optional `subtitleSources`
argument above. `108` is approved; this field is the only edit to it. `107` does not change.

**Change to `124`'s contract**: `SubtitleUploadInput` gains the optional `translateToTag`, and
`uploadMovieSubtitles` / `uploadEpisodeSubtitles` gain the refusals marked "upload" below, checked after
`124`'s own input checks and before anything is staged. They still return the `SubtitleEmbed` of the
uploaded file; the translation is read through `latestSubtitleTranslation`.

The worker gains one queue, `subtitle-translation`, with one job, `stage-source`, payload
`{ subtitleTranslationId: number }`, concurrency 1, never inside an encode. The `subtitle-embed` queue and its
contract do not change.
It reads everything else through `subtitleTranslationDetails`. The provider calls themselves run on
an `api`-internal queue (103's `subtitle-search` posture), never in the worker.

`Episode.latestSubtitleTranslation` and `episodeTranslationSources` resolve for any owner of the
series, like the episode itself. `subtitleTranslation(id)` exists for REQ-16's poll: there is no
`episode(id)` query, and re-reading a whole `show(id)` every few seconds to watch one episode would
be the expensive way.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| An admin-only query/mutation called by a non-admin | the existing admin-guard key | the existing message |
| Empty provider name | `BadRequestException` `error.llm.provider_name_empty` | `El nombre no puede estar vacío.` |
| `baseUrl` empty or not an http(s) URL | `BadRequestException` `error.llm.invalid_base_url` | `La URL base no es válida.` |
| Provider name already used | `ConflictException` `error.llm.provider_name_taken` | `Ya existe un proveedor con ese nombre.` |
| Empty model, or model already under that provider | `ConflictException` `error.llm.model_taken` / `BadRequestException` `error.llm.model_empty` | `Ese modelo ya está cargado en este proveedor.` / `El modelo no puede estar vacío.` |
| A rule line that is not `from -> to (note)`, or has a refused character (REQ-20) | `BadRequestException` `error.llm.rule_invalid`, params `field` (`vocabulary` / `grammar`) and `line` | `Vocabulario, línea 3: escribila como «algo -> algo (nota)», sin los signos { } [ ] < >.` |
| A rule line over 120 characters (REQ-20) | `BadRequestException` `error.llm.rule_too_long`, params `field`, `line`, `max` | `Vocabulario, línea 3: no puede tener más de 120 caracteres.` |
| More than 40 rules in one field (REQ-20) | `BadRequestException` `error.llm.rules_too_many`, params `field`, `max` | `Vocabulario: no puede tener más de 40 reglas.` |
| Unknown provider/model id | `NotFoundException` `error.llm.provider_not_found` / `error.llm.model_not_found` | `El proveedor no existe.` / `El modelo no existe.` |
| `requestSubtitleTranslation`, or an upload with `translateToTag`, while `subtitleTranslationAvailable` is false | `BadRequestException` `error.subtitleTranslation.unavailable` | `La traducción de subtítulos no está disponible en esta instalación.` |
| Film/episode missing or not owned by the caller | `NotFoundException`, the existing `movie`/`episode` not-found keys | the existing messages |
| No `filePath` and no media server holding the title (REQ-7) | `BadRequestException` `error.subtitleTranslation.no_library_path` | `Perceptor no sabe dónde está el archivo de este título.` |
| No `filePath` and the media server unreachable (REQ-7) | `ServiceUnavailableException` `error.subtitleTranslation.media_server_unavailable` | `No se pudo contactar al servidor de medios para ubicar el archivo.` |
| `sourceId` not among the title's stored sources (REQ-7) | `BadRequestException` `error.subtitleTranslation.source_not_found` | `El subtítulo de origen ya no está disponible.` |
| Source language unknown (REQ-7) | `BadRequestException` `error.subtitleTranslation.source_language_unknown` | `No se sabe en qué idioma está el subtítulo de origen.` |
| Unknown target tag (also upload) | `BadRequestException` `error.subtitleTranslation.target_not_found` | `El idioma de destino no existe.` |
| Upload: `translateToTag` on more than one row | `BadRequestException` `error.subtitleTranslation.upload_too_many` | `Solo se puede traducir un subtítulo por subida.` |
| Upload: `translateToTag` on a forced row | `BadRequestException` `error.subtitleTranslation.upload_forced` | `Un subtítulo forzado no se puede traducir.` |
| A translation of that film/episode is in flight (REQ-10; also upload with `translateToTag`) | `ConflictException` `error.subtitleTranslation.busy` | `Ya hay una traducción en curso para este título.` |
| Service-only query/mutation called with a user token | the existing service-guard key | the existing message |
| `subtitleTranslationDetails` for an unknown id | `NotFoundException` `error.subtitleTranslation.not_found` | not user-facing (worker logs and abandons) |

Outcome keys, stored on the record and shown in the modal/button, never thrown (REQ-8, REQ-9,
REQ-11, REQ-13, REQ-14, NFR-2). `testLlmModel` returns the first three:

| Key | Message the user sees |
| :-- | :-- |
| `error.subtitleTranslation.model_not_found` | `El servidor no tiene ese modelo.` |
| `error.subtitleTranslation.provider_unavailable` | `No se pudo contactar al servidor del modelo.` |
| `error.subtitleTranslation.invalid_response` | `El modelo devolvió una respuesta que no coincide con el original.` |
| `error.subtitleTranslation.model_unavailable` | `El modelo ya no está disponible.` |
| `error.subtitleTranslation.upload_not_embedded` | `No se pudo incrustar el subtítulo subido, así que no se tradujo.` |
| `error.subtitleTranslation.source_mismatch` | `La pista elegida no coincide con la del archivo.` |
| `error.subtitleTranslation.source_unreadable` | `No se pudo leer el subtítulo de origen.` |
| `error.subtitleTranslation.file_gone` | `El archivo de la biblioteca cambió; no se incrustó la traducción.` |
| `error.subtitleTranslation.embed_busy` | `El título estuvo ocupado y no se pudo incrustar la traducción.` |
| `error.subtitleTranslation.embed_failed` | `Se tradujo, pero no se pudo incrustar en el archivo.` |
| `error.subtitleTranslation.interrupted` | `La traducción se interrumpió.` |

`web` must handle, in the modal: `busy` and `unavailable` by showing the message and re-reading the
title (the button then shows the in-flight translation, or disappears); `source_not_found` by showing the message and reloading the source list;
`no_library_path` and `media_server_unavailable` by showing the message and disabling confirm; every other thrown key in the modal's error line. In the upload dialog, every
key marked "upload" goes to its existing error line, keeping the dialog and its rows. In Settings, every
`error.llm.*` key in the form's error line, keeping the user's input.

## Music loudness gain (178)

All of it is service-token only. `web` and `music` read and send nothing new.

```graphql
"""How the loudness measurement of a filed track ended (178)."""
enum MusicLoudnessOutcome {
  """Measured, and the track gain is in the file."""
  WRITTEN
  """Measured; too quiet for a gain, so none was written (`178` REQ-8)."""
  SILENT
  """Not measured, or a value the tag cannot hold; none was written (`178` NFR-1)."""
  FAILED
}

enum MusicAlbumGainOutcome {
  WRITTEN
  FAILED
}

type MusicAlbumGainFile {
  trackId: Int!
  """Relative to `outputRoot`, extension included."""
  relativePath: String!
  """True: checked and measured with the album, never written (`178` REQ-8)."""
  silent: Boolean!
}

type MusicAlbumGainDetails {
  id: Int!
  """Resolved container path of the destinations root."""
  outputRoot: String!
  """Every track of the album, in playing order."""
  files: [MusicAlbumGainFile!]!
}

type Query {
  musicAlbumGain(id: Int!): MusicAlbumGainDetails!
}

type Mutation {
  musicTrackFiled(
    # …existing arguments unchanged…
    """Null when `adopted` is true. Null otherwise reads as not measured."""
    loudness: MusicLoudnessOutcome
  ): Boolean!

  musicAlbumGainStarted(id: Int!): Boolean!
  """`reasonKey` is set only when FAILED. `written` is the number of files changed."""
  musicAlbumGainFinished(id: Int!, outcome: MusicAlbumGainOutcome!, written: Int!, reasonKey: String): Boolean!
}
```

Rules the SDL cannot express:

- The queue `music-convert` gains a `music-album-gain` job with the payload `{ albumGainId: Int }`.
- `FAILED` can come with `written` above 0, when a later file of the album failed. REQ-13 applies to
  the files that were written.
- Every report is idempotent. A repeated `musicAlbumGainFinished` answers `true` and changes nothing.
- `music-file` reports a filed track once, with its `loudness`. A measurement failure is never a
  `musicFileFailed`.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `musicAlbumGain*` on a run that was deleted; the query or `Started` on one already finished | `GoneException`, `error.music.download_gone` (existing) | none: the worker abandons the item silently |
| `musicAlbumGain*` called without the service token | the existing service-guard refusal | none |
| An acquisition, retag, clean, edition switch or title change while an album gain is queued or running | `ConflictException`, `error.music.retag_running` (existing) | `Ya se están actualizando las etiquetas de este álbum.` (existing copy) |
| A file is missing, unreadable, unwritable or cannot be measured | `reasonKey` `error.music.retag_unwritable` (existing), stored and logged | none (NFR-6) |
| Writing the tags failed | `reasonKey` `error.music.retag_failed` (existing), stored and logged | none |
| The audio differs after a write | `reasonKey` `error.music.retag_audio_changed` (existing), stored and logged | none |
| Interrupted by a worker crash twice | `error.music.retag_interrupted` (existing), stored by `api` and logged | none |

What each consumer does with them:

- `worker`: retypes the new types by hand. `download_gone` ends the item with no report. Any other
  refusal is logged and stops the item, as in the retag job.
- `web`: no change. It already shows `retag_running` on every operation listed.

## One cover picture per album (182)

Spec `182-music-album-one-cover`. The check runs on the `music-convert` queue as a `music-cover-check` job with payload
`{ checkItemId: Int }`, added with BullMQ `priority: 10` so any job without a priority goes first.

```graphql
"""Since 182. Sent by the worker after it read a file's embedded front cover."""
input MusicFileCoverInput {
  """Lower-case hex SHA-256 of the picture's bytes; null when the file has no picture."""
  sha256: String
}

type MusicAlbumCoverMismatchTrack {
  trackId: Int!
  discNumber: Int!
  position: Int!
  """The effective title (169)."""
  title: String!
  """True when Perceptor adopted the file and will never write it (REQ-6)."""
  adopted: Boolean!
}

type MusicAlbumCoverMismatch {
  """Tracks whose picture is not the album picture, by disc and position. Never empty."""
  tracks: [MusicAlbumCoverMismatchTrack!]!
  """True when filed, non-adopted tracks differ among themselves, so a retag can help (REQ-5)."""
  fixable: Boolean!
}

type MusicAlbum {
  # …existing fields unchanged…
  """Null when the album is not mixed, or while a retag is owed, queued or running (REQ-4)."""
  coverMismatch: MusicAlbumCoverMismatch
}

enum MusicCoverCheckStatus { QUEUED RUNNING COMPLETED }

type MusicCoverCheck {
  id: Int!
  status: MusicCoverCheckStatus!
  total: Int!
  """Items with an outcome: read, missing and failed."""
  processed: Int!
  missing: Int!
  failed: Int!
  startedAt: DateTime!
  finishedAt: DateTime
}

enum MusicCoverCheckOutcome { READ MISSING FAILED }

"""Worker only (service token)."""
type MusicCoverCheckItemDetails {
  id: Int!
  outputRoot: String!
  relativePath: String!
}

type Query {
  """Administrator only. The latest check, null when none ever ran."""
  musicCoverCheck: MusicCoverCheck
  """Worker only (service token). Claims the item, like musicRetagItem."""
  musicCoverCheckItem(id: Int!): MusicCoverCheckItemDetails!
}

type Mutation {
  """Administrator only."""
  startMusicCoverCheck: MusicCoverCheck!
  """Worker only (service token). `cover` is non-null only when `outcome` is READ."""
  musicCoverCheckItemFinished(
    id: Int!
    outcome: MusicCoverCheckOutcome!
    cover: MusicFileCoverInput
  ): Boolean!

  # New optional argument on two existing worker-only mutations. Null reads as "not read".
  musicTrackFiled(…, cover: MusicFileCoverInput): Boolean!
  musicRetagItemFinished(…, cover: MusicFileCoverInput): Boolean!
}
```

`startMusicCoverCheck` with no library music file creates a check that is already `COMPLETED`, with `total: 0`. It is not an error.
`musicCoverCheckItemFinished` is idempotent: a second report of the same item returns `true` and changes nothing.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| `startMusicCoverCheck` while one is queued or running | `ConflictException`, `error.music.cover_check_running` (new) | `Ya se están revisando las portadas de la biblioteca.` |
| `startMusicCoverCheck` while music is disabled | `ForbiddenException`, `error.media.type_disabled` `{ type: music }` (existing) | `La música está deshabilitada en esta instalación.` |
| `startMusicCoverCheck` or `musicCoverCheck` by a non-administrator | `AdminGuard`'s existing refusal | `web` never offers it |
| `musicCoverCheckItem` or `musicCoverCheckItemFinished` for an item or track that no longer exists, or a claim of a finished item | the refusal `musicRetagItem` gives today | none: the worker abandons the item silently |
| The three service-only operations without the service token | the existing service guard's refusal | none |
| REQ-5's action refused | `retagMusicAlbum`'s existing errors | their existing messages |

### Contract freeze (182)

The SDL above is frozen. What an implementer will want to change and must not:

- **`cover: null` and `cover: { sha256: null }` are different.** The first is "not read", the second is "read, and there is no picture".
  Collapsing them makes a failed read look like a file without a cover, and the album warns or is retagged for nothing.
- **`musicCoverCheckItem` is a query that writes.** It marks the item started, since there is no `…Started` mutation. A repeated claim of an
  item with no outcome must answer the same details, because the worker retries a lost answer.
- **`coverMismatch` says nothing about unread tracks.** An album filed before this feature reads `null` until it is checked (NFR-2).
- **`MusicCoverCheck` has no count of mixed albums** (decision 2), even though `api` could compute it.
- **`musicRetagItemFinished` takes `cover` for any outcome**, not only `RETAGGED`: a file whose audio check failed was written too.
