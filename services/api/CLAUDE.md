# services/api

Rules that outrank this file: `docs/constitution.md`. Agent brief: `.claude/agents/api.md`.
Cross-service boundary: `docs/spec/graphql-contract.md`.

NestJS 11 + Apollo (GraphQL) + Prisma 7 + MariaDB, run only inside Docker — see the root
`CLAUDE.md` for the Docker-first workflow and `bin/` wrappers before running anything here.

This service owns the database and the GraphQL schema for the whole system. There is no `db`
service: a schema change is an `api` change (Constitution, Article III).

## Migrates and seeds itself on boot

`src/main.ts` runs `src/bootstrap/run-migrations.ts` (`prisma migrate deploy` as a child process)
and then `src/database/seed/production-seed.ts` (languages, the administrator user, settings) right
after `assertAuthEnv()` and before `NestFactory.create` — unless `PERCEPTOR_AUTO_MIGRATE=false`. A
rejection logs the exact `docker compose exec` command to resolve it and `process.exit(1)`s before
the process ever reaches `app.listen()`, so the health check never goes green on a half-migrated
database (`049-published-images-install`, REQ-10/NFR-2). `prisma/seeds/index.ts` is the
**development** seed only: it calls `production-seed.ts` first, then the `movie.ts`/
`media-source.ts` fixtures a real installation must never receive.

Since `134`, the administrator seed (`prisma/seeds/users.ts`) creates `ADMIN_USER` only when no
`isAdmin: true` row exists (disabled ones count) and never writes an existing row: with an admin
present it does nothing, and with no admin but a row already holding the `ADMIN_USER` name it logs
one warning and continues booting without promoting or creating anyone.

## GraphQL is code-first

`src/app.module.ts` configures `GraphQLModule.forRoot` with `autoSchemaFile` conditional on
`NODE_ENV`: a file at `src/schema.gql` in development, `true` (in-memory, nothing written) under
`NODE_ENV=production`, because the `prod` image has no `/app/src` to write into.

- The **source of truth** is the TypeScript decorators on resolvers, entities (`@ObjectType`,
  `@Field`, …) and DTOs (`@InputType`, …) under each module's `entities/` and `dto/`.
- `src/schema.gql` is **regenerated on every boot** and marked "DO NOT MODIFY". Never hand-edit it —
  change the decorators.
- `playground`/`introspection` are on outside of `NODE_ENV=production`.

## Validation errors reach the caller as a plain string

`main.ts`'s global `ValidationPipe` has a custom `exceptionFactory`: it throws `BadRequestException`
with a single string — the first `class-validator` constraint message. Nest's default would throw
the raw `ValidationError[]`, which serializes as a generic `"Bad Request Exception"` at the GraphQL
error's top-level `message` and buries the real text under `extensions.originalError.message[0]`.
Every consumer in `services/web/src/actions/*.ts` reads `errors[0].message` directly, so a DTO's
`@MinLength`/`@IsNotEmpty` message reaches the screen unmodified.

## Errors carry a translation key (`018-ui-i18n`)

Every user-facing exception is built through `src/i18n/i18n-error.ts`'s `i18nError.{notFound,
badRequest, conflict, unauthorized, forbidden, serviceUnavailable}(key, params?)` — a thin factory
over Nest's real exception classes (never a parallel hierarchy), whose response body is
`{ message, i18n: { key, params? } }`. `key` is one of the constants in `src/i18n/error-keys.ts`;
`message` is always the English rendering from `src/i18n/messages.en.ts`, `{param}`-interpolated.
`src/i18n/graphql-error.formatter.ts`, wired into `GraphQLModule.forRoot`'s `formatError`, lifts
`i18n` onto the outgoing error's `extensions` — a keyed throw arrives on the wire as
`extensions.i18n = { key, params }`, an un-migrated or genuinely unexpected error passes through
unchanged (no invented key). `main.ts`'s `exceptionFactory` (above) also understands a
`class-validator` `message` option that is itself a key string, rendering it the same way.

This service **only ever produces English** — translating a key into another language is `web`'s
job (`docs/spec/graphql-contract.md` § "UI internationalization" has the full vocabulary and the
error envelope shape). `User.uiLocale`, `Query.supportedLocales` and `Mutation.setUiLocale` exist
so `web` can resolve and persist the active locale. **Since `033-billboard-and-navigation`, `api`
does read `uiLocale` itself** — `PopularMediaService` resolves it (falling back to the `ui_locale`
setting, then `en`) to pick TMDB's `language` for the popular lists, never to translate anything;
every error this service throws is still English-only.

## Prisma 7 via driver adapter

`prisma/schema.prisma` declares `datasource db { provider = "mysql" }` with **no `url`** —
Prisma 7 hard-rejects `datasource.url` inside schema files (`P1012`), so the connection string is
never read from the datasource block. `src/prisma/prisma.service.ts` builds a `PrismaMariaDb`
adapter (`@prisma/adapter-mariadb`) from `process.env.DATABASE_URL` alone and passes it into
`new PrismaClient({ adapter })`, throwing loudly at construction if it is unset — no default, ever.

- `DATABASE_URL` **is** the single source of the connection string for the running app. There is no
  hardcoded fallback (`049-published-images-install` closed that item — see root `CLAUDE.md`).
- The CLI resolves the same variable through a **Prisma config file**, not the datasource block —
  Prisma 7 moved connection URLs there. Two configs exist for two different runtimes:
  `prisma.config.ts` (repo root, TypeScript, `ts-node`+`dotenv`) is what `bin/npm api run
  prisma:migrate` and the dev seed use from a checkout; `prisma/runtime.config.mjs` (plain `.mjs`,
  no TypeScript, no `dotenv`) is what `src/bootstrap/run-migrations.ts` passes via `--config` when
  `api` applies migrations at boot inside the **published** image — that image has no
  `prisma.config.ts` (outside `prisma/`, and `ts-node`/`dotenv` are devDependencies stripped by the
  prod stage's `npm prune --omit=dev`), but it does already receive `prisma/runtime.config.mjs` via the
  existing `COPY --from=builder .../prisma ./prisma` step.
- `PrismaService` implements `OnModuleInit`/`OnModuleDestroy` to `$connect`/`$disconnect`.

## Module map

Every domain module is `<name>.module.ts` + `<name>.resolver.ts` + `<name>.service.ts`, with GraphQL
types in `entities/` and inputs in `dto/`. Follow the neighbours.

- **`auth/`** — JWT + Passport, the authentication boundary for the whole API.
  `guards/jwt-auth.guard.ts` is registered once as `APP_GUARD`, so **every GraphQL operation requires
  a credential by default**. Two `Reflector` decorators carve out exceptions: `@Public()` (only on
  `login`) and `@AllowService()` (the worker/qBittorrent-reachable operations). `auth.types.ts`'s
  `toPrincipal()` decides between a **user** principal (`{type:'user', id, username}`, checked against
  `session.service.ts`'s Redis session record so `logout` can actually revoke a stateless JWT) and a
  **service** principal (`{type:'service', name}` — no id, no expiry, minted by
  `scripts/mint-service-token.ts`, never session-checked). `SessionService` keeps a per-user reverse
  index (`user-sessions:<userId>`) so `revokeAllForUser()` kills every live session at once.
  The guard **short-circuits for non-GraphQL contexts**, so it never touches `/uploads` — that route
  authenticates per-request by ticket. `guards/admin.guard.ts` is applied at class level on
  `UsersResolver` and **re-reads `isAdmin` from the DB on every call** rather than trusting the JWT,
  so a demoted admin stops working on the next request, not at token expiry.
  `scripts/reset-password.ts` is the recovery path — run via `bin/reset-password` in dev or
  `node dist/scripts/reset-password.js <user>` in the prod image, never bare on the host. With no
  argument on a TTY it lists every user (number, username, name, `[admin]`, `[deshabilitado]`) and
  asks for a number and a `¿Confirmar? [s/N]`; with no argument and no TTY it prints usage and exits 1.
  Since `134`, the shared login is admin-only: only when the chosen row has `isAdmin: true` does it
  also push the password to qBittorrent and Prowlarr through `src/shared-login/`, always under the
  login name `ADMIN_USER` (`admin-username.ts`'s `resolveAdminUsername()`, `admin` when unset) whatever
  row was picked (6-character minimum, qBittorrent's limit), and exits 1 unless every target was
  updated; a non-admin reset says the services were not touched and exits 0. The picker and that
  decision are pure, in `src/shared-login/reset-target.ts`.
- **`users/`** — CRUD over `User`, entirely behind `AdminGuard`. `remove()` refuses self-delete and
  refuses deleting the last admin. `update()` refuses self-disable and refuses disabling the last
  *enabled* admin (`{ isAdmin: true, isEnabled: true }` — counting disabled admins would let someone
  lock the app out one disable at a time). A successful disable calls `revokeAllForUser()` in the same
  method. `login()` refuses a disabled user with a distinct message, even on correct credentials.
- **`media/`** — the boundary that turns a `type` argument into a choice of service. Exposes
  `searchMedia(query, type)`, `addMedia(tmdbId, type)` and, since `026-multi-search`,
  `searchAllMedia(query)` — one search across both catalogs, films and series interleaved in the
  catalog's own order. `media-dispatch.service.ts` holds a `Record<MediaType, MediaTypeService>`
  lookup and throws for anything else; `026` added nothing to it. `media-type.interface.ts` is the
  whole contract: `search(query, userId)`, `register(tmdbId, userId)` and, since `026`,
  `cacheAndEnrich(results, userId)` — the best-effort cache write followed by caller-scoped
  ownership enrichment, originally extracted out of each service's `search()` so both the per-type
  entry point and the mixed one ran the identical ordering-critical code. Since
  `088-acquisition-path-unification`, `search`/`cacheAndEnrich` are no longer each service's own
  copy of that code: both `MoviesService`/`ShowsService` delegate to `media/catalog-search.service.ts`'s
  `CatalogSearchService`, parameterized by a `CatalogDescriptor` (TMDB search path, result mapping,
  registered-row lookup) each builds for its own type — the cache-before-enrich ordering now lives
  in one place rather than being a convention each service had to remember. `media-search.service.ts` is the
  fan-out for `searchAllMedia`: one `TmdbClient.searchMulti()` call, group rows by type, one
  `cacheAndEnrich` per type via the existing dispatch, then rebuild the response by walking the
  original ordered rows keyed by `${type}:${id}` — never the bare id, which collides across types.
  Cache **keys** (the per-type Prisma model and the `isShort`/registration lookup inside each
  `CatalogDescriptor`) stay private to each per-type implementation by design; the cache key
  **shape** and the write/enrich ordering are now shared. A third media type costs one new service
  plus one descriptor plus one lookup entry, not an edit to the dispatch. Since `033-billboard-and-navigation`, `popular-media.service.ts` is a third
  fan-out beside `media-search.service.ts`: `PopularMediaService.list(type, userId)` backs the
  `popularMedia` query behind the billboard's two carousels, resolving the caller's UI language
  first, then reading/writing a day-long `tmdb:popular:<type>:<lang>` list cache (via
  `TmdbClient.popular()`) before running the same `cacheAndEnrich` ownership step every other entry
  point uses — the cache write happens strictly before enrichment, same ordering trap as
  `movies/`'s below. A TMDB failure here surfaces as `error.media.catalog_unavailable`
  (`ServiceUnavailableException`), a new key in `error-keys.ts`. Since
  `045-media-type-availability`, `MediaCapabilitiesService` reads the `movies_enabled`/
  `shows_enabled` Settings (`!== 'false'`, an absent row reads as enabled — same idiom as
  `compression_enabled`) and answers `read()`/`isEnabled(type)`/`assertEnabled(type)`/
  `enabledTypes()`. The `mediaCapabilities` query exposes the pair to every authenticated user with
  no `AdminGuard` (the `settings` query stays admin-only — it also holds the TMDB bearer token and
  other credentials this query must never leak). `assertEnabled` gates `searchMedia`, `popularMedia`
  and `addMedia` before the dispatch call, and `searchAll` narrows its rows to the enabled types
  before grouping — never after, since filtering post-`cacheAndEnrich` would still write a disabled
  type's rows into that type's Redis cache. An unrecognised type is left to
  `MediaDispatchService.resolve()`'s own `MEDIA_UNSUPPORTED_TYPE`, not reinterpreted here. Nothing
  downstream of registration is gated — an in-flight download/encode for a type disabled mid-flight
  still finishes (REQ-11). Since `048-shorts-category`, `MediaCapabilitiesService` lives in its own
  `MediaCapabilitiesModule` (imports `SettingsModule` only) rather than being declared directly by
  `MediaModule`, so `MoviesModule` and `ProcessJobsModule` can read the capability without importing
  `MediaModule` itself — `MediaModule` already imports `MoviesModule`, and the reverse import would
  be a Nest circular dependency. **No `forwardRef` anywhere in this split**: the module boundary was
  drawn so none is needed. `read()` gained a third field, `shortsEnabled`
  (`moviesEnabled && map['shorts_enabled'] === 'true'`) — note the `=== 'true'`, the deliberate
  **opposite** of the `!== 'false'` idiom two lines above it, so an install predating this feature
  reads the absent row as *off* rather than growing a category nobody enabled.
  `isShortsEnabled()`/`assertShortsEnabled()` are `shortsEnabled`'s single-purpose twins of
  `isEnabled`/`assertEnabled`, throwing `error.media.shorts_disabled`. Since
  `056-shorts-runtime-classification`, `addMedia` takes no `asShort` argument at all —
  `MoviesService.register()` calls `isShortsEnabled()` before any HTTP and, only when true, reads
  (or tops up and caches) the film's TMDB runtime, classifying anything under
  `SHORT_MAX_RUNTIME_MINUTES` (40) as a short; an absent/`null`/`0` runtime is never a short, and a
  disabled capability sets `isShort: false` with no TMDB call made. `MediaTypeService.register` is
  back to its original two-parameter signature.
- **`movies/`** — CRUD over `Movie`, plus `search`/`register` (implementing `MediaTypeService`) and
  `addTorrentToMovie`/`addMagnetToMovie`, the two entry points into the download pipeline. `Movie` is
  a **shared catalog row** (`tmdbId @unique`, never duplicated) joined to `User` through `UserMovie`.
  Since `117`, `findPage` (the `moviePage` query) returns one clamped page with its counts: one `count` plus one `findMany`, no `include`, ordered `createdAt desc, id desc` (the `id` tie-break is what keeps `skip`/`take` from repeating or dropping a title); `findAll` is untouched.
  Everything user-visible is scoped through that join: `movies`, `search`'s `inLibrary`, and
  `movie(id)` via `findOneFromDb(id, userId)` (a `findFirst` with
  `where: { id, users: { some: { userId } } }`). A `null` from `movie(id)` therefore means "not
  available to you", identically for a missing id and an unowned film. The acquisition mutations
  refuse a film the caller hasn't registered with that same `La película <id> no existe`.
  **Ordering trap:** `cacheAndEnrich` enriches results with `mediaId`/`inLibrary` *after* the Redis
  cache write in `cacheMovies`. That cache key is global across all users — computing ownership
  before it leaks one user's `inLibrary` into every other user's results for 24h
  (`movies.service.spec.ts`, plus `media-search.service.spec.ts` for the mixed-search entry point).
  Since `048-shorts-category`, `Movie.isShort` (`Boolean @default(false)`) follows the exact same
  rule: `enrichWithOwnership` adds it to the same per-request `select`, alongside `mediaId`/
  `inLibrary`, never to the cached shape (`false` for anything unregistered). `findAll` takes an
  optional `isShort` filter applied to the Prisma `where` only when given — omitted/`null` still
  means "every film the caller owns", which is what `/movies` sends while the category is disabled.
  `setShort(id, userId, isShort)` is a single-column update behind the same `findOneFromDb` ownership
  gate every per-title mutation already runs, exposed as `setMovieShort`, guarded by
  `assertEnabled('movie')` then `assertShortsEnabled()` in that order. Since
  `057-content-kind-classification`, `register()` derives `Movie.contentKind` (`ContentKind
  @default(LIVE_ACTION)`) the same top-up-once way it derives `isShort`: the shared cache entry is
  topped up with a single `TmdbClient.details()` call when either `runtime` or `genreIds` is missing
  (one call feeds both derivations), `classifyContentKind()` (`src/media/content-kind.ts`, a plain
  function with no Nest module — the `pipeline-status/` precedent) reads the genre ids, and only for
  an animated title (genre `16`) a second `TmdbClient.keywords()` call disambiguates `ANIME` vs `CGI`.
  Every failure in this path degrades to `LIVE_ACTION` (unreadable genres) or `CGI` (animated but
  unreadable keywords) and never fails registration. `contentKind` never enters the cached object,
  same rule as `isShort`. `setContentKind(id, userId, kind)` follows `setShort`'s exact shape, exposed
  as `setMovieContentKind`. Since `092-film-grain-optimization`, `Movie.grainMode` (`GrainMode
  @default(INHERIT)`, no registration-time derivation — every title starts at `INHERIT`) follows the
  identical shape: `setGrainMode(id, userId, grainMode)` clones `setContentKind`, exposed as
  `setMovieGrainMode`. Since `177-encode-safety`, `Movie.skipEncode`/`Show.skipEncode` follow the same
  path (`setMovieSkipEncode`/`setShowSkipEncode`). `api` never sends the mark itself: `process-jobs/`
  and `downloads/` fold it into `compressionEnabled` (setting on and title not marked, an episode or
  season reading its series').
- **`shows/`** (`showPage`/`findPage` since `117`, same shape as `movies/`'s) — `ShowsService`, `MoviesService`'s structural twin for registration, hydration and
  catalog refresh — **deliberately not factored into a shared base class** for those (see
  `006-media-search/spec.md` § Out of Scope). Since `088-acquisition-path-unification`, the one
  duplication `006` left on the table — `search`/`cacheAndEnrich`/`enrichWithOwnership` — is no
  longer duplicated: both services delegate to `media/catalog-search.service.ts`'s
  `CatalogSearchService` with their own `CatalogDescriptor`, which is what guarantees the
  cache-before-enrich ordering below rather than each service having to remember it independently.
  Same upsert-based idempotent linking, scoped through `UserShow`. `shows` is a per-user
  listing; `show(id)` is `findOneFromDb`'s twin one level deeper, with a nested `include` on
  `seasons`/`episodes` ordered server-side. `Show.status` is a `MediaStatus` in Prisma but crosses
  GraphQL as a plain `String!`, exactly as `Movie.status` does — **do not `registerEnumType` it for
  one type only.** `register()` kicks off a detached, never-awaited hydration (`ShowsService.hydrate`):
  one request for the season list, then one **sequential** request per season (never `Promise.all` —
  TMDB rate-limits), claimed via a Redis `SET … NX` so concurrent registrations fetch once.
  `Show.seasonsSyncedAt` is set only once every season and episode is written; it stays `null` on any
  failure, and the next `register()` retries whenever it is `null`. Since
  `057-content-kind-classification`, `register()` also derives `Show.contentKind` — the same rule as
  the film side, minus a runtime top-up (a series has none): `getCachedShow()`'s fallback fetch is
  topped up with `genreIds` when missing and, unlike its pre-`057` behaviour, cached back
  best-effort (never awaited into the caller's path); `setContentKind` is a plain update with no
  ownership gate of its own — that gate lives in the resolver (`ShowsResolver.setShowContentKind`),
  not the service, following `setShowAudioMandatory`'s existing asymmetry with the film side rather
  than unifying it. Since `092-film-grain-optimization`, `Show.grainMode` (`GrainMode
  @default(INHERIT)`) follows the same shape — `setGrainMode(id, grainMode)` is a plain update, and
  `ShowsResolver.setShowGrainMode` owns the ownership gate, preserving the asymmetry rather than
  unifying it.
- **`languages/`** — the `languages` query (reads the seeded `Language` table, deriving an English
  `name` per `tag` from `language-names.ts`, not stored — `web` renders the localized display name
  via `Intl.DisplayNames` since `018-ui-i18n`; this map is an internal English label, not the UI
  string) plus the per-title preference writes backing
  `setMoviePreferredTrackLanguages`/`setShowPreferredTrackLanguages`. **Since
  `039-per-title-language-split`, every per-title write and read takes a `kind: LanguageTrackKind`**
  (`AUDIO`/`SUBTITLE`, the enum `029-settings-screen-tabs`/`021-user-preferences` already seeded) —
  `UserMovieLanguage`/`UserShowLanguage` are keyed additionally by it
  (`@@id([userId, movieId, languageId, kind])`), and both `set…PreferredTrackLanguagesFor`/
  `find…PreferredTrackLanguagesFor` narrow every `deleteMany`/`createMany`/read `where` to
  `{ userId, movieId, kind }` (or `showId`) — dropping `kind` from a `where` would silently wipe or
  read the caller's *other* kind, not fail. **Since `030-language-regional-variants`, `Language.tag`
  (a unique BCP-47 tag) is the identifier, not `iso2`** — `iso2` stays on the row and in the table but
  is no longer unique, since a base language and its regional variants share it (`es`, `es-419`,
  `es-ES` all carry `iso2: "es"`). `findAll()` omits a base row from the query's result only when
  another row shares its `iso2` — the naive rule "hide any row whose `tag` equals its `iso2`" would
  hide every ordinary language, since `en`'s tag *is* `en`. The validator,
  `validateAndResolveLanguageIds` (public since `029-settings-screen-tabs`, reused by `settings/`'s
  `default_languages` validation), checks a submitted tag against the table `findAll()` reads from
  *before* filtering — a directly-submitted `es` is accepted even though the query never offers it,
  because it is a real row meaning "Spanish, no variant preference." Each write validates every `tag`
  through it, rejects duplicates within one argument, then replaces the whole set atomically
  (`deleteMany` + `createMany` in a `$transaction`). Exported so `movies/` and `shows/` each host their
  own two `@ResolveField()`s, `audioLanguages`/`subtitleLanguages` (replacing the single
  `preferredLanguages` field `039-per-title-language-split` removed, not deprecated) — deliberately
  not centralised. **The per-user global level was removed by `029-settings-screen-tabs`**
  (`setPreferredLanguages`, `User.preferredLanguages` and the old `UserLanguage` table), replaced at
  the time by the installation-wide `default_languages` setting alone (see `settings/` below). **It
  came back with `021-user-preferences`**, reshaped: `UserLanguagePreference` (`preferences/` below),
  split by `kind` from the start, unlike the table `029` removed. Its rows had no encode-time reader
  until `042-encode-global-language-preferences`, which folds each owner's global rows into the same
  merge as the installation default and the per-title preference (`process-jobs/` below) — a
  `/preferences` edit now reaches the next encode of anything that user owns. Neither join table
  (`UserMovieLanguage`/`UserShowLanguage`) changed shape for the tag rework — both still reference
  `Language.id`, so a preference for a variant is the same kind of row a preference for a language
  already was.
  Since `110-audio-variant-detection`, both `Language` builders also set `hasRegionalVariants` from `regionalVariantIso3s()` (every `iso3` shared by two or more region-subtagged rows), so the rule is data-driven, never a hardcoded Spanish check.
- **`media-sources/` scan failure (`065-pipeline-error-resume`)** — `sourceScanFailed` is the second
  service-only mutation: it moves a `READY` source and its film/episode to `ERROR` through the same
  `markScanFailed` the empty-match branch of `sourceScanned` uses, and answers `true` for a source
  that is missing or no longer `READY`.
- **`media-sources/` scan retry (`116-season-scan-write-conflict`)** — `sourceScanned`'s interactive
  transaction runs up to `SCAN_MAX_ATTEMPTS` (3, first attempt included) times, and only when
  `isSnapshotWriteConflict` (`src/prisma/write-conflict.ts`) says so: a `PrismaClientKnownRequestError`
  `P2039` whose `meta.driverAdapterError.cause.originalCode` is `'1020'` (MariaDB 12's
  `innodb_snapshot_isolation=ON` rejecting a read or foreign-key check of a row changed after the
  snapshot). Not `P2034`: Prisma 7's MariaDB adapter maps only deadlock 1213 to it, and retrying
  deadlocks is a separate decision. The per-attempt state (`processJobIdsToQueue`,
  `episodeIdsToRecompute`, `scanFailedTarget`) is created inside `scanTransaction` and returned, never
  hoisted: a rolled-back attempt must leave nothing to enqueue. Exhaustion rethrows the error
  unchanged, so the worker still reports `error.source.scan_failed`.
- **`media-sources/`** — the `MediaSource` row representing one acquisition attempt. `sourceScanned`
  takes `matches: [ScannedMatchInput!]!`, one entry per file the worker resolved (a film or single
  episode reports exactly one, both numbers `null`). The service loads the source with its season's
  episodes, refuses a source targeting nothing, maps a season match to an episode by `episodeNumber`
  (skipping a mismatched `seasonNumber` or an unknown number), and writes `hasUnmatchedFiles` from
  the **video entries only** (`SourceFileInput.isVideo` — the extension list lives once, in the
  worker, on purpose). The `ERROR` branch is reached by `matches: []` **or** by every match resolving
  to nothing. The transaction, the never-reset-a-`ProcessJob`-past-`WAITING` rule and the
  enqueue-after-commit block are load-bearing. Since `052-deselected-torrent-files`,
  `hasUnmatchedFiles` also requires `SourceFileInput.isDownloaded` — a video file the torrent client
  never wrote (deselected in qBittorrent, full announced size, no real content) must not count as
  unmatched, or the cleanup verdict withholds `deleteDownloadPath` forever — and the empty-match
  `ERROR` branch picks `error.source.scan_no_downloaded_video` instead of `error.source.scan_no_video`
  when at least one reported video file was not downloaded. `downloadedFiles(source)` is a
  `@ResolveField`, not eager in `findOne` (NFR-1: one torrent-client call only for a caller that
  asks) — `null` whenever the answer isn't knowable (no `infoHash`, unknown hash, client unreachable
  or rejecting, degraded via the same try/log/return-`null` shape as `downloads/`'s
  `liveInfoForHash()`), otherwise the torrent's selected-and-complete files as paths relative to
  `downloadPath`. `api` never re-derives `isDownloaded` itself and never filters the `files` array it
  receives — the worker owns both the narrowing and the join.
- **`episodes/`** — `MoviesService`'s structural twin one level deeper for ownership: `findOneFromDb`
  scoped through `season.show.users`, plus `addTorrentToEpisode`/`addMagnetToEpisode`. Since
  `088-acquisition-path-unification`, the attach body itself is no longer a twin — it is not here
  at all. Reuses `shows/entities/episode.entity.ts` rather than declaring a second `Episode`.

  **`088` collapsed all three per-target attach implementations (`movies/`, `episodes/`,
  `seasons/`) onto one shared body**, `src/acquisition/attach-source.service.ts`'s
  `AttachSourceService.attach()`: resolve the target and authorize the caller, the
  `COMPLETED`/delivered-source refusal (`force`), the cross-target `infoHash` collision check
  naming whichever target already holds it (a season, a film or a different episode — not just
  "another movie", closing the gap `022-download-status-tags`-era code left), the
  same-target-reuse no-op, the `ERROR`-duplicate reactivation (`060-duplicate-torrent-add`:
  `info()` decides whether qBittorrent still holds it; if so the row keeps its `downloadPath`,
  `start()` runs unless it finished, only `status` plus the error fields change, and a finished
  torrent goes to `DownloadsService.handleTorrentCompleted`; otherwise the old `add()` path runs),
  `add()` before any write, and demotion on `force` after `add()` succeeds. What still differs per
  target is a four-member `AttachTarget` descriptor (`resolve`, `refuse`, `labels`, `column`) each
  service builds for its own type — `MoviesService`/`EpisodesService` keep a thin private
  `attachTorrentSource` wrapper that builds the descriptor and delegates; `SeasonsService` calls
  `AttachSourceService.attach()` directly from each public method, with no wrapper of its own.
  `AcquisitionModule` (imports `SettingsModule`, `DownloadsModule`) is what the three domain modules
  import instead of each owning its own copy of this logic.
- **`seasons/` ordering (`116-season-scan-write-conflict`)** — `finishSeasonUpload` completes
  `titleStatus.recomputeSeason` before `queue.addSourceReady`, like the film and episode upload paths.
  The recompute rewrites every episode of the season; run after the enqueue, it raced the worker's
  scan transaction and MariaDB aborted the scan with 1020. Never move it back behind the enqueue.
- **`seasons/`** — same collapse as `episodes/` above: no private attach body of its own. Two
  mutations as of `059-season-pack-acquisition-ui` — `addMagnetToSeason(seasonId, magnet, force)`
  and `addTorrentToSeason(seasonId, infoHash, urls, releaseTitle, force)` (twin of
  `EpisodesService.addTorrentToEpisode`: resolves a null `infoHash` via `resolveInfoHash` before
  calling `AttachSourceService.attach()`) — both scoped through `season.show.users`, with a
  season-scoped conflict on `MediaSource.seasonId` and the same demote-on-`force` ordering
  (qBittorrent accepts the release first, *then* the previous source is demoted, *then* the
  replacement is created). Since `068` it also owns `startSeasonUpload(seasonId, force)` and `finishSeasonUpload(mediaSourceId)`: an upload session is a season-scoped `MediaSource` (`LOCAL_FOLDER`, `PENDING`, `downloadPath` an empty per-session folder under the downloads root); closing it demotes superseded sources, runs `resolveRace`, flips `PENDING`→`READY` atomically (`updateMany`, so two closes enqueue one scan) and enqueues `addSourceReady` — it writes no episode status. `web` has a UI for both since `059` — see
  `services/web/CLAUDE.md`'s `AcquisitionTarget` section. Its final read is a
  `season.findUniqueOrThrow` that **must `include` the episodes** — `Season.episodes` is non-null, so
  a bare row fails the mutation *after* qBittorrent already accepted the torrent, orphaning the
  download with no `MediaSource` tracking it.
- **`downloads/` resume (`065-pipeline-error-resume`)** — `Download.lastError` and `Download.retryable`
  are filled by `toDownload` from `pipeline-status/`'s `deriveResume`, the same result `downloadStart`
  uses to refuse or dispatch, so the Play button and the mutation cannot disagree. `downloadStart` on
  an `ERROR` source resumes its failed stage (`resumeEncodeStage`, `resumeScanStage`, or the torrent
  restart); every resume calls `remove*` before `add*` (BullMQ keeps failed jobs under their id, so a
  bare `add*` is a silent no-op) and guards each status write on the state it expects. `resolveRace`
  asks `isRaceWinner`, so a `SCANNED` source whose encode failed no longer blocks a new torrent for
  its title.
  Since `091-race-loser-cleanup`, `Download.lostRace` is `toDownload`'s `hasRaceWinner(siblings)` —
  non-null, true exactly when another source of the same target has already won — and
  `downloadStart` throws `error.download.retry_superseded` (409) for such a source, placed after
  `090`'s `retiredAt` guard and after `deriveResume`'s `ERROR`-branch verdict so it never pre-empts
  the more specific `error.download.retry_replaced`.
- **`pipeline-status/`** — since `043-pipeline-status-normalization`, the single derivation behind
  every status a user reads: a plain exported function, no Nest module, no injection.
  `deriveSourceStatus` decides one `MediaSource`'s status from its column, its `ProcessJob` rows
  (reached via `sourceFile → processJob`, since `MediaSource` has no direct job relation) and an
  optional live torrent reading, by REQ-3's six ordered rules — used by `downloads/`. Since
  `053-downloads-panel-repair`, `SourceAltitudeJob`/`DerivedProgress` also carry `encodeSpeed:
  number | null`, surfaced **only** from Rule 3 (mean of the non-null speeds of jobs whose own
  `status === 'ENCODING'`) and `null` from every other rule — so a completed, failed, cancelled or
  not-yet-started job's stored speed is never read, by construction, not by a consumer remembering
  to clear it (REQ-10).
  Since `087-force-replacement-arbitration`, `isDeliveredSource(status, jobs)` sits beside
  `isRaceWinner`, over the same `RaceJob[]` shape: true only for a `SCANNED` source with no job
  still `WAITING`/`QUEUED`/`ENCODING` and at least one `COMPLETED` job — the one shared predicate for
  "this target already holds a working, delivered copy," read by every acquisition guard
  (`movies`/`episodes`/`seasons`/`uploads`) through `DownloadsService.hasDeliveredSource` instead of
  each reimplementing its own notion of "already has something."
  Since `090-replaced-source-not-an-error`, both `isRaceWinner(status, jobs, retiredAt)` and
  `isDeliveredSource(status, jobs, retiredAt)` take a third, optional `retiredAt: Date | null`
  argument (defaulting `null` for the handful of callers not yet wired to pass it) and answer
  `false` unconditionally whenever it is non-null — a retired source is out of play for both
  predicates regardless of what its status/jobs would otherwise say. `ResumeSibling` carries the
  same optional `retiredAt`, so `deriveResume` stops refusing `error.download.retry_superseded`
  against a sibling that only looks like a live winner because it has not been taught about
  retirement.
  Since `091-race-loser-cleanup`, `hasRaceWinner(siblings: ResumeSibling[])` is the one exported
  reader of "someone already won" — `siblings.some((s) => isRaceWinner(s.status, s.jobs, s.retiredAt
  ?? null))`, the exact expression `deriveResume` used to inline. `downloads/`'s `toDownload` calls
  it for `Download.lostRace`, and `downloadStart` calls it for the REQ-6 refusal; neither
  reimplements the check.
  `deriveSourceStatus` (the per-row `/downloads` altitude) is unchanged by any of the title-level
  changes below. `deriveTitleStatus`/`deriveEpisodeStatus` decide one `Movie`/`Episode`'s status as
  the maximum, over an eight-value rank ladder, of each non-`ERROR` source's derived status —
  `ERROR` surfaces **only** from a source/job actually in that state, so a demoted
  (`SOURCE_REPLACED`) sibling can never poison a completed title. Neither groups jobs by source
  (title-level `processJobs` are already denormalized to the film/episode). `MediaSource.status`
  itself is **not** routed through this module — it stays the raw `SourceStatus` column, since the
  worker reads it.
  Since `059-season-pack-acquisition-ui`, it also exports `isLiftedBySeasonPack(sources,
  releaseDate, now)`: true iff some season source is neither `ERROR` nor `SCANNED` and the episode's
  `releaseDate` is non-null and not after `now`. `now` is a parameter rather than read internally,
  keeping the function pure and testable without fake timers. Since `089-status-materialization`,
  `deriveEpisodeStatus` is the only caller (feeding itself the synthetic `{ status: 'QUEUED' }`
  source internally) — `ShowsService`'s detail-page/calendar reads no longer call either function
  at all (REQ-6, below), and the lift's un-write is `title-status/`'s `TitleStatusService.recomputeSeason`
  recomputing every episode of the season fresh, never a value `ShowsService` itself projects.
  Since `089-status-materialization`, `deriveTitleStatus` no longer takes a stored status as
  input — `069`'s REQ-17 posture (ignore a `SCANNED` source and a `COMPLETED` job) is superseded by
  an explicit possession check (`filePath`/`mediaServerPresentAt`, either non-null means
  `COMPLETED`) ahead of the ladder, which is what lets the answer fall as well as rise; a
  projection fed back into its own derivation could previously only ratchet upward, which is how a
  title got stuck reading `DOWNLOADING` forever. `toMediaStatus` is deleted — the ladder's
  eight-value vocabulary is now the stored column's own vocabulary (REQ-5), no translation needed.
  `deriveShowStatus(episodes, now)` joins the module: `COMPLETED` only when every **aired** episode
  (the same aired test `isLiftedBySeasonPack` already uses) is `COMPLETED`; otherwise the ladder
  maximum over the aired episodes, with an individually-`COMPLETED` episode's own contribution
  capped at `DOWNLOADED` in that branch — the cap is what stops an already-finished series from
  reading `COMPLETED` by an older episode's completion alone the moment a new one airs with
  nothing acquired yet (REQ-11/REQ-12). `deriveTitleStatus`/`deriveEpisodeStatus` are still pure and
  still take no live reading; what changed is only what they're fed, never how the ladder itself
  ranks.
- **`title-status/`** — since `089-status-materialization`, the single writer of `Movie.status`,
  `Episode.status` and `Show.status` (REQ-1): `TitleStatusService` exposes
  `recomputeMovie(id)`/`recomputeEpisode(id)`/`recomputeSeason(id)`/`recomputeShow(id)`, each
  notified by **identity only** — no caller passes a status, the service re-reads the target's own
  rows and derives the answer itself through `pipeline-status/`, which is what makes the answer able
  to fall as well as rise. `recomputeEpisode` cascades to its series; `recomputeSeason` recomputes
  every episode of the season first, then the show once, not per episode. `recomputeShow` reads
  only seasons with `seasonNumber` not 0 (REQ-14): a special has its own status but never counts
  toward the series' — the same line `acquire-episodes` draws for `073`. Since REQ-15, a title in
  possession reads the work in flight on its own sources and jobs instead of `COMPLETED` (a possessed
  aired episode also counts its season's unscanned pack, at the pack's own status); a failed
  replacement leaves it `COMPLETED`. `pipeline-status/`'s `hasPossession`/`POSSESSION_WHERE` is the
  one spelling of "holds a file", and the `087` `force` guards and `054`'s orphan recovery use it
  rather than `status === 'COMPLETED'` (REQ-16). Every write is a guarded
  `updateMany` naming the status it expects to replace (NFR-2, following
  `media-server-reconcile.service.ts`'s existing convention); a missing target is a silent no-op.
  `TitleStatusModule` imports only `PrismaModule` — nothing injects into it, so the Nest graph stays
  a tree with this module as a leaf every domain service can safely depend on. Every former literal
  status write across `movies/`, `episodes/`, `media-sources/`, `uploads/`, `downloads/`,
  `process-jobs/` and `seasons/` now calls one of these four methods instead — `grep -rn "status:
  *'DOWNLOADING'\|status: *'ENCODING'" services/api/src --include=*.ts | grep -v spec.ts` finds none
  left outside this module and `pipeline-status/`'s own pure return values. `ShowStatusSweepService`
  lives in this module too: an `@Cron(EVERY_HOUR)` provider, armed unconditionally at boot (NestJS's
  `ScheduleModule.forRoot()` is registered `global: true` in `scheduler.module.ts`, so this has
  nothing to do with the opt-in `schedule_<id>_enabled` Settings rows the scheduler's own
  `SCHEDULED_TASKS` gate on) that recomputes the series of any episode whose `releaseDate` fell in
  the last two hours — the mechanism that makes a series stop reading `COMPLETED` within a day of
  its next episode airing (REQ-12) independent of whether the user ever enabled a scheduled task.
  `scripts/recompute-statuses.ts` is the backfill/un-stick path: it walks every `Movie`, `Episode`
  and `Show` through this service, idempotent by construction since it derives only from rows never
  from a previous run's output — wired into `src/main.ts`'s existing `PERCEPTOR_AUTO_MIGRATE` boot
  block, right after the production seed, so it runs unconditionally on every boot rather than
  needing a human to run it by hand (NFR-3).
