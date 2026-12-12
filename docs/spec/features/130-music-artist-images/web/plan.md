---
title: Music artist images — web slice
service: web
last_updated: 2026-12-12
status: Implemented
---

# PLAN: Music artist images — `web` (`web/plan.md`)

## Scope

`web` reads `MusicArtist.logoUrl` / `thumbUrl` and renders them:

- **Artist card** (REQ-6): thumb, else logo, else the microphone.
- **Artist page header** (REQ-7): logo, else thumb beside the name, else the name only.
- **Broken image** (REQ-8): any URL that fails to load falls to the next option.

It also adds three things to Settings:

- the `fanart_client_key` field in the Music tab (REQ-12);
- the `refresh_artist_images` task's label and description in the scheduling panel (REQ-10);
- the two image hosts in `next.config.ts` (NFR-5).

`web` does **not** decide, fetch, validate or retry images. All of that is `api`'s
(`../api/plan.md`). It does not show images on search results, which carry no URL (spec Out of
Scope), so `MusicSearchSections`' `ArtistCard` keeps the placeholder.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | Modified | `logoUrl: string \| null; thumbUrl: string \| null` on the artist type used by the library page and the artist page, not on the search-result summary |
| `src/actions/music.ts` | Modified | `MUSIC_LIBRARY_PAGE_QUERY`'s `artists { … }` and the `MusicArtist` query select `logoUrl thumbUrl` |
| `src/lib/artist-image.ts` | New | `allowedArtistImage(url)`: `https` and host in the frozen list, else `null`. Also `artistImageCandidates(...)`, the REQ-6/REQ-7 orderings. |
| `src/components/music/MusicCover.tsx` | Modified | accepts `sources: (string \| null)[]` (ordered candidates) beside the existing `src`, advances to the next on `onError`, and takes a `placeholder` icon and an `objectFit` (`cover` for photos, `contain` for logos); existing album callers are unchanged |
| `src/components/music/ArtistCard.tsx` | Modified | optional `thumbUrl` / `logoUrl` props; renders through `MusicCover` with `[thumb, logo]` and the `MicVocal` placeholder |
| `src/components/music/MusicLibrary.tsx` | Modified | passes the two URLs to `ArtistCard` |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | header: logo image (with `alt` = name, the `h1` keeps the name as text, visually hidden when the logo shows); no logo → thumb beside the name; neither → today's header |
| `next.config.ts` | Modified | `remotePatterns`: `https://assets.fanart.tv` and `https://r2.theaudiodb.com` (hosts as frozen in `../plan.md`) |
| `src/components/settings/MusicArtworkPanel.tsx` | New | password-type input `fanart_client_key`, with help text: optional personal key, where to get it |
| `src/components/settings/SettingsForm.tsx` | Modified | renders `MusicArtworkPanel` in the `music` panel block beside `MusicLibraryPanel` |
| `src/actions/settings.ts` | Modified | `schedule_refresh_artist_images_enabled` in the boolean keys; `fanart_client_key` in `CLEARABLE_KEYS` (an admin can empty it) |
| `messages/en.json`, `messages/es.json` | Modified | the panel copy, and `scheduling.tasks.refresh_artist_images.{label,description}` |

## Existing code to reuse

- `src/components/music/MusicCover.tsx`: the `failed === src` → placeholder pattern. Extend it to
  a candidate list instead of writing a second image-with-fallback component (Article X). With one
  candidate it must behave exactly as today, so album cards are unaffected.
- `src/components/music/ArtistCard.tsx`: keep its layout and props. The square avatar just gains an
  image.
- `src/components/settings/MediaManagerPanel.tsx`'s `movie_db_api_key` input: the markup for a
  `secret` setting. Copy its `Label` / `Input` usage and the way `SettingsForm` feeds the current
  value.
- `src/actions/settings.ts`'s `CLEARABLE_KEYS` (`musicbrainz_contact`): how an empty string is
  sent rather than skipped.
- `messages/*.json` `scheduling.tasks.import_lists`: the shape of a task's label and description.
  `es` uses the Rioplatense register.

## Steps

1. `next.config.ts` hosts and `src/lib/artist-image.ts`.
2. Types and the two queries in `src/actions/music.ts`.
3. Generalize `MusicCover` to a candidate list (placeholder icon and fit as props), then
   `ArtistCard` and `MusicLibrary`.
4. Artist page header (REQ-7, AC-2: the name stays the accessible heading).
5. `MusicArtworkPanel`, `SettingsForm`, `settings.ts` keys.
6. `en`/`es` messages, including the task label.

