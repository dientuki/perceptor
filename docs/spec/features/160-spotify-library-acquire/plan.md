---
title: Spotify library acquire — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-12
status: Approved
---

# PLAN: Spotify library acquire (`plan.md`)

## Approach

This builds on `158` and `159`, both approved and neither implemented yet. `160`'s `api` slice
edits files `159` creates: `src/spotify-library/saved-album.step.ts`,
`kept-playlists.service.ts`, `spotify-sync.service.ts`, `spotify-library.service.ts` and its
resolver. **`158` and `159` must be implemented first.** All three ship together (spec Context),
so this costs nothing at release time. `/tasks 160` must depend on `159`'s last `api` task.

`160` adds one decision step and no new acquisition code. Each brought-in album goes through a
small pure function, `acquire-decision.ts`. It reads the album's release date, its tracks'
statuses and the compilation flag, and answers one of three things:

- **acquire**: the album has a `MISSING`/`ERROR` track and is released;
- **tick**: the album is unreleased, with a follow too for a strictly future partial date;
- **nothing**: the album holds everything or has work in flight.

A thin `SpotifyAcquireService` in `spotify-library/` then carries the answer out, using existing
code only:

| Spec rule | Reused as is |
| :-- | :-- |
| REQ-1, REQ-2, REQ-4 acquire | `MusicAcquisitionService.acquireAlbum(albumId, userId, true)`, the body of `acquireMusicAlbum`. `matchFirst = true` is what the album page passes, so `131`'s fallback applies when its Setting is on. `126`'s `ACQUIRABLE` filter does REQ-2. |
| REQ-2 status | `deriveMusicTrackStatus` and `ACQUIRABLE` (`src/music-acquisition/`), the same derivation `acquire()` uses |
| REQ-3 unreleased | `isFullDay`, `utcToday` (`src/music/release-date.ts`) and `MusicNewReleasesService.setAutoAcquire(albumId, userId, true)` (`155`). It links ownership, checks `isNewReleaseFor` and stamps `autoAcquireAt`. |
| REQ-3 partial date | `MusicRegistrationService.followArtist(artistId, userId)`, made public by `159` (`follow()`'s body: follow, link albums, sync the discography when it never ran). The artist row already exists, since the album is registered. |
| REQ-5 busy and refusal keys | `errorKeyOf` (`src/music-playlists/playlist-run.service.ts`) and `ERROR_KEYS` |
| REQ-4 entries | `159`'s kept walk in `PlaylistRunService`, which calls `resolve(..., { acquire: false })`. `160` adds the album step after a successful resolve, for kept playlists only. |
| REQ-7 notice | `YoutubeNoticeModal` and `hasAcceptedYoutubeNotice()` (`services/web/src/lib/youtube-notice.ts`), as `AcquireAlbumButton` uses them |

**Why a pre-check instead of calling `acquireAlbum` every time.** With `always = true`,
`acquire()` creates an **empty `MediaSource`** for an album with no acquirable track and no
existing source (`music-acquisition.service.ts`, the `wanted.length === 0` branch). That empty
row shows in `/downloads` with no error. For REQ-2's "an album fully downloaded costs nothing"
and AC-3, `acquire-decision.ts` answers `nothing` first, and the call is never made.

**Alternatives rejected:**

- **Calling `acquireTrack` per missing track** instead of `acquireAlbum`. It would create one
  source per call and skip `131`'s album fallback.
- **An event from `MusicAcquisitionService` to clear refused rows** (REQ-5, "the row disappears
  once an acquisition is accepted by any path"). The repo has no event bus, and `music-acquisition`
  must not depend on `spotify-library`. The clearing is done at read time instead: see the
  `api` plan, step 6.
- **Following the artist of every unreleased album.** The spec limits it to partial dates
  (Out of Scope).

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 0 | — | `158` and `159` implemented |
| 1 | `api` | Owns the migration, the decision, the acquisition step, the entry rule and the contract delta |
| 2 | `web` | Renders `REFUSED` and `albumId`, calls `retrySpotifyPlaylistEntry`, and gates Vincular behind the notice |
| 3 | `[docs]` | `docs/spec/graphql-contract.md` gains the delta. In the root `CLAUDE.md`, "Find release" gains `160`'s scheduled entry point for music. `services/api/CLAUDE.md`'s `spotify-library/` section gains the acquisition step. |

`web` can run in parallel with `api` once this plan is approved. It can only be checked live
after step 1.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen. Implementers will be tempted to change
these and must not:

- **Busy refusals are never stored and never thrown by the sync.** A busy album leaves the item
  `PENDING` with `lastError` null, and the entry with no key. Storing `album_source_busy` would
  look more honest, but REQ-5 says busy is not an error, and `spotifyMatchFailures` would then
  list it.
- **`REFUSED` is never retried by a sync.** Only `retrySpotifyItem`, `retrySpotifyPlaylistEntry`
  or an accepted acquisition from elsewhere clears it.
- **The retries throw, the sync does not.** `retrySpotifyItem` and `retrySpotifyPlaylistEntry`
  rethrow the refusal, busy included, so the row's button shows it inline as the album page's
  Descargar does. A non-busy refusal is also stored again.
- **`retrySpotifyPlaylistEntry` is keyed by `(playlistId, position)`**, the same pair `159`'s
  `SpotifyMatchFailure` exposes for Corregir. It must check that the entry at that position is
  the refused one: matched, refusal key, `acquiredAt` null. It must not trust the position
  blindly.
- **A kept entry's refusal reuses `errorKey`**, which `129` already writes on an `acquireTrack`
  failure. `projectEntry` must keep showing it as the entry's visible key. It is not a matching
  key, so `MATCHING_KEYS` must not grow.
- **`SpotifyLibraryItemOutcome.DONE` covers "ticked for release" (REQ-3).** A ticked item is
  finished from the sync's point of view. `155` owns what happens next.

If the contract has to change: stop, amend `spec.md`, re-approve, re-brief `api` and `web`
(Article VIII).

## Migrations

One migration, `spotify_library_acquire`, after `159`'s `spotify_library_import`:

1. `SpotifyLibraryItemOutcome` + `REFUSED` (MariaDB `ENUM` alter, appended).
2. `spotify_library_items` + `acquiredAt DATETIME(3) NULL`.
3. `user_music_playlist_entries` + `acquiredAt DATETIME(3) NULL`, `acquireRefusedAt DATETIME(3) NULL`.
   The second column is the moment of the refusal, which step 6's read-time clearing compares
   against. Items reuse `lastTriedAt` for it.

There is no backfill. Every existing entry has `acquiredAt` null. That is right for a kept
playlist, since none exists before `159` ships with this, and irrelevant for a non-kept one,
which never reads the column.

Reversibility: dropping the three columns and the enum value is safe. Run
`update spotify_library_items set outcome = 'PENDING' where outcome = 'REFUSED'` first. A
rolled-back kept playlist would lose its "once", and its next walk would request each album
again. `126`'s idempotence makes that a no-op for albums already queued.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| An empty `MediaSource` for a held album | `acquireAlbum` on an album with nothing acquirable and no source creates a source with no tracks. A blank row appears in `/downloads` for every fully held saved album on a first sync, with no error. | `acquire-decision.ts` answers `nothing` and the call is skipped. Test: a fully `COMPLETED` album produces no `acquireAlbum` call (NFR-4, first bullet). |
| A busy kept entry is never retried | `159` re-walks a kept playlist with an unchanged snapshot only on a transient key or a `FAILED` run. A busy entry carries neither, so its album is never requested, silently. | The re-walk rule gains a third trigger: a matched entry with `acquiredAt` null and no refusal key. Test: an unchanged snapshot with such an entry re-walks, and the walk calls the album step for it. |
| A busy saved album re-registers every run | A `PENDING` item re-runs `SpotifyAlbumRegistrar.register` (an embed fetch) every 30 minutes while the album stays busy. | A `PENDING` item that already has `albumId` skips registration and goes straight to the acquisition step. |
| `REFUSED` re-attempted every run | `159`'s run acts on `PENDING` and old `UNMATCHED` items. If `REFUSED` were folded into either, a YouTube block would be hit every 30 minutes. | The selection names its outcomes explicitly. Test (NFR-4, last bullet). |
| A partial date covering today | `isNewRelease` accepts `"2026"` in 2026 as a new release, but `155` never makes a partial date due. Ticking it would wait forever unless the artist is re-read. | Decision 1 (below): only a partial date strictly after today's year or month is future. One covering today counts as released and is acquired now. A `not_new_release` that `setAutoAcquire` still throws is stored as `REFUSED`. |
| Two acquisitions for one album from two entries in one walk | A 10-song playlist with two songs from one album calls `acquireAlbum` twice | The second call finds every track `QUEUED` and creates nothing, which is `126`'s idempotence. Both entries get `acquiredAt`. No mitigation needed; one test pins it. |
| A pre-release album ticked by an entry, while the item path acquired it | No conflict: `setAutoAcquire` only ticks, and `155` acquires only `MISSING` albums | — |
| First-sync volume | 2,000 likes, about 1,500 `acquireAlbum` calls in one run, each a short transaction plus enqueue | Accepted (NFR-2). The calls are sequential inside the user's sync. The `music` queue paces the downloads, and the per-item claim refresh keeps the sync alive. |

## Decisions the spec did not cover

1. **"Future" for a partial date** means strictly after today's period: `"2027"` in 2026, or
   `"2026-12"` before December. A partial date covering today, like `"2026"` or `"2026-12"` in
   December 2026, counts as released and is acquired. This avoids ticking an album that is
   probably out but would never reach `155`.
2. **Fully held albums are skipped before `acquireAlbum`**, because of the empty-source branch
   above. They still get `acquiredAt` and read `DONE`.
3. **A refused row clears itself at read time.** `spotifyMatchFailures` drops, and flips to
   `DONE` / `acquiredAt`, a refused item or entry whose album has, since the refusal:
   - a `MusicTrackDownload` or a non-YouTube source created after it; or
   - no track left `MISSING`/`ERROR`.

   This is how "accepted by any path" is observed without coupling `music-acquisition` to
   `spotify-library`.
4. **`acquireRefusedAt`** is a new entry column. The spec's Data Model listed only `acquiredAt`,
   and NFR-3 allows new nullable columns. Items reuse `lastTriedAt`.
5. **A compilation is never followed**, even with a partial date (spec REQ-3). It is detected by
   `MusicAlbum.compilation` (`154`).

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments
git diff services/api/src/schema.gql
```

`git diff services/api/src/schema.gql` must show exactly spec § GraphQL Contract Delta:
`REFUSED`, `SpotifyMatchFailure.albumId`/`albumTitle`, `retrySpotifyPlaylistEntry` and
`retrySpotifyItem`'s description.

Manual pass, on a fresh `bin/dbreset` database with `158`'s Spotify app, `sync_spotify` and
`refresh_artists` enabled. The phone part of AC-1 needs `156` with a linked phone.

1. **AC-1, AC-2:** link an account with 5 followed artists and 2 saved released albums. After the
   first sync, both albums have rows in `/downloads` and the artists have none. Save a third
   album on the phone and wait for the next `*/30` run.
2. **AC-3:** before linking, hold one album fully in another edition and one partly. Link, then
   check `/downloads` (no row for the first) and
   `bin/mysql -e "select trackId, status from music_track_downloads order by id desc limit 20"`.
3. **AC-4, AC-4b:** save an album dated next week, and one dated only next year by an unfollowed
   artist. Check the album pages' check, and `/music` → Artistas for the follow.
4. **AC-5:** remove, sync, unsave, save, sync.
5. **AC-6 to AC-8, AC-10:** use an owned 10-song playlist from 10 albums, a playlist imported by
   link from another account, a like, a reorder and a hand correction. For AC-8, check
   `docker compose logs api | grep -c acquireAlbum` before and after the reorder.
6. **AC-7b:** like a pre-release single.
7. **AC-9:** add a torrent to one kept entry's album, sync (no error row), let it finish, sync.
8. **AC-11:** `docker compose restart api` during a first sync. Then
   `bin/mysql -e "select trackId, count(*) from music_track_downloads where discardedAt is null group by trackId having count(*) > 1"`
   must return nothing.
9. **AC-12:** clear the `perceptor_youtube_notice` cookie and press Vincular.
10. **AC-13** is a unit test with a stubbed `acquireAlbum`. Live, press Descargar on the album
    page and reload `/downloads`.
