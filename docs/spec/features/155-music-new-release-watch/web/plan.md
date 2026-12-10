---
title: Music New Release Watch — web slice
service: web
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music New Release Watch — `web` (`web/plan.md`)

## Scope

`web` adds the "Nuevos lanzamientos" carousel to the home page and one "Descargar automáticamente"
check. The check appears on each carousel card and on the album page while the album is a new
release. `web` also adds the `acquire_music` row's copy to Settings → Scheduling. It decides
nothing about the window, ownership or the sweep; `api` answers `isNewRelease`, `autoAcquire` and
the ordering.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `MusicAlbum.autoAcquire`, `isNewRelease` |
| `src/types/media.ts`, `src/actions/media.ts` | Modified | `musicAutoAcquireEnabled` in the capabilities type and query |
| `src/actions/music.ts` | Modified | `NEW_MUSIC_RELEASES_QUERY`, `getNewMusicReleases()`, `setMusicAlbumAutoAcquireAction(albumId, enabled)`. Add `autoAcquire isNewRelease` to the album page query |
| `src/components/music/NewReleasesCarousel.tsx` | New | Client carousel of `AlbumCard`s with the check as each card's `action` |
| `src/components/music/AlbumAutoAcquireCheck.tsx` | New | The check: YouTube notice gate, mutation, revert on refusal, "task off" hint |
| `src/app/(dashboard)/page.tsx` | Modified | Fetch and render the carousel when `musicEnabled` |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | Render the check while `album.isNewRelease` |
| `src/lib/format.ts` | Modified | `formatReleaseDate(partial, monthFirst)` for `YYYY` / `YYYY-MM` / `YYYY-MM-DD` |
| `src/actions/settings.ts` | Modified | `schedule_acquire_music_enabled` in the boolean keys list |
| `messages/en.json`, `messages/es.json` | Modified | Carousel heading, released/upcoming labels, check label and hints, `error.music.not_new_release`, the `acquire_music` task label and description |

## Existing code to reuse

- `src/components/media/MediaCarousel.tsx` — the strip, arrows and heading. Do not write another
  scroller.
- `src/components/music/AlbumCard.tsx` — cover, title, artist, type label, link, `action` and
  `badge` slots. The status badge and the released/upcoming label go in `badge`, the check in
  `action`. The card's `href` is the album page when `inLibrary`, the artist page otherwise
  (`album.artist.id`).
- `src/components/media/AutoAcquireSwitch.tsx` (`109`) — `Switch` with a remount on refusal and the
  inline error. The new check copies this shape; it is not a branch of that component, which is
  typed to movie/show actions.
- `src/components/music/YoutubeNoticeModal.tsx` and `hasAcceptedYoutubeNotice()` — the gate in
  front of anything that leads to a YouTube download, exactly as `AcquireAlbumButton` uses it. It
  applies to ticking only, not to unticking.
- `src/lib/format.ts` `formatDate(iso, monthFirst)` (`096`) — the full-day case of the new
  formatter delegates to it. The month-first preference comes the way the other music pages already
  read it.
- `src/components/lists/TmdbListsSection.tsx` — how `listImportEnabled` turns into a hint. Same for
  `musicAutoAcquireEnabled`.
- `fetchGraphQL` and the music actions' `{ error }` result shape with keyed messages.

## Steps

1. **Types and actions**: retype the two `MusicAlbum` fields and the capability. Add the query (the
   card fields plus `artist { id name }`, `status`, `inLibrary`, `autoAcquire`, `isNewRelease`,
   `firstReleaseDate`, `primaryType`, `coverUrl`) and the mutation action, returning
   `{ album } | { error, errorKey }`.
2. **`formatReleaseDate`**: `2027` → `2027`; `2027-03` → `03/2027` in both `096` orders, since
   there is no day to place; a full day → `formatDate`.
3. **`AlbumAutoAcquireCheck`** (`albumId`, `initial`, `taskEnabled`):
   - Ticking opens the YouTube notice unless already accepted, then calls the action.
   - On `{ error }` it remounts with the last confirmed value and shows the message inline.
   - On `error.music.not_new_release` it also calls `router.refresh()`, so the album leaves the
     carousel.
   - When `taskEnabled` is false it shows the "automatic downloads are off for this installation"
     hint under the switch, and the switch stays usable (REQ-4).
4. **`NewReleasesCarousel`** (`items`, `heading`, `taskEnabled`, `monthFirst`): renders nothing for an
   empty list. Each card shows:
   - the type label from `primaryType`;
   - `formatReleaseDate`;
   - "Ya salió" or "Próximamente", from the date versus today in the browser's local day. This is
     display only, `api` already filtered;
   - a status badge when `status !== "MISSING"`;
   - the check.
5. **Home page**: when `musicEnabled`, fetch `getNewMusicReleases()` alongside the popular jobs
   (inside the same `Promise.allSettled`, with `unstable_rethrow` on a rejection). Render the carousel
   above the film and series carousels. A failed fetch renders the carousel's error line the way
   `PopularCarousel` does, never a page error. With music off, make no call. Today's `unavailable`
   message (films and series both off) must not show while music is on and the carousel has items.
6. **Album page**: when `album.isNewRelease`, render `AlbumAutoAcquireCheck` in the right column for
   owners. For a non-owner who follows the artist, render it in the header area, since ticking owns
   the album.
7. **Settings**: the `acquire_music` task copy (label "Descargar lanzamientos nuevos"; description:
   downloads the new albums a user ticked, two days after their release day). Add its boolean key to
   `actions/settings.ts`.
8. **Messages**: both catalogs, Rioplatense `es`. `error.music.not_new_release` →
   `Este álbum ya no es un lanzamiento nuevo.` Run `scripts/check-messages.mjs`.

## Contract obligations

Consumed exactly as `../spec.md` § GraphQL Contract Delta:

- `newMusicReleases: [MusicAlbum!]!` — rendered in the order received, never re-sorted;
- `setMusicAlbumAutoAcquire(albumId: Int!, enabled: Boolean!): MusicAlbum!`;
- `MusicAlbum.autoAcquire`, `MusicAlbum.isNewRelease`, `MediaCapabilities.musicAutoAcquireEnabled`.

Errors:

| Key | What `web` does |
| :-- | :-- |
| `error.music.not_new_release` | Inline under the check, revert the switch, `router.refresh()` |
| `error.music.not_available` | Inline, revert (the page is stale) |
| `error.media.type_disabled` | Inline, revert (music was turned off under an open page) |
| Any other or a network failure | The generic catalog error inline, revert |

An untick of an album the caller no longer owns returns `autoAcquire: false` with no error, so the
switch simply settles off.

## Tests

`web` has no unit-test harness for components, and nothing in this slice fails silently on its own.
Every rule that decides what is listed, tickable or downloaded lives in `api` and is tested there. A
wrong render shows on the page, and AC-1, AC-2, AC-4, AC-7 and AC-8 cover it in the manual pass.
`scripts/check-messages.mjs` catches a key missing from one catalog.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

all pass, and the manual pass in `../plan.md` § Verification steps 1, 2, 4, 6 and 7 shows what it
describes.