- **`calendar/`** — since `062-release-calendar`, the read-only `calendar(from, to)` query behind
  `web`'s `/calendar`. `CalendarService` composes `MoviesService.findReleasedBetween` and
  `ShowsService.findEpisodesReleasedBetween` (no Prisma of its own), filters by `MediaCapabilitiesService`
  (a disabled type is dropped, never refused), and groups episodes per series, season and UTC day in
  `group-episodes.ts`. `calendar-range.ts` owns the only date parsing: `YYYY-MM-DD` in, an inclusive
  `to` turned into an exclusive UTC bound once, at most 62 days. The per-episode status comes from
  `deriveEpisodeStatus` in `pipeline-status/`, extracted from `ShowsService.deriveSeasonEpisodeStatuses`
  so the calendar and the detail page can never disagree on an episode. Since `093-movie-release-dates-display`, a film is no longer one entry on `releaseDate`: `movie-release-days.ts` (pure, beside `group-episodes.ts`) expands it into one entry per distinct in-range day among its three typed dates, each tagged with `releaseTypes` (fixed order theatrical, digital, physical; `[]` for the fallback; `null` on episodes). Typed dates win — a film with at least one is never also listed on `releaseDate` — and the fallback applies only when all three are `NULL`. `MoviesService.findReleasedBetween` is an `OR` over `releaseDate` and the three typed columns, so the range stays bounded; `(mediaId, date)` is unique per film entry.
- **`downloads/` scan resume ordering (`116-season-scan-write-conflict`)** — Play on a source whose
  failed stage is `SCAN` recomputes the target inside `resumeScanStage`, after `removeSourceReady` and
  before `addSourceReady`, and `resumeErroredSource` skips its trailing `recomputeStatus` only when
  that returned `true`; the ENCODE and DOWNLOAD stages keep the trailing recompute. A recompute that
  throws there rolls the source back to `ERROR` with `retry_enqueue_failed`, like an enqueue failure.
- **`downloads/` music delegation (`126-youtube-music-acquisition`)** — a `YOUTUBE_MUSIC` source
  (`MediaSource.musicAlbumId`, no movie/episode/season) never enters the torrent path.
  `downloadStart`/`downloadStop`/`downloadDelete` ask `MusicAcquisitionService.isMusicSource` first and
  delegate to its `start`/`stop`/`delete` before `findOwnedSource` runs, which would answer
  `source.not_found` to the owner. `downloads()` reads video sources with
  `where: { musicAlbumId: null }` (since `131`, a music torrent has a `TORRENT_*` kind, so `kind` no
  longer separates music from video; `writeBackLiveStates` carries the same filter) and appends
  `downloadsForMusic(userId)`, and
  `activeDownloadCount` keys a music row as `music:<albumId>`. Since `131`, `isMusicSource` is keyed
  on `musicAlbumId` (any kind), so the three controls reach a music torrent too, and
  `handleTorrentCompleted` hands a source with `musicAlbumId` to `MusicTorrentService.completed`
  before any video branch runs. The dependency points one way:
  `downloads/` imports `music-acquisition/`, never the reverse. Every other `mediaSource` reader in
  `downloads/`, `process-jobs/`, `title-status/`, `uploads/`, `subtitle-embed/` and `scheduler/` is
  scoped by `movieId`/`episodeId`/`seasonId`/`infoHash` or by id and needs no filter. A new
  unscoped reader must exclude music rows or it projects an empty, unowned row.
