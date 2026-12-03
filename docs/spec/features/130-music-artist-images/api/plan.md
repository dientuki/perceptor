---
title: Music artist images — api slice
service: api
last_updated: 2026-12-02
status: Implemented
---

# PLAN: Music artist images — `api` (`api/plan.md`)

## Scope

`api` owns everything that decides an artist's images. That covers:

- the migration (three `MusicArtist` columns);
- the two read-only HTTP clients (fanart.tv, TheAudioDB);
- the lookup service with its serial queue, its "completed or retry" rule (NFR-3) and its
  never-clear write (REQ-10);
- the three triggers: registration, the boot backfill and the `refresh_artist_images` task;
- the project key loader;
- the `fanart_client_key` Setting;
- the two GraphQL fields.

`api` does **not**:

- bake the key into the image or wire `FANART_API_KEY` into compose. That is `../infra/plan.md`.
- render anything or configure image hosts. That is `../web/plan.md`.
- download image bytes. It stores URLs only (REQ-4).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicArtist`: `logoUrl String? @db.VarChar(512)`, `thumbUrl String? @db.VarChar(512)`, `imagesCheckedAt DateTime?` |
| `prisma/migrations/<ts>_music_artist_images/migration.sql` | New | the three `ADD COLUMN`s |
| `prisma/seeds/settings.ts` | Modified | `fanart_client_key`, `schedule_refresh_artist_images_enabled` (`'false'`), `schedule_refresh_artist_images_cron` (`'0 7 * * *'`) |
| `src/settings/settings.catalog.ts` | Modified | `fanart_client_key: { kind: 'secret' }` and the two schedule keys (`boolean`, `cron`) |
| `src/clients/project-key.ts` | New | `projectKey(envName, filePath)`: env first, then the cached file read lifted from `opensubtitles/key.ts` |
| `src/clients/opensubtitles/key.ts` | Modified | `openSubtitlesApiKey()` delegates to `projectKey()`. Its behaviour and export are unchanged. |
| `src/clients/fanart/{client,key,types,select}.ts` | New | `fanartApiKey()` (`FANART_API_KEY`, `/app/secrets/fanart_api_key`); `FanartClient.artist(mbid, clientKey)` returns `{ kind: 'found', logo, thumb } \| { kind: 'none' } \| { kind: 'failed', reason }`; `select.ts` holds the REQ-3 choice (pure) |
| `src/clients/theaudiodb/{client,types}.ts` | New | `TheAudioDbClient.artist(mbid)` → same outcome type; owns its own minimum interval between request starts |
| `src/clients/artist-image-host.ts` | New | `isAllowedArtistImageUrl(url)`: `https` and host in the frozen list (`../plan.md` § Contract Freeze) |
| `src/music/artist-images.service.ts` | New | `lookup(artistId)`, `backfill()`, `recheckDue()`; the serial queue; the merge and the never-clear write; `OnApplicationBootstrap` → `backfill()` |
| `src/music/music-registration.service.ts` | Modified | `ensureArtist()`'s created branch calls `void this.images.lookup(created.id)` |
| `src/music/entities/music-artist.entity.ts` | Modified | `@Field(() => String, { nullable: true })` `logoUrl`, `thumbUrl`, with the spec's descriptions |
| `src/music/rows.ts` | Modified | `toMusicArtist` maps the two columns |
| `src/music/music.module.ts` | Modified | provides `ArtistImagesService`, `FanartClient`, `TheAudioDbClient` |
| `src/scheduler/tasks/refresh-artist-images.task.ts` | New | handler → `images.recheckDue()` |
| `src/scheduler/scheduler.registry.ts` / `scheduler.module.ts` | Modified | the `refresh_artist_images` definition (`defaultCron: '0 7 * * *'`, no `mediaType`) and its provider |
| `src/schema.gql` | Regenerated | the two fields (Article IV, never hand-edited) |

## Existing code to reuse

- `src/clients/opensubtitles/key.ts`: the env-then-file rule and its per-path cache. Lift it into
  `project-key.ts` rather than copy it (Article X). `key.spec.ts` moves its cases onto the shared
  helper and keeps one case per caller.
- `src/clients/musicbrainz/client.ts`: the `turn` promise chain plus the `nextStartAt` interval
  gate, and the overridable `sleep()` for tests. TheAudioDB's 2.1 s gate copies this shape. It is a
  few lines, not worth a shared abstraction yet.
- `src/music-acquisition/music-cover.service.ts`: `fetch` with `AbortSignal.timeout`, cancelling
  the body on a non-OK response, and a `reason(err)` log helper. Follow the same posture: a 10 s
  timeout and never throwing past the service.
- `src/music/music-metadata-backfill.service.ts`: `OnApplicationBootstrap` →
  `void this.backfill().catch(log)`, and the `running ??=` guard against two concurrent backfills.
- `src/music/music-registration.service.ts`: `void this.syncDiscography(...)`, the fire-and-forget
  shape for REQ-1.
- `src/media/media-capabilities.service.ts`: `read().musicEnabled` for REQ-13. Read it at each run,
  never cache it.
- `src/settings/settings.service.ts`: how `musicbrainz_contact` is read by `MusicBrainzClient` and
  how `secret` kinds are already returned. `fanart_client_key` gets exactly `movie_db_api_key`'s
  treatment.
- `src/scheduler/tasks/import-lists.task.ts`: the handler shape, a thin `run()` delegating to a
  service.

## Steps

1. **Confirm the external facts** with one manual `curl` each from inside the `api` container,
   using a key from `.env` and never echoing it:
   - fanart.tv `GET https://webservice.fanart.tv/v3/music/<mbid>?api_key=…[&client_key=…]`: the
     `hdmusiclogo` / `musiclogo` / `artistthumb` arrays with `url` and `likes` (likes is a
     string), the 404 body for an unknown MBID, and the asset host.
   - TheAudioDB `GET https://www.theaudiodb.com/api/v1/json/<free key>/artist-mb.php?i=<mbid>`:
     the current free key (believed to be `123`), `artists: null` for no match, and the host of
     `strArtistLogo` / `strArtistThumb`.

   If either host differs from `../plan.md` § Contract Freeze, stop and report before writing code.
