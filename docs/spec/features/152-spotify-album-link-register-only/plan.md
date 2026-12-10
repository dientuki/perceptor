---
title: Spotify Album Link Registers Without Acquiring — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Spotify Album Link Registers Without Acquiring (`plan.md`)

## Approach

This feature removes one call. `SpotifyLinkService.importAlbum`
(`services/api/src/music-playlists/spotify-link.service.ts`) registers the album through
`SpotifyAlbumRegistrar.register` and then calls `MusicAcquisitionService.acquireAlbum`. The
acquisition call goes. Registration, including `142`'s Apple and MusicBrainz matching, `150`'s
alias and reuse path and `reuse()`'s `linkOwners`, stays exactly as it is. After this change the
album link does what `addMusicAlbum` from `/search` already does: register and own, nothing else.

`importAlbum` is the only user of `MusicAcquisitionService` in `SpotifyLinkService`. The track
link acquires through `SpotifyTrackResolver`, not through this service. So the constructor
dependency is dropped too. `MusicPlaylistsModule` keeps importing `MusicAcquisitionModule`, because
the resolver and the playlist run still need it.

In `web`, `PlaylistImportBar` already gates `runImport` on `hasAcceptedYoutubeNotice()`. The gate
gets one more condition: an album link goes straight to `runImport`. To recognise an album link,
`web` adds a small pure helper that reads the `/album/<id>` path segment or a `spotify:album:` URI.
`web` has no Spotify URL parser today, and `api` stays the authority. The helper only decides
whether to show a notice. A misclassified URL can cost an unnecessary notice or skip one. It can
never cause a wrong import, because `api` re-parses the URL with `requireSpotifyReference`.

Alternatives rejected:

- **A `register-only` flag on `importSpotifyLink`.** It adds a contract change that no caller needs.
  The spec makes register-only the only behaviour for album links.
- **Asking `api` for the link kind before showing the notice.** That adds a round trip for a
  cosmetic decision. Spotify link syntax is stable and public.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the behaviour change and the two schema descriptions (generated from decorators, Article IV) |
| 2 | `web` | Only the notice gate and optional hint copy. It reads no new field |
| 3 | `[docs]` orchestrator | Adds a `152` entry to `docs/spec/graphql-contract.md` § spec 129 0.2.0 and a pointer in `129`'s Amendments; updates the root `CLAUDE.md` "Register title in DB" cell |

Steps 1 and 2 can run **in parallel**. The SDL does not change, and `web` depends only on the
response shape, which is unchanged. Step 3 runs after both.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`.

- **`SpotifyLinkImport.track` for an album link stays `null`, and `album` keeps its shape.** It can
  be tempting to return something like an "acquisition requested" flag so `web` can show a hint.
  Don't. `web` opens the album page, and that page already shows each track's status.
- **The error table does not change.** `acquireAlbum`'s errors (`album_torrent_active`, a YouTube
  block) can no longer come from an album link. `web` must still keep them in `LINK_ERROR_KEYS` and
  handle them, because a track link can raise them. Do not prune error handling in `web`.
- **The track and playlist paths are untouched.** An implementer cleaning up "acquisition in the
  import bar" must not touch `SpotifyTrackResolver` or `PlaylistRunService`.

## Migrations

None.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The existing album-link test is "fixed" by deleting the `downloads()` assertion instead of inverting it | No error anywhere: the guard against acquiring disappears, and a later refactor re-adds `acquireAlbum` unnoticed | The `api` plan requires the assertion to become `toHaveLength(0)`, plus a check that no music `MediaSource` exists (NFR-2) |
| Removing the acquisition dependency also touches the track or playlist path | No error anywhere: a track link registers its album and stays `MISSING` | The existing `track link` tests assert one download. They must keep passing unchanged |
| `web`'s album detector matches a track or playlist link | No error anywhere: the YouTube terms notice is skipped before a real YouTube download | Mirror `api`'s `parseSpotifyReference` grammar restricted to `album` (see `web/plan.md` step 1). Anything else, including an unparseable value, shows the notice |
| The album page's own download skips the notice | Terms never shown before YouTube use | Already handled. `AcquireAlbumButton` checks `hasAcceptedYoutubeNotice()` itself. No change |

## Verification

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- spotify-link
bin/npm api test
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments api
bin/comments web
```

Manual pass (dev stack, music enabled). Remember that dev shares the production library, so don't
press download on a real album unless you intend to file it.

1. Clear the `perceptor_youtube_notice` cookie. Paste `https://open.spotify.com/album/1kNwLPweR4ieuoGvbm1kP1`
   on `/music`. No notice appears, the album page opens, every track is `MISSING`, and `/downloads`
   shows nothing (AC-1, AC-3). Confirm with
   `bin/mysql -e 'select count(*) from music_track_downloads'` before and after.
2. On that page, switch the edition. No replacement warning appears (AC-2). Pressing download then
   shows the notice and queues the tracks.
3. Paste the same link again. The page opens and nothing changes (AC-5).
4. With the cookie still cleared, paste a track link. The notice appears and that one track is
   queued (AC-3, AC-4).
5. Paste an album link Spotify does not show. The error appears under the bar and no album row is
   added (AC-6).
6. With the music queue `PAUSED` by a block, paste an album link. It succeeds (AC-7).