- **`downloads/`** — `torrentCompleted`, called by qBittorrent's AutoRun hook. Matches **exclusively
  by infoHash** and silently ignores unknown hashes by design. An episode-owned source moves its
  `Episode` to `ENCODING` just as a movie-owned one does; a source already `ERROR` (superseded by a
  `force` replacement) is left untouched.
  Since `135-torrent-completed-verify-completion`, `torrentCompleted` is service-only (a local
  `assertService` refuses a user principal with `error.auth.unauthenticated`, since
  `@AllowService()` alone widens the guard) and goes through `handleHookCompletion`, which first
  reads that one torrent (`QbittorrentClient.infoByHash`, the `hashes` filter on `torrents/info`,
  same mapping as `info()`; the full list when the filter finds nothing, for a hybrid torrent).
  Since `181-hybrid-torrent-hash`, the stored hash is always the v1 infohash and only
  `clients/torrent/client.ts` knows qBittorrent's own id, which for a hybrid (v1 + v2) torrent is the
  truncated v2 hash: rows come back under `infohash_v1`, and every call that names a torrent lists
  them first to translate, because qBittorrent answers 200 and does nothing for an id it does not
  know. A new client method that takes a hash must go through `clientIds`. Only `state === 'READY'` delegates to the unchanged
  `handleTorrentCompleted`; unfinished or not held answers
  `ignorado: <hash> no figura terminado en el cliente de torrents` and writes nothing (video and
  music alike); an unreadable client is logged once as "accepted unverified" and delegates. The
  try/catch wraps only the read. The internal callers (`writeBackLiveStates`, `AttachSourceService`'s
  reactivation, the music progress sync) still call `handleTorrentCompleted`/`completedTorrent`
  directly and never pay a second read.
  Since `022-download-status-tags` this module also owns the user-facing read/control surface:
  `movieDownloads`/`showDownloads` (DB-first, scoped through the same ownership clause
  `movies/`/`shows/` use, written locally rather than imported — deliberate, see
  `010`'s triplication precedent) joined to one `torrents/info?tag=` read per title, and
  `downloadStart`/`downloadStop`/`downloadDelete`. `downloadStart`/`downloadStop` still refuse a
  source with no `infoHash` (a `LOCAL_FILE` upload) with `DOWNLOAD_NOT_A_TORRENT` before any client
  call. Since `047-source-deletion`, `downloadDelete` no longer does — it accepts any owned source,
  torrent or upload, and is the orchestrator for the whole unwind: the torrent client (only if
  `infoHash` is set, the one step that can fail the mutation), a Redis `encode:cancel` publish plus
  a queue withdrawal per `ProcessJob`, the source's downloads-side residue deleted from disk
  (confined to the downloads root via `MediaRootsService.isInsideRoot`), the row (Prisma cascades
  take `SourceFile`/`ProcessJob` with it), then the target's status recomputed from what remains —
  never walking a title with `filePath` already set backwards. The library itself is never touched
  (constitution Article XII). Since `064-global-downloads-page`, `downloads` returns every source of
  every title, unscoped and unpaginated, in one untagged `torrents/info` read, and
  `activeDownloadCount` counts distinct titles (`movie:<id>`/`show:<id>`) over that same row list
  whose derived status is in the module-level `ACTIVE_STATUSES` (`PAUSED` excluded), so the badge
  cannot drift from the page. Every reader and the start/stop mutations build a row through one
  `projectTarget()` (`label`, `seasonNumber`, `showId`, `showTitle`, `owned`), where `owned` is the
  caller's presence in the title's `users`. `DownloadsService`
  also exposes the shared race arbiter, `resolveRace(mediaSourceId)`: called from
  `torrentCompleted` **and** from `uploads/uploads.service.ts`'s `onUploadFinish` — a tus upload
  competes in the same race as any torrent of its target and never passes through this module any
  other way. Given a winner, every non-terminal sibling of the same target (`movieId`/`episodeId`/
  `seasonId`, **never** by tag) is stopped and moved to `PAUSED`, unless a sibling already reached
  `READY`/`SCANNED` first. Since `087-force-replacement-arbitration`, that case is no longer a silent
  no-op: `resolveRace` returns `{ outcome: 'WON' | 'SUPERSEDED' | 'IGNORED', message }` (`message`
  byte-identical to what each branch returned before `087` — it is still `torrentCompleted`'s
  response body) and, on `SUPERSEDED`, writes the loser to `ERROR`/`error.source.superseded` and
  stops its torrent (best-effort, logged on failure) before returning — closing the gap where a
  source that lost the race to an already-finished sibling sat in `DOWNLOADING` forever with nothing
  ever marking it failed. `resumeScanStage` reads this outcome too, rather than discarding it, so it
  never re-enqueues a source the arbiter just demoted.
  Since `091-race-loser-cleanup`, the loser sweep itself lives here, not in `process-jobs/`:
  `unwindLosingSiblings(winner)` loads the winner's siblings, keeps only the ones that are neither
  delivered (`isDeliveredSource`) nor retired (`retiredAt` non-null), removes their torrents in one
  batched call (a torrent-client failure is logged and swallowed, never aborting the rest — the
  failure must not orphan a row), unwinds each through the existing per-source `unwindSource`, and
  recomputes the target once. `process-jobs/`'s `downloadRemove` calls it in the winner's own
  cleanup, regardless of whether the winner itself has an `infoHash` — the old `&& infoHash` gate on
  the worker's call into `downloadRemove` was the bug this closed (see `services/worker/CLAUDE.md`).
  `DownloadsService` also exposes two helpers every acquisition entry point shares instead of
  reimplementing its own demotion: `hasDeliveredSource(target)` and
  `demoteDeliveredSources(target, reason)`, both over the `{ movieId } | { episodeId } | { seasonId }`
  union, both driven by `isDeliveredSource` (`pipeline-status/`, below) — replacing three divergent,
  independently-wrong demotions (`movies.service.ts` had none at all; `episodes.service.ts`'s old
  `demoteActive` also caught a merely-downloading sibling; `seasons.service.ts`'s old
  `demoteActiveSources` did the same, season-scoped).
  Since `090-replaced-source-not-an-error`, `demoteDeliveredSources` no longer writes
  `ERROR`/`error.source.replaced` at all — it stamps `MediaSource.retiredAt` instead, leaving
  `status` untouched (a retired source typically still reads `COMPLETED`/`SCANNED` via the title's
  own possession or `pipeline-status/`'s Rule 2). Both it and `hasDeliveredSource` filter their
  candidate `where` to `retiredAt: null`, so an already-retired row is never retired twice.
  `resolveRace`'s `alreadyWon` check now passes each sibling's `retiredAt` into `isRaceWinner`
  (the feature's highest-risk line — a retired sibling must never again read as a live race
  winner, or the real replacement gets wrongly written `SUPERSEDED`), and `downloadStart` refuses
  a retired source outright with `error.download.retry_replaced` (`409`, the same key
  `resumeErroredSource` already used for a different case) before any torrent-client call — a
  retired row is `SCANNED`, not `ERROR`, so that resume branch would never have caught it.
  `attach-source.service.ts`'s `060` reactivation path now also treats a retired row as
  reactivatable (never `UNCHANGED`) and clears `retiredAt` in the same write that returns the row
  to `QUEUED` — the single way back from retirement, atomic with the status flip (NFR-3). Only a
  source that **never delivered** — still mid-encode, or `SCANNED` with no `COMPLETED` job — keeps
  the old `ERROR`/`error.source.replaced` write; `uploads/`'s `demoteSupersededSources` splits its
  candidates between the two paths rather than treating every superseded source alike.
  Since `043-pipeline-status-normalization`, `Download.status`/`downloadProgress`/`encodeProgress`/
  `compressionEnabled` are produced by `pipeline-status/`'s `deriveSourceStatus` rather than copying
  `source.status` — `toDownload` loads every listed source's `ProcessJob` rows in one query (grouped
  by `mediaSourceId`, never per-row) and reads `compression_enabled` once per request alongside the
  existing `torrents/info?tag=` call. `downloadStart`/`downloadStop` also write `QUEUED`/`PAUSED` to
  the `MediaSource` row (REQ-7), guarded via `updateMany`'s `where` to the non-terminal statuses only
  — so a manual pause is visible to a reader with no live torrent data, and resuming an
  already-finished download can never regress it. Since `089-status-materialization`,
  `Movie.status`/`Episode.status` are read straight off the column on the wire (REQ-6) — the write
  side is `title-status/`'s job, not this resolver's. `MediaSource.status` is unchanged (see
  `pipeline-status/` above). That same feature also closed the gap where a live torrent read only
  ever persisted the one row a caller explicitly asked about: `liveInfoByHash`
  (`movieDownloads`/`showDownloads`/`downloads`) and `liveInfoForHash`
  (`downloadStart`/`downloadStop`/`downloadDelete`) both call `writeBackLiveStates` on **every**
  row their one existing `torrents/info` read already returned (REQ-7 — no new torrent-client call,
  NFR-1), through the same `writeStatusIfNonTerminal` guard, and only recompute the title of a row
  whose write actually changed something — so fifty unchanged rows on a `/downloads` load trigger
  zero recomputes, not fifty. Since
  `053-downloads-panel-repair`, `liveFor`/`liveInfoForHash` lowercase both sides of every join
  against the torrent client's reported hash — `MediaSource.infoHash` can be stored either case
  (an indexer-sourced row used to be written uppercase; a legacy row may still be), qBittorrent
  reports and accepts lowercase only, and MariaDB's case-insensitive collation hid the mismatch
  from every SQL check while the in-memory join kept missing. `clients/indexer/client.ts` and
  `clients/torrent/client.ts`'s `clientIds` (`normalizeHashes` until `181`) now also write/compare lowercase at the source.
- **`process-jobs/`** — the `ProcessJob` lifecycle: `sourceScanned` → encode queued →
  `encodeCompleted`. Resolves `outputRoot` and `downloadsRoot` for the worker; `downloadsRoot` is
  `resolveFromRoot('downloads', '.')` — the **root itself**, not `path_downloads`, because a torrent's
  save path and a tus upload's staging directory sit under different segments of it.
  `resolveOutputRoot`'s film arm is the single place a film's destination is decided: since
  `048-shorts-category`, it resolves from `path_shorts` instead of `path_movies` when
  `movie.isShort && await mediaCapabilities.isShortsEnabled()`, imports `MediaCapabilitiesModule` for
  the check, and adds no lock and no snapshot of the flag — a job whose details were already handed
  out keeps whatever root it was given at that moment (REQ-13). The episode arm is untouched; a
  short is `Movie`-only, never a `Show`/`Episode` concept.
  `encodeCompleted` returns `EncodeCompletedResult` (`message`, `removeTorrent`, `deleteInputFile`,
  `deleteDownloadPath`): the cleanup verdict for the job that just finished, computed from its sibling
  jobs (a season pack shares one `MediaSource` across many jobs) and the source's
  `hasUnmatchedFiles`. A one-job source always resolves to `(true, false, true)`; a season pack's
  episodes withhold `removeTorrent`/`deleteDownloadPath` until the **last** job finishes, whatever the
  others ended as — full verdict table in `docs/spec/graphql-contract.md` § 013. `downloadRemove`
  takes `deleteFiles: Boolean = true`; the cleanup pipeline is the one caller passing `false`, since
  the worker's `cleanup-source.ts` owns every filesystem deletion.
  **Both `encodeCompleted` and `encodeFailed` are safe to receive more than once for the same job**
  (`038-encode-report-durability`, REQ-5) — the worker retries a report it could not deliver (`api`
  unreachable), so a second delivery must not double-notify the media server or re-derive a
  different verdict. Each reads the job (and its source's `status`) before writing: a repeat of an
  already-`COMPLETED` job with the same `outputFilePath` skips `notifyCreated` and the title update
  but still recomputes and returns the cleanup verdict, since the worker's first delivery may never
  have arrived. A job whose source has since been demoted to `ERROR` (REQ-8, see `uploads/` above)
  writes the `ProcessJob` row as normal but skips the `movie`/`episode` update entirely on **both**
  mutations — a demoted source's late outcome, success or failure, must not move the title the
  winner is still encoding.
  Since `053-downloads-panel-repair`, `encodeProgress` also takes an optional `speed: Float` —
  FFmpeg's own realtime multiplier, forwarded by the worker on the same throttled report — and
  persists it as `ProcessJob.encodeSpeed`; a non-finite or negative value is coerced to `null`,
  never rejected (a bad speed must not fail a report). `encodeCompleted`/`encodeFailed` both null
  it out, belt-and-braces on top of `pipeline-status/`'s Rule-3-only derivation below.
  Since `054-interrupted-encode-recovery`, this module also owns `encodeWorkerStarted` — the
  **first service-only mutation in the schema** (`@AllowService()` plus an explicit
  `principal.type !== 'service'` rejection, since `@AllowService()` alone widens the guard rather
  than narrowing it) — and the reconciliation it triggers,
  `ProcessJobsService.reconcileOrphanedEncodes()`. Called once by the worker's own boot, never by
  `api`'s (an `api`-boot sweep would reset a live encode across a routine `docker compose restart
  api`): every `ProcessJob` still `ENCODING` at that moment is either skipped (its `MediaSource` is
  gone, demoted to `ERROR`, or its target already holds a `COMPLETED` file from a different,
  winning source), failed with `error.processJob.recovery_exhausted` (its one-time
  `ProcessJob.recoveryCount` allowance is already spent — a constant, `RECOVERY_ALLOWANCE = 1`, not
  a Setting), or requeued (`recoveryCount` incremented, `progress`/`encodeSpeed` reset, `WAITING`
  committed, then `removeEncode` **before** `addEncode` — reusing the exact ordering, and the exact
  reason, `sourceScanned`'s tail below already established: `addEncode` derives the same
  `job-<processJobId>` id `removeEncode` does, so skipping the withdrawal makes the re-add a silent
  BullMQ no-op). `EncodeQueueService.addEncode` also carries a small retry policy since `054`
  (`attempts: 2`, a 5-minute `backoff`) for the narrower case of a stall BullMQ's own heartbeat
  detects while the worker's container survives — see `docs/spec/graphql-contract.md` for why that
  policy depends on the worker classifying cancellation and diagnosed failures as non-retryable
  first.
  Since `057-content-kind-classification`, `getEncodeJobDetails` also resolves `contentKind`
  (`ContentKind!`, replacing a write-only `isLiveAction` boolean): the film arm reads
  `movie.contentKind` directly, the episode arm reads its **series'** `contentKind` — an episode is
  never classified on its own.
  Since `092-film-grain-optimization`, it also resolves `grainMode` (`EffectiveGrainMode!`) off the
  same `settingsMap` already read for `compressionEnabled`/`compressionResolution` (no new query):
  the film arm passes `movie.grainMode` into `resolveEffectiveGrainMode`, the episode arm passes its
  **series'** `show.grainMode` — the same no-per-episode-override rule `contentKind` already
  established. The resolved value is never snapshotted onto `ProcessJob`.
  `getEncodeJobDetails` resolves four fields, an audio pair and a subtitle pair — since
  `039-per-title-language-split` this is no longer one merged list: `allowedAudioLanguagesIso3`/
  `allowedAudioLanguageTags` and `allowedSubtitleLanguagesIso3`/`allowedSubtitleLanguageTags`. Each
  pair is the title's original language, plus the union of the installation-wide `default_languages`
  setting (unsplit — the same setting seeds both pairs), plus every owner's global
  `UserLanguagePreference` **of that kind** (`042-encode-global-language-preferences`), plus every
  owner's per-title preference **of that kind only**, deduplicated. **This is the one place the merge
  happens** — `Movie.audioLanguages`/`subtitleLanguages` and the `Show` twins deliberately return only
  the calling user's own per-title list, per kind, never the global one (`042` REQ-6). Since
  `030-language-regional-variants`, `resolveOriginalLanguage(iso2)` resolves a title's TMDB
  `originalLanguage` to `{ tag, iso3 }` via a single lookup **keyed by `tag`, not `iso2`** — a base
  row's tag is its ISO-639-1 code by construction, so this is exact where `findFirst` on the now
  non-unique `iso2` would not be: it could return a variant row for an ordinary Spanish-original title.
  `collectAllowedLanguages` produces all four fields from **one walk** building four `Set`s — original
  language and every `default_languages` entry seed all four unconditionally, each owner's global and
  per-title rows each seed only the pair matching their `kind`, through the same branch — one merge,
  not two (or four) that can drift apart. The global rows ride along on the same `userMovie`/`userShow`
  `findMany` that already fetches the per-title rows (`user: { select: { languages: {…} } }`, the
  `UserLanguagePreference` back-relation on `User`), so this costs no extra query — resolved fresh on
  every `getEncodeJobDetails` call, so a `/preferences` edit applies to anything encoded afterwards
  with no backfill. `resolveDefaultLanguages` (the renamed `resolveDefaultLanguagesIso3`) looks the
  setting's stored tags up **by `tag`**; left on `iso2` it would silently match nothing, since
  `default_languages` now stores tags. The tag lists exist so the variant survives the collapse to
  `iso3` (`es-419`/`es-ES` both resolve to `spa`); the worker has read them since
  `031-worker-language-variants`, now split per kind and routed to `getAudioParams`/`getSubtitleParams`
  respectively (`services/worker/CLAUDE.md`).
  Since `110-audio-variant-detection`, `EncodeJobDetails.audioVariantDetection` is the effective opt-in, computed in `collectAllowedLanguages` from the same owner rows: `true` when some owner has `User.audioVariantDetection` on and their audio languages (global plus per-title) include an `iso3` from `regionalVariantIso3s()`. It is not combined with `compressionEnabled`; the worker gates it, and the verdict never comes back to `api` (it lives in the worker's Redis verdict store).
- **`ffprobe-logs/`** — an append-only diagnostic log: one row per `ffprobe` the worker runs, holding
  the probed path and the raw JSON as an opaque `MediumText` string this service never parses.
  `recordFfprobe` is the worker's write path and carries `@AllowService()`; `ffprobeLogs`,
  `ffprobeLog` and `deleteFfprobeLog` carry `@UseGuards(AdminGuard)` **per method**.
  **Do not lift `AdminGuard` to class level the way `UsersResolver` does it** — it rejects any
  principal whose `type !== 'user'`, so at class level it would also reject the worker on
  `recordFfprobe`, and the worker swallows that rejection by design (`023-ffprobe-log` NFR-1). The
  table would stay empty forever with no error anywhere. `ffprobe-logs.resolver.spec.ts` asserts the
  split off the metadata Nest actually resolves, reading the class **and** method targets, because
  nothing at runtime would surface the mistake. The model has **no relation** to `ProcessJob` or
  `MediaSource` on purpose: a cascade would delete the evidence along with the media, and the file
  path is the only (deliberately weak) join key.
- **`settings/`** — key/value settings with a typed catalog in `settings.catalog.ts` and server-side
  validation in `updateMany`. Since `140`, `discogs_token` is masked by the resolver (`stored` or empty) in `settings`/`updateSettings`, and `updateMany` skips an entry whose value is `stored`. Since `029-settings-screen-tabs`, `settings`/`updateSettings` carry
  `@UseGuards(AdminGuard)` **per method** (the `ffprobe-logs.resolver.ts` split, not
  `UsersResolver`'s class-level form), and a third method, `@Public() defaultUiLocale`, deliberately
  sits outside that guard — `web` reads it while rendering `/login`, before it knows who is asking.
  Since `096-date-format`, `date_month_first` (`kind: 'boolean'`, seeded `""` = unset) is the installation's date order, read through `defaultDateMonthFirst` — **authenticated, not `@Public()`** (no anonymous page shows a date, so there is no reason to widen that surface) and no `AdminGuard` (every user's dashboard reads it). It maps only the literal `"true"`/`"false"` and answers `null` for anything else, `""` included — never `false`, which would force day-first on every user who never chose. `User.dateMonthFirst` is the per-user nullable twin, written by `setDateMonthFirst` beside `setUiLocale`.
  The catalog's newest keys are `ui_locale` (an ordinary `kind: 'enum'` entry, options from
  `SUPPORTED_LOCALES`) and `default_languages` (a new `kind: 'languages'`, delegating to
  `LanguagesService.validateAndResolveLanguageIds` — the installation-wide replacement for the old
  per-user global language preference; see `languages/` and `process-jobs/`), plus
  `compression_enabled` (`kind: 'boolean'`, seeded `"true"` — `032-optional-compression`, beside
  `movies_enabled`/`shows_enabled`), and `kind: 'cron'` (`035-scheduled-tasks`, validated via
  `CronTime` from the `cron` package), which the eight `schedule_<id>_enabled`/`schedule_<id>_cron`
  rows use — see `scheduler/` below for what reads them. It is not read by any resolver directly: `ProcessJobsService`
  reads it off `SettingsService.getMap()` and flattens it onto `EncodeJobDetails.compressionEnabled`
  at query time, since the worker authenticates as a service principal and cannot call the
  admin-only `settings` query itself. Since `058-compression-resolution`, `compression_resolution`
  (`kind: 'enum'` over `COMPRESSION_RESOLUTIONS` — `4k`/`1080p`/`720p`/`480p`/`360p`) rides the same
  `getMap()` call onto `EncodeJobDetails.compressionResolution`, resolved at the same query-time
  moment as `compressionEnabled`: the raw row if it is one of the five values, else
  `DEFAULT_COMPRESSION_RESOLUTION` (`'1080p'`) — a missing or hand-edited-invalid row never fails the
  query. Since `070-subtitle-format-selection`, five `subtitles_*` rows (a new `enum_list` `SettingKind`, which validates, dedupes and stores catalog order; `""` is a valid empty list) are resolved by the pure `resolveAllowedSubtitleFormats` (`settings/subtitle-formats.ts`) onto `EncodeJobDetails.allowedSubtitleFormats`, and the seed does not back-fill the two list rows when empty. Since `092-film-grain-optimization`, `grain_auto_enabled` (`kind: 'boolean'`, seeded `"false"`) is resolved — together with a title's own `Movie.grainMode`/`Show.grainMode` — by the pure `resolveEffectiveGrainMode` (`settings/grain-mode.ts`) onto `EncodeJobDetails.grainMode`: a title's explicit `ON`/`OFF` wins outright, `INHERIT` becomes `AUTO` only when the row reads the literal string `"true"` (never `!== "false"`), else `OFF`. Since `098-dub-card-tail-trim`, `dub_trim_enabled` (`kind: 'boolean'`, seeded `"false"`) is read straight onto `EncodeJobDetails.dubTrimEnabled` (only the literal `"true"` is true, not combined with `compressionEnabled`). Since `099-stream-end-trim`, `stream_end_trim_enabled` (`kind: 'boolean'`, seeded `"false"`) is read the same way onto `EncodeJobDetails.streamEndTrimEnabled`, independent of `dubTrimEnabled`. Three more rows — `media_server_index_state`,
  `media_server_index_synced_at`, `media_server_index_count` (`034-jellyfin-library-reconciliation`)
  — are seeded but **absent from `settings.catalog.ts`**, the same non-editable treatment as
  `torrent_port`: they are state the system writes about the media-server index rebuild, not
  configuration a person sets, so `updateSettings` rejects a write to any of them with
  `error.setting.not_editable`. `MediaServerIndexService` reads and writes them through
  `prisma.setting` directly, never through `SettingsService`.
- **`preferences/`** (`021-user-preferences`, torrent-group ABM added by `044-settings-screen-polish`)
  — the caller's own settings, distinct from `settings/`'s installation-wide config: `Query.preferences`,
  `Query.torrentGroups` (no longer scoped — the catalog is one flat list, offered on both the movies
  and series tabs), `Mutation.setAllowCinemaReleases`/`setPreferredTrackLanguages`/
  `setPreferredTorrentGroups`/`setAudioMandatory`, all self-only (no operation takes a user id; every
  one carries the same explicit `principal.type !== 'user'` guard `auth.resolver.ts` uses, never
  `@AllowService()`). **The *Audio mandatory* flag has three independent scopes, not one** —
  `User.audioMandatory` (this module's `setAudioMandatory`, twin of `setAllowCinemaReleases`),
  `UserMovie.audioMandatory` (`movies/`'s `setMovieAudioMandatory`) and `UserShow.audioMandatory`
  (`shows/`'s `setShowAudioMandatory`), each its own column on its own ownership row, default `false`,
  written by a plain `update` (never an `upsert` — a row that passed the mutation's ownership check
  already exists). **Nothing reads any of the three** — `EncodeJobDetails` gains no field for it and
  `process-jobs/` never imports it; the flag is inert by requirement, not by omission (see
  `docs/spec/graphql-contract.md` § "The *Audio mandatory* flag is inert by design").
  Since `137`, `UserMovie`/`UserShow.allowMissingOriginalAudio` (default `false`, migration
  `user_title_allow_missing_original_audio`) is an `audioMandatory` twin that **is** read:
  `movies/`/`shows/` own `findAllowMissingOriginalAudioFor`/`setAllowMissingOriginalAudioFor`, the
  `Movie`/`Show.allowMissingOriginalAudio` field resolvers and `setMovieAllowMissingOriginalAudio`/
  `setShowAllowMissingOriginalAudio` (user principal, `assertEnabled`, then the ownership read in the
  resolver for both, unlike the twins), and `process-jobs/`'s `collectAllowedLanguages` selects it in
  both merges and ORs it over owners onto `EncodeJobDetails.allowMissingOriginalAudio`.
  `PreferencesService.setAllowCinemaReleases` delegates the write to `UsersService`, then re-reads;
  `setPreferredTorrentGroupsFor` is the one write this module owns directly — it resolves every id
  against `torrent_groups` before any write (`TORRENT_GROUP_NOT_FOUND`/`_DUPLICATED`, each leaving the
  stored set untouched; the old `_WRONG_SCOPE` rejection is gone — any catalog id is valid for either
  scope now), then replaces inside a `$transaction` whose `deleteMany` is narrowed to the caller **and**
  the scope directly on `user_torrent_groups.scope` — `044` moved the scope column off `TorrentGroup`
  (which only ever meant "one release-group name, admin-managed") onto `UserTorrentGroup` (a per-user,
  per-scope selection), since the same physical group can be someone's Movies pick and someone else's
  (or the same user's) Series pick. **`createTorrentGroup`/`deleteTorrentGroup`** (`044`) are this
  module's first non-self operations — both `@UseGuards(AdminGuard)`, building the catalog every other
  operation here reads from; `torrentGroups` itself stays `JwtAuthGuard`-only since any authenticated
  user needs to read the catalog to pick from it. The language half is not here:
  `setPreferredTrackLanguagesFor`/`findPreferredTrackLanguagesFor` live on `LanguagesService`, beside
  the per-title pairs, narrowed to `{ userId, kind }` for the same reason. Imports `LanguagesModule`
  and `UsersModule` (which now `exports: [UsersService]` for this).
  Since `110-audio-variant-detection`, `UserPreferences.audioVariantDetection` and the self-only `setAudioVariantDetection` mutation (`UsersService.setAudioVariantDetection`, column `User.audioVariantDetection`, default `false`) follow the `setSubtitleSearch` pattern; `true` is stored even when the caller has no language with variants, where it is simply inert.
- **`media-roots/`** — the two declared roots and every path translation. See below.
- **`environment/`** (`055-environment-panel`) — a leaf module reporting how this installation is
  reachable, read-only, admin-only. Copies `media-roots/`'s factory-behind-a-token shape
  (`ENVIRONMENT_CONFIG`) so the spec can inject a fixture without mutating `process.env`, and the
  `ffprobe-logs.resolver.ts` per-method `@UseGuards(AdminGuard)` split. The allowlist read from
  `process.env` is exactly `USE_TRAEFIK`, `USE_HTTPS`, `DOMAIN`, `WEB_PORT`, `PORT`,
  `QBITTORRENT_WEBUI_PORT`, `INDEXER_PORT` — never a wholesale `process.env` dump. `EnvironmentEndpoint` carries no `label`
  (unlike `MediaRoot`, whose one predates `018-ui-i18n`); `web` maps `id` to a display name. Every
  URL field is `null`, not a guessed host, unless `useTraefik && domain !== null`, and `useHttps` is that same condition plus `USE_HTTPS=true` (`066`) — see
  `docs/spec/graphql-contract.md`'s `055` section for why.
- **`media-server/`** — post-encode notification (Jellyfin today), opt-in from Settings, **plus**
  (`034-jellyfin-library-reconciliation`) reflecting what that server already holds back onto a newly
  registered title. `MediaServerReconcileService.reconcileMovie`/`reconcileShow` resolve a title's
  `tmdbId` against the configured client's `findByTmdbId` and promote `MISSING` → `COMPLETED` via an
  `updateMany` guarded by `status: 'MISSING'` in its own `where` clause — never a read-then-write,
  since that guard is what makes the promotion atomic against a concurrent `torrentCompleted` and is
  what stops a download in progress from ever being clobbered. Called from `MoviesService.register()`
  (awaited) and from `ShowsService.hydrate()`'s tail plus `ShowsService.register()`'s existing-show
  branch (both detached). `MediaServerResolver` gained `mediaServerIndexStatus`/
  `resyncMediaServerIndex`, each with its own `@UseGuards(AdminGuard)` — the existing
  `mediaServerClients` query stays unguarded.
  Since `069-title-refresh`, the same service also has `syncMovie`/`syncShow`: bidirectional and
  counted, never throwing (`SKIPPED` with no client, `FAILED` with zero writes when the index or a
  listing fails). Every write is one `updateMany` whose `where` carries the in-flight relation filter
  (no live source or job; for an aired episode, no live season pack — `059`'s lift as a filter).
  Since `089-status-materialization`, both this service's promotions and demotions (and the
  per-episode promotion in `reconcileShow`) also stamp/clear `mediaServerPresentAt` in the same
  `updateMany` as `filePath` — a demotion that cleared only `filePath` would leave `title-status/`'s
  possession check still seeing `mediaServerPresentAt` non-null and promote the title straight back
  with no error anywhere (REQ-4, AC-10). `MoviesService.refresh`/`ShowsService.refresh` call them; a
  series refresh takes the same `show:hydrate:<tmdbId>` claim as `hydrate()`, a film the twin
  `movie:refresh:<tmdbId>`, and a lost claim is `error.media.refresh_in_progress`.
- **`media-server-index/`** — a leaf module (imports only `RedisModule`; `PrismaService` comes from
  the global `PrismaModule`) holding the local index a client with no native provider-id filter
  (Jellyfin) needs: a `MediaServerItem` row per `(mediaType, tmdbId)` mapping to that server's own
  item id. Deliberately its own module rather than living inside `media-server/`: `SettingsResolver`
  has to trigger a rebuild and `MediaServerModule` already imports `SettingsModule`, so folding the
  index into `media-server/` would make `SettingsModule ⇄ MediaServerModule` circular.
  `refreshAndWait()` (`069`) rebuilds and, when another rebuild holds the claim, polls `readState()`
  until it settles (bounded by the claim TTL), returning `ready`/`failed`/`native`.
  `MediaServerIndexService.rebuild()` claims a Redis `SET … NX` lock, enumerates the client's whole
  library via its optional `listLibrary()`, and replaces the table wholesale inside one
  `$transaction` (an explicit `timeout` — the 5s default does not survive a real library) —
  deduplicated by `(mediaType, tmdbId)` first, since a real library is not guaranteed unique there
  (two items, e.g. two versions of one film, can share a TMDB id) and an unmodified `createMany`
  would trip the composite unique constraint and fail the whole rebuild. `readState()` **derives**
  `state` rather than trusting the stored value: `syncing` reads back as `failed` when the Redis claim
  is no longer held, so a process that dies mid-rebuild does not wedge the UI on "syncing" forever.
  `clients/media-server/types.ts`'s `MediaServerClient` widened to add `findByTmdbId`,
  `listPresentEpisodes` (both required) and `listLibrary` (**optional** — a client that resolves
  provider ids natively, e.g. Emby, never implements it, and a rebuild is a no-op for it); every
  factory now takes a second argument, `MediaServerIndexPort`, the one-method port a client reaches
  for when it cannot resolve a TMDB id against the server itself.
- **`subtitle-embed/`** (`101-jellyfin-subtitle-embed`) — admin-only embedding of Jellyfin's external `.srt` sidecars into a title's library `.mkv`. `SubtitleEmbedService` answers the `externalSubtitles` field on `Movie`/`Episode` (empty for a non-admin, an unreachable Jellyfin or a non-Jellyfin server, never an error; an episode list costs one series-wide `listSeriesEpisodeSubtitles` read, memoized per request), runs `embedMovieSubtitles`/`embedEpisodeSubtitles` (checks in the plan's order, the row inserted inside a serializable `$transaction` that re-checks for an active embed, the `subtitle-embed` job enqueued; a failed enqueue deletes the row so a never-run `QUEUED` embed cannot block the title) and answers the four service-only operations the worker uses (`subtitleEmbedStarted`/`Completed`/`Failed`, `subtitleEmbedDetails`). `Completed` calls the client's `modifiedMedia` once, on the transition, and records `jellyfin_refresh_failed` only when the worker sent no warning. **`api` never removes anything under the destinations root** (mounted read-only here; `grep "unlink\|rmSync\|rm(" src/subtitle-embed` is empty): the worker owns the rename and the sidecar delete. `ActiveEmbedGuard` is a leaf provider (Prisma only) called from `acquisition/`'s `AttachSourceService.attach()` before `targetDef.refuse`, from `createUploadTicket` and from `startSeasonUpload`, so a title with a `QUEUED`/`RUNNING` embed refuses acquisition with `error.subtitleEmbed.busy` (a season target checks every episode). `process-jobs/`'s `reconcileOrphanedEncodes` also fails any `RUNNING` embed as `error.subtitleEmbed.interrupted`. The Jellyfin client gained `listItemSubtitles`, `listSeriesEpisodeSubtitles` and `modifiedMedia` (all optional on `MediaServerClient`), and `MediaServerService.createClient()` now holds the settings→client construction `notifyCreated` also uses. Since `113`, `SubtitleEmbedSyncService` measures an automatic offset: `embed()` creates the row `SYNCING` when any track has `autoOffset`, enqueues one `subtitle-embed-sync` job per automatic sidecar on the `subtitle-sync` queue and answers three service-only operations (`subtitleEmbedSyncDetails`/`subtitleEmbedSyncCompleted`/`subtitleEmbedSyncFailed`); it decodes the sidecar with `sidecar-text.ts`'s `decodeSidecar` (BOM-aware), judges the worker's measurement with `subtitle-search/acceptance.ts`'s `accept()` imported as a file (never `SubtitleSearchModule`, to avoid a module cycle), writes the `tracks` JSON in a serializable transaction, flips `SYNCING`→`QUEUED` once every automatic track is accepted and fails the whole embed on the first rejection. `ACTIVE_EMBED_STATUSES` (`SYNCING`/`QUEUED`/`RUNNING`) in `active-embed.guard.ts` is the one list the busy check, `createGuarded` and `reconcileOrphanedEncodes` share. Since `123`, `SubtitleEmbedTrack` carries three more per-track facts the worker writes under the track's `PERCEPTOR` group: `provider` (a plain `String!`, never an enum, so a future provider needs no worker change: the attempt's lower-cased `SubtitleProviderKind` for a staged track, `user` for a hand embed, `opensubtitles` for a staged row from before the feature), `syncScore` and `framerateRatio` (the accepted attempt's, or an auto-offset track's stored `measurement`; `null` when no measurement ran). `provenance` keeps its name and now feeds `PERCEPTOR` → `SOURCE`; its one expression lives in `subtitle-search/provenance.ts`'s `provenanceOf`, shared with the library tag migration's matcher. `notifyMediaServer` moved to `media-server/notify-modified.ts` (`notifyMediaServerModified`), shared with `library-tags/`. `ActiveEmbedGuard.assertNoActiveEmbed` also refuses with `error.libraryTags.busy` (checked after the embed, so an embed keeps its own key) when the target has a claimed, unsettled `LibraryTagMigrationItem` (a season target: any episode).
- **`library-tags/`** (`123-grouped-provenance-tags`) — the admin-only library tag migration: `libraryTagMigration` (latest run or `null`) and `startLibraryTagMigration` (`AdminGuard`), plus the two worker operations `libraryTagMigrationItem` (claims an item) and `libraryTagMigrationItemFinished` (`@AllowService`, service principal only). `start()` refuses with `error.libraryTags.migration_running` while a `RUNNING` run exists, creates one `LibraryTagMigrationItem` per `Movie`/`Episode` with a `filePath` or `mediaServerPresentAt` and enqueues one `library-tags` job per item (`jobId` `library-tags-<itemId>`, `queue/library-tags-queue.service.ts`; a run with no items is `COMPLETED` at once). `claim()` is the busy arbiter: a title with an encode in flight, an active embed or a subtitle search past `WAITING` settles the item `BUSY`, a title whose path resolves neither from `filePath` nor from `LibraryLocationService.locate()` (any reason, `unavailable` included) settles it `MISSING` (`error.libraryTags.file_missing`), and both answer `error.libraryTags.item_settled` (the worker reports nothing); otherwise it stamps `claimedAt`/`hostPath` and returns plain values: the global facts parsed by `ffmpeg-command.ts`'s `parseEncodeCommand` from the stored `ffmpegCommand` of the `COMPLETED` job whose `outputFilePath` is that file (never the title's present-day columns; `outputResolution` and both trims are always `null`; `grainApplied`/`deinterlaced` come from the same parse, `null` with no delivering job, a copy or an unparseable command), and per-track facts from the `ACCEPTED` attempts (matched by `provenanceOf`) and `COMPLETED` embeds. `finish()` is idempotent (an already settled item, or one `api` settled itself, is acknowledged and ignored), settles through one `updateMany` guarded on `outcome: null`, bumps the run's counters, flips the run to `COMPLETED` when nothing is left unsettled and, on `MIGRATED`, notifies the media server (a failure is logged and the outcome stays `MIGRATED`). `requeueAfterWorkerBoot()` clears every unsettled item's claim and re-enqueues it; `process-jobs/`'s `reconcileOrphanedEncodes` (the `encodeWorkerStarted` handler) calls it, since a worker that died mid-rewrite would otherwise leave the title refusing every acquisition. `api` builds no tag XML and never touches a library file (Article XII: the worker's `mkvpropedit` is the write).
- **`subtitle-upload/`** (`124-subtitle-upload`) — `uploadMovieSubtitles`/`uploadEpisodeSubtitles`, open to any owner (global auth guard, no `AdminGuard`). `SubtitleUploadService` applies the refusals in the spec's order, decodes each file with `decode-upload.ts` (strict base64, 2 MiB, `toUtf8`, `U+0000`/`U+FFFD` means `charset_undetected`, no cue means `upload_not_srt`; `toUtf8` never fails, so that rule is the only way the key is reachable), locates the file through `LibraryLocationService` mapping to `subtitleEmbed.*` keys, and calls `SubtitleEmbedService.embedStaged` with a `stage(embedId)` callback so the files land in `.perceptor/subtitle-upload/<embedId>/` (`SubtitleUploadStaging`, built on `media-roots/staging-directory.ts`, boot sweep, removed on `COMPLETED`/`FAILED`) after the row exists. Per constitution v1.9.0 `embedStaged` is called only from `subtitle-search/` and this module. `subtitle-embed-sync.service.ts` reads `stagedPath` when a track has one. `main.ts` gives `/graphql` its own 32 MB json parser ahead of the global 2 MB one.
- **`llm/` and `clients/llm/`** (`105-subtitle-translation`) — admin CRUD of model providers, the one model in use (`useLlmModel`), `testLlmModel`, and the Ollama client. The client uses node `http`/`https` with its own timer, never `fetch`, and always sends `num_ctx`. `translation-rules.service.ts` keeps the administrator's adaptation rules (`translation_rules_vocabulary`/`_grammar`, hidden from `settings`); `rule-lines.ts` is the only way in, because a free line there is an instruction to the model.
- **`subtitle-translation/`** (`105`) — `SubtitleTranslationDriver` runs one translation at a time (`EXTRACTING`/`TRANSLATING` are the active states), takes the SRT apart, translates numbered texts in arrays of up to 30 (halving on a bad answer; a single text that comes back overlong or with a new link keeps its source), rebuilds it and embeds it with `embedStaged`. It learns that an embed ended through `subtitle-embed/embed-settled.ts`, so `subtitle-embed/` never imports it. An upload with `translateToTag` creates the row in `WAITING_EMBED`. `library-probe/` also stores `fileSubtitleSources`, the tracks the modal offers.
- **`subtitle-search/`** (`103-subtitle-search`) — opt-in automatic subtitle search for a delivered file, built on `101`'s embed. `SubtitleSearchRequestService` (own module, imported by the delivery paths) starts a `SubtitleSearch` per film/episode when an owner has `User.subtitleSearch` on — the only switch, read fresh from the database when the encode ends; there is no per-title flag since 0.5.0 (the capability is `MediaCapabilities.subtitleSearchAvailable`; since `121` it is true while at least one subtitle provider is configured, whatever the media server). `SubtitleSearchDriver.advance` is the state machine, woken through `SubtitleSearchQueueService` — the **first BullMQ consumer in `api`** (queue `subtitle-search`, `api`-internal, neither produced nor consumed by the worker): it waits for Jellyfin to hold the item (`MISS_DELAYS_MS` 10/20/40/45 min, `MAX_MISSES` 5), ranks remote candidates with the pure `candidates.ts` (srt only, no forced/machine/AI translations; hash match, then Jaccard against the release name, then not hearing-impaired, then download count; top `MAX_CANDIDATES_PER_LANGUAGE` = 3), fetches **one at a time** into the downloads root through `staging.ts` (each fetch costs a provider download; a quota-exhausted Jellyfin answers a bare 500, recorded as `fetch_failed`), enqueues the worker's `subtitle-sync` job and stops at the first `ACCEPTED`. `SubtitleSearchService` answers the service-only reports (`subtitleSyncDetails`/`Started`/`Completed`/`Failed`) and `completed()` applies `acceptance.ts`'s `accept()`: framerate ratio within 1 ± 0.0005, offset ≤ 600 000 ms, coverage (the staged file's last cue end, read by the pure `last-cue.ts`, shifted by the offset, over 85 % of a qualifying last chapter — `lastChapterStartMs` above 80 % of the duration — else over 60 % of `mediaDurationMs`; an unparseable file is `incomplete`, never accepted), then the score against `SUBTITLE_REFERENCE_MIN_SCORE` (100 000) or `AUDIO_REFERENCE_MIN_SCORE` (50 000). Those two thresholds and the coverage shares are measured (spec § Amendments 0.4.0), not tuned by feel; re-measure before moving them. Once every missing language resolves, the driver calls `101`'s embed with `isSidecar: false` tracks, so the staged files are not deleted by `101`'s sidecar rule. Nothing here writes under the destinations root. Since `106-manual-subtitle-search` a search has a second entry point: the `searchMovieSubtitles`/`searchEpisodeSubtitles` mutations call `SubtitleSearchRequestService.requestForCaller`, which runs `SubtitleEmbedService.assertManualSearchPreflight` (ownership, a file, `.mkv` inside the library when `filePath` is known, `101`'s busy guard), wants the caller's own subtitle languages whatever their `subtitleSearch` preference plus the opted-in owners', refuses with `error.subtitleSearch.in_progress` instead of superseding (one serializable transaction) and wakes the driver with no delay. A title with no `filePath` (only `mediaServerPresentAt`) takes Jellyfin's item without the path comparison; its container path is checked as `.mkv` inside the library and stored in `SubtitleSearch.libraryPath`, which `details` falls back to. Only `process-jobs/` and these two mutations create a search (constitution Article XII, v1.7.0). **Since `107-opensubtitles-direct` the Jellyfin path above is gone:** `WAITING` queues a `subtitle-probe` job (`SubtitleProbeQueueService`, worker-consumed) with a 60-minute backstop that fails the search with `probe_failed`; `SubtitleSearchService.probeDetails/Started/Completed/Failed` answer the worker's service-only reports and `probeCompleted` resolves raw sidecar tags to `iso3` through `sidecar-languages.ts` against the `Language` table. `SEARCHING` and the fetch go through `clients/opensubtitles/` (`OpenSubtitlesClient`: login with a Redis token cache, `search` by hash + tmdb ids, `download` returning `remaining`; `provider-languages.ts` maps `iso3` to the provider's codes; `candidates.ts` is provider-neutral and drops anything not exactly one file). Quota, unauthorized and rate-limit outcomes land in `SubtitleSearch.languageErrors` (read by `derive-languages.ts`) instead of an attempt row. Since `133-installation-provided-keys` the OpenSubtitles API key is a Setting the administrator enters, `opensubtitles_api_key` (a provider credential beside the username and password, see `subtitle-providers` below); nothing is read from the environment or from `/app/secrets` (constitution Article XIII). `OpenSubtitlesClient.credentials()` reads key, username and password from one `getMap()`; an empty key throws `unauthorized` before any request, and the Redis token cache is keyed by a hash of all three, so a changed key logs in again. At boot the driver warns when an OpenSubtitles account is stored with no API key (the upgrade case: the provider reads as not configured). A title with no `filePath` is located at press time through the media-server client's optional `mediaHostPath` (Jellyfin or Plex) and stored in `libraryPath`; `ProcessJobsService.reconcileOrphanedEncodes` also recovers a probe interrupted by a worker crash (one retry, remove before add). Since the `107` amendment 0.4.0 each searched track carries its provenance: `OpenSubtitlesClient.search` maps `files[0].file_name` to `SubtitleCandidate.fileName`, the driver stores it as `SubtitleSearchAttempt.providerFileName` (500 chars) and passes it (else `opensubtitles:<providerSubtitleId>`) to `embedStaged`, which keeps it in `StoredTrack.provenance`; `101`'s hand embed stores `user`, and `SubtitleEmbedService.details()` serves `SubtitleEmbedTrack.provenance` (`user`/`opensubtitles` for a stored track that lacks it) so the worker can write the `PERCEPTOR_SOURCE`/`PERCEPTOR_OFFSET` tags.
- **`tmdb-lists/`** (`109-tmdb-list-import`) — per-user public TMDB lists (`UserTmdbList`, `UserTmdbListItem` as the once-only seen record, both cascading). `parseListReference` turns an id or a `themoviedb.org` `/list/<id>[-slug]` URL into a number; `TmdbListsService.attach` validates by reading page 1 (`TmdbClient.list`) and maps 404 or a 401 whose body `status_code` is not 7 to `error.tmdbList.unreadable`, `status_code` 7 or an empty key to `error.media.catalog_unauthorized`; `importAll` (called by the `import_lists` task, `0 */6 * * *`, disabled by default) reads every page of every enabled user's lists, skips seen items, marks an already-owned item seen without calling `register()`, otherwise registers through `MediaDispatchService.resolve(type).register()` then marks seen; a disabled media type is skipped and left unseen, an item failure leaves it unseen, a list failure is written to `lastError` and the run continues, and the task throws one summary error if any list failed. It never acquires. Since 0.2.0 `UserTmdbList.itemCount` holds TMDB's `item_count`, written on attach and on every successful read (a failed read leaves it); `Query.tmdbList(id)` answers `null` for a list that is not the caller's, and the `TmdbList.movies`/`shows` field resolvers (`ownedTitles`) return titles that are both in the list's seen rows of that type and owned by the caller, ordered by title. `MediaCapabilitiesService.read()` computes `listImportEnabled` from `schedule_import_lists_enabled` by name (importing `scheduler.registry` there would pull every task into the media module graph). `MoviesService.register()`/`ShowsService.register()` recover from a `P2002` on the title `create` by re-reading the row and joining it. Since 0.3.0 `UserMovie.autoAcquire`/`UserShow.autoAcquire` (default false, migrations `title_auto_acquire`, `…_default_off` and `…_reset_existing`; `Movie.autoAcquire`/`Show.autoAcquire` read the caller's, `setMovieAutoAcquire`/`setShowAutoAcquire` write it, the `audioMandatory` twins) are filtered in `acquire_movies`' and `acquire_episodes`' `findMany` — in the query, not after the `.slice` cap, or opted-out titles would eat the run's slots — in the episode owner lookup, and in `RankingContextService.forMovieOwners`/`forShowOwners`; `forCaller` is untouched. Nothing in `register()`/`tmdb-lists/` writes it.
- **`library-probe/`** (`108-library-track-languages`) — stores which languages a library file carries on `Movie`/`Episode` (`fileAudioLanguages`/`fileSubtitleLanguages` Json, `tracksReadAt`), exposed as nullable `[String!]` field resolvers (`null` = never read, `[]` = read and empty). `LibraryProbeService.details` answers the worker (`filePath`, else the media server's path through `LibraryLocationService`), `completed` resolves sidecar tags against `Language` and writes through one `updateMany` guarded on the title's current `filePath` (a stale report returns `false`), `backfill` runs detached at boot and queues every never-read title that holds a file. Reads are requested by `LibraryProbeQueueService.request` (`library-probe` queue, job id per title, `removeOnComplete`/`removeOnFail` so a later request is never swallowed) from `ProcessJobsService.encodeCompleted`, `SubtitleEmbedService.completed` and `MediaServerReconcileService`; `syncMovie`/`syncShow` clear the three columns on demotion. Since `117`, `completed` (episode target, accepted report) also calls `ShowTrackLanguagesService.recompute` for the episode's series.
- **`show-track-languages/`** (`117-library-list-paging-views`) — stores on `Show` the audio/subtitle languages present in every downloaded episode (`tracksReadAt` non-null, season 0 excluded; `fileAudioLanguages`/`fileSubtitleLanguages` Json, `null` = no episode in scope, `[]` = none shared), exposed by `ShowLibraryTracksResolver` in `library-probe/`. `intersect.ts` is the pure rule; `recompute(showId)` writes `Prisma.DbNull` for `null` and never throws; the two call sites are `LibraryProbeService.completed` and `MediaServerReconcileService.syncShow` (when it demoted anything); a detached boot pass recomputes every series. It is its own module because `shows/` imports `media-server/`, which would close a cycle. `media/library-page.ts` holds the shared paging helpers (`clampPageSize`, `clampPage`, `totalPages`, `possessionWhere`, `LIBRARY_ORDER`).
- **`library-location/`** (`108`) — `LibraryLocationService.locate` is the one media-server path chain (client → `findByTmdbId` → `mediaHostPath` → `hostToContainerPath`), returning `{path}` or `{reason}` and throwing nothing; `107`'s search request and `108`'s probe each map the reason to their own error key.
- **`indexer/`** — Prowlarr search surface. Since `073-automatic-episode-acquisition` it also owns the release ranking, moved from `web`: `ranking.ts`'s `rankTorrentResults(results, context)` is a **lexicographic comparator, not a weighted score** (resolution → preferred group → adjusted source → codec → dynamic range → audio → mandatory audio language → size → seeders → leechers; never reintroduce a sum). Vetoes: `av1`/`vp9`, dead swarms (0 seeders and under 5 leechers), upscales (`upscale(d)`, `ai enhance(d)`/`ai enchance(d)`, `ups`), cinema captures (film only) — since `036`'s `0.9.1` a word of the searched title (`RankingContext.mediaTitle`) is removed from the release name before the token vetoes run, so *Grown Ups* is never an upscale — and — since `036`'s `spec_version` 0.9.0 — a **4K AVC veto**: a tier-5 release naming `avc`/`x264`/`h264` is dropped in pass 1, before the best resolution tier is chosen, so the veto can demote the candidate tier but never empty the candidate set. The codec rank itself depends on the resolution tier: HEVC ranks first at 4K, AVC first below it, and a tier-5 release naming no codec is **inferred**, not parsed, as `HEVC` rank 3 — the criterion decides nothing between two untagged 4K releases, only between a tagged one and an untagged one. Between two disc sources the codec (and audio) skip in `compareCandidates` applies at 4K only; below 4K codec still decides, audio still skips at every tier. REQ-7b (same amendment) moved a second inference into `source()`: whether a release is `UHD` is read off the resolution tier, never off a `uhd` token in the title — so a 2160p remux is `UHD BluRay Remux` however it is spelled, and a 1080p release naming `UHD` is not. `sourceLabel` is therefore the module's second inferred chip alongside the tier-5 `HEVC` codec label. One accepted consequence: the mandatory-audio-language promotion below is now inert for two tier-5 disc sources, since `familyCeiling`'s `{7,8}`/`{5,6}` pairs are exactly the non-UHD/UHD split the tier now decides outright — not a defect, `036`'s spec records it as deliberate. Only the best surviving resolution tier is a candidate; a mandatory audio language promotes the source rank by one, capped at its family ceiling, and is never applied to `sourceLabel`. It returns every row in indexer order annotated with `ranking`, `candidate` and `candidateRank`. `RankingContextService` (`forCaller`, `forShowOwners`) is the single definition of what arms the ranking, used by `searchTorrents` and by the `acquire_episodes` sweep. Rationale: `036`'s spec. `entities/torrent-result.entity.ts`'s `TorrentResult` Since `112-in-app-indexer-setup`, `indexer-catalog.ts` holds two pure functions — `toCatalogEntry` (the one filter for both catalog read and add: public, torrent, a 2000–2999 or 5000–5999 category, any required field present, else `null`) and `buildIndexerPayload` (the schema entry plus `enable`, `appProfileId`, `baseUrl` and the `flaresolverr` tag when the definition carries `info_flaresolverr`) — and `IndexerService` gains `catalog`/`configured`/`add`/`remove` behind four `AdminGuard` operations. The catalog projection is cached in Redis (`indexer:catalog`, 6 h); `configured` is always live. `add` re-reads the schema, is idempotent for a held definition, and maps Prowlarr's create `400` (its own site test) to `error.indexer.test_failed`; `remove` lists first because Prowlarr answers `DELETE` of an unknown id with `200 {}`, not `404`. Unlike `status()`, these operations raise `error.indexer.unavailable`. Since `131-music-torrent-acquisition`, `music-ranking.ts` ranks music releases (`rankMusicResults`, also lexicographic: `MusicReleaseFormat` hi-res lossless → lossless → MP3 320 → V0 → other lossy → unknown, then seeders, then leechers; a candidate has a seeder and names both the artist and the album; `pack` flags a title naming more than one album), music searches are cached under `indexer:search:music:<q>` (category 3000), the catalog filter accepts 3000–3999 as `IndexerMediaCategory.MUSIC`, and `IndexerService` lives in `indexer-search.module.ts` (re-exported by `IndexerModule`) so `music-acquisition/` can import it without a module cycle.
  carries a non-null `id` (display/grouping identity, never sent back) and a nullable `infoHash` —
  a search groups every Prowlarr row instead of dropping the ones missing a hash
  (`037-indexer-result-loss`); see `clients/indexer/` below for where the grouping and the
  now-lazy resolution actually happen. The read-through Redis cache (10-minute TTL, normalized
  query as key) lives in `IndexerService.search()`, not `ProwlarrClient` — `client.ts` stays a
  pure adapter, mirroring how `TmdbClient` sits below `PopularMediaService`'s own cache
  (`040-indexer-search-cache`). Since `078-first-step-tutorial`, `IndexerService.status()` and the
  admin-only `indexerStatus` query (`AdminGuard` on the method, `PrismaService` resolving through
  the already-`@Global()` `PrismaModule` with no local re-provide) answer "is Prowlarr configured
  and reachable" for `web`'s `/first-step` page: `countIndexers()` on `ProwlarrClient` calls
  `GET /api/v1/indexer` and validates the body with `Array.isArray` (the same bug class
  `client.spec.ts` already guards `search()` against — a failed response parsed as a list would
  read as "zero indexers" instead of "Prowlarr is down"). A thrown `INDEXER_UNAVAILABLE` is caught
  in `status()`, logged, and mapped to `{ configuredIndexers: 0, reachable: false }` rather than
  propagated — an outcome, not an error, so an unreachable indexer never blocks the page that
  explains how to fix it.
- **`uploads/`** — the project's only REST route (tus); see the root `CLAUDE.md` for why.
  Authenticated **by ticket, not by `JwtAuthGuard`** (which skips non-GraphQL contexts): a signed-in
  user mints one via `createUploadTicket`, the browser sends it as `Authorization: Bearer <ticket>` on
  the tus `POST`, and `onUploadCreate` verifies and spends it exactly once via a Redis `SET … NX`
  (atomic, so two concurrent POSTs can't both win). Never re-checked on `PATCH`, by design.
  `createUploadTicket(movieId: Int, episodeId: Int, force: Boolean = false)` takes both nullable and
  requires **exactly one**; `UploadTicketsService.mint`/`verifyAndSpend` take a
  `UploadTicketTarget = { movieId } | { episodeId } | { mediaSourceId }` (`068`: `createSeasonUploadTicket(mediaSourceId)`, guarded by `SessionService.findOpenSeasonSession`; a tus upload carrying `mediaSourceId` is moved into the session folder — colliding names are disambiguated, never overwritten — and creates no `MediaSource`, resolves no race, enqueues nothing; `mediaSourceId` together with `movieId`/`episodeId` is a `400`), and the target check runs **before** the Redis
  spend — a mismatch must not burn the ticket. It also requires the caller's `user_movies` link,
  calling the same `findOneFromDb` that `movie(id)` uses. `handleUploadFinish` keeps a bare
  `prisma.movie.findUnique` — not an ownership hole, since a ticket is only mintable for an owned film
  and is bound to that target. The tus metadata key names are deliberately **not** unified — see root
  `CLAUDE.md` → Known debt.
  **Replacing a `COMPLETED` film or episode** (`027-replace-completed-media`): the resolver runs a
  pre-flight conflict check *before* minting — same-shaped guard as `attachTorrentSource`'s, throwing
  `*_ALREADY_COMPLETED` when the target's `status` is `COMPLETED`. Since `022-download-status-tags`
  a merely-downloading target raises nothing at all — the guard fires only for `COMPLETED`, and the
  `*_DOWNLOAD_IN_PROGRESS` keys it used to throw otherwise no longer exist. With `force: true` the ticket mints
  and carries the flag in its signed payload; `onUploadCreate` writes a Redis marker
  (`UPLOAD_REPLACE_KEY_PREFIX`, 7-day TTL, no delete method — the TTL is the cleanup) keyed by
  `upload.id`, and `handleUploadFinish` reads that marker — **never** `upload.metadata`, which is
  client-controlled and forging it must not authorise a replacement — to decide whether to skip its
  existing `409`. Nothing here deletes a library file: the replacement encode's own atomic `rename`
  overwrites the old output in place, so no code in this module or in `process-jobs/` touches disk for
  the old file.
  **A completed upload always demotes its target's `READY`/`SCANNED` siblings** (`038-encode-report
  -durability`, REQ-6) — `demoteSupersededSources` no longer gates that on `isReplaceAuthorised`
  (which stays exactly what it was for the `COMPLETED` + `force` guard above; the two are unrelated
  checks that happened to share a method). The demotion also moves the demoted source's non-terminal
  `ProcessJob` rows to `ERROR` in the same transaction, so a superseded source cannot leave a job
  wedged in `ENCODING` with nothing consuming it (REQ-9). `handleUploadFinish` no longer swallows the
  losing side of an upload-versus-upload race: what used to be a `console.log` and a silent early
  return is now `throw new UploadHttpError(409, ERROR_KEYS.UPLOAD_SUPERSEDED)` — the browser sees a
  real error instead of a completed-looking upload that never starts encoding.
  Since `090-replaced-source-not-an-error`, `demoteSupersededSources` no longer treats every
  superseded candidate alike: it first delegates to `DownloadsService.demoteDeliveredSources`,
  which retires (`retiredAt`, no error) whichever candidates already delivered a file; only the
  leftovers — still mid-encode or never delivered — keep this method's own `ERROR`/
  `error.source.replaced` write and job cancellation (REQ-4). `DownloadsService.demoteDeliveredSources`
  is the only function in the codebase that writes `retiredAt`.
- **`scheduler/`** (`035-scheduled-tasks`) — a cron-driven registry of six tasks (`refresh_movies`,
  `refresh_shows`, `refresh_episodes`, `acquire_episodes`, `acquire_movies`, `import_lists` — see `tmdb-lists/`). `acquire_episodes` is real since `073-automatic-episode-acquisition` (`mediaType: 'show'`, disabled by default): it walks episodes aired at least one full UTC day ago, however old (since `073` 0.2.0 there is no cutoff date), with no file and a derived status of `MISSING`, at most 20 per run, sequentially, ordered by `tasks/episode-order.ts` (aired in the last 14 days, then never searched, then searched longest ago) using `Episode.lastAutoSearchAt`, stamped when a search returns and not when it throws; it searches `<Series> SxxEyy`, attaches the `candidateRank === 1` release through `EpisodesService.addTorrentToEpisode` as the series' oldest owner, and throws only when every attempt failed. `refresh_shows` is real since `074-show-refresh-sweep` (`mediaType: 'show'`, disabled by default): one `findMany` of series whose `seasonsSyncedAt` is `NULL`, older than 180 days with `Show.tmdbStatus` `Ended`/`Canceled`, or older than 30 days for any other status including `NULL` (the explicit `{ tmdbStatus: null }` arm is load-bearing — `notIn` alone drops `NULL` rows, and every pre-`074` series is `NULL`); the two windows are module constants, not Settings. It calls `ShowsService.syncCatalogClaimed()` sequentially — the same private catalog step `hydrate()` and `refresh()` use, under the same `show:hydrate:<tmdbId>` claim (a held claim is skipped, not counted) — writes catalog rows only (never media-server reconciliation, status, sources or jobs), and throws with counts if any series failed. `Show.tmdbStatus` is TMDB's raw series status string, distinct from `Show.status` (`MediaStatus`), written by `hydrate()`, `refresh()` and the sweep. `refresh_movies` is real since `075-movie-refresh-sweep` (`mediaType: 'movie'`, disabled by default): it calls `MoviesService.refreshCatalog` — the same write path as the `069` Refresh button — for every film whose stored `status` is not `COMPLETED` and whose `catalogClosedAt` is `NULL`, sequentially, and throws with failed/total/succeeded counts when any refresh returns `FAILED` (that method reports failure by return value, so the sweep counts a `FAILED` return like a throw). A film carries `theatricalReleaseDate`/`digitalReleaseDate`/`physicalReleaseDate` (earliest worldwide per TMDB release type; `releaseDate` keeps meaning earliest of any type, which `062`'s calendar reads only as the fallback since `093`), `tmdbStatus` (TMDB's raw production status — never the cached `MediaSearchResult.status`, which is the pipeline status on the wire) and `catalogClosedAt`, set by `movies/release-window.ts` only inside a successful refresh: `Canceled`, or no future date and the newest date over 365 days old. A manual Refresh re-evaluates it in both directions; a failed refresh never touches it. `tmdbStatus` and `catalogClosedAt` are not GraphQL fields; since `093` the three typed dates are, and that sweep never acquires anything. `acquire_movies` is real since `076-automatic-movie-acquisition` and replaces the `acquire_pending` stub — that id no longer exists, so `runScheduledTask('acquire_pending')` answers `error.schedule.task_unknown`, and the two seeded `schedule_acquire_pending_*` Settings rows are left inert on existing installs (`mediaType: 'movie'`, disabled by default, daily `0 2 * * *`). Each user marks any of three windows on `User` (`acquireTheatrical`/`acquireDigital`/`acquirePhysical`, all off by default; the theatrical one is inert while that user's `allowCinemaReleases` is off). `scheduler/tasks/acquisition-window.ts` is the pure rule: theatrical opens `theatricalReleaseDate` + 2 days with no quality floor, digital + 1 day with `sourceRank >= 4`, physical + 5 days with `sourceRank >= 6`; a film missing the marked window's date falls back through theatrical → digital → physical, digital → physical, physical → digital (theatrical is in no chain but its own); with several windows open the earliest opens the film and the lowest floor applies, and a window with no floor is `null`, never `0`. `AcquireMoviesTask` selects films with an owner and any of the three dates whose derived status is `MISSING`, unions the owners' marks through `RankingContextService.forMovieOwners` (languages/groups union; `allowCinemaReleases` is the AND over owners, the one deliberate exception), orders by window-open time and takes at most 20 per run. It searches `<Title> <YYYY>` through `IndexerService.searchRanked` with `RankingContext.minSourceRank` armed — the floor is a veto inside `rankTorrentResults`'s survivor filter, before the best resolution tier is chosen, never a post-filter (a post-filter would let a 2160p WEB-DL shadow a 1080p remux and stall the film forever with a green `SUCCESS`); it is absent for every other caller — attaches `candidateRank === 1` through `MoviesService.addTorrentToMovie(..., force: false)` as the oldest owner, treats a floor that empties the candidate set as a retry (no row, no suppression), and throws only when every attempt failed. `Movie.catalogClosedAt` is not a filter here. `startOfUtcDay` now lives in `acquisition-window.ts`. Since `035` 0.2.0, `scheduler-catch-up.service.ts` runs `acquire_movies` and then `acquire_episodes` once at boot when an occurrence was missed since the last `SUCCESS` run (registry flag `catchUpOnBoot`), after `wait-for-indexer.ts` sees the indexer (every minute, 11 checks); it is detached from boot. Since `176`, turning "Descargar automáticamente" on puts a 5-minute delayed job in the `api`-internal BullMQ queue `auto-acquire` (`auto-acquire/`, job id `movie-<id>`/`show-<id>`, the `Worker` created only in `setHandler`); turning the last owner's switch off removes it. `scheduler/auto-acquire.driver.ts` handles it through the tasks' `runForMovie`/`runForShow`, which share a per-task `SerialQueue` with the sweep, only while the task is active, and writes no `ScheduledTaskRun`. `refresh_episodes` is real since `041-episode-info-refresh`:
  `RefreshEpisodesTask.run()` selects every `Episode` whose `releaseDate` is `NULL` or on/after a
  fixed two-day-grace cutoff (UTC start-of-day, module-level constant — not a Setting), groups the
  selection by `` `${show.tmdbId}:${season.seasonNumber}` ``, and walks the groups **sequentially**
  (never `Promise.all`, same reason as `ShowsService.hydrate()`) calling `TmdbClient.seasonDetails`
  once per group and writing back only `title`/`overview`/`releaseDate` on the rows it selected — an
  episode TMDB doesn't return is left untouched and uncounted, and it never creates a row or touches
  `Season`/`Show`/`Episode.status`. A per-group TMDB failure is caught individually so the rest of the
  sweep still runs, but the handler then throws (naming the failed/succeeded counts), which is what
  makes `SchedulerService.runTask` record the run as `FAILED` rather than a silently-partial
  `SUCCESS`. Cadence and
  enablement are ordinary `settings/` rows (`schedule_<id>_enabled`/`schedule_<id>_cron`, catalog
  kind `'cron'`), not mutation arguments, so the Scheduling tab saves through the same
  `updateSettings` as every other setting; `SettingsResolver.updateSettings` calls
  `SchedulerService.arm()` after a changed `schedule_*` write re-arms `SchedulerRegistry`
  live, no restart (a `forwardRef` on both `SettingsModule` and `SchedulerModule` — each needs the
  other). `SchedulerService.runTask(id, trigger)` is the single execution path for both a cron tick
  and `Mutation.runScheduledTask` — it never rethrows (a stub or, eventually, a real handler that
  throws still leaves the process up: `AC-5`), guards concurrency with an in-memory `Set` (a
  single-process assumption, not a distributed lock — documented as a known limitation, not solved
  here), and writes one `ScheduledTaskRun` row per attempt (`finishedAt: null` is the "still
  running" marker, since `ScheduledTaskOutcome` has no `RUNNING` value). `onModuleInit` closes out
  any row still `finishedAt: null` at boot, so a crash mid-run can never permanently lock a task out
  as "already running". `scheduledTasks`/`runScheduledTask` carry `@UseGuards(AdminGuard)` **per
  method** (the `ffprobe-logs.resolver.ts` split). Since `045-media-type-availability`, a task's
  `ScheduledTaskDefinition` carries an optional `mediaType` (`refresh_movies` → movie,
  `refresh_shows`/`refresh_episodes`/`acquire_episodes` → show, `acquire_movies` → movie) and
  `ScheduledTask.available` reports whether that type is currently enabled — derived from the same
  settings map `arm()`/`runTask()`/`buildStatus()` already hold, deliberately **not** by injecting
  `MediaCapabilitiesService` (that would add a third edge to the existing `SettingsModule ⇄
  SchedulerModule` `forwardRef` cycle for two boolean reads). `arm()` skips registering a cron job
  for an unavailable task even if its own `schedule_*_enabled` is `true`; `runTask()` throws
  `SCHEDULE_TASK_UNAVAILABLE` for a `'manual'` trigger and returns silently (no run row) for a
  `'cron'` one. Flipping `movies_enabled`/`shows_enabled` through `updateSettings` now also re-arms
  the scheduler — the `scheduleChanged` guard's key list was widened to include them, so an
  administrator disabling a type doesn't leave its cron armed and firing until the next restart. The
  stored `schedule_<id>_enabled` value is never rewritten by any of this — only its *effective*
  availability changes.

- **`music/`** (`125-music-catalog`). The music catalog is a sibling of `media/`, not a third
  `MediaType`. It never goes through `MediaDispatchService`, `CatalogSearchService` or `MEDIA_TYPE`,
  because its ids are catalog ids (MusicBrainz UUIDs, and since `140` Discogs and iTunes ids; see
  "Additional music catalogs" below). The module has three services and three resolvers:
  - `music-search.service.ts` caches raw rows for 600 s under `music:search:<normalizeQuery>`, using
    `indexer/`'s exported `normalizeQuery`, and enriches each result for the caller after the
    cache.
  - `music-registration.service.ts` handles `addMusicArtist`/`addMusicAlbum` (P2002 re-read) and the
    detached discography fetch:
    - the fetch takes a `music:discography:<artistId>` `SET NX` claim, refreshed after each album;
    - it skips non-music secondary types through `release-group-filter.ts`, links every album to
      every current follower, and stamps `discographySyncedAt` only after a full success;
    - `onApplicationBootstrap` releases every leftover claim. That is sound only because exactly one
      `api` runs, and it is what lets a restart resume at once (AC-14).
  - `music-library.service.ts` serves the library page (`media/library-page.ts` clamps), the scoped
    reads, the editions, the edition switch and the removals. The removals return `TitleRemoval`
    and are not gated by `music_enabled`.

  Since `125` 0.2.0 (REQ-12), the library page lists only music the caller has started: the genres
  `where` and `_count` and the albums `where` (genre clause kept) of `MusicLibraryService.page()` use `ownership.ts`'s `startedAlbumWhere(userId)`, `ownedAlbumWhere` plus at
  least one track not `MISSING` (`125` 0.3.0: a half-filed album reads `MISSING`, so the album
  status cannot express "started"). Single-album reads and removals still use `ownedAlbumWhere`, so a registered
  but not yet downloaded album stays reachable by id. No SDL change.
  Since `125` 0.5.0, the artists view is the exception: it uses `heldArtistWhere(userId)` (followed,
  or owning any album, started or not), and its search matches through `ownedAlbumWhere`, so an
  artist leaves Artistas only when the caller neither follows it nor owns any of its albums.

  `edition.ts`'s `pickEdition` is pure: `Official` first, then (`142` REQ-16) the original year and the
  artist's country (each skipped when nothing passes), then most tracks, earliest date, lowest mbid. Since `125` 0.1.1, `clients/musicbrainz/mappers.ts`'s `isVideoMedium` keeps video media (DVD-Video, Blu-ray, VHS…) out of an edition's `trackCount` and out of `mapReleaseDetail`'s tracks; the format label still lists them. Every read and mutation except the removals starts with
  `MediaCapabilitiesService.assertMusicEnabled()`.

  Since `126`, `music/` imports `music-acquisition/` (never the reverse; the ownership clauses live
  in `music/ownership.ts` so `music-acquisition/` can reuse them without importing the service).
  `setEdition` refuses with `error.music.edition_locked` while the album has a music source, once
  before the MusicBrainz call and again inside the transaction that replaces the tracks, after
  locking the album row (`lockEdition`). A last-owner removal calls `unwindForAlbums` before its
  transaction, and a throw there deletes nothing. `MusicTrackResolver` serves `audioContainer`,
  `audioCodec`, `audioBitrateKbps` and `lastError` from `musicTrackFileFacts`: the file facts of the
  live row when it holds the file, else of the superseded row still holding one, and the live row's
  error. `tracksOf` preloads them, so an album page costs no extra query per track.

- **`music-acquisition/`** (`126-youtube-music-acquisition`). YouTube Music acquisition, ending in
  the downloads root. One `YOUTUBE_MUSIC` `MediaSource` per album (`downloadPath` `music/<albumId>`),
  one `MusicTrackDownload` per acquired track, `MusicTrackCandidate` rows per track.
  - `music-acquisition.service.ts`: the three triggers, `candidates`, `setYoutube` (the correction),
    `releaseHold`, the row controls (`stop`/`start`/`delete`, reached through `downloads/`),
    `retry`/`discard` per track, `unwindForAlbums`, the edition lock and the `/downloads`
    projection (`downloadsForMusic`, batched). Every trigger and correction locks the album row
    (`SELECT … FOR UPDATE`) and enforces one live (non-discarded) row per track under that lock.
    A re-acquire, a Retry or a correction creates a fresh row and stamps the old one `discardedAt`;
    reports keyed by a discarded id answer `error.music.download_gone`. The unwind (Delete and
    REQ-10) cancels and withdraws every unfinished row **strictly** before touching disk or rows, so
    an unreachable Redis aborts it with nothing deleted. Stop and Discard write the rows first and
    stop the queue best-effort, which is safe because a report about a paused or discarded row is
    refused. Start while `music_enabled` is off leaves the rows `PAUSED`.
  - **One-track upload (`170-music-track-acquire-modal`)**: `MusicTrackUploadService.start` opens a
    `LOCAL_FOLDER` `PENDING` `MediaSource` with `musicAlbumId` **and** `musicTrackId`; `close` runs
    when tus finishes its one file (no finish mutation), supersedes the track's live rows
    (`supersedeTrackRows`, shared with `setYoutube`), writes one `READY` row through `ready-row.ts`
    (`readyRowData`) and enqueues `127`'s conversion, with no duration check. `musicTrackId` is the
    discriminator against `147`'s album session: every album-session reader (`openMusicSessionWhere`,
    `MusicUploadService.start`, `SessionService.findOpenMusicSession`, `backfillScans`) must filter
    `musicTrackId: null`, or `finishMusicAlbumUpload` closes a one-file session as the whole album.
    A track that holds a library file needs `force` (the ticket's replace marker for an upload) and
    runs `music-track-replace.ts` (`146`'s clean for that one track, `includeAdopted`), in the same
    transaction as the new row; the conversion of a replacing upload is enqueued by
    `MusicFilingService.enqueuePendingForAlbum` once the clean closes. A track-upload row's `retry`
    goes only to `retryFiling`/`retryConversion`, never the YouTube branch; `hasActiveTorrent`
    ignores track-upload sources.
  - **Disc upload (`172-music-disc-upload`)**: `MusicUploadService.start(albumId, discNumber | null, …)`
    opens a `LOCAL_FOLDER` `PENDING` source with `musicAlbumId` and `musicDiscNumber` set;
    `musicDiscNumber` is the disc-session discriminator beside `musicTrackId`, so every album-session
    reader (`activeSource`, `assertNoOpenAlbumUpload`, the open-session lookup) filters
    `musicDiscNumber: null` and a disc session never reads as the album's. `finishMusicAlbumUpload`
    on a disc session calls `MusicReplaceService.replace` with that disc's `trackIds`
    (`discardLiveRows` + `stopSuperseded`, never the album-wide `unwind`). Gates are per disc:
    `hasOpenClean(client, albumId, discNumber?)` counts a clean only when it touches the disc
    (an item on it, `removeAfter`, `switchAfter` or an album-scoped replace), and
    `assertDiscFree` refuses `disc_upload_open` on an open disc session or a disc source with an
    active row; `acquire` with no track ids skips tracks of a busy disc. `scanned` passes
    `discCount: 1` for a disc source.
  - **Paused conversion (`143-music-conversion-stop`)**: `PAUSED` with a `relativePath` and no
    `convertedAt` means the conversion was stopped, not the download; there is no column for it.
    Stop cancels it (`stopConversion` on the row as it was **before** the write) and Play
    re-enqueues it on `music-convert`. Every write that turns `PAUSED` into `QUEUED`, and
    `isHeld`, must carry `relativePath: null`, or the track is downloaded again or a shared torrent
    reads as held.
  - `music-reports.service.ts`: the eight service-only operations (`@AllowService()` plus the
    `principal.type !== 'service'` check in `music-service.resolver.ts`).
  - **Automatic wait after a block (`149-music-youtube-pacing-cookies`).** `blocked()` stores the key
    as sent and, for the first three consecutive blocks, leaves the held rows `QUEUED` with no key
    for 60/120/240 s; the fourth writes `126`'s `PAUSED` hold. The state is the Redis key
    `music:youtube:hold` (`{ until, count }`, no TTL, so the count survives its wait),
    `queue/music-youtube-hold{,.service}.ts`. The gate is `MusicQueueService.enqueue`, the one
    producer: during a wait it adds no job. `music-hold-release.service.ts` releases: a
    one-minute cron, a timer armed by `blocked()` and one sweep at boot enqueue every `QUEUED`
    YouTube row with no BullMQ job. A successful `matched`/`downloaded` resets the count, and
    `releaseHold()` resets it only when it found `PAUSED` rows, never ending a running wait.
  - `music-files.service.ts`: every delete goes through `MediaRootsService.resolveFromRoot` +
    `isInsideRoot`, refuses the downloads root itself, and never touches the destinations root.
    Whatever deletes a superseded or discarded file also nulls that row's `relativePath` and file
    fields, or the track keeps reading `DOWNLOADED`.
  - `youtube-cookies.service.ts`: the cookies are a Setting outside the catalog, read only by
    `musicTrackDownloadDetails`, never logged.
  - `music-download.projection.ts` is pure. `Download.jobs` stays empty for music and the children
    go in `musicTracks`.
  - Status is written only by `TitleStatusService.recomputeMusicTrack`/`recomputeMusicAlbum` from
    `pipeline-status/music-status.ts`.
  - Tests run over `testing/music-prisma.fake.ts` (in-memory, returns copies like Prisma, cascades
    `MediaSource` → `MusicTrackDownload`) and `testing/music-harness.ts` (a real `mkdtemp` root).
  - **Torrent path (`131-music-torrent-acquisition`).** A music torrent is a `TORRENT_SEARCH`/
    `TORRENT_FILE` source with `musicAlbumId` set; a YouTube source and a torrent never share an
    album (`album_source_busy` without `force`, `album_torrent_active` from the YouTube triggers).
    `music-source-activity.ts` holds `ACTIVE_ROW_WHERE`, the one definition of "a row still in
    flight" both refusals use. `music-torrent.service.ts` (`MusicTorrentService`): `search`
    (`IndexerService` with music categories, ranked by `indexer/music-ranking.ts`), `attach`
    (validate, then qBittorrent, added with `stopCondition=MetadataReceived`), `files`/`setFiles`
    (the picker), `completed`/`scanDetails`/`scanStarted`/`scanned`/`scanFailed` (the worker's
    `music-torrent-scan` on the `music-convert` queue; `scanned` runs REQ-8/9 and enqueues
    conversions), `reconcileOrphans` (worker boot, `scanOrphanCount` then `scan_interrupted`), a boot
    `backfillScans`, and the one-minute `tick`: metadata arrival or the 10-minute
    `torrent_no_metadata` timeout, progress sync, then `MusicFallbackService.sweep()`. Metadata
    arrival is read from the file list's size, never from `PAUSED` (qBittorrent reads `stoppedDL`).
    `torrent-files.ts` (pure) preselects audio and `.cue` files and decides `awaitingFileSelection`;
    `torrent-match.ts` (pure) matches scanned files to tracks by tags, disc folder and filename
    numbers, expanding a FLAC `.cue` image into one candidate per cue entry (`141`; invariant: `cueStartFrame != null` means `relativePath` is a shared image, which no cleanup path may delete). `music-torrent.resolver.ts` serves the six user operations,
    `music-torrent-service.resolver.ts` the four service-principal ones (same principal check as
    `music-service.resolver.ts`). `MusicTorrentCleanupService.finishIfDone` removes the torrent and
    deletes the folder once a settled source has no active row, keeping the folder while
    `unmatchedFiles` or an `ERROR` row still holding its input exists; it is its own provider to
    break a cycle. Every unwind of a music torrent removes it with its files first and aborts with
    nothing removed when the client is unreachable.
  - **Shared torrents (`132-music-torrent-shared-albums`).** The torrent is a `MusicTorrent` row
    (unique nullable `infoHash`, release, folder, `awaitingFileSelection`); each album keeps its own
    `MediaSource` (`musicTorrentId`, `autoAdded`, `unmatchedFiles`, rows, status), so video sources
    keep `MediaSource.infoHash @unique` (NFR-2). A row whose torrent is gone from qBittorrent is
    retired (`infoHash` null, `retiredAt`), which lets a re-add create a fresh one. Adding a hash a
    live `MusicTorrent` holds joins it (album page or the artist page's `searchMusicArtistTorrents`
    + `addTorrentToMusicAlbums`/`addMagnetToMusicAlbums`, one source per ticked album, busy albums
    refused with `albums_source_busy` without `force`); a video-held hash is still
    `already_attached`, and `AttachSourceService` refuses a music-held one. One file selection per
    torrent: `torrent-assign.ts` (pure) assigns each file to an album by the deepest folder naming its
    title (longest title wins, a tie is unassigned), the picker labels folders by album, and each
    album is scanned once with its assigned files plus the unassigned ones (an unassigned file two
    albums would match is matched by neither). Completion (`completedTorrent`) stops the torrent once
    and scans every unscanned sharing source. Stop/Play act on the torrent and every sharing source;
    Delete unwinds only that album, and only the last source's unwind removes the torrent, its
    folder and the row; cleanup decides for the whole torrent.
    Since 0.2.0, the user's folder choices (`MusicTorrent.folderAlbums`, JSON list of
    `{ folder, albumId | null }`) are an input of `assignFiles` itself, and every reader passes them
    (picker, scan, projection, cleanup); the deepest choice wins, and a choice naming an album that
    left is ignored. A join no longer opens the picker: the new source stays `PENDING` and the tick's
    `onMetadata` runs `autoSelectShared` (`torrent-files.ts`, pure) for a torrent backing more than
    one album, selecting without the picker when every unscanned album has between one audio file
    and its track count, and unassigned audio only when every one is full; otherwise the picker
    opens. Priorities count as a selection only once a source is past `PENDING` (a fresh torrent
    reads every file at 1), and a torrent whose metadata was seen is never timed out. An auto-added
    pending source skips the automatic path (REQ-11). `setMusicTorrentFiles`' `folderAlbums` is
    validated (`torrent_folder_assignment_invalid`), merged over the stored choices and written in
    the same guarded update that closes the picker, through the shared `commitSelection`; a
    selection starving an unscanned album is `torrent_albums_without_audio` naming it.
    `musicTorrentAlbums` lists the sharing albums with `scanned` (no source in `PRE_SCAN`), the same
    test the validation uses.
  - **Manual match (`165`).** `assignFiles` (`assignMusicTorrentFiles`) lets an album owner pair
    unmatched files with `not_in_torrent` tracks, all or nothing, with no duration check. Ownership is
    `assertOwnedAlbum`, never `ownedTorrentSource` (it needs a live torrent and these are retired);
    `lockAlbum` + `assertNotRetagging` + `assertNotCleaning` run in the transaction. The row is written
    by the module-level `readyRowData`, the same helper `scanned` uses, plus `matchedByHand`; the
    assigned paths leave every sharing source's `unmatchedFiles` and `unmatchedFileFacts`
    (`unmatched-facts.ts`: path, reported duration, `image`, written by `scanned`; null for sources
    scanned before `165`). A path counts as consumed by comparing its `resolveInSource` result with
    the rows' `relativePath`. `Download.assignableFiles` is the computed unmatched list minus images,
    empty unless the caller owns a scanned, non-retired music torrent with a `not_in_torrent` child.
  - **Fallback (`131` REQ-10, `music_torrent_fallback_enabled`, default `false`).**
    `acquireMusicAlbum`/`acquireMusicArtist` first create `matchOnly` rows (`music` matches and
    downloads nothing); `music-fallback.service.ts`'s `onMatchResolved` decides once per album
    (`MusicAlbum.torrentFallbackAt`): no gaps, a user action, the setting off or no qualifying
    release convert the rows to ordinary YouTube downloads in place; otherwise the best release is
    attached with `autoAdded`, and one that needs the picker or fails falls back to YouTube
    (`fallBackToYoutube`). Since `132` REQ-11 the fallback never joins: a pick whose hash backs a
    live `MusicTorrent` converts the rows to YouTube in place, `attach` refuses an `autoAdded` join
    (the pick's hash resolved late), and on a shared torrent's metadata only the auto-added sources
    are unwound and fall back while a manual one keeps the picker. `sweep()` on the tick closes an album no report will and redoes a
    decision stamped but unfinished after 15 minutes (`STALE_DECISION_MS`). The service reaches
    `MusicTorrentService` through the `MUSIC_TORRENT_ATTACHER` token (`ModuleRef`, `useExisting`),
    because the torrent service depends on it.
  - `131` error keys thrown: `album_source_busy`, `album_torrent_active`, `torrent_selection_closed`,
    `torrent_no_audio_selected`; stored on a source or track: `torrent_no_metadata`,
    `cue_image_unsupported`, `cue_invalid`, `torrent_no_match`, `scan_failed`, `scan_interrupted`, `not_in_torrent`
    (all `error.music.*`).

- **`music-playlists/` and YouTube** (`161-youtube-playlist-import`). The same module takes a YouTube
  link: `youtube-playlist-reference.ts` classifies it (`PLAYLIST`, `ALBUM`, or `playlist_url_invalid`),
  `youtube-playlist-read.service.ts` owns `YoutubePlaylistRead` rows and the `music-youtube-playlist`
  job (hold gate, `lifo`, idempotent reports, `download_gone` once cancelled; a hold release and
  `musicServiceStarted` re-enqueue a `READING` read with no job), and handlers register per kind:
  `PLAYLIST` (`music-playlists.service.ts` `applyEntries`, sharing the Spotify sync transaction),
  `ALBUM` (`youtube-album-registrar.ts`: Apple, then MusicBrainz, register or reuse and own, pin the
  videos, acquire nothing; `album-link-match.ts` is shared with the Spotify registrar. Since 0.9.0 a
  `PL…` list imported with `asAlbum` goes through `registerList` instead: `youtube-list-as-album.ts`
  picks the album whose tracks the list covers, at least 80 % by title with the artists agreeing, and
  videos are pinned by title, never by position) and `DISC`
  (`music-album-disc-playlist.service.ts`: a disc replacement through `146`'s clean, applied after the
  clean by `MusicCleanService.afterRun`; the pairs wait in `MusicAlbumClean.switchTarget`). The run is
  keyed by `playlist-entry-key.ts` (`spotify` or `youtube`) and records into `SpotifyTrackMatch` or
  `YoutubeVideoMatch`. `youtube-entry-cleanup.ts` (REQ-10, provisional) and `playlist-video-fit.ts`
  (`max(8 s, 8 %)` album, `max(3 s, 2 %)` playlist) feed `MusicAcquisitionService.pinPlaylistVideo`,
  which sets `MusicTrack.youtubeFromPlaylist`: `acquire` keeps such a video like a hand choice, Retry
  and `setMusicTrackYoutubeVideo` clear the flag.
- **Full-album video (`162-youtube-full-album-video`).** A video pasted under a disc is a `DISC_VIDEO`
  read: `disc-video-segments.ts` parses chapters, description start times and ranges (REQ-4),
  `disc-video-pairing.ts` pairs segments with tracks (count first, then `segmentWindowMs`,
  `max(8 s, 8 %)`) and holds `validateReviewedSegments` (0.4.0; since 0.5.0 it checks overlap in start order, a cut may sit anywhere in the video) and `pairSegmentsByTitle` (0.5.0: a video in another order is paired by catalog or `169` readable title, kept only when it leaves fewer segments outside their windows, and always sent to review). A duration mismatch waits in
  `AWAITING_REVIEW` with the proposal stored; a count mismatch still fails.
  `confirmMusicAlbumDiscVideoSegments` (also accepted from `AWAITING_CONFIRMATION`) validates
  before the claim and shares `confirmWith` with `confirmDurations`; it writes the segments and
  `segmentsReviewed` in one `updateMany`. `music-disc-video.service.ts` owns the one
  `music-disc-video` download that feeds the disc's tracks and the reports back from `music`.
- **`music-playlists/`** (`129-spotify-playlist-import`). A user pastes a public Spotify playlist
  link; `api` reads Spotify's public embed page once (no OAuth, no Web API, at most 100 entries)
  and stores the list as `UserMusicPlaylist` + `UserMusicPlaylistEntry` (keyed by `playlistId` +
  `position`).
  - `music-playlists.service.ts`: import, sync, remove, list, get (which restarts a sync left
    `SYNCING` with its claim free) and the two entry mutations. Nothing is written before Spotify was
    read successfully; a Sync that fails keeps the stored entries and reads `FAILED`. Both entry
    mutations name the entry by `position` **and** `spotifyTrackId` and refuse a mismatch with
    `playlist_entry_not_found`, because a correction (`SpotifyTrackMatch.chosenByUser`) applies to
    every user. `match` is derived in `projectEntry`, never stored.
  - `playlist-run.service.ts`: the in-process background run (no BullMQ queue), one at a time per
    playlist under the Redis claim `music:playlist:<id>`, refreshed after each entry and released at
    boot. Per entry: the caller's removal mark (REQ-10b) skips it; else the shared `SpotifyTrackMatch`
    is reused, or MusicBrainz is searched (`searchRecordings` with the base title and the first
    artist), the album is registered and owned (`MusicRegistrationService.addAlbum`), the track is
    matched inside the current edition, the match is created (`P2002`-tolerant, never over a
    hand-picked one). Since 0.3.0 the run acquires nothing and re-checks that music is enabled before
    each entry; `MusicPlaylistsService.download` (`downloadMusicPlaylist`) is what calls
    `acquireTrack`, per matched track of an owned album, storing a refusal on the entry.
    `catalog_unavailable` leaves the entry `PENDING` and the run continues.
  - `recording-match.ts`: REQ-4's scoring, a copy of `services/music/src/match/score.ts`'s
    normalizer (Article X), plus the release-group choice order and `matchInEdition`. Spotify joins
    artists with `,` + U+00A0, so the artist line splits on `/,\s/u`.
    `recording-match.corpus.spec.ts` replays recorded MusicBrainz answers for 11 real playlists
    (`testing/recording-corpus/`) and never hits the network.
  - Removal marks (`UserMusicPlaylistRemoval`) are written by `music/playlist-removal-marks.ts` as
    the first statement of `removeAlbum`'s and `removeArtist`'s transactions, before the cascade
    deletes the matches.
  - `music/music.module.ts` exports `MusicBrainzClient` so the module shares the one MusicBrainz gate.
  - Since 0.2.0 the bar takes album and track links too, through `importSpotifyLink`
    (`spotify-link.service.ts`): a playlist is `MusicPlaylistsService.import` wrapped; an album,
    since `142`, is registered from the embed page as `source = SPOTIFY`
    (`spotify-album-registrar.ts`; release date and artist id come from the public album page), or
    reuses a registered album with the same track count and durations; since `152` it only registers
    and owns (the owner
    downloads from the album page); no MusicBrainz release-group search and no
    `spotify_album_no_match`; a track runs
    `SpotifyTrackResolver.resolve`, the per-track core lifted out of the run (shared match or
    since `142` an Apple song first (`apple-track-step.ts`, `apple-track-match.ts`), else
    recording search, `addAlbum`, `matchInEdition`, `recordMatch`; it throws
    `playlist_no_match`/`playlist_track_not_in_album` instead of writing entry keys), then `SpotifyLinkService` calls `acquireTrack`
    and clears the caller's removal mark. `importSpotifyLink` raises both no-match keys with
    `params: { artist, name }` (Spotify's verbatim values). The run keeps its entry keys and mark
    check around the same resolver, so a track link and a playlist entry cannot match differently.

**Infrastructure**: `prisma/` (`PrismaModule` + `PrismaService`, effectively global), `redis/`,
`queue/` (BullMQ producers; `queue/types.ts` is the job payload contract with the worker).

**`clients/`** is not a Nest module — plain adapter classes grouped by external system:
`clients/tmdb/`, `clients/indexer/` (`client.ts`'s `filterData` groups every raw Prowlarr row by
uppercased `infoHash`, else a 40-hex hash pulled from `guid`, else a key derived from the
normalized title and size — it issues no HTTP request beyond the one to Prowlarr; the old
eager-resolve-with-8s-timeout-then-drop behaviour and its dead scoring path (`filterIAData` and the
module that scored results by source/audio) are gone. `resolve-info-hash.ts` holds the extracted
`resolveInfoHash(urls, timeoutMs?)` —
same three-step ladder, same 8s per-URL abort — called only from the add path
(`movies`/`episodes`' `attachTorrentSource` callers) when the row the user picked has no hash yet;
it throws `error.indexer.no_infohash` rather than ever returning a falsy string, since
`attachTorrentSource`'s own `infoHash` parameter stays non-null by design), `clients/torrent/`
(qBittorrent client + `magnet.ts` parser — `address.ts`'s `torrentOrigin()` is the one place the qBittorrent URL is built, shared with `shared-login/`: `QBITTORRENT_WEBUI_PORT` wins over the seeded `torrent_port` Setting; since `104-torrent-api-key-auth` every request carries `Authorization: Bearer` from `auth.ts`'s `torrentAuthHeaders()`, which reads `TORRENT_API_KEY` from `process.env` (never a Setting; unset sends no header and qBittorrent answers `403`), and `shared-login/`'s `setQbittorrentLogin` sends it too, reporting `credencial rechazada (TORRENT_API_KEY)` on `401`/`403`; `downloads/torrent-client-failure.ts` holds the one `TorrentClientError` → `HttpException` mapping (`401`/`403` → `error.download.torrent_client_unauthorized`, else `torrent_client_rejected {status}`) shared by `DownloadsService.callTorrentClient` and `AttachSourceService`, plus `describeTorrentClientFailure` for the live-read log lines —
since `022-download-status-tags` also `start()`, tag-aware `add()`/`info()`, and state sets brought
to qBittorrent 5.0; deliberately **no** `setForceStart`, a member with no caller; since
`052-deselected-torrent-files` also `files(hash)` — `GET torrents/files?hash=<lowercased>`, a sibling
of `info()` read the same way, throwing `TorrentClientError` on any non-2xx including a 404 for an
unknown hash — lowercasing is load-bearing, since an indexer-sourced `infoHash` is stored uppercase
and qBittorrent 404s on the mismatch), `clients/media-server/`
(with a `registry.ts`; since `072` each entry also declares `layout` (`jellyfin`|`plex`), `defaultPort`, `credentialLabel` and `credentialHelpUrl`, and `plex.ts` is the second client), plus the shared `clients/types.ts`.
`clients/fanart/`, `clients/theaudiodb/` (`130`), artist images by MBID:
- **Outcome.** Both return `ArtistImageOutcome` (`clients/artist-image-outcome.ts`): `found` (at
  least one URL, via `foundOrNone`), `none`, or `failed` with `keyRejected` for a 401/403. A reason
  never carries the request URL or a key.
- **fanart.tv.** `GET webservice.fanart.tv/v3/music/<mbid>?api_key=…`; since `133` the one key is
  the administrator's `fanart_client_key` Setting (catalog kind `secret`), sent as `api_key`, never
  as `client_key`; an empty Setting → `none` with no request. No key is read from the environment or
  from `/app/secrets` (constitution Article XIII). An MBID with no entry answers 200 `{}` (or `[]`),
  not 404; both read as `none`. `select.ts` picks `hdmusiclogo` before `musiclogo`, then most
  `likes` (a string, NaN as 0), first listed on a tie.
- **TheAudioDB.** `artist-mb.php?i=<mbid>` under the key from the `theaudiodb_api_key` Setting
  (catalog kind `secret`, `133`), which the production seed creates as TheAudioDB's public free key
  `123` with `backfillEmpty: false`, so an administrator who empties it is not refilled; an empty
  Setting → `none` with no request, and a failed reason redacts the key. `artists: null` → `none`,
  empty strings absent, its own ≥ 2.1 s gate between request starts.
- **Hosts.** `clients/artist-image-host.ts` allows only `https` on `assets.fanart.tv` /
  `r2.theaudiodb.com`, at most 512 characters, no userinfo or port; anything else is dropped.
`clients/musicbrainz/` (`125`):
- **Gate.** One in-process FIFO gate leaves ≥ 1 100 ms between request starts. Every MusicBrainz
  call goes through it, which is sound because exactly one `api` runs.
- **503 handling.** A 503 pauses the whole gate, using `Retry-After` or an exponential 1/2/4/8/16 s
  backoff, and is retried up to 5 times. After that it surfaces as `error.music.catalog_unavailable`,
  never as an empty list. A lookup answering 400 or 404 is `not_found`.
- **Logging.** Each request logs `MusicBrainz <path> <status>, +<ms>ms since previous start` at
  debug level.
- **User-Agent.** It is `Perceptor/<PERCEPTOR_VERSION|dev> ( <musicbrainz_contact> or the project
  URL )`, with the contact re-read on every request. The `api` image does not receive
  `PERCEPTOR_VERSION` yet, so it reads `dev`.
- **Recording search** (`129`). `searchRecordings(title, artist)` sends
  `recording:"<t>" AND artist:"<a>"` with `limit=100` through the same gate; a 400 reads as no
  recordings.
- **Album search** (`129` 0.2.0). `searchAlbumReleaseGroups(title, artist)` sends
  `releasegroup:"<t>" AND artist:"<a>"` with `limit=25`, same gate, same 400-as-empty reading,
  mapped with `mapReleaseGroup`; `searchReleaseGroups` (`125`'s free text) is untouched.

`clients/spotify-embed/` (`129`): `SpotifyEmbedClient.playlist(id)` sends one `GET` to
`open.spotify.com/embed/playlist/<id>` with no cookie, no `Authorization` and a fixed generic
User-Agent, and `parse.ts` reads `__NEXT_DATA__` (`props.pageProps.state.data.entity`). A missing or
private playlist answers **HTTP 200** with `pageProps.status: 404`, mapped to `playlist_not_found`;
any other failure or shape change is `playlist_unavailable`, logged with the missing field path and
never the page body. Since 0.2.0 `album(id)` and `track(id)` read `embed/album/<id>` and
`embed/track/<id>` through the same request helper (`parseEmbedAlbum`: `name`, `subtitle` as the
artist line, `trackList`, an empty list is a shape error; `parseEmbedTrack`: `title`, `artists[]`
joined with `", "`, `uri`), and `parseSpotifyReference` reads REQ-1's forms into
`{ kind: playlist|album|track, id }`; `parsePlaylistReference`/`requirePlaylistReference` stay
playlist-only, so `importMusicPlaylist` still refuses an album link.

`clients/tmdb/multi.ts` is the pure mapper for `search/multi` rows (film/series discriminated by
`media_type`, everything else dropped), used by `TmdbClient.searchMulti()`.

Loose `app.*` files at `src/` root wire it together and expose a trivial REST health item.

## Commands

Everything through `bin/npm api …` from the repo root (never bare `npm`/`npx`/`prisma`):

| Command | Purpose |
| :-- | :-- |
| `bin/npm api run start:dev` | Nest in watch mode (what the `dev` Docker stage runs) |
| `bin/npm api test` | Jest unit tests (`*.spec.ts`) |
| `bin/npm api run test:cov` | Jest with coverage, written to `coverage/` |
| `bin/npm api run test:e2e` | Jest e2e suite, config in `test/jest-e2e.json` |
| `bin/npm api run lint` | ESLint with `--fix` |
| `bin/npm api run prisma:generate` | regenerate `@prisma/client` |
| `bin/npm api run prisma:migrate` | `prisma migrate dev` — run after `bin/dbinit` on a fresh DB |

Seed data runs via `prisma/seeds/index.ts`, wired as the `seed` command in `prisma.config.ts`;
`prisma migrate dev` prompts to run it. It calls `seedLanguages`, `seedUsers`, `seedMovies`,
`seedSettings` and `seedMediaSource` in turn. `prisma/seeds/languages.ts` seeds every ISO-639-1
language keyed by its now-unique `tag`, plus two regional variants for Spanish —
`{ tag: 'es-419', iso2: 'es', iso3: 'spa' }` and `{ tag: 'es-ES', iso2: 'es', iso3: 'spa' }` — beside
the base `es` row (`030-language-regional-variants`); idempotent via `findUnique` on `tag` before
`create`, same as every other seeder here. `prisma/seeds/settings.ts` seeds
`path_downloads`/`path_movies`/`path_shows` as **segments relative to the declared roots**
(`.`/`Movies`/`Shows`), plus torrent/tracker/media-server/TMDB config keys. All create-only (checks
`findUnique` before `create`), so re-running never clobbers a real value already set through the UI.

`src/media-roots/` is the single owner of "is this path inside a declared root?" — used by settings
validation, by `QbittorrentClient` to resolve `path_downloads`, and by `ProcessJobsService` to resolve
`path_movies`/`path_shows` into the worker's `outputRoot`. `MediaRootsService.resolveFromRoot()` is
the actual traversal/symlink guard — see its doc comments and `media-roots.service.spec.ts` for the
escape suite it defends against. Since `047-source-deletion`, it also answers a plain containment
question — `isInsideRoot(rootId, absolutePath): Promise<boolean>`, built on the same
`realpath`-of-deepest-existing-ancestor check — used by `DownloadsService` to gate an on-disk delete
to the downloads root before it recurses. **Do not use `containerToHostPath` for containment**: it
returns `null` whenever `hostPath` is relative, the `.env.example` default, which would silently
refuse every path on a default install.

## Schema/enum reality check

`prisma/schema.prisma` defines exactly nine enums — verify with `grep -n '^enum' prisma/schema.prisma`
rather than trusting this list:

| Enum | Values |
| :-- | :-- |
| `SourceKind` | `TORRENT_SEARCH`, `TORRENT_FILE`, `LOCAL_FILE`, `LOCAL_FOLDER` |
| `SourceStatus` | `PENDING`, `QUEUED`, `DOWNLOADING`, `PAUSED`, `READY`, `SCANNED`, `ERROR` |
| `EncodeStatus` | `WAITING`, `QUEUED`, `ENCODING`, `COMPLETED`, `ERROR`, `DISCARDED`, `STOPPED` (`097-encode-stop`: a file the user paused, exposed as `PAUSED`; in flight but not active, never a race winner; `054`'s boot reconcile never selects it) (`095-season-pack-per-file-encode`: a file the user dropped; terminal, counts as finished for cleanup, never as delivered) |
| `MediaStatus` | `MISSING`, `DOWNLOADING`, `ENCODING`, `COMPLETED`, `ERROR` |
| `LanguageTrackKind` | `AUDIO`, `SUBTITLE` (`021-user-preferences`) |
| `TorrentGroupScope` | `MOVIE`, `SHOW` (`021-user-preferences`) |
| `ScheduledTaskOutcome` | see `src/scheduler/` (`035-scheduled-tasks`) |
| `ContentKind` | `LIVE_ACTION`, `ANIME`, `CGI` — replaces `Movie.isLiveAction`/`Show.isLiveAction`, a boolean no code path had ever written (`057-content-kind-classification`) |
| `GrainMode` | `INHERIT`, `ON`, `OFF` — a title's own override of the installation's grain-optimization switch; the worker-facing `EffectiveGrainMode` (`AUTO`/`ON`/`OFF`, `INHERIT` resolved away) is a GraphQL-only enum with no Prisma counterpart (`092-film-grain-optimization`) |

**There is no `MEDIA_TYPE` or `MediaType` enum**, here or anywhere in Prisma. `services/web` declares
its own `MEDIA_TYPE` (`MOVIE`/`SHOW`) in `src/types/media.ts` — a web-side type, not a database one.
A movie/show discriminator in `api` would have to be added to `schema.prisma` and migrated first.

There are 20 models and 41 migrations (counted 2026-10-17, after `095-season-pack-per-file-encode`, whose `encode_status_discarded` only widens `EncodeStatus`; previously 40 after `092-film-grain-optimization`,
which added no model — only `Movie.grainMode`/`Show.grainMode GrainMode @default(INHERIT)`, no
backfill, and its migration) — verify with
`grep -c "^model " prisma/schema.prisma` rather than trusting the number. Worth knowing: the three
`*Language` join tables reference `UserMovie`/`UserShow` through their composite FK rather than
`User`+`Movie`/`Show` separately, so a language preference disappears automatically when the title
leaves the library. The three newest models — `UserLanguagePreference`, `TorrentGroup`,
`UserTorrentGroup` (`021-user-preferences`) — are the per-user counterpart: `UserLanguagePreference`
is keyed `@@id([userId, languageId, kind])`, split by `LanguageTrackKind` rather than per-title, and
`UserTorrentGroup` carries its own `scope` column (`044-settings-screen-polish` moved it here from
`TorrentGroup`, which is now just `{ id, name }`) as part of its widened `@@id([userId,
torrentGroupId, scope])` — a write scoped to one `TorrentGroupScope` narrows its `deleteMany` to
`{ userId, scope }` directly, no join needed, or it would silently wipe both scopes at once.

## Tests

- Unit specs are `*.spec.ts` colocated under `src/` (jest `rootDir: "src"`).
- E2E specs live in `test/*.e2e-spec.ts` with their own config. Note `src/auth/test/auth.e2e-spec.ts`
  is picked up by **both** configs, because the default `testRegex` also matches `e2e-spec`.

**Two styles coexist. Only one is the convention.**

Follow `src/media-roots/media-roots.service.spec.ts` and `src/clients/torrent/magnet.spec.ts`:
`describe` for the unit, `it(...)` strings in the indicative (`it('rejects a symlink pointing outside
the root')`), a header comment stating *what class of bug this defends against*, and real fixtures
where mocking would defeat the purpose — `media-roots.service.spec.ts` runs against a real `mkdtemp`
with real symlinks because a bug there is a real path traversal. Copy their *structure* for a new
suite, in English.

The house technique is **fault injection** — a case earns its place by being verified to fail when
the rule it covers is removed (an ownership `where` clause dropped, a `select` switched from `iso3`
to `iso2`, a demote moved after its create). Write new cases that way.

Do **not** extend or imitate `users.resolver.spec.ts` or `app.controller.spec.ts` — those 18-line
`expect(service).toBeDefined()` files are `nest g` scaffolding (Constitution, Article IX).
`src/users/users.service.spec.ts` *used to be* on that list and is now a real suite; follow it.

## Current state

As of 2026-09-11 (`054-interrupted-encode-recovery`): `bin/cli api npx --no tsc --noEmit`
reports **0 errors**, `bin/npm api test` is green at **471** tests across **43** suites, and
`git status --short services/api/prisma` shows a modified `schema.prisma` plus one new migration
directory (`ProcessJob.recoveryCount Int @default(0)` — see root `CLAUDE.md`). **Re-run both rather
than trusting these numbers** — they exist so an agent can prove a change added nothing, not as a
fact to cite.

As of 2026-09-14 (`055-environment-panel`): `bin/cli api npx --no tsc --noEmit` reports **0
errors**, `bin/npm api test` is green at **477** tests across **44** suites (the new
`environment/environment.service.spec.ts`), and `git status --short services/api/prisma` is
**empty** — this feature added no Prisma model and no migration.

As of 2026-09-14 (`056-shorts-runtime-classification`): `bin/cli api npx --no tsc --noEmit`
reports **0 errors**, `bin/npm api test` is green at **483** tests across the same **44** suites
(4 removed with the retired `addMedia(asShort:)` guard suite, 10 added covering the runtime
derivation), and `git status --short services/api/prisma` is **empty** — no migration, as
`Movie.isShort` already existed. `git diff services/api/src/schema.gql` shows exactly one hunk,
`addMedia` losing `asShort: Boolean`.

As of 2026-09-15 (`057-content-kind-classification`): `bin/cli api npx --no tsc --noEmit` reports
**0 errors**, `bin/npm api test` is green at **506** tests across **46** suites, up from 44 (the new
`src/media/content-kind.spec.ts` and `src/clients/tmdb/client.spec.ts`, plus derivation/mutation
cases added to `movies.service.spec.ts`, `shows.service.spec.ts`, `movies.resolver.spec.ts` and
`process-jobs.service.spec.ts`), and `git status --short services/api/prisma` shows a modified
`schema.prisma` plus one new migration directory (`enum ContentKind`; both `isLiveAction` columns
dropped, `contentKind ContentKind @default(LIVE_ACTION)` added, no backfill). `git diff
services/api/src/schema.gql` matches `docs/spec/features/057-content-kind-classification/spec.md`
§ GraphQL Contract Delta exactly.

As of 2026-09-19 (`060-duplicate-torrent-add`): `bin/cli api npx --no tsc --noEmit` reports **0
errors**, `bin/npm api test` is green at **559** tests across **46** suites (up from 536; 7 new cases
for the movie twin, 8 for episodes, 8 for seasons), `git status --short services/api/prisma` is
**empty**, and `src/schema.gql` differs only by type/field reordering from a regeneration (no contract change). The typecheck command now emits nothing: `noEmit: true` in `tsconfig.json`, overridden to `false` in `tsconfig.build.json`, because npm swallowed `--noEmit` and every typecheck used to write an alias-unrewritten build into `dist/`, crashing the dev watcher on its next recompile.

As of 2026-09-26 (`076-automatic-movie-acquisition`, code complete, live pass pending): `bin/cli api npx --no tsc --noEmit` reports **0 errors**, `bin/npm api test` is green at **883** tests across **62** suites, one migration (`add_user_acquisition_windows`, three `User` booleans defaulting to `false`; `prisma migrate status` up to date), and `src/schema.gql` gains exactly `acquireTheatrical`/`acquireDigital`/`acquirePhysical` on `UserPreferences` and `Mutation.setAcquisitionWindows`.

## Known debt

None currently recorded for this service.

## Per-file encode control (`095-season-pack-per-file-encode`)

- `pipeline-status/pipeline-status.ts` owns the per-file rules: `deriveSourceStatus` drops `DISCARDED`
  jobs, reads `ENCODING` while any job is active even if a sibling is `ERROR`, and yields `DISCARDED`
  only when every job is; `cleanupDecision(jobs, hasUnmatchedFiles)` is the one place that decides
  `removeTorrent`/`deleteDownloadPath`, shared by `ProcessJobsService.encodeCompleted` and
  `DownloadsService.encodeJobDiscard`. `jobLastError`/`jobRetryable`/`projectJobStatus` feed
  `DownloadJob` (`WAITING` is projected as `QUEUED`).
- `097-encode-stop`: `pipeline-status.ts` splits `ACTIVE_ENCODE_STATUSES` (FFmpeg runs or will) from `IN_FLIGHT_ENCODE_STATUSES` (plus `STOPPED`); `DownloadsService.stopJobs` writes `STOPPED`, withdraws queued entries first and cancels the running one last; `resumeEncodeStage` resumes `ERROR` and `STOPPED` and treats a still-present queue entry (`removeEncode` false) as an enqueue failure.
- `process-jobs/` guards the worker's reports: `encodeStarted` refuses a `DISCARDED` row with
  `error.encode.discarded`, `encodeProgress` writes only an `ENCODING` row, `encodeFailed` ignores a
  `DISCARDED` one, and `encodeCompleted` still lands `COMPLETED`.
- `downloads/`: `encodeJobStart` retries one `ERROR` job through `resumeEncodeStage`, which now
  verifies the BullMQ entry landed (`EncodeQueueService.isEncodePending`) and rolls back otherwise;
  `encodeJobDiscard` acts on cleanup only on a false-to-true change and runs `unwindLosingSiblings`
  only when the source delivered something. `handleTorrentCompleted` stops the torrent after
  `addSourceReady`, logging a failure instead of throwing.

## A language's outcome follows the current file (`114-subtitle-search-current-file`)

`deriveLanguages(row, attempts, fileLanguages = null)` (`subtitle-search/derive-languages.ts`) takes the title's `fileSubtitleLanguages` as a third input. The two `latestSubtitleSearch` field resolvers pass the `@Parent()` row's value (coerced to `string[] | null`, no extra query) through `SubtitleSearchService.latestForMovie`/`latestForEpisode`. Only a `COMPLETED`/`FAILED` search with a non-null list is overridden: held → `ALREADY_PRESENT` if it was in `presentLanguages`, else `RESOLVED` (the renamed `EMBEDDED`); not held → `MISSING` when the search's own outcome was `RESOLVED`/`ALREADY_PRESENT`, unchanged otherwise. Nothing is written; the mutation paths call `deriveLanguages` without the list.

## Subtitle variant detection (`118-subtitle-variant-detection`)

`languages/variant-opt-in.ts` holds the opt-in predicate (`wantsVariantDetection`, lifted from `110`'s inline rule and now taking the track kind), `wantedVariants` (owners' subtitle tags → one region tag per iso3, `null` when nobody opted in, `{}` when opted in with only plain tags) and `VARIANT_TRACK_TITLES`. `EncodeJobDetails.subtitleVariantDetection` is computed in `collectAllowedLanguages`. `SubtitleSearchRequestService` stores `SubtitleSearch.wantedVariants` once, at creation, over every owner. The driver asks the provider for the variant code first (`PROVIDER_VARIANT_CODES`: `es-419` → `ea`, `es-ES` unmapped), fills from plain `es`, dedupes and caps at three. `SubtitleSearchService.completed` takes the worker's `variantTag`, validates it against `Language` rows and applies the wrong-variant rejection **before** `accept()`; the decided tag is stored on `SubtitleSearchAttempt.variantTag` and titles the embedded track.

## Replacing subtitles from the manual search (`119-subtitle-search-replace`)

`searchMovieSubtitles`/`searchEpisodeSubtitles` take an optional `replaceLanguages`. `SubtitleSearchRequestService.validateReplace` lower-cases and dedupes it, refuses a code outside the search's wanted languages (`error.subtitleSearch.replace_language_not_wanted`) and then one the target's stored `fileSubtitleLanguages` does not hold (`…replace_language_not_present`), both before any row exists; the file-language read is its own `select`, made only for a non-empty list (`resolveTarget` is not widened). `createGuarded` stores it on `SubtitleSearch.replaceLanguages` (`Prisma.DbNull` when empty); the automatic `requestFor` never sets it. `SubtitleSearchDriver.missingLanguages` subtracts the ticked set from `presentLanguages`, so searching, validating, the `118` variant rule and the three-attempt cap follow unchanged, and `embedding` passes `embedStaged` only the ticked languages that have an `ACCEPTED` attempt — a language nothing was found for never reaches the worker, so its tracks are kept. `embedStaged` stores them on `SubtitleEmbed.replaceLanguages`; `SubtitleEmbedDetails.replaceLanguagesIso3` serves them (`[]` for `NULL`, always for a hand embed). `deriveLanguages` reads `replaceLanguages` from the search row: a ticked language skips both the `present` short-circuit and `114`'s file-language override and reads `REPLACED` when accepted and `COMPLETED`; `api` never learns how many tracks the worker dropped, so `REPLACED` means "searched with replace and embedded", not "the old track is gone" (a sidecar-only or image-only language is searched, embedded beside what is there and also reads `REPLACED`).

## Subtitle providers (`121-subtitle-providers`)

`subtitle-providers/` holds the provider registry (`registry.ts`: the two kinds, their setting keys, `isConfigured`, which languages each serves) and `language-chain.ts` (pure: the effective default, defensive parsing of the stored list, the per-language chain). `SubtitleProvidersService` backs `subtitleProviders`, `saveSubtitleProvider`, `removeSubtitleProvider` and `setSubtitleProviderLanguages` (admin-only) and `chainFor(iso3, variantTag)`. Storage is three Settings rows (`subdivx_api_key`, `subtitle_provider_default`, `subtitle_provider_languages`) plus `opensubtitles_username`/`opensubtitles_password` and, since `133`, `opensubtitles_api_key` (`PROVIDER_SETTING_KEYS.OPENSUBTITLES.appKey`, seeded `''`); these credentials are not in `SETTINGS_CATALOG`, so `updateSettings` refuses them with `error.setting.not_editable`, and the `settings` query omits every secret (`HIDDEN_SETTING_KEYS`). Since `133`, OpenSubtitles is configured only with the API key, username and password all stored (`isConfigured` reads the key from the map; no other input). `save` takes `SubtitleProviderInput.appKey` and checks in this order: a non-empty `appKey` (or username) for `SUBDIVX` is `field_not_allowed`; no key given or stored for `OPENSUBTITLES` is `app_key_missing`; then the existing `incomplete`. A null or empty `appKey` keeps the stored one, `remove` clears it with the username and password, and `SubtitleProvider.appKeySet` reports whether one is stored (always `false` for `SUBDIVX`), never the value. A language with a variant tag falls through to its base-tag entry, an entry pointing at an unconfigured or non-serving kind is skipped and the default follows.

`SubtitleSearchDriver` resolves one chain per language and records progress in `SubtitleSearch.providerProgress` (`{ iso3: { KIND: marker } }`, marker `empty`/`exhausted`/an error key), with a separate three-attempt budget per provider; quota and unauthorized flags are provider-scoped (an OpenSubtitles quota leaves an `es-419` language on Subdivx searchable); an empty chain is `error.subtitleSearch.no_provider` with no client call. `SubtitleSearchAttempt.provider` and `SubtitleSearchLanguage.provider` (only on `RESOLVED`/`REPLACED`) say who supplied a subtitle. `clients/subdivx/` is the SubX API client (Bearer key, `limit=200`; a dead download throws `SubdivxCandidateFetchError`, everything else `SubtitleProviderHttpError`, defined with `boundedRetryAfterMs` in `clients/`); `subdivx-candidates.ts` matches an episode by season and episode fields or `SxxEyy` in the text, season packs after exact matches. A Subdivx download is opened in memory by `archive.ts` (srt, zip via `fflate`, rar via `node-unrar-js`, 500 entries and 20 MB caps) and normalised by `to-utf8.ts` before `staging.write`; a rejected archive is `archive_unusable` and the next candidate runs. Provenance is the bare file name (no provider prefix; `PROVIDER` carries the provider), `subdivx:<id>` only when the download had no name; library-tags strips a legacy `<provider>:` prefix when it sends `source`.

`imdb-ids/` (`ImdbIdsService.record`/`resolve`) stores `Movie.imdbId`/`Show.imdbId` with `imdbIdCheckedAt` (a stored "none" is never re-fetched): `TmdbClient.details()` returns it (a series reads `external_ids` on the same request), `register()`, `refreshCatalog`, `hydrate` and `syncCatalogFromTmdb` record it, a film registered without a details read gets a detached `resolve`, and the Subdivx lookup resolves it lazily. The search cache does not carry it.

## Music conversion lifecycle (`127-music-audio-format`)

The state lives on `MusicTrackDownload`, not a new table: `READY` with `convertedAt` null reads `ENCODING` (`pipeline-status/music-status.ts`), `convertedAt` set reads `DOWNLOADED`. `MusicReportsService.downloaded()` enqueues one `music-convert` job (`queue/music-convert-queue.service.ts`, job id `music-convert-<id>`, cancel channel `music-convert:cancel`). `MusicConversionService` answers the worker: `details` refuses anything but a live, unconverted `READY` row with `download_gone` and never checks `music_enabled` (REQ-13); `started` stamps `convertStartedAt`; `converted` records the final file in one guarded `updateMany`, then deletes the downloaded input (the worker never does), then runs `music-superseded-files.ts`'s `dropSupersededFiles` (moved here from download time, so a failed replacement keeps the previous file); `failed` writes `ERROR` and keeps the input. The worker's scratch is `<input>.convert.part` beside the input (`convertScratchPath`, `MusicFilesService.deleteConvertScratch`).

- Retry on `convert_failed`/`convert_interrupted` with a file is in place: the same row back to `READY`, `convertedAt`/`convertStartedAt` null, `convertOrphanCount` 0, a conversion enqueued, no `music_enabled` check. `convert_unreadable` and every other key keep `126`'s fresh-row download path.
- Discard and a correction stop a pending conversion of the row they retire (`stopConversion`: publish cancel when `convertStartedAt` is set, else withdraw, best-effort, then delete the scratch). Delete/`unwindForAlbums` also select `READY`/unconverted rows and cancel or withdraw them strictly before touching disk. Stop/Play never touch a conversion.
- Worker boot (`reconcileOrphanedEncodes` → `reconcileOrphans`): every live row with `convertStartedAt` set and `convertedAt` null loses its scratch; the first time it is requeued (`convertOrphanCount` 1), the second it reads `ERROR`/`convert_interrupted`, retryable. Each write is guarded on the count it read.
- `api` boot (`onApplicationBootstrap` → detached `backfill`) enqueues every live, unconverted, unstarted `READY` row: the `126`-era downloads once, and any enqueue lost since. Enqueueing is idempotent by job id, so running it on every boot is correct.

## Music filing (`128-music-library-filing`)

The filing state lives on `MusicTrackDownload` (`fileStartedAt`, `fileOrphanCount`, `filedAt`) and the track's `MusicTrack.filePath`; `pipeline-status/music-status.ts` reads a non-null `filePath` as `COMPLETED` before any row, a row with `filedAt` as `COMPLETED`, and an album as `COMPLETED` only when every track is.

- **Paths.** `music-acquisition/library-path.ts` is the pure rule (`safeSegment` = the worker's films' sanitize plus `#`, copied because `api` cannot import the worker; `albumFolder`, `trackStem`, `heldPrefixes`, `padWidthFor`, `VARIOUS_ARTISTS_MBID`). `MusicLibraryPathsService` reads the library only through `MediaRootsService.resolveFromRoot('library', …)`: `folderFor` returns `MusicAlbum.libraryFolder` verbatim once set, else `path_music` + the layout's folder, reusing an existing directory per segment case-insensitively; `fixFolder` writes it first-writer-wins; `heldFile` lists the track's folder for a regular audio file whose name starts with a held prefix; an outside-pointing symlink throws `ForbiddenException`. The worker gets every path; it knows no layout.
- **Lifecycle.** `MusicConversionService.converted()` enqueues `music-file` (`music-convert` queue, job id `music-file-<id>`). `MusicFilingService` answers the worker: `details` (guard `{ status: 'READY', convertedAt: { not: null }, filedAt: null, discardedAt: null }`, no `music_enabled` check, reads `music_cover_size`/`music_genres_max` once (a missing or out-of-range stored value reads as the default), cuts the genres at the max and returns `coverSize`, stages the cover through `MusicCoverService`), `started`, `filed` (validates `relativePath` under the album folder, writes `filedAt` and `filePath` in one transaction, then deletes the converted input — the worker never does — then recomputes, drops the staged cover and notifies the media server once per album when nothing of it is in flight, never for an adoption) and `failed`. `download_gone` is `i18nError.gone`, like `126`/`127`.
- **Cover chain** (`174`). `MusicCoverService.stage(album, n)` now takes candidates in this order and uses the pure `cover-pick.ts`: the album's `MusicAlbumCoverUpload` (staged as `<albumId>-upload-<uploadedAt ms>.<ext>`, returned unmeasured, stale upload files deleted), Apple through `AppleCoverService.resolve(albumId)` (`music/catalog/apple-cover.service.ts`: stored `appleCoverUrl`; Apple Music disabled means no request and no write; a "none found" younger than 30 days (`appleCoverCheckedAt`) is not asked again; an `ITUNES` album's own URL, a held ITUNES edition or alias, a UPC answered by exactly one collection, else `searchAlbums` through the pure `apple-cover-match.ts`; a transport failure writes nothing) rewritten to side `n` with `artworkAtSide`, then the Cover Art Archive release and release group from `neededTier(n)` downward, then the album's own `coverOriginalUrl` for `SPOTIFY`/`DISCOGS`. The first candidate whose measured side reaches `n` wins, else the largest fetched; staged files are named by measured side (`<albumId>-<side>.jpg`), reuse takes the smallest staged side at or above `n`, and `drop()` deletes every `<albumId>-*`. `142` REQ-10's `ownFirst` is gone. `AppleCoverService` is reached through the `APPLE_COVER_RESOLVER` token and `ModuleRef` because `MusicModule` already imports `MusicAcquisitionModule`.
- **Uploaded cover** (`174`). `MusicAlbumCoverService` (`music/music-album-cover.service.ts`, `setMusicAlbumCover`, `musicAlbumUploadedCover`) checks music is enabled and the caller owns the album, validates with `cover-image.ts` (`sharp`: JPEG, PNG or WebP by content, at most 15 MiB, sides within 5 px, shorter side at least 150, a 1 to 5 px skew cropped centred; `validateUpload` returns a reason that the service maps to `error.music.cover_not_image`/`cover_too_large`/`cover_not_square`/`cover_too_small`), upserts or deletes the row and calls `oweRetag(tx, [albumId], userId)` in one transaction (`oweRetag` now enforces the filed, non-adopted guard itself and takes an optional requester), then drops the staged covers. `rows.ts` reads the row through `ALBUM_GENRE_INCLUDE` and sets `coverUrl`/`coverUploaded`. `music-artist-merge.service.ts` moves a folded album's upload onto a survivor that has none.
- **Cover tiers** (`138`). `MusicCoverService.stage(album, n)` picks `neededTier(n)` (the smallest of `250`/`500`/`1200` ≥ n, else `original` = CAA `front`), reuses a staged `<albumId>-<tier>.jpg` of that tier or larger, else tries the release from the needed tier downward, then the release group the same way; a file is named after the tier actually fetched; since spec `138` 0.1.1 an in-process `missedTiers` map remembers, per album until `drop`, the needed tier that could not be fetched, so later tracks reuse the smaller staged file (or null) without asking CAA again, and only an N needing a larger tier fetches again; since 0.1.2, when every candidate misses, the largest staged cover below the needed tier is used before `null`. `drop()` deletes every tier plus the legacy `<albumId>.jpg`. `SettingCatalogEntry` carries optional `min`/`max` for `int` settings; `updateMany` refuses outside them with `error.setting.out_of_range` `{ key, min, max }` before writing anything.
- **Adoption.** `MusicAcquisitionService.adoptHeld` runs before `acquire()` in the three triggers: a held track gets `filePath` and reads `COMPLETED`, with no download row. A `ForbiddenException` refuses the trigger; any other read error is logged and treated as not held.
- **Retry and stop.** Retry on `file_failed`/`file_interrupted` puts the same row back to filing (`retryFiling`); `file_input_missing` downloads again. Discard, a correction and Delete/`unwindForAlbums` withdraw a waiting filing or publish `music-convert:cancel` for a running one, strictly before touching disk. Nothing in `api` touches a library file (Article XII).
- **Artist images** (`130`). `music/artist-images.service.ts`'s `ArtistImagesService.lookup(id)`
  runs on one serial, de-duplicating chain and never rejects: it reads `musicEnabled` each time,
  asks fanart.tv and, for a kind still missing, TheAudioDB, writes only found values (a fanart.tv
  value always, a TheAudioDB one only into a NULL column; nothing is ever cleared) and stamps
  `MusicArtist.imagesCheckedAt` only when no source asked failed. Triggers: `ensureArtist()`'s
  created branch (never the P2002 branch), the boot `backfill()` (every unstamped artist), and the
  opt-in `refresh_artist_images` task (`0 7 * * *`, `recheckDue()`: unstamped, or stamped ≥ 30 days
  ago and missing a kind; throws only when every lookup failed). A rejected key is logged once per
  run. `SchedulerModule` imports `MusicModule` for it. `toMusicArtist` exposes `logoUrl`/`thumbUrl`,
  never `""`. Since `130` 0.2.0, `MusicArtistSearchResult` carries the same pair: a registered
  artist's stored values, else `music:artist-images:<mbid>` in Redis, filled by
  `lookupCatalog(mbid)` on the same chain (TTL 90 days with an image, 7 with none, 10 minutes after
  a failed source). `MusicSearchService.enrich` `mget`s the first 10 unregistered rows and queues
  a lookup for each absent key without awaiting it; the 10-minute `music:search` cache never
  holds images.
- **Boot passes.** `MusicFilingService.backfill` enqueues every converted, unfiled live row (NFR-9; since `157` through the hold, so an unsettled Apple or Spotify album's rows are marked held instead); worker boot (`reconcileOrphanedEncodes`) requeues a started filing once, then `file_interrupted`. `music/music-metadata-backfill.service.ts` fills artist credits and genre votes for albums with no `metadataBackfilledAt`, one MusicBrainz request at a time through the shared gate, stopping after 5 consecutive failures.
- **Settings.** `path_music` (path on the `library` root), `music_library_layout` (`MUSIC_LIBRARY_LAYOUTS`), `music_compilations_folder` (new `folder_name` kind, `settings/folder-name.ts`, `error.setting.expected_folder_name`).
- **Migrations.** `music_library_filing` plus `music_track_artist_mbids_backfill`: MariaDB gave existing rows `''` for the new JSON column (Prisma's `@default("[]")` is client-side), which Prisma cannot read, so the second migration sets them to `[]`.


## Music provenance (`136-music-provenance-tags`)

`MusicTrackDownload` keeps a snapshot of the downloaded source in seven nullable columns that the conversion never overwrites. There is no backfill.
- `downloadedAt` and `sourcePath`:
  - for YouTube, `MusicReportsService.downloaded()` writes `downloadedAt`. In the same write it fills a null `videoId` with `row.videoId ?? track.youtubeVideoId`, so a pasted link's video is still named.
  - for a torrent, the scan match in `MusicTorrentService` writes `sourcePath` (`relativePath` with the source's `downloadPath` stripped, so it starts with the release name as `046`'s films do, never with the `music-torrent/<id>-<token>` staging folder) and `downloadedAt`.
- `sourceCodec`, `sourceBitrateKbps`, `sourceBitrateMode`, `sourceBitDepth` and `sourceSampleRateHz` come from the worker's input probe on `musicTrackConverted`. `converted()` stores them in its one guarded `updateMany`, and a repeated report keeps the first values. Codec is cut to 64 characters, a non-positive number is stored as null, and the mode goes through `normalizeBitrateMode`. An unknown mode is stored as null and the report is accepted.

Two pure files build the tag values:
- `music-acquisition/source-quality.ts` (`formatSourceQuality`) holds REQ-3's table: display names, the lossless set, the codec-default mode (Opus/Vorbis VBR, AAC/MP3 CBR) and `16-bit 44.1 kHz`-style lossless strings. It is the one place the default lives; the worker sends only what the file declares.
- `music-acquisition/provenance.ts` (`musicProvenance`) sets:
  - the provider from `MediaSource.kind`;
  - the source as a `www.youtube.com/watch?v=` URL from a `VIDEO_ID`-valid id, or the relative `sourcePath` prefixed with `MediaSource.releaseTitle` and `/` when the source has a listing title (spec `136` 0.2.0). It never takes `downloadUrl`, so a magnet cannot reach a tag;
  - `encodedAt` as `convertedAt` for `CONVERTED`, else `downloadedAt`.

`MusicFilingService.tags()` spreads it into `MusicFileTags` (`provenance*`, null means omit). It reads the kind with one `mediaSource.findUnique`.

## Recording disambiguation and the age gate (`139-youtube-match-false-negatives`)

- **Recording disambiguation.**
  - `MusicTrack.recordingDisambiguation` (`VARCHAR(512)`, nullable) stores MusicBrainz's recording disambiguation, e.g. `live, 1995-01-31: Ronnie Scott’s Jazz Club, …`. `mapReleaseDetail` maps it through `text()` (`""` → null), and `trackData` in `music/rows.ts` writes it, cut to 512.
  - `music` reads it from `MusicTrackDownloadDetails.recordingDisambiguation`, served by `MusicReportsService.details()`, and allows its words as version markers when scoring.
- **Backfill.**
  - `music/music-disambiguation-backfill.service.ts` is the boot pass for albums registered before `139`. It sits beside `128`'s metadata backfill, with its own marker `MusicAlbum.disambiguationBackfilledAt`; the metadata marker is already set on every album.
  - The pass makes one `release(editionMbid)` call per album that is synced and unstamped. It then runs one `updateMany` per track, keyed by disc and position, and writes null too.
  - It stamps the album only after a successful read, guarded on the marker still being null. It stops after 5 consecutive failures.
  - Album creation (`MusicRegistrationService`) and `switchEdition` stamp the marker themselves, because their tracks already carry the value.
  - With MusicBrainz unreachable, the pass leaves the album for the next boot, and boot is never blocked.
- **Age gate.**
  - `music` reports an age-gated video as `error.music.age_restricted`, `retryable: true`.
  - `MusicReportsService.failed()` first computes the key to store: the `_with_cookies` variant when YouTube cookies are configured (`blocked()` stopped doing this in
    `149`), otherwise the sent key cut to 100 characters.
  - It then runs its idempotency check against that key, so a repeated report is acknowledged instead of answered `download_gone`.

## Additional music catalogs (`140-music-additional-catalogs`)

- **Sources.** Priority since `142` is `ITUNES` > `MUSICBRAINZ` > `DISCOGS` (`SPOTIFY` is a source of album links only, never a search or discography source). `music/catalog/catalog-sources.service.ts` decides what is enabled (Discogs needs `discogs_token`; MusicBrainz cannot be turned off) and adapts every client to the neutral shape in `music/catalog/types.ts`. `clients/discogs/` and `clients/itunes/` each own a `request-gate.ts` gate; background work passes `'background'` priority. The MusicBrainz gate is plain FIFO, so background passes stay sequential.
- **Identity.** A row is `(source, sourceId)`; an artist is found through `MusicArtistCatalogLink`. MBID columns are nullable, so everything MBID-keyed (editions, artist images, the `128`/`139` backfills, Cover Art Archive requests) skips a row without one.
- **Matching.** `music/catalog/album-match.ts`: barcode, else normalized title and year (within one artist a later year from a non-MusicBrainz source also matches). It ignores the release type; the discography fetch adds that: an MB group only merges into a registered album of the same type, two entries of one catalog only collapse for iTunes editions of the same type.
- **Linking** (`music-catalog-link.service.ts`): MusicBrainz URL relationships, else the single namesake sharing two albums. An artist with no MBID is compared through its own linked catalog's discography. A link is never removed. Linking an `ITUNES`/`SPOTIFY` artist to MusicBrainz also copies the MusicBrainz artist's country when the row has none (one lookup, a failure only logged), and `countryOf` in `music-registration.service.ts` keeps the country it reads for the edition choice (`artist-country.ts`'s `rememberArtistCountry`, an `updateMany` guarded on `country: null`). `music-artist-country-backfill.service.ts` fills the artists linked before that once, then stamps `music_artist_country_backfill_done_at`; a MusicBrainz failure leaves it unstamped for the next boot.
- **Rock Nacional** (`175`, `music/rock-nacional.ts`): a plain-function module, not a provider. `applyRockNacional(prisma, artistId, albums | 'all')` adds the `Rock Nacional` genre to the album and artist catalog genres when the album's own artist has `country = 'AR'` and the album's or the artist's genres name `rock` as a whole word (accents and case folded, so `Rockabilly` and `Krautrock` do not count). It only adds (`createMany({ skipDuplicates })`), creates the `MusicGenre` through `ensureGenres` only when it writes, and never touches `144`'s hand genres or sets a retag mark. Callers use `applyRockNacionalSafely` (swallows and warns), after each catalog genre write: registration (album create, `ensureArtist`), enrichment's four genre writes (`replaceMatch`, `inheritArtistGenres`, `writeMusicBrainz`, the empty-genre fill; the first three delete `fromApple: false` rows first, so each needs its own call), the `168` merge, and `copyCountry` when it stores `AR`. It is never called from a boot or backfill pass (the country pass, `128`'s metadata pass, `140`'s catalog pass): the stored library is not corrected. `rows.ts` `genreNames` lists it first and `effectiveFilingGenres` files it first, keeping its place under `music_genres_max`, through `withRockNacionalFirst`.
- **Discography** (`syncDiscography(artistId)`): clears `discographySyncedAt`, links, then reads each linked and enabled source in priority order. The stamp returns only when linking and every album succeeded, so a failure or a crash is resumed by `resumeIfPending`. An external album with no content is skipped, not failed.
- **Enrichment** (`music-enrichment.service.ts`) fills only empty fields of a `MUSICBRAINZ` album (cover, genres, a more precise date) and records `enrichedFrom`. Since `142`, an `ITUNES`/`SPOTIFY` album gets MusicBrainz ids, credits, disambiguation and genres from one release (`catalog/musicbrainz-release-match.ts`: Apple UPC round-trip, else title, track count and every duration; several passing releases of one release group are chosen between with `pickEdition` (REQ-17, also for the Spotify album link's disc split and artist), different release groups mean none), never titles, order, durations, date or cover.
- **Apple editions** (`142`). `catalog/editions.ts` groups an artist's collections by type, normalized title and volume into one album with `MusicAlbumEdition` rows; `registerAppleCollection` is the one registration entry. Storefronts are `US` plus the MusicBrainz artist's country. The default edition is `142` REQ-16 (original year, artist country, most tracks), for MusicBrainz too.
- **Boot pass** (`music-catalog-backfill.service.ts`): followed artists with no `catalogLinksCheckedAt`, then unchecked albums; five consecutive failures stop it until the next boot.
- **Filing.** Null MBIDs are passed through, `artistMbids` is `[]`, and `MusicCoverService.stage` falls back to `coverOriginalUrl` after the Cover Art Archive.
- **Limitations.**
  - Turning a source on (or storing a Discogs token) later re-runs nothing: artists already stamped `catalogLinksCheckedAt` and albums already stamped `enrichmentCheckedAt` are not revisited by the boot pass, and an already-synced discography is not fetched again.
  - If MusicBrainz fails during a fetch while another catalog answers, the shared albums are registered with the other catalog's identity and keep it.
  - A MusicBrainz release group with no edition fails on every fetch, so that artist stays unsynced and is fetched again on each page view.

## Music genre edit and retag (`144-music-album-retag`)

- A hand genre list lives in `MusicAlbumGenreOverride`, never in `music_album_genres`: catalog writers
  need no guard. Readers use the override when present (`ALBUM_GENRE_INCLUDE` in `src/music/rows.ts`,
  the library genre view and filter, the tag builder).
- `music-acquisition/music-file-tags.ts` is the one tag builder, shared by filing and retag.
- `MusicTrack.fileAdopted` marks an adopted file; a retag never creates an item for it.
- `assertNotRetagging` belongs in acquisition entry points only, never inside `lockAlbum`, which Stop
  and Play also take. A whole-artist download skips an album being retagged without an error.
- `music-retag.service.ts` owns the run and its items; orphans are reconciled on the worker's boot.

### 0.2.0 hand album title

- `MusicAlbum.titleOverride` is the hand title; `src/music/album-title.ts`'s `effectiveAlbumTitle` is the
  one reader for display and library writes (`toMusicAlbum`, library view, calendar, `/downloads`, the tag
  builder, `MusicLibraryPathsService.folderFor`). Every catalog reader keeps `MusicAlbum.title`; the
  specs of enrichment and `music-reports` prove it.
- Since `171`, `MusicLibraryPathsService.movedFolder(albumId, compilation)` gives `{ from, to, musicRelative }` for a
  compilation switch: only the parent changes (`albumParentSegment()` in `library-path.ts`, `reuseExisting` for the
  artist folder), the last segment stays; `musicRelative` is the grandparent of `libraryFolder`. The switch is a
  retag with `renameKind: COMPILATION`/`renameToCompilation`; `MusicRetagService.renamed` stores `compilation`
  (not `titleOverride`) in the same transaction as `moveStoredPaths`, `afterRun` notifies both parents, and
  `onCompilationMoved` (registered by `MusicCompilationService.onModuleInit`, to avoid a module cycle) links the
  track artists. `MusicAlbum.compilationLocked` (`isVariousArtistsArtist`, now with Discogs `194`/`Various`)
  makes `set(…, false)` answer `compilation_locked`; an occupied target answers `rename_target_exists`.
- `MusicLibraryPathsService.renamedFolder` recomputes only the last segment with the current layout;
  `targetTaken` treats the same `dev`+`ino` as free (case-only change).
- `MusicAlbumTitleService.set` decides: reset, equal, unfiled (stored at once, no retag), same segment
  (retag settled `UNCHANGED`, no worker job), target taken, busy, rename. A rename is a
  `MusicAlbumRetag` with the `rename*` columns; `MusicRetagService.renamed` rewrites `libraryFolder`, the
  `filePath` prefixes and `titleOverride` in one transaction (prefix rewrite in JS with an exact
  `"<from>/"` match, never LIKE), then creates the items. A failed rename completes the run with no item.

## Music library cover rework (`153-music-cover-quality-rework`)

- `startMusicCoverRework`/`musicCoverRework` (`AdminGuard`, `music-cover-rework.service.ts`) create one
  `coverOnly` `MusicAlbumRetag` per album with a file Perceptor filed, through the same
  `createRetag` the owner's retag uses; a busy album is counted, not waited for. Every item is
  enqueued after the last album is created.
- File counters and `albumsProcessed` are derived from the linked retag rows. `COMPLETED` is written
  by `completeReworkIfDone` (from `afterRun` and from the query), so a removed album cannot leave it
  `RUNNING`. An in-memory flag holds completion only while `start` is still creating retags.
- A cover-only claim returns `coverPath: null` and stages nothing; the worker asks with
  `stageMusicRetagCover`, which returns null on a fetch failure.
- Since `153` 0.2.0 a cover-only claim also names the files the worker may take the picture from:
  `coverCandidates` (every filed, non-adopted track of the album, by disc and position) and
  `coverCopyFrom`, the file of the lowest-id item of the same run that ended `RETAGGED` (null for the
  first one). `api` opens neither; a full retag gets null and an empty list.
- `music_cover_quality` (int 1–100, default 75) reaches the worker as `coverQuality`.

## One cover per album (`182-music-album-one-cover`)

- `music-acquisition/file-cover.ts` is the pure rule: `fileCoverColumns` (null argument = "not read", `{ sha256: null }` = "no
  picture"), `filedCoversDiffer` and `coverMismatch`. `MusicAlbum.coverMismatch` is computed on read; nothing about the mix is stored.
- Every writer of `MusicTrack.filePath` also writes `coverSha256`/`coverReadAt`:

  | Event | Stored |
  | :-- | :-- |
  | Filing or retag report with `cover` | the hash (or null) / now |
  | Filing with no `cover`; retag `RETAGGED` or a `FAILED` that may have written, with no `cover`; retag `MISSING` | null / null |
  | Retag `NO_COVER` or `retag_unwritable`, with no `cover` | unchanged |
  | `adoptHeld`, clean `DELETED`/`MISSING` | null / null |
  | Check `READ` / `MISSING` / `FAILED` | hash / cleared / unchanged |

- Only `MusicFilingService.filed` calls `oweRetag` for differing covers. A retag, a rework or a check must never mark an album.
- `MusicCoverCheckService` owns the check: one open at a time, items enqueued with `priority: 10`, unsettled items enqueued again at
  both boots (`api`'s and the worker's).

## Music discography refresh (`145-music-discography-refresh`)

- `MusicRegistrationService.syncDiscography` is `claimDiscography` + `syncDiscographyClaimed`. The
  `refresh_artists` task and `refreshArtist` (the `refreshMusicArtist` mutation) take the claim
  themselves: the task skips a held one, the mutation refuses with
  `error.music.discography_refresh_in_progress`.
- A sync never links followers to an album it already holds; only a newly created one is linked.
  `follow()`'s `linkExistingAlbums` is what gives a new follower the existing albums.
- A known album's `firstReleaseDate` is rewritten only from its own catalog's listing, through
  `music/release-date.ts` (`preferredReleaseDate`); `isFullDay` gates the calendar.
- `scheduler/`: `ScheduledTaskDefinition.requiresMusic` makes a task available only with
  `music_enabled === 'true'`, and `music_enabled` re-arms the scheduler.
- `calendar/` imports `MusicModule` and adds `ALBUM` entries from
  `MusicLibraryService.findAlbumsReleasedBetween`.
- The task orders by `discographyAttemptedAt` (written when a sync starts), not by
  `discographySyncedAt` (written only on full success), so a failing artist does not take every run.

## Music library clean (`146-music-library-clean`)

- `music-clean/` owns the run and its items. It is its own module because it calls
  `MusicLibraryService.removeAlbum` for `removeAfter`, which `music-acquisition/` cannot import.
- `assertNotCleaning` goes beside every `assertNotRetagging`; a new acquisition entry point needs both.
- Settling `DELETED`/`MISSING` must also discard the track's download rows and null their file facts
  (`CLEARED_FILE_FACTS`), or the track derives to `COMPLETED`/`DOWNLOADED` with no file.
- `music-acquisition/clean-run.ts` (`createCleanRun`) is the one writer of runs and items, and takes
  `includeAdopted` explicitly. Article XII exception 5 (v1.15.0) allows `includeAdopted: true` only
  for `147`'s album replace and `151`'s edition switch, both after the caller accepted the warning
  (`force: true`), and marks each adopted item `allowAdopted`. `cleanMusicAlbum` passes `false` and
  must keep doing so.

## Album replace (`147-music-album-replace`)

- `music-acquisition/music-replace.service.ts` is the one replace routine, called by `MusicTorrentService.attachAll` (album path only, `replaceFor` set by `addTorrent`/`addMagnet`) and by `MusicUploadService.finish`, always after the new source is accepted: qBittorrent's `add` succeeded, or the upload session was flipped `PENDING` to `READY`. It unwinds every other source of the album, writes one live row per track on the new source and creates the clean run (`clean-run.ts`, `replaceSourceId` set, adopted tracks included with `allowAdopted`). A failed `add` leaves the old source, rows and files untouched; a failed unwind after `add` removes the new torrent again (`undoUnreplaced`). The fallback's `attach` and the artist-page mutations keep the pre-147 path (`adoptHeld`, covered tracks only, `album_source_busy`/`albums_source_busy`).
- Without `force`, an album holding a library file or work in flight answers `album_replace_required { files, inFlight }`; `MusicReplaceService.counts` also backs `MusicAlbum.libraryFileCount`/`acquisitionInFlight` (an open upload session has no rows, so it never counts).
- Filing waits for the clean: `hasOpenClean` gates `converted`, filing `details` (answers `download_gone`), the filing backfill/orphan passes, and the clean's `afterRun` re-enqueues `enqueuePendingForAlbum`. `settle` never discards the rows of `replaceSourceId`; a `REFUSED`/`FAILED` replace item withdraws that track from the replace source and lists its file as unmatched.
- A music upload session is a `LOCAL_FOLDER` `MediaSource` with `musicAlbumId`, `PENDING`, folder `<path_downloads>/imports/<uuid>`, no rows until closed. `MUSIC_SCAN_KINDS` (torrent kinds plus `LOCAL_FOLDER`) admits it to `scanSource`, `backfillScans` and `reconcileOrphans`; the tick, progress sync and file picker stay torrent-only. `MusicTorrentCleanupService.finishUpload` removes its folder by the torrent rule. tus (`uploads/`) takes the session through `SessionService.findOpenMusicSession` and answers 415 `upload_not_audio` for anything but audio or `.cue`, at create and at finish.

## Apple and MusicBrainz album union (`148-apple-album-musicbrainz-editions`)

- `MusicAlbum.editionSource` (`MusicCatalogSource?`) is the catalog of the selected edition; `null` means the album's own source. `editionMbid` alone cannot tell a release the user selected from one enrichment matched, so `MusicEdition.selected` is computed from `editionSource`.
- `MusicLibraryService.editions()` returns the own editions plus a MusicBrainz tail (every release of `mbid`'s release group) for `ITUNES`/`SPOTIFY` albums with `mbid`; the tail fails soft, the own read never does. `setEdition()` accepts `editionMbid` for them (`release()` before `switchEdition()`, so an unreachable MusicBrainz unwinds nothing). Switching back clears `editionSource`; the Spotify path reads `SpotifyAlbumRegistrar.tracksOf` through the `SPOTIFY_ALBUM_TRACKS` token (`music/spotify-album-tracks.ts`, `ModuleRef` `strict: false`).
- `MusicAlbumGenre.fromApple` marks Apple's genre. Enrichment and `inheritArtistGenres` replace only unflagged rows; `effectiveFilingGenres()` files the flagged genre plus the top `music_genres_max - 1` others.
- `MusicEnrichmentService.reenrich(albumId)` runs outside the serial queue under the Redis claim `music:enrich:<albumId>` (600 s TTL); `setEdition()` refuses while it is held (`enrichment_in_progress`). It shares `findMusicBrainz` with the first enrichment, then `replaceMatch` writes in one transaction guarded on `mbid`/`editionSource`/`editionSourceId`. It keeps each track's `artistCredit`, and `run()` skips an album whose `editionSource` is `MUSICBRAINZ`.

- **Manual MusicBrainz link (`167`).** `reenrich(albumId, link)` takes an optional parsed link from
  `catalog/musicbrainz-link.ts` (`parseMusicBrainzLink`, the only parser: `musicbrainz.org`
  `/release-group/<mbid>` or `/release/<mbid>`, `""` is no link). With a link, `resolveLinkedGroup`
  resolves the group (a release through `release()`), refuses one another album holds as `mbid` or
  alias (`musicbrainz_link_taken`, never the album's own), and `findMusicBrainz` searches only that
  group. No fitting release throws `musicbrainz_link_no_match` before `replaceMatch`, so a stored
  match is never forgotten; a unique violation is `_taken`, never retried with `null`; the artist is
  not linked (`linkMatchedRelease` skipped).

## Music torrent folder is loose (after `131`/`132`)

A music torrent's download folder is `<albumId>-<16 hex>` directly under `path_downloads`, like a film's `<16 hex>`; it no longer sits under a `music-torrent/` folder. Rows written before the change keep their stored `downloadPath`, and every reader (scan, cleanup, `MusicFilesService.confined()`) uses that stored path, never the name.

## Music album de-duplication (`150-music-album-dedup`)

- **One album, one row.** `catalog/tracklist-match.ts`'s `sameRelease` (two sources, same track
  count, 90 % of positions equal in title and duration; singles also need the album title) is a
  second way to be the same album beside `catalog/album-match.ts`'s `sameAlbum`. Never two rows of
  one catalog.
- **`createAlbum` reuses before it creates** and returns `{ id, created }`. By title alone it reuses
  only with an equal track count or barcode, so a deluxe or a single added by hand stays its own
  row. A reuse links the caller, never the artist's followers (`145` REQ-6).
- **`MusicAlbumAlias`** holds the catalog ids a row absorbed; `findAlbumId` reads it after the row
  and the `mbid`. Any new lookup by `(source, sourceId)` must go through `findAlbumId`, or a
  re-read recreates a folded album.
- **A `MUSICBRAINZ` alias is a known release group.** `MusicEnrichmentService.adoptMusicBrainz` and
  `reenrich` search inside it with no title comparison (track count and durations still apply).
- **Discogs feeds no discography**; search, the artist link, enrichment and adding a Discogs result
  are unchanged.
- **The dedup boot pass is gone** (REQ-13, `150` 0.3.0): `MusicAlbumDedupService` and
  `album-dedup-plan.ts` were removed once it had run. The `music_album_dedup_done_at` setting row, if
  present, is inert. `catalog/tracklist-match.ts` and the alias logic stay.
- **iTunes collections of one record are editions** (REQ-15, `150` 0.4.0). `findSameAlbumId` returns
  `{ id, kind }`: for an `ITUNES` collection it first looks for an `ITUNES` row of the artist with the
  same tracklist and answers `EDITION`, and `createAlbum` then appends the collection as an edition
  (`appendAppleEditions`, shared with `joinAppleAlbum`) without touching the row's tracks or
  `editionSourceId`. Every other pair still answers `ALIAS`. MusicBrainz and Discogs rows of one catalog
  stay unjoinable.
- **Album-title normalization** (REQ-16): `normalizeAlbumTitle` unwraps a leading bracket, drops a
  trailing `-edition marker-`, removes "original [game|video game|motion picture] soundtrack" anywhere
  and reads an apostrophe between letters as a word break unless it is a contraction (`s|t|d|m|ll|re|ve`).
  `fold()` and `normalizeArtistName` are untouched, so artist keys do not move.
- **`MusicAlbumFoldService`** (`music/music-album-fold.service.ts`) holds `loadRows`/`fold`, shared by
  `168`'s artist merge (`'aliases'`, never `busy`) and the Apple pass (`'editions'`: the folded row's
  editions and own collection move to the survivor, its `mbid` becomes an alias, the survivor's tracks,
  `mbid` and edition never change). Any `where: { OR }` built from its ids must hold only
  `{ source, sourceId }` pairs.
- **`MusicAppleDedupService` is temporary** (REQ-17/REQ-18): a boot pass guarded by the
  `music_album_apple_dedup_done_at` Setting; it plans with `planAlbumDedup(rows, { mode: 'apple', country })`
  (the stored artist country, never a MusicBrainz call), skips an artist whose discography claim is held
  and a group with a started or in-flight album, and writes the marker only when nothing was left
  unfinished. Remove it, its spec and the Apple mode before the next final release; keep REQ-15, REQ-16 and
  `MusicAlbumFoldService`.

## Music edition switch replaces the album (`151-music-edition-switch-replace`)

- `MusicLibraryService.setEdition` reads first, then acts: `resolveTarget` returns an
  `EditionSwitchTarget` (`music/edition-switch-target.ts`) or `null` for the current edition, with
  every catalog and `edition_*` refusal raised before anything is unwound. The gate is
  `MusicReplaceService.assertAccepted`.
- With files, the target is stored as JSON on the clean run (`switchAfter`, `switchTarget`) and the
  album stays on its old edition. With none, `writeEdition` runs in the same transaction.
- `applyPendingSwitch(cleanId)` is the only deferred writer: it parses, locks, claims the target
  with a guarded `updateMany` (`PENDING_SWITCH`) and writes in one transaction, so it applies once. A
  `ConflictException` or an unreadable target abandons it (`switched: false`, target cleared); any
  other error leaves it pending.
- `MusicCleanService.afterRun` settles it **before** `enqueuePendingForAlbum`; `reconcileOrphans`
  and `onApplicationBootstrap` recover a `COMPLETED` run whose target is still pending.
- `music/` still must not import `music-clean/`.

## Music compilations and track artists (`154-music-compilations-album-artist`)

- `MusicAlbum.compilation` is derived once in `createAlbum()` from the catalog and is the only thing filing, tags and the YouTube match read. `isVariousArtists` is just one input.
- `MusicTrack.creditedArtists` holds the artists the catalog separates, for every track (`music/track-artists.ts`). Never split a credit string by guessing; Spotify's separator is `,` + U+00A0 and is read before whitespace normalization.
- `music/track-artist-links.service.ts` links a compilation's artists (`MusicTrackArtist`); an Apple album only after enrichment. `listedArtistWhere` is for listing only, never for `removeArtist`. A linked artist is never dropped.
- A changed `music_compilations_album_artist` only stamps `retagOwedAt`; `music-acquisition/music-owed-retag.service.ts` (cron and boot) starts the retags through `createRetag` when each album is idle.
- `MusicAlbum.filedWithoutIdentityAt` (spec 163) is set by `MusicFilingService.details()` when it builds a track's tags while the album has no `editionMbid` (a guarded `updateMany`, re-reading the album if the release arrived meanwhile). The same sweep promotes it: an album with the mark and an `editionMbid` gets `retagOwedAt`/`retagOwedById` (earliest `UserMusicAlbum` owner) and the mark cleared in one write, so the retag starts through `createRetag` when idle. No owner leaves the mark; a full (not cover-only) retag of an album with a release clears it. An adopted track can leave the mark set, harmlessly. No boot pass over existing albums.
- `musicTrackDownloadDetails.artistName` is the track's first artist for a compilation: matching against "Various Artists" finds nothing.

## Music new release watch (`155-music-new-release-watch`)

- "New release" is one pure function, `isNewRelease` in `src/music/release-date.ts` (UTC day, 30
  days back, a partial date until its period ends). The carousel read, `MusicAlbum.isNewRelease`,
  the tick's guard and the sweep all call it.
- `MusicNewReleasesService` owns the per-owner check (`UserMusicAlbum.autoAcquire`/`autoAcquireAt`).
- `scheduler/tasks/acquire-music.task.ts` acquires through `MusicAcquisitionService.acquireAlbum`,
  never a path of its own.
- `MusicLibraryService.rereadTracklist` re-reads the album's current edition through `151`'s readers
  (`current: true`) and writes only when the album holds no file, download or source: a `MISSING`
  album can still hold some tracks. Rewriting an Apple or Spotify tracklist starts enrichment again.

## Music phone sync (`156-music-phone-sync`)

- `music-devices/` owns devices, rules and rebuilds. `clients/syncthing/` is the REST client
  (`SYNCTHING_URL`, `SYNCTHING_API_KEY` from the environment, never a Setting).
- Producers never import the module: they call the Prisma-only leaf `owe-rebuild.ts`
  (`oweDeviceRebuilds`, `dropRulesForLostOwnership`), which sets `MusicDevice.rebuildOwedAt`. A
  minute sweep starts the `music-device-rebuild` job `{ rebuildId }` on `music-convert`, never two
  per device at once; 04:30 and boot owe every device. A new write that changes what a folder holds
  must owe, or the phone only catches up at 04:30.
- `claim` computes the whole target list; `deviceFolder` is always `<path_devices>/<deviceId>` and
  the `worker` trusts it. `deleteFolder` is true only for a removed (tombstoned) device, whose row
  goes only once its folder is deleted and Syncthing no longer lists it.
- `reconcile()` makes Syncthing match the database (devices, paused with the switch off, one
  send-only folder each, third-party servers per `music_phone_sync_internet_enabled`) and gives
  Syncthing's GUI a random password nobody keeps. It never throws and never removes anything
  Perceptor did not create.
- `path_devices` never overlaps a library folder (`settings/devices-path.ts`) and cannot change
  while any device row exists.

## Music filing awaits enrichment (`157-music-filing-awaits-enrichment`)

- `music-acquisition/filing-hold.ts` is the pure rule: `awaitsEnrichment` (`ITUNES`/`SPOTIFY`,
  `editionSource` not `MUSICBRAINZ`, `enrichmentCheckedAt` null), `holdDeadline`, `isHolding` (a
  fixed 10 minutes, exclusive edge; a null `filingHoldSince` counts as holding). `PENDING_FILING`
  lives there too, a leaf both filing services import, so no import cycle.
- Download and conversion never wait; only the `music-file` enqueue does. The four fresh-row
  call sites (`MusicConversionService.converted`, `MusicAcquisitionService.retryFiling`,
  `MusicFilingService.backfill` and `enqueuePendingForAlbum`) go through
  `MusicFilingHoldService.enqueueOrHold`, each keeping its own `hasOpenClean` check ahead of it.
  `reconcileOrphans` stays direct: a started filing is never held. A new enqueue site must use
  `enqueueOrHold` or its tracks file untagged.
- A held row is `MusicTrackDownload.filingHeldAt`; the album's deadline is
  `MusicAlbum.filingHoldSince` (first writer wins, survives a restart) plus 10 minutes. A track
  stays `DOWNLOADED` while held. The one-minute `release()` sweep (and boot) clears each row
  with a guarded `updateMany` and queues it only when the clear counted 1, skipping a holding or
  cleaning album. A passed deadline stays passed until `enrichmentCheckedAt` is reset: the
  edition switch (`MusicLibraryService`) writes `filingHoldSince: null` with it.
- `MusicEnrichmentService` is a two-lane serial queue (front lane, then normal) keyed by album,
  with no persistence; a repeat `enrich` for a queued album shares its entry. `prioritize(albumId)`
  never throws and is reached through the `MUSIC_ENRICHMENT_PRIORITY` token (`useExisting`),
  resolved lazily by `MusicAcquisitionService.prioritizeEnrichment` after commit from `acquire`,
  `acquireFromStoredMatches`, `MusicTorrentService.attachAll` and `MusicUploadService.start`.
- `MusicTrackDownload.filingHeldUntil` is `holdDeadline` for a held row of a still-holding album
  (`toMusicTrackDownload`), null otherwise.

## Music artist merge (`168-music-artist-merge`)

- **One artist, one row.** `music-artist-merge.service.ts`'s `merge(aId, bId, reason)` folds two
  `MusicArtist` rows in one transaction and returns `{ merged, survivorId | reason }`; a refusal is
  logged, never thrown. Survivor order (`artist-merge-plan.ts`'s `pickSurvivor`): MBID, then a
  `MUSICBRAINZ` source, then more albums, then the lower id. It refuses on differing MBIDs, same-source
  links with different ids, a held `music:discography:<id>` claim (`discography-claim.ts`) or any album
  `MusicRetagService.busyReason` reports as busy.
- **What moves.** Albums, catalog links, follows, genres, track-artist links and device rules move to
  the survivor; a row both hold is dropped. `MusicDeviceRule.targetKey` is a generated column: never
  write it, moving `artistId` moves it. Descriptive fields are filled only when empty. Library
  folders and `filePath` never change.
- **Retag.** An album that moved and holds a track with a `filePath` gets `retagOwedAt`/`retagOwedById`
  (earliest owner, `updateMany` guarded on `retagOwedAt: null`); `154`'s sweep does the rest. A pair of
  the same album under both rows is folded with `album-dedup-plan.ts` (restored from `150`, without
  its `drops`).
- **Hooks.** `MusicCatalogLinkService.linkByOverlap` merges when no free candidate passes, exactly one
  taken candidate passes the overlap and its holder has the same normalized name; `isTaken` returns the
  holder's `artistId`. The merge service reaches the linker through `useLinker` (set in the linker's
  `onModuleInit`) to avoid a DI cycle. `onApplicationBootstrap` runs a detached repair over same-name
  groups; *Various Artists* groups merge directly, any other pair only through `link()`.
- **`createAlbum`** takes an optional `artistRef` and retries once on a `P2003` through `findArtistId`;
  the Spotify numeric-artist path and `createFollowed` pass none and rethrow.

## Readable music names (`169-music-readable-track-titles`)

- **Effective vs catalog, for tracks and artists.** `MusicTrack.titleOverride` and
  `MusicArtist.nameOverride` follow `144` 0.2.0's album pattern. `src/music/readable-names.ts`
  (`isJapanese`, `effectiveTrackTitle`, `effectiveArtistName`, `effectiveArtistCredit`) and `rows.ts`
  return the effective value in `title`/`name`/`artistCredit` and the raw one in
  `catalogTitle`/`catalogName`. Every matcher keeps reading the raw columns: YouTube and torrent search,
  enrichment, the 142/148 match, 150 dedup, `MusicTrackDownloadDetails`, the 129/161 resolvers. Never
  read an override in one of them.
- **Converter.** `music-readable-names.service.ts` (`propose`, `save`) uses `romaji.ts` (wanakana plus
  kuromoji with IPADIC, `japanese-tokenizer.ts`). The tokenizer is rebuilt on every call and never
  cached (about 87 MB of heap), and never built when nothing is Japanese. Word splitting is
  best-effort, so the owner reviews before saving. `藤間仁` reads `Touma Hitoshi`: the dictionary
  decides, the review fixes it.
- **Save.** All or nothing under `lockAlbum` and `MusicRetagService.busyReason`. A changed title or a
  renamed artist marks the albums with a filed, non-adopted track through `oweRetag`
  (`music-acquisition/owed-retag.ts`, shared with `168`'s merge, which also carries `nameOverride` to
  the survivor when it has none). Filed files get tags only, never a rename; tracks filed afterwards
  use the effective names in tags, stems and a new album folder.
- **One spelling per credit (`180`).** `music/credit-names.ts` (`creditName`) names each separated
  credit when it is shown (`rows.ts`) and when tags are built (`music-file-tags.ts`); the stored
  credit is never rewritten and matchers keep it. It reads a `CreditDirectory` (every artist row),
  loaded once per operation and passed to `toMusicTrack`/`toMusicTrackArtists`. *Identified by:* the
  stored link unless both sides hold a different id in one catalog; else the row holding the credit's
  MBID or `sourceId`, never a name fallback; with no id, the only row with an equal
  `normalizeArtistName`. *Replaced only when:* the effective name (or, with no row, MusicBrainz's
  `creditedArtists[].mainName`) is equal once normalized, or the printed name is Japanese, the
  other is not and the source is MusicBrainz or Discogs (Apple writes one joint line). Do not use
  `resolveTrackArtist` to name. `MusicTrackArtist` links still exist only for compilations, and
  `catalogCredits` is unchanged. A readable-name save also owes a retag to albums whose filed credits
  resolve differently. Since `179`, `mainName` is no longer MusicBrainz's raw artist name but
  `latinArtistName` of the credit's artist (`clients/musicbrainz/mappers.ts`), the rule that names a
  registered artist: English primary alias (the release response carries none), else the Latin sort
  name (a trailing `, The` moved to the front, a `Person`'s written given name first), else the raw
  name. Credits stored before keep the raw name until the album is read from MusicBrainz again.

## Hand track title and artists (`173-music-track-edit`)

- **Effective credits.** `src/music/track-credits.ts` (`effectiveCredits`, `catalogCredits`) is the one
  place that decides a track's credits: the `MusicTrackArtistOverride` rows while any exist, else the
  catalog's (`154` links on a compilation, none otherwise). `rows.ts`, the file tags, the YouTube
  payload, device rules and `appearsOn` read it. The hand rows live in their own table so
  `TrackArtistLinksService.link()`, which rewrites `MusicTrackArtist` on every run, cannot wipe them.
- **Matchers.** The YouTube match reads the first hand entry's catalog name (`MusicArtist.name`,
  never `nameOverride`); `MusicTrackDownloadDetails` keeps its shape.
- **Save.** `music-track-details.service.ts` (`setMusicTrackDetails`, `musicArtistChoices`): all or
  nothing under `lockAlbum` and `busyReason`; `oweRetag` only for a filed, non-adopted track whose
  title or artists changed, `oweDeviceRebuilds` only when the artist ids changed. `writeEdition`/`155`
  delete the rows by cascade, the `168` merge repoints them (`moveTrackArtistOverrides`), and
  `dropUnheldArtist` counts them.
- **File rename (0.2.0).** A title save or reset on a filed, non-adopted track also sets
  `MusicTrack.fileRenameOwed`. `MusicRetagService.claim` then sends `renameTo` (built by
  `renamedStem` in `music-acquisition/library-path.ts`, which keeps the held number prefix and
  cleans the title as filing does, `: / #` deleted, length capped; null when equal or no prefix
  matches), never for a cover-only item. `finished(…, renamedTo)` accepts only the same folder and
  extension, stores `filePath`, clears the flag on every non-FAILED outcome and owes the device
  rebuild in `settle`'s transaction. A refused rename is a success with `renamedTo` null.

## Music loudness gain (`178-music-r128-gain`)

- `musicTrackFiled` stores `MusicTrack.loudness`; `music-clean.service.ts` and `adoptHeld` reset it in
  the same write that changes `filePath`.
- `music-acquisition/owed-gain.ts` decides eligibility (every track filed by Perceptor and `WRITTEN`
  or `SILENT`, at least one `WRITTEN`) and stamps `MusicAlbum.gainOwedAt` in the filing transaction.
  `album-lock.ts` holds the album row lock that `lockAlbum` and filing share.
- `music-album-gain.service.ts` (one-minute sweep and boot) is the only creator of `MusicAlbumGain`
  runs, one job per album, started when the album is idle. The worker's boot requeues an orphan once.
  A failed run changes no status.
- `MusicAcquisitionService.isRetagging` counts an open run, so every operation a retag refuses is
  refused with `error.music.retag_running`; `unwindForAlbums` withdraws the job and the `150` fold
  reads the album as busy.
- Known limit: a run failed for a second worker crash stores `written: 0`, so it notifies no media
  server and owes no phone rebuild even if some files changed.