2. **Schema and migration**, then `bin/cli api npx prisma migrate dev --name music_artist_images`.
   **Seed and catalog** entries.
3. **`project-key.ts`** and the `opensubtitles/key.ts` refactor. Its existing tests must pass
   unchanged in meaning.
4. **`fanart/select.ts`** (pure): `hdmusiclogo` before `musiclogo`, the most likes wins (parse to a
   number, NaN counts as 0), a tie goes to the first listed, and an image failing
   `isAllowedArtistImageUrl` is skipped.
5. **`FanartClient`**:
   - No project key → `none` without a request. That is "nothing from this source", so with
     TheAudioDB answering the lookup can still complete.
   - 200 → `found` via `select.ts`. 404 → `none`.
   - 401/403/429/5xx/timeout/bad JSON → `failed`.
   - The URL is never logged or included in a thrown message (NFR-4).
   - `client_key` is added only when the Setting is non-empty.
6. **`TheAudioDbClient`**: the same outcome type, `artists: null` → `none`, the interval gate, and
   empty-string fields treated as absent.
7. **`ArtistImagesService.lookup(id)`**:
   - Enqueue on the serial chain, skipping an id already queued.
   - Read `musicEnabled`, and return if it is off.
   - Load the artist.
   - Ask fanart.tv, and ask TheAudioDB only for a kind still missing.
   - Merge per kind.
   - **Write only non-null found values.** `imagesCheckedAt = now` only when every asked source
     answered `found` or `none`. Otherwise log `artist <id>: images not looked up: <reason>` and
     leave it `NULL`.
   - Never throw.
8. **Triggers**:
   - `ensureArtist` created branch → `lookup`.
   - `backfill()`: every artist with `imagesCheckedAt IS NULL`, ascending id, each through
     `lookup` (the queue serializes).
   - `recheckDue()`: artists with `imagesCheckedAt IS NULL`, or with `imagesCheckedAt <= now − 30
     days` and (`logoUrl IS NULL` or `thumbUrl IS NULL`). It returns `{ itemsProcessed }` and
     throws, like `ImportListsTask`, only when every lookup failed, so the scheduler records a
     failed run.
9. **GraphQL**: entity fields, `toMusicArtist`, regenerate `schema.gql`, and confirm the diff is
   exactly the two fields.
10. **TheAudioDB 401** is logged once per `backfill`/`recheckDue` run, not once per artist.

## Contract obligations

Exposes exactly `../spec.md` § GraphQL Contract Delta:

- `MusicArtist.logoUrl: String` and `MusicArtist.thumbUrl: String`, nullable. `null` means unknown,
  and never `""`.
- They are present on every path that returns a `MusicArtist`: `musicArtist`, the library page's
  `artists`, and `addMusicArtist`'s return, which is `null` there since the lookup has not run yet.
- The Settings key `fanart_client_key` (kind `secret`).
- The task id `refresh_artist_images`, with its two derived schedule keys.

There is no new error. Every failure is absorbed and logged (NFR-3).

## Tests

Owed under Article IX, since each of these fails silently:

- `src/clients/project-key.spec.ts`: env wins over the file; an empty env falls to the file; a
  missing or empty file gives `null`; the cache is per path.
- `src/clients/fanart/select.spec.ts`: `hdmusiclogo` beats `musiclogo` even with fewer likes; most
  likes within a list; a tie goes to the first listed; a disallowed host is skipped; an empty list
  gives `null`.
- `src/clients/fanart/client.spec.ts`: 200/404/401/500/timeout → `found`/`none`/`failed`; no key →
  `none` with no fetch; `client_key` is sent only when set; **a failed outcome's reason does not
  contain the key**.
- `src/clients/theaudiodb/client.spec.ts`: `artists: null` → `none`; empty-string fields are
  absent; the interval gate spaces two calls (fake `sleep`).
- `src/music/artist-images.service.spec.ts`:
  - TheAudioDB is not called when fanart.tv found both kinds.
  - A fanart.tv `failed` with a TheAudioDB `found` stores the found URL but leaves
    `imagesCheckedAt` `NULL`.
  - `none` + `none` stamps with both columns `NULL`.
  - A re-check that finds nothing **never nulls** a stored URL.
  - Music off → no client call.
  - The `recheckDue` selection includes a 31-day-old artist missing a logo and excludes a 10-day-old
    one and a complete one.
- `src/music/music-registration.service.spec.ts`: a created artist triggers one lookup, and the
  P2002 raced branch triggers none.

Not owed: the entity field mapping (`toMusicArtist`) and the scheduler registration line. Both are
checked by typecheck and the schema diff, and a mistake there is loud.

## Done when

```bash
bin/cli api npx prisma migrate status            # up to date
bin/cli api npx --no tsc --noEmit                # 0 errors
bin/npm api run test                             # all green, new specs included
bin/comments api                                 # clean
git diff services/api/src/schema.gql             # exactly logoUrl + thumbUrl on MusicArtist
```

## Amendment 0.2.0 — search results (T018)

- `src/music/entities/music-artist-search-result.entity.ts`: add `logoUrl`, `thumbUrl`
  (`String`, nullable).
- `src/music/artist-images.service.ts`: add `lookupCatalog(mbid)`, which runs on the SAME serial
  chain and de-duplicates by mbid like `lookup`. It returns nothing and never throws. It skips when
  music is off, calls `fanart.artist` then `theAudioDb.artist` exactly as `lookupNow` does for
  choosing sources (extract that choice into one private method both use; do not copy it), and
  writes `music:artist-images:<mbid>` through `RedisService` with `EX`: 90 days when either URL is
  found, 7 days when completed with none, 10 minutes when any source failed (keep the
  `keyRejected` single-log rule). Export the three TTLs as constants. The stored URLs already
  passed `artist-image-host`.
- `src/music/music-search.service.ts`: in `enrich`, for registered artists use the row's
  `logoUrl || null`/`thumbUrl || null` (extend `registeredArtists`' `select`). For unregistered
  ones among the first 10 rows, `mget` the keys; absent keys → `void this.images.lookupCatalog(mbid)`
  (not awaited, errors swallowed); present → parse (a malformed value counts as absent). The
  cached search rows (`CachedArtistRow`) must not gain the two fields. Inject
  `ArtistImagesService`; `music.module.ts` already provides it.
- Tests (Article IX, with a failing case each): TTL choice for all three outcomes, a failed
  lookup writes the 10-minute marker and no image, de-duplication of a pending mbid, the cap of 10,
  music disabled queues nothing, a malformed cached value is ignored, registered artist uses DB
  values, and the search returns before the lookup finishes.
- Done when: `bin/npm api run test` green, `bin/npm api run build` (or the typecheck) 0 errors,
  `bin/comments api` PASS, schema.gql gains only the two fields.
