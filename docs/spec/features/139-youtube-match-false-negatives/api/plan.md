---
title: YouTube Music Matching False Negatives — api slice
service: api
last_updated: 2026-12-11
status: Implemented
---

> Sections up to "Done when" are the 0.1.0 slice, implemented. The work to do now is
> "Amendments 0.6.0" at the end.

# PLAN: YouTube Music Matching False Negatives — `api` (`api/plan.md`)

## Scope

`api` stores each music track's MusicBrainz recording disambiguation (new tracks from the release
lookup it already makes; existing tracks through a boot backfill), serves it to `music` in
`musicTrackDownloadDetails`, and owns the two new stored keys `error.music.age_restricted` /
`error.music.age_restricted_with_cookies`, choosing between them by whether YouTube cookies are
stored. It does **not** touch matching (that is `music`'s `score.ts`), does not classify yt-dlp
output (`music`), and does not write the Spanish copy (`web`'s catalog). `no_match` stays not
retryable (spec NFR-4).

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | `MusicTrack.recordingDisambiguation String? @db.VarChar(512)`; `MusicAlbum.disambiguationBackfilledAt DateTime?` |
| `prisma/migrations/<ts>_music_track_disambiguation/` | New | The two columns, nullable, no default |
| `src/clients/musicbrainz/types.ts` | Modified | `MbTrack.recordingDisambiguation: string \| null` |
| `src/clients/musicbrainz/mappers.ts` | Modified | `mapReleaseDetail` maps `track.recording.disambiguation` through the existing `text()` helper |
| `src/music/rows.ts` | Modified | `trackData` writes `recordingDisambiguation` (cut to 512) |
| `src/music/music-registration.service.ts` | Modified | Album create stamps `disambiguationBackfilledAt` beside `metadataBackfilledAt` |
| `src/music/music-library.service.ts` | Modified | `switchEdition` stamps `disambiguationBackfilledAt` with the new tracks |
| `src/music/music-disambiguation-backfill.service.ts` | New | The NFR-3 boot pass |
| `src/music/music.module.ts` | Modified | Registers the new service |
| `src/music-acquisition/entities/music-track-download-details.entity.ts` | Modified | `recordingDisambiguation: String` (nullable), with the description from the spec |
| `src/music-acquisition/music-reports.service.ts` | Modified | `details()` serves the column; `failed()` picks the `_with_cookies` variant |
| `src/i18n/error-keys.ts`, `src/i18n/messages.en.ts` | Modified | `MUSIC_AGE_RESTRICTED`, `MUSIC_AGE_RESTRICTED_WITH_COOKIES` and their English text |

## Existing code to reuse

- `src/music/music-metadata-backfill.service.ts` (`128` NFR-6) — the template for the new pass:
  `onApplicationBootstrap` fires a detached `backfill()` with a `running` promise guard,
  `findMany` on the marker being `null` and `tracksSyncedAt` not null ordered by id, one
  `musicBrainz.release(album.editionMbid)` per album, per-track `updateMany` keyed on
  (`albumId`, `discNumber`, `position`), the marker set with an `updateMany` guarded on still
  being `null`, `MAX_CONSECUTIVE_FAILURES` and the same log lines. Copy the shape; do not add a
  second phase to that service (its marker is already set on every album).
- `MusicBrainzClient.release()` — already requests `inc=recordings …`; the field is in the response.
  It goes through the client's 1.1 s gate; do not add a new MusicBrainz method.
- `text()` in `src/clients/musicbrainz/mappers.ts` — empty string → `null`, as the release's own
  `disambiguation` already uses.
- `MusicReportsService.blocked()` — the `_with_cookies` substitution (`this.cookies.isConfigured()`)
  that `failed()` must mirror for the age key.
- `ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES` and its `messages.en.ts` entry — the pattern for
  the two new keys.

## Steps

1. Schema and migration: both columns nullable; `bin/npm api run prisma:migrate` names it
   `music_track_disambiguation`.
2. `MbTrack.recordingDisambiguation` and the mapper; `trackData` writes it.
3. Stamp `disambiguationBackfilledAt` in the album create (registration) and in `switchEdition`.
4. `MusicDisambiguationBackfillService`: albums with `disambiguationBackfilledAt: null` and
   `tracksSyncedAt` not null; for each, `release(editionMbid)`, then one `updateMany` per track
   writing `recordingDisambiguation` (including `null`), then the marker. A failed lookup leaves the
   album and continues; never awaited by boot.
5. `MusicTrackDownloadDetails.recordingDisambiguation` and `details()` returning
   `track.recordingDisambiguation`.
6. Keys: add both to `error-keys.ts` and `messages.en.ts`. In `failed()`, compute the effective key
   first (`errorKey === MUSIC_AGE_RESTRICTED && cookies configured` → `_WITH_COOKIES`, else the key
   as sent, cut to 100), then run the existing idempotency check against that effective key, then
   write it. `retryable` is stored as `music` sends it (`true` for the age keys).
7. Typecheck, tests, boot the dev stack and confirm the schema regenerates with the field.

## Contract obligations

From `../spec.md` § GraphQL Contract Delta:

- `MusicTrackDownloadDetails.recordingDisambiguation: String` — nullable. `null` when MusicBrainz
  has none or the track was never read; never an empty string (the mapper's `text()` guarantees it).
  Still answered only to the service principal, through the existing `musicTrackDownloadDetails`.
- Stored keys, written on `MusicTrackDownload.errorKey` and surfaced in `MusicTrack.lastError` /
  `MusicTrackDownload` as every stored key is today: `error.music.age_restricted` (no cookies) and
  `error.music.age_restricted_with_cookies` (cookies stored), both `retryable: true`. Never thrown.
- Retry on a row holding either key goes through the existing `retry()` unchanged (spec REQ-7).
- No other operation changes; the `music` queue payload is unchanged.

## Tests

- `src/clients/musicbrainz/mappers.spec.ts` — `mapReleaseDetail` carries a recording's
  disambiguation and maps `""`/absent to `null`. Silent failure defended: the field dropped again,
  every live track keeps failing with no error.
- `src/music/rows.spec.ts` (new, or extend an existing spec that covers `trackData`) — the column is
  written and cut to 512.
- `src/music/music-disambiguation-backfill.service.spec.ts` — fills tracks by disc/position, stamps
  the marker, skips albums already stamped, leaves an album unstamped when the lookup throws and
  stops after consecutive failures. Silent failure defended: a marker stamped on a failed read
  means the album is never read again.
- `src/music-acquisition/music-reports.service.spec.ts` — `failed()` with the age key stores the
  `_with_cookies` variant when cookies are configured, the plain key otherwise; a repeated
  identical report is acknowledged (`true`), not answered `download_gone`. `details()` returns the
  disambiguation.
- `src/i18n/messages.en.spec.ts` already asserts every key has an English message; the two new keys
  must pass it.
- Not tested: the migration itself and the module registration (covered by boot).

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test
bin/cli api npx prisma migrate status
```

All pass; `src/schema.gql` (regenerated on boot) shows `recordingDisambiguation: String` on
`MusicTrackDownloadDetails`; after a boot on a database with registered albums, the backfill logs
`N of N album(s) filled` and `music_albums.disambiguationBackfilledAt` has no `NULL` left.

## Amendments 0.6.0

### Scope

This slice adds `trackArtistName` to `MusicTrackDownloadDetails` (spec § GraphQL Contract Delta,
Amendments 0.6.0). It does not change `artistName`, the schema, any other operation, the queue
payload or `web`. Writes are confined to `services/api/` and this directory.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music-acquisition/entities/music-track-download-details.entity.ts` | Modified | `trackArtistName: string \| null`, nullable `String` field with the spec's description |
| `src/music-acquisition/music-reports.service.ts` | Modified | `details()` fills it |
| `src/music-acquisition/music-reports.service.spec.ts` | Modified | Cases below |

### Existing code to reuse

- `matchingArtist(track, albumArtist)` in `music-reports.service.ts` is already the spec's definition
  of the track artist (`parseCreditedArtists` first, then `artistCredit`, then the album artist). Use
  it for both fields; do not write a second resolution.
- `details()` already loads the track, the album and the artist. No new query.

### Steps

1. Add the field to the entity, after `artistName`, with a `// Spec 139, REQ-16` locator.
2. In `details()`: for a compilation, `trackArtistName` is `null` and `artistName` keeps its `154`
   value. Otherwise compute `matchingArtist(track, artist.name)` and send it when both of these hold:
   - it differs from `artist.name` ignoring case and surrounding spaces;
   - it is not a MusicBrainz placeholder. Match `[...]` names such as `[no artist]` and `[unknown]`,
     and `Various Artists`, ignoring case.

   Otherwise send `null`.

### Contract obligations

- `src/schema.gql` (regenerated on boot) gains exactly `trackArtistName: String` on
  `MusicTrackDownloadDetails`, with the description from the spec.
- The orchestrator updates `docs/spec/graphql-contract.md`; this slice does not.

### Tests

`src/music-acquisition/music-reports.service.spec.ts`, in `describe('details')`. Owed: a missing or
wrong value fails in silence as `no_match` in `music`.

- A track credited to `Jefferson Starship` on a `Starship` album gets `artistName: 'Starship'`
  and `trackArtistName: 'Jefferson Starship'`.
- A track whose first credited artist equals the album artist (`UB40` on `UB40`) gets `null`. So does a case-only difference.
  A credit that is only the lead name of a `feat.` album artist is sent as is: one extra search, no wrong match.
- A track with an empty `creditedArtists` and an `artistCredit` that differs gets the credit.
- `[no artist]` gets `null`.
- A compilation track gets `null`, with `artistName` unchanged from `154`.

Fault injection: dropping the compilation branch, or comparing without ignoring case, must fail a
case.

### Done when

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test
bin/comments api
```

All pass, and `git diff services/api/src/schema.gql` (after a dev boot, if one is allowed) shows
only the new field.
