---
title: Spotify library acquire — api slice
service: api
last_updated: 2026-12-12
status: Approved
---

# PLAN: Spotify library acquire — `api` (`api/plan.md`)

## Scope

`api` owns all of `160`'s behaviour. It must:

- decide, per brought-in album, whether to acquire, tick or do nothing;
- acquire through the existing album path;
- tick through `155`'s operation, and follow an artist for a partial date;
- give kept-playlist entries the whole-album rule and the "once" marker;
- treat busy refusals as pending and other refusals as `REFUSED`;
- expose the contract delta.

It does **not** change `126`'s acquisition, `155`'s task, `129`'s matching or anything in `worker`
or `music`.

**Prerequisite:** `159`'s `api` slice is merged. This slice edits files `159` creates. If
`src/spotify-library/` does not exist yet, stop and report.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `REFUSED` on `SpotifyLibraryItemOutcome`; `SpotifyLibraryItem.acquiredAt`; `UserMusicPlaylistEntry.acquiredAt`, `acquireRefusedAt` |
| `prisma/migrations/<ts>_spotify_library_acquire/` | New | See `../plan.md` § Migrations |
| `src/spotify-library/acquire-decision.ts` | New | Pure: `(album, tracks, today) → { kind: 'acquire' } \| { kind: 'tick', follow: boolean } \| { kind: 'nothing' }` |
| `src/spotify-library/busy-keys.ts` | New | `BUSY_ACQUIRE_KEYS` (`album_source_busy`, `album_torrent_active`, `retag_running`, `clean_running`) and `isBusyKey(key)` |
| `src/spotify-library/spotify-acquire.service.ts` | New | `forAlbum(albumId, userId) → 'done' \| 'busy' \| { refused: key }`. It loads the album and tracks, runs the decision, then calls `acquireAlbum`, or `setAutoAcquire` plus `followArtist`, or nothing. It maps errors and rethrows `type_disabled`. |
| `src/spotify-library/saved-album.step.ts` (`159`) | Modified | After registration, or straight away when a `PENDING` item already has `albumId`, call `forAlbum`. `done` → `DONE` + `acquiredAt`; `busy` → `PENDING`, `lastError` null; `refused` → `REFUSED` + `lastError` |
| `src/spotify-library/kept-playlists.service.ts` (`159`) | Modified | The re-walk rule's third trigger: a matched entry with `acquiredAt` null and no refusal key |
| `src/music-playlists/playlist-run.service.ts` | Modified | In the kept walk only, after a successful `resolve(..., { acquire: false })`, and when the entry's `acquiredAt` is null and it carries no removal mark: call `forAlbum`. Write `acquiredAt`, or nothing (busy), or `errorKey` + `acquireRefusedAt`. Entries whose `acquiredAt` is set skip the step. |
| `src/music-playlists/music-playlists.service.ts` | Modified | `replaceEntries` (extracted by `159`) carries `acquiredAt` and `acquireRefusedAt` by `spotifyTrackId`, as it carries `errorKey`. `setEntryTrack` and `restoreEntry` on an `autoSynced` playlist call the album step instead of `acquireTrack`, and reset the entry's `acquiredAt` first (REQ-4, hand correction). |
| `src/spotify-library/spotify-sync.service.ts` (`159`) | Modified | The item selection names `NEW`, `PENDING` and old `UNMATCHED` explicitly, and never `REFUSED` |
| `src/spotify-library/spotify-library.service.ts` (`159`) | Modified | `retry` on a `REFUSED` item runs `forAlbum` and rethrows the refusal. New `retryEntry(userId, playlistId, position)`. `matchFailures` projects refused items and entries with `albumId`/`albumTitle` and applies the read-time clearing. |
| `src/spotify-library/spotify-library.resolver.ts` (`159`) | Modified | `retrySpotifyPlaylistEntry` |
| `src/spotify-library/entities/*.ts` (`159`) | Modified | `REFUSED` in the registered enum; `albumId`/`albumTitle` on `SpotifyMatchFailure` |
| `src/spotify-library/spotify-library.module.ts` (`159`) | Modified | Import `MusicAcquisitionModule` (already exported for `music-playlists`) |
| `src/schema.gql` | Regenerated | Exactly the delta |

## Existing code to reuse

- `src/music-acquisition/music-acquisition.service.ts`:
  - `acquireAlbum(albumId, userId, true)` is the only acquisition call. `matchFirst = true`
    matches `acquireMusicAlbum`'s resolver.
  - Read the `wanted.length === 0` branch of `acquire()`. It is why the decision must say
    `nothing` for a fully held album.
- `deriveMusicTrackStatus` and `ACQUIRABLE` (same module): the decision's track test, the same
  one `acquire()` applies. Do not write a second status rule.
- `src/music/release-date.ts`: `isFullDay`, `utcToday`. Add `isFutureRelease(date, today)` here,
  beside `isNewRelease`, since it is a release-date rule. A full day `> today`, or a partial date
  `> today.slice(0, date.length)`.
- `src/music/music-new-releases.service.ts` `setAutoAcquire(albumId, userId, true)` does the
  ownership relink, the `isNewReleaseFor` check and the stamp. A `not_new_release` it throws is a
  refusal like any other.
- `MusicRegistrationService.followArtist(artistId, userId)`: made public by `159`. Never
  `addArtistByReference`, because the artist row already exists.
- `MusicAlbum.compilation` (`154`): no follow when true.
- `errorKeyOf` (`playlist-run.service.ts`), and `MusicDisabledError` as the kept walk already
  uses it for `type_disabled` (REQ-9).
- `src/music/ownership.ts` for any "owned by user" filter in `matchFailures`.

## Steps

