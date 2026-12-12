---
title: Music artist images — Implementation Plan
spec_version: 0.3.0
last_updated: 2026-12-12
status: Implemented
---

# PLAN: Music artist images (`plan.md`)

## Approach

`api` gains two small read-only HTTP clients, `src/clients/fanart/` and `src/clients/theaudiodb/`,
and one service, `ArtistImagesService` in `src/music/`. The service owns the lookup (REQ-2/REQ-3),
the "completed or retry" rule (NFR-3) and the never-clear write (REQ-10). Everything that starts a
lookup goes through it:

- **Registration (REQ-1).** `MusicRegistrationService.ensureArtist()` is the one place a
  `MusicArtist` row is created. Search, `addAlbum`, `addArtist` and the Spotify import all reach
  it. Only its "created" branch fires `void images.lookup(id)`, the same fire-and-forget shape
  `addArtist` already uses for `syncDiscography`. The raced branch (P2002) does not, because the
  winner already fired.
- **Boot backfill (REQ-9).** `OnApplicationBootstrap`, the same shape as
  `MusicMetadataBackfillService`. It is fire-and-forget and never awaited, so the health check is
  not held.
- **Scheduled task (REQ-10).** A new `refresh_artist_images` entry in
  `scheduler/scheduler.registry.ts`, with no `mediaType`. Music is not a `MediaType`, so the
  handler itself checks `MediaCapabilitiesService.read().musicEnabled` (REQ-13) and returns
  `{ itemsProcessed: 0 }` when it is off.

All three paths share one in-process serial queue inside `ArtistImagesService`, which is what keeps
NFR-2 true however many paths fire at once. The TheAudioDB client carries its own minimum interval
between request starts, in the same shape as `MusicBrainzClient`'s `MIN_START_INTERVAL_MS` gate.

The project key loader **reuses** `clients/opensubtitles/key.ts`. Its env-then-file logic is
extracted into one shared helper, `src/clients/project-key.ts`, taking the env name and the file
path. `openSubtitlesApiKey()` and the new `fanartApiKey()` both call it, so there is no second
copy of the file cache (Article X).

`web` reuses `components/music/MusicCover.tsx`'s pattern: `next/image`, `onError` remembers the
failed `src`, then a placeholder. It is generalized to take an ordered list of candidate URLs, so
REQ-6/REQ-7/REQ-8 are one component, not three ad-hoc fallbacks.

**Alternative rejected:** storing images locally. The spec's Out of Scope covers it. A
`MusicArtistImage` side table was also rejected: two nullable columns on `MusicArtist` mirror
`MusicAlbum.coverUrl`, and no query needs more than "the current URL of each kind".

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the two `MusicArtist` fields, the Setting key and the scheduler task id that `web` reads. |
| 1 | `infra` | Independent of `api`'s code. It only delivers `FANART_API_KEY` / `/app/secrets/fanart_api_key`, whose names are frozen below. |
| 2 | `web` | Cannot query `logoUrl`/`thumbUrl` until `schema.gql` has them. |
| 3 | `[docs]` | `docs/spec/graphql-contract.md` (`MusicArtist` fields, `fanart_client_key`, `refresh_artist_images`), the root `CLAUDE.md` pipeline row and `services/api/CLAUDE.md` / `services/web/CLAUDE.md`. |

`api` and `infra` run **in parallel**. `web` may start against the frozen contract as soon as
`api` has merged the entity change. It does not need the lookup to work.

## Contract Freeze

`spec.md` § GraphQL Contract Delta is frozen as of `status: Approved`. Beyond it, these names are
frozen across slices:

- **`FANART_API_KEY`** (env), **`fanart_api_key`** (BuildKit secret id) and
  **`/app/secrets/fanart_api_key`** (file, `0444`) are what `infra` writes and `api` reads. The
  GitHub Actions secret is named `FANART_API_KEY`. It does not exist yet: the maintainer creates it
  before the first release carrying 130.
- **`logoUrl` / `thumbUrl` are nullable `String`, never `""`.** `web` treats `null` as "absent".
  An `api` that wrote `""` for "checked, nothing found" would render an empty `<Image>`. "Checked"
  lives in `imagesCheckedAt`, which is **not** exposed.