## Contract obligations

Consumes `../spec.md` § GraphQL Contract Delta:

- **`MusicArtist.logoUrl: String`, `MusicArtist.thumbUrl: String`**, both nullable. `null`, a URL
  `allowedArtistImage` rejects and a URL that fails to load are all treated the same way: skip to
  the next candidate. `web` never renders a URL on a host outside `next.config.ts`, since
  `next/image` would throw at render rather than call `onError`.
- **`fanart_client_key`** is read and written through the existing `settings` / `updateSettings`.
  Treat it as `secret`, like `movie_db_api_key`: never shown outside its own input.
- **`refresh_artist_images`** arrives through the existing scheduled-tasks query. `web` only needs
  its label and description and the boolean key.

There are no new errors to handle. The delta adds none, and `updateSettings`'s existing error
handling covers the new key.

## Tests

`web` has no unit-test runner wired for components. What can fail silently here:

- **A logo hidden behind a broken thumb** (REQ-8): checked by AC-8 in the manual pass.
- **A disallowed host reaching `next/image`**: the throw is loud, not silent. `allowedArtistImage`
  is small and its two cases are covered by AC-5/AC-8. If `src/lib` gains a test runner first,
  `artist-image.ts` is the unit to cover.

Everything else is typecheck plus the manual pass in `../plan.md` § Verification (AC-1, AC-2, AC-5,
AC-8, AC-12).

## Done when

```bash
bin/cli web npx --no tsc --noEmit     # 0 errors
bin/npm web run lint                  # clean
bin/comments web                      # clean
```

Then, in the dev stack, a registered artist's card shows its photo and its page shows the logo,
and an artist with nothing shows the microphone with no broken image. Never run
`bin/npm web run build` while the dev stack is up.

## Amendment 0.2.0 — search results (T019)

- `src/types/music.ts`: add `logoUrl: string | null; thumbUrl: string | null` to the artist
  search result type. `src/actions/music.ts`: add the two fields to the `searchMusic` query.
- `src/components/music/MusicSearchSections.tsx`: pass `thumbUrl`/`logoUrl` to `ArtistCard` the
  way `MusicLibrary.tsx` does (reuse `lib/artist-image.ts`; no second code path). The card's
  fallback and broken-image handling already exist (REQ-6, REQ-8).
- No polling and no refetch: a search with no image yet shows the placeholder (REQ-14).
- Done when: web typecheck 0 errors, `bin/comments web` PASS, `check-messages` unchanged, and a
  live search shows the placeholder first and the image on the second search.

## Amendment 0.3.0 — the artist's name is always visible

Scope: spec REQ-7 as amended, AC-19, AC-20. One file:

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/music/ArtistHeader.tsx` | Modified | logo branch: drop the `sr-only` `h2`; render the logo box, then `<h2 className={HEADING_CLASS}>{name}</h2>` below it (a small top gap, e.g. a `space-y-2` wrapper). Keep `alt={name}` on the logo. Update the locator to `// Spec 130, REQ-7 REQ-8 AC-2 AC-19 AC-20; Spec 154, REQ-14` |

Reuse, do not duplicate:

- `HEADING_CLASS` in the same file: the visible heading of the logo branch must look exactly like
  the thumb branch's (spec: "same style as the heading shown beside the thumb").
- `MusicCover`'s `onExhausted` and the existing `logoFailed` state: they already move a broken
  logo to the thumb branch, which already shows the name. Do not add a second fallback.

Steps:

1. Edit the logo branch as above. Leave the thumb and no-image branches, `layout()`, `actions`,
   `footer` and `empty` untouched.
2. Confirm every branch renders exactly one element carrying the name as a heading (the `h2`, or
   `PageBreadcrumb`'s `h2` in the no-image branch).

Not in scope: `app/(dashboard)/music/artists/[id]/page.tsx` (no change needed; `125` 0.6.0 edits
the album list on that page), `ArtistCard`, search results, any copy in `messages/*.json` (the
name is data, not copy).

Tests: no component test runner exists in `web` (see § Tests above); the units owed coverage under
Article IX are none, the change is markup only. Covered by AC-19/AC-20 in the manual pass of
`../plan.md` § Amendment 0.3.0.

Done when: web typecheck 0 errors, `bin/npm web run lint` clean, `bin/comments web` PASS, and the
manual pass shows the name under the logo on LukHash's page with one heading in the accessibility
tree, and a 404 logo falls back with the name shown once and no empty box.