1. **Schema and migration** (`bin/npm api run prisma:migrate`, name `spotify_library_acquire`).
2. **`isFutureRelease`** in `release-date.ts`, with tests:
   - `"2027"` and `"2027-01-05"` are future in 2026;
   - `"2026"` and `"2026-12"` are not future on 2026-12-12;
   - `"2026-12-13"` is future on 2026-12-12; `"2026-12-12"` is not.
3. **`acquire-decision.ts`**, pure, tests first:
   - future → `tick`, with `follow` only when the date is partial and the album is not a
     compilation;
   - else any `ACQUIRABLE` track → `acquire`;
   - else `nothing`.

   An album with zero tracks that is released reads `acquire`. `acquireAlbum` then decides, as
   the Descargar button would.
4. **`busy-keys.ts`** and **`spotify-acquire.service.ts`**:
   - `type_disabled` propagates;
   - a busy key returns `'busy'`;
   - any other keyed error returns `{ refused: key }`;
   - an unkeyed error is logged and returns `'busy'`, so it is retried rather than stored
     without a key;
   - `tick`: `setAutoAcquire`, then `followArtist(album.artistId, userId)` when `follow` holds.
5. **Wire the item path** (`saved-album.step.ts`, `spotify-sync.service.ts`). `REFUSED` is
   excluded from the selection. A `PENDING` item with `albumId` skips registration.
6. **Wire the entry path** (`playlist-run.service.ts`, `kept-playlists.service.ts`,
   `music-playlists.service.ts`):
   - REQ-4's "once" is `acquiredAt` set in the same `updateMany` that clears the entry's key;
   - a removal mark (`129` REQ-10b) leaves the entry `skipped`, with no album step, as today;
   - `setEntryTrack` and `restoreEntry` on a kept playlist call the album step;
   - a non-kept playlist's code path is untouched.
7. **Retries and failures** (`spotify-library.service.ts`, resolver):
   - **`retryEntry`**: assert music is enabled, then assert that the caller owns the playlist and
     that the entry at `position` is matched, carries a non-matching key and has `acquiredAt` null
     (otherwise `not_available`). Run `forAlbum`. On `refused` or `busy`, store as the sync would
     (busy stores nothing), then rethrow the original error. Return the playlist view.
   - **`retry`** on a `REFUSED` item does the same with the item.
   - **`matchFailures`**:
     - adds `REFUSED` items, and kept entries that are matched with a non-matching `errorKey`,
       with `albumId`/`albumTitle`;
     - then, in one query per album set, drops each one whose album since `lastTriedAt` (items)
       or `acquireRefusedAt` (entries) has gained a `MusicTrackDownload`, or a source whose kind
       is not the YouTube kind; or has no `ACQUIRABLE` track left;
     - flips each dropped one to `DONE`/`acquiredAt` (items) or clears its key and sets
       `acquiredAt` (entries).
8. `bin/comments api`, typecheck, tests, `git diff src/schema.gql`.

## Contract obligations

Exactly `../spec.md` § GraphQL Contract Delta:

- `REFUSED` is appended to `SpotifyLibraryItemOutcome`.
- `SpotifyMatchFailure.albumId: Int` and `albumTitle: String` are non-null only for a refused
  acquisition, and null for every `159` row.
- `retrySpotifyPlaylistEntry(playlistId: Int!, position: Int!): MusicPlaylist!` returns the
  playlist as `musicPlaylist` would.
- Errors, as the table says:
  - both retries throw what `acquireAlbum` throws, busy keys included;
  - a wrong playlist or position → `NotFoundException` `error.music.not_available`;
  - music off → `ForbiddenException` `error.media.type_disabled`.
- `spotifyMatchFailures` still never throws `type_disabled`.

## Tests

Article IX: almost every failure here is silent (a missing download, a duplicate download, a
blank row).

- `src/music/release-date.spec.ts`: `isFutureRelease`. A wrong boundary ticks a released album
  forever or downloads a pre-order.
- `src/spotify-library/acquire-decision.spec.ts`:
  - held album → `nothing` (NFR-4, held album);
  - future → `tick`, never `acquire` (unreleased);
  - partial future → `follow`, but not for a compilation.
- `src/spotify-library/spotify-acquire.service.spec.ts`:
  - each busy key → `'busy'`, never stored (busy refusal);
  - `type_disabled` propagates;
  - `tick` calls `setAutoAcquire` and, when it should, `followArtist`;
  - a fully held album never calls `acquireAlbum` (no empty source).
- `src/spotify-library/saved-album.step.spec.ts` (`159`'s, extended): `REFUSED` + `lastError` on
  a non-busy refusal; `PENDING` with `lastError` null on busy; a `PENDING` item with `albumId`
  does not call the registrar.
- `src/spotify-library/spotify-sync.service.spec.ts`: a `REFUSED` item is not acted on by a run
  (no automatic retry).
- `src/music-playlists/playlist-run.service.spec.ts`:
  - kept walk: one `forAlbum` per entry, none on a second walk with `acquiredAt` set, none after
    `replaceEntries` reorders (the "once" holds);
  - a removal mark → no call;
  - an unreleased album → tick only, no `acquireTrack` (pre-release);
  - a non-kept walk still calls `acquireTrack` and never `forAlbum`.
- `src/spotify-library/kept-playlists.service.spec.ts`: an unchanged snapshot with a matched entry
  whose `acquiredAt` is null and that has no key re-walks.
- `src/spotify-library/spotify-library.service.spec.ts`:
  - `retryEntry` rejects a position whose entry is not refused;
  - `matchFailures` drops and flips a refused row once a newer `MusicTrackDownload` exists.

Not owed a test: the resolver wiring and the entity fields. The schema diff covers them.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
bin/comments api
git diff services/api/src/schema.gql
```

Typecheck clean, every test green, no pending migration, no comment violation, and a schema diff
equal to the delta.