- **`imagesCheckedAt` stays internal.** It is tempting to expose it for a "last checked" label.
  It is not in the delta.
- **Allowed image hosts** are `assets.fanart.tv` and `r2.theaudiodb.com`. Step 1 of the `api` slice
  confirms them against a live response. If TheAudioDB serves from another host (for example
  `www.theaudiodb.com`), `api` reports it and both slices use the confirmed list. `api` stores only
  `https` URLs on these hosts (NFR-5), and `web` allows exactly these in `next.config.ts`.
- **No mutation.** There is no "refresh images" button (Out of Scope), even though `069`'s Refresh
  pattern makes one look cheap.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief every
service (Article VIII).

## Migrations

1. `<timestamp>_music_artist_images`: `ALTER TABLE music_artists ADD logoUrl VARCHAR(512) NULL,
   ADD thumbUrl VARCHAR(512) NULL, ADD imagesCheckedAt DATETIME(3) NULL`. These are additive and
   nullable, so existing rows are untouched.
2. Backfill: none in SQL. `imagesCheckedAt IS NULL` on every existing row is what REQ-9's boot pass
   selects. Verified by AC-9:
   `bin/mysql -e 'select count(*) from music_artists where imagesCheckedAt is null'` reaches 0.
3. Seed: `prisma/seeds/settings.ts` gains `fanart_client_key = ''`,
   `schedule_refresh_artist_images_enabled = 'false'` and
   `schedule_refresh_artist_images_cron = '0 7 * * *'`.

Reversibility: dropping the three columns loses only re-fetchable URLs. An older `web` ignores the
new fields.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| fanart.tv's `api_key` travels in the query string | Logging the request URL, or an error message that embeds it, leaks the project key into `docker compose logs` with no error anywhere (NFR-4) | The client never logs or throws the URL. Errors name the MBID and the status only. A unit test asserts the error message does not contain the key. |
| A transient failure is stamped as "checked, nothing found" | The artist keeps the mic placeholder for at least 30 days, or forever while the task is off, and nothing says why (NFR-3) | The fanart.tv and TheAudioDB clients return a typed outcome (`found` / `none` / `failed`). Only `found`/`none` from every asked source stamps `imagesCheckedAt`. Tested per status code (404 → none, 401/403/5xx/timeout → failed). |
| A re-check overwrites a stored URL with `null` | An artist loses its logo because fanart.tv timed out on a monthly run | The write sets a column only when the lookup found a value. Tested (REQ-10). |
| TheAudioDB's free key changes again | Every TheAudioDB call 401s: `failed`, never stamped, retried forever at no visible cost | `api` step 1 confirms the key live. A 401 from TheAudioDB is logged once per run, not once per artist. |
| An image on an unconfigured host reaches `next/image` | The artist page throws at render, not an `onError` fallback | `api` stores only allowed hosts, and `web` checks the host before handing a URL to `next/image`. |
| The boot backfill and a registration run concurrently | Two lookups of one artist, double requests | The single serial queue de-duplicates by artist id while queued. |
| The music feature is off but artists exist | Lookups keep calling third parties after an admin turned music off (REQ-13) | Each path reads `musicEnabled` at the moment it runs, not once at boot. Tested for the task and the boot pass. |

## Verification

```bash
bin/cli api npx prisma migrate status
bin/cli api npx --no tsc --noEmit
bin/npm api run test
bin/npm web run lint
bin/cli web npx --no tsc --noEmit
bin/comments
docker compose -f docker-compose.yaml -f docker-compose.build.yaml config >/dev/null
```

Manual pass, with `FANART_API_KEY` in `.env` and music enabled:

1. Register Radiohead from `/search`. Within a minute,
   `bin/mysql -e "select name, logoUrl, thumbUrl, imagesCheckedAt from music_artists"` shows both
   URLs on `assets.fanart.tv`. The `/music` card shows the photo, and the artist page shows the
   logo with the name as its heading (AC-1, AC-2).
2. Pick an artist with only `musiclogo` (AC-3) and one fanart.tv has nothing for but TheAudioDB
   does (AC-4), and check the row and the log line. Pick an obscure artist with nothing anywhere:
   both columns are `NULL`, `imagesCheckedAt` is set, and the card shows the placeholder (AC-5).
