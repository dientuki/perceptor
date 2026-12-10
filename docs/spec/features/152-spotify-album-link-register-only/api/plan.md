---
title: Spotify Album Link Registers Without Acquiring — api slice
service: api
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Spotify Album Link Registers Without Acquiring — `api` (`api/plan.md`)

## Scope

`api` stops acquiring when `importSpotifyLink` receives an album link. The album is still
registered and owned exactly as today (`129` REQ-15 as amended by `142` and `150`). `api` also
updates the two generated schema descriptions the spec's delta names. `api` does **not** change the
track-link path (`SpotifyTrackResolver`), the playlist path (`MusicPlaylistsService`,
`PlaylistRunService`), registration (`SpotifyAlbumRegistrar`) or any acquisition entry point. The
terms notice belongs to `web`.

Writes are confined to `services/api/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/api/src/music-playlists/spotify-link.service.ts` | Modified | `importAlbum` no longer calls `acquireAlbum`. The `MusicAcquisitionService` constructor dependency and its import are removed. The locator becomes `// Spec 129, REQ-15; Spec 142, REQ-11 AC-7 AC-8; Spec 152, REQ-1 REQ-3 REQ-6` |
| `services/api/src/music-playlists/spotify-link.service.spec.ts` | Modified | The album-link tests assert no acquisition. The service constructor call drops `h.acquisition` |
| `services/api/src/music-playlists/entities/spotify-link-import.entity.ts` | Modified | `album` field description, as in the spec delta |
| `services/api/src/music-playlists/music-playlists.resolver.ts` | Modified | `importSpotifyLink` description, as in the spec delta |
| `services/api/src/schema.gql` | Regenerated | Descriptions only. Never hand-edited (Article IV) |

## Existing code to reuse

- `SpotifyAlbumRegistrar.register` (`spotify-album-registrar.ts`) already does all the
  registration and ownership REQ-1, REQ-3 and REQ-6 need. Its `reuse()` path calls only
  `registration.linkOwners`, which is idempotent for an owner who already holds the album. Do not
  add an "already owned" branch in `SpotifyLinkService`.
- The test harness `@/music-acquisition/testing/music-harness` already exposes
  `h.prisma.rows('musicTrackDownload')` (the spec file's `downloads()` helper) and generic
  `h.prisma.rows(model)`. Use them for the no-acquisition assertions. Don't add a spy on
  `acquireAlbum`, because the dependency no longer exists.

## Steps

1. In `spotify-link.service.ts`, delete the `acquireAlbum` call in `importAlbum`. Remove the
   `acquisition` constructor parameter and the `MusicAcquisitionService` import. Update the
   locator. Leave `MusicPlaylistsModule`'s imports as they are, because the resolver and the
   playlist run still use `MusicAcquisitionModule`.
2. In `spotify-link.service.spec.ts`, drop `h.acquisition` from both `new SpotifyLinkService(...)`
   calls (around lines 258 and 275).
3. Same file, `describe('album link')`:
   - Rename `'registers the embed titles in order, acquires every track and writes no playlist'`
     to say it acquires nothing. Change `expect(downloads()).toHaveLength(2)` to `toHaveLength(0)`
     and add `expect(h.prisma.rows('mediaSource')).toHaveLength(0)`. Also assert that every
     registered track still reads `MISSING`.
   - Rename `'pasting it again adds no second album and no second live download'` to say that
     pasting it again changes nothing. Keep the single-album assertion, assert zero downloads, and
     assert one `userMusicAlbum` row for `OWNER` (REQ-3).
   - Add: pasting an album that another user holds adds the caller as owner and still creates no
     download (REQ-3).
   - Add: with the music queue blocked (`PAUSED` state as the harness models it), an album link
     still resolves (AC-7). If the harness has no notion of a blocked queue, skip this one. With
     `acquireAlbum` gone, a block cannot reach this path, and the zero-downloads assertion already
     proves it.
4. Leave every `describe('track link')` and `describe('track link resolved on Apple Music')` test
   unchanged. They must keep asserting one acquired track (NFR-2).
5. Update the two `description:` strings to the exact text in `../spec.md` § GraphQL Contract
   Delta. Let the dev server regenerate `schema.gql`, and check that its diff is descriptions only.

## Contract obligations

`importSpotifyLink(url: String!): SpotifyLinkImport!` keeps its shape. For `ALBUM`: `kind = ALBUM`,
`album` filled with the album now in the caller's library, and `playlist` and `track` both `null`.
An album link must still raise only the existing keys `error.media.type_disabled {type: music}`,
`error.music.playlist_url_invalid`, `playlist_not_found`, `playlist_unavailable`,
`catalog_unavailable`. No new key.
Track and playlist links keep raising whatever they raise today.

## Tests

- `services/api/src/music-playlists/spotify-link.service.spec.ts`: this suite defends against an
  album link quietly starting downloads again. That failure is silent: the import answers normally,
  and the owner finds the album half-downloaded in an edition they never chose. Before `151`, an
  edition switch then left it mixed. The same suite's unchanged track-link tests defend the
  opposite failure: a track link that registers and silently never acquires. The suite already has
  its Article IX header and needs no new one.
- The playlist path is already covered by `music-playlists.service.spec.ts`. Nothing in this slice
  touches it, so no change.
- The description strings are not owed a test.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- spotify-link
bin/npm api test
bin/comments api
```

All green, `git diff services/api/src/schema.gql` shows only the two description changes, and
`grep -n acquireAlbum services/api/src/music-playlists/spotify-link.service.ts` returns nothing.