3. Block `webservice.fanart.tv` from the `api` container (for example an `extra_hosts` override to
   `0.0.0.0`) and register an artist. It registers, `imagesCheckedAt` stays `NULL`, and the log
   names the failure without the key. Remove the block and restart `api`: the images fill in
   (AC-6).
4. Unset `FANART_API_KEY`, restart, and register an artist: only TheAudioDB is called (AC-7).
5. Point a `thumbUrl` at a 404 on the same host: the card falls back with no broken image (AC-8).
6. Set `imagesCheckedAt = NULL` on every row and restart. Every row is filled within minutes, and
   `api` went healthy first (AC-9).
7. Enable `refresh_artist_images`, set one no-logo artist's `imagesCheckedAt` to 31 days ago and
   another to 10 days ago, and run the task from Settings. Only the first is asked (AC-10).
8. Turn music off, null every `imagesCheckedAt` and restart: no request goes out (AC-11).
9. Save a `fanart_client_key`. The next request carries it (debug log of the parameter names only),
   and `grep` of the `api` logs for the value finds nothing (AC-12).
10. AC-13 is checked on the first release candidate after the secret exists, as in `107`.

## Amendment 0.2.0 — search results

Order: `api` first (T018), then `web` (T019); `web` reads two fields that `api` produces.
Contract Freeze: `MusicArtistSearchResult.logoUrl/thumbUrl` are `null` or an allowed-host `https`
URL, never `""`. The Redis key is `music:artist-images:<mbid>`, value JSON
`{"logoUrl": string|null, "thumbUrl": string|null}`, TTL 90 days with an image, 7 days with none,
10 minutes after an incomplete lookup. The search's own cache (`music:search:<query>`) must NOT hold
the images: they are added after it is read, so a cached search never freezes an image state.
Risk (silent): a key with no TTL fills the shared `noeviction` Redis, which also holds the BullMQ
queues; every write must set an expiry.
Verification: `bin/npm api run test`, typechecks, `bin/comments`, then a live search of an
unregistered artist twice.

## Amendment 0.3.0 — the artist's name is always visible

`web` only. No contract change, no migration, no `api`/`infra` work: `api/plan.md` and
`infra/plan.md` stay `Implemented` and get no task.

Approach: the change is confined to `services/web/src/components/music/ArtistHeader.tsx`'s logo
branch. Today it renders an `sr-only` `h2` plus the logo; it becomes the logo followed by a visible
`h2` in the same `HEADING_CLASS` the thumb branch already uses. The thumb branch and the
no-image branch already show the name, and a logo that fails to load already drops to the thumb
branch through `MusicCover`'s `onExhausted` → `logoFailed`, so REQ-8/AC-20 need no new mechanism,
only a check that nothing of the logo branch is left behind.

Order: one `web` task. It can run beside `125-music-catalog` 0.6.0, which changes the album list on
the same page (`ArtistAlbumGroup`), as long as neither touches the other's component;
`app/(dashboard)/music/artists/[id]/page.tsx` needs no change for this amendment.

Contract Freeze: nothing new. `MusicArtist.logoUrl`/`thumbUrl` are read exactly as in 0.1.0.

Risks (silent):

- **Two headings.** Leaving the `sr-only` `h2` and adding a visible one makes a screen reader
  announce the name as a heading twice, with no visual sign. Exactly one `h2` per branch.
- **Decision taken here, not in the spec:** the logo's `alt` stays the name, as REQ-7 says. A
  screen reader therefore reads the name once as an image and once as the heading; "once" in REQ-7
  and AC-19 is read as *once as a heading*. If the user wants a single announcement, the logo's
  `alt` becomes `""` (decorative) — a one-line change, to be decided at the manual pass.

Verification: `bin/cli web npx --no tsc --noEmit`, `bin/npm web run lint`, `bin/comments web`, then
in the dev stack AC-19 (LukHash, Dance With the Dead, a thumb-only artist; the accessibility tree
shows one heading) and AC-20 (rewrite one artist's `logoUrl` to a 404 URL on an allowed host with
`bin/mysql`, reload: thumb or placeholder, name once, no empty 80 px logo box). Restore the URL
afterwards.
