---
title: Music catalog and registration — web slice
service: web
last_updated: 2026-12-12
status: Implemented
---

# PLAN: Music catalog and registration — `web` (`web/plan.md`)

## Scope

`web` renders music:

- the "Artistas"/"Álbumes" sections on `/search`;
- the "Mi música" sidebar entry and `/music` with its three views;
- the artist page and the album page, with the edition dialog;
- add and remove buttons;
- the two Settings fields.

It hides all of it while `mediaCapabilities.musicEnabled` is false. It does **not** decide
anything `api` decides, such as which albums are registered, which edition is chosen, ordering or
ownership. It does **not** reuse `MediaCard`/`MediaList`/`MediaResultAction`, which route by
`mediaType`. Music gets its own small components under `src/components/music/`. No test toolchain
is added (web `CLAUDE.md`, "Tests: there are none").

## Decisions made while planning (not in the spec)

1. **Settings placement.** The `music_enabled` switch sits in `MediaManagerPanel.tsx` beside
   `movies_enabled`/`shows_enabled`. The `musicbrainz_contact` text field sits in
   `GeneralPanel.tsx`, with a hint that it is sent to MusicBrainz and is optional.
2. **Display cookie.** `117`'s `perceptor_library_display` stores `"<grid|list>:<pageSize>"`, a
   different `view` vocabulary from music's. Music uses a sibling cookie, `perceptor_music_display`
   (`"<ARTISTS|ALBUMS|GENRES>:<sort>:<pageSize>"`), with the same rules: written only by a server
   action, never from a render, and URL state wins over it. Page sizes and the redirect-to-canonical
   rule are `117`'s.
3. **URL shape.** `/music?view=ALBUMS&sort=ARTIST&genre=<name>&page=1&pageSize=24`. Defaults are
   omitted from the canonical URL. `genre` is kept only with `view=ALBUMS`. Opening a genre card
   goes to `/music?view=ALBUMS&genre=<name>`.
4. **Covers.** `next.config` `images.remotePatterns` gains `coverartarchive.org` and
   `*.archive.org`, because the Cover Art Archive redirects to archive.org. A cover that fails to
   load swaps to a local placeholder. Every album card uses the 250 URL `api` returns. The album
   page swaps `front-250` for `front-500` in that URL, which is a pure string function in
   `src/lib/music-cover.ts`.
5. **Search fan-out.** `/search`'s server page runs the existing films/series call and
   `searchMusic` in parallel when `musicEnabled`, each in its own `try`/`catch`, so either half
   fails alone (REQ-5).
6. **The edition dialog** loads `musicAlbumEditions` on open, client-side, through a result-union
   action. MusicBrainz being slow does not block the album page.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/music.ts` | New | Hand-typed contract shapes (`MusicArtist`, `MusicAlbum`, `MusicTrack`, `MusicEdition`, `MusicSearchResults`, `MusicLibraryPage`, enums as string unions) |
| `src/types/media.ts` | Modified | `MediaCapabilities.musicEnabled` |
| `src/actions/media.ts` | Modified | Add `musicEnabled` to the `mediaCapabilities` selection |
| `src/actions/music.ts` | New | `searchMusicForPage`, `getMusicLibraryPage`, `getMusicArtist`, `getMusicAlbum`, `getMusicAlbumEditionsAction`, `addMusicArtistAction`, `addMusicAlbumAction`, `setMusicAlbumEditionAction`, `removeMusicArtistAction`, `removeMusicAlbumAction`, `setMusicDisplay` |
| `src/lib/music-params.ts` | New | Pure `normalize`/`musicHref` for `/music`, idempotent like `library-params.ts` |
| `src/lib/music-cover.ts` | New | Cover size helper |
| `src/layout/AppSidebar.tsx` | Modified | "Mi música" entry when `capabilities.musicEnabled` |
| `src/app/(dashboard)/search/page.tsx` | Modified | Parallel `searchMusicForPage`, passing results or an error down |
| `src/components/music/MusicSearchSections.tsx` | New | Client: the two sections, per-card add state |
| `src/components/music/ArtistCard.tsx`, `AlbumCard.tsx`, `GenreCard.tsx` | New | One component per file |
| `src/components/music/MusicResultAction.tsx` | New | Add / "Ir" button for a search card |
| `src/components/music/MusicLibraryToolbar.tsx` | New | View switch and the album sort select |
| `src/components/music/TrackList.tsx` | New | Grouped by disc |
| `src/components/music/EditionModal.tsx`, `EditionButton.tsx` | New | REQ-8 switch |
| `src/components/music/RemoveMusicButton.tsx` | New | Reuses `RemoveTitleModal` if its props fit, otherwise its own confirmation |
| `src/app/(dashboard)/music/page.tsx` | New | Server page: gate, normalize/redirect, `musicLibraryPage`, grid, `LibraryPager` |
| `src/app/(dashboard)/music/artists/[id]/page.tsx`, `not-found.tsx` | New | Artist page |
| `src/app/(dashboard)/music/albums/[id]/page.tsx`, `not-found.tsx` | New | Album page |
| `src/components/settings/MediaManagerPanel.tsx` | Modified | `music_enabled` switch |
| `src/components/settings/GeneralPanel.tsx` | Modified | `musicbrainz_contact` field |
| `src/actions/settings.ts` | Modified | Carry the two keys if it enumerates them |
| `messages/en.json`, `messages/es.json` | Modified | `nav.music`, `music.*`, `errors.music.*`, `settings.*` copy, Rioplatense Spanish |
| `next.config.*` | Modified | `remotePatterns` |

## Existing code to reuse

- `src/actions/media-server.ts`: the server-action shape. `src/actions/indexer.ts`: the
  result-union shape for client-called actions.
- `src/actions/media.ts` `searchMediaForPage`/`searchAllMedia`: the render-safe (no cookie
  mutation) `redirectToClearSession` handling that `searchMusicForPage` copies.
- `src/lib/library-params.ts` and `src/app/(dashboard)/movies/page.tsx`: normalize, redirect to
  canonical, clamp page, server-component listing, swallowing non-auth errors to an empty state.
- `src/components/media/LibraryPager.tsx`: reused as is when its props are page/pageSize/total and
  an href builder. Otherwise copy its markup, but never fork it into a parameterized variant.
- `src/app/(dashboard)/shows/[id]/page.tsx` and `not-found.tsx`: route-param validation before
  fetch, `UNAVAILABLE_METADATA`, segment-scoped 404 rendering `Recurso no disponible para este
  usuario`.
- `/movies`' `notFound()` when its type is disabled: the same for every `/music/**` route
  (REQ-2). Unlike `/movies/[id]`, the music detail pages **are** gated, because the spec says so.
- `src/components/media/RemoveTitleModal.tsx`: the confirmation copy pattern, including whether
  the title is deleted for everyone.
- `src/components/ui/modal`, `Button.tsx` and `Badge`: UI primitives. Follow the 44×44 hit-area
  rule and the closed text scale (`text-base`/`text-theme-sm` only).
- `src/lib/graphql-error.ts`: reading `extensions.i18n.key` to pick the translated message.

## Steps

1. Types and the capability: `musicEnabled` in the type and in the `mediaCapabilities` query
   string. Sidebar entry.
2. `actions/music.ts`, with every action's error mapping per § Contract obligations.
3. `/search`: parallel call and `MusicSearchSections`.
4. `music-params.ts`, `/music` page, toolbar, cards, cookie action.
5. Artist page: albums grouped by primary type (Album, EP, Single, other), newest first. Owned and
   unowned badge plus an add button. A "pending" notice while `discographyPending`, with a manual
   refresh link, and no polling. A remove-artist button.
6. Album page: cover (500), metadata, genres, `TrackList`, `EditionButton`, remove-album button.
7. Settings: the two fields.
8. `next.config` remote patterns and the cover fallback.
9. Message catalogs, both locales, then the parity check.

## Contract obligations

Consumes exactly `../spec.md` § GraphQL Contract Delta. Error handling per operation:

| Error key | Where | What `web` does |
| :-- | :-- | :-- |
| `error.media.type_disabled` | any music read | Pages `notFound()`. `/search` omits the music sections silently |
| `error.music.catalog_unavailable` | `searchMusic` | Inline error inside the music sections only. Films/series render normally |
| `error.music.catalog_unavailable` | add, editions, switch | Inline error on the card or in the modal. The card stays addable and the modal stays open |
| `error.music.not_found` | add | Inline error on the card |
| `error.music.not_available` | mutations | The same unavailable message. A `null` from `musicArtist`/`musicAlbum` gives the segment 404 |
| `error.music.edition_not_in_album` | switch | Error in the modal, which stays open |
| Any other error | anywhere | Generic Spanish fallback. Auth errors go through `redirectToClearSession`/`redirectIfUnauthenticated` as usual |

`id` values are strings in `web` types. Wrap them with `Number(...)` for `Int!` arguments. Never
send a Perceptor id where an `mbid` is expected, or the reverse.

## Tests

None, by the service's standing rule: `web` has no test toolchain, and adding one is its own spec.
The gate is the typecheck, the message parity script, Biome on the touched files and the manual
pass in `../plan.md` § Verification. `music-params.ts` is pure and would be the first candidate
when a toolchain exists.

## Done when

```bash
bin/cli web npx --no tsc --noEmit                    # 0 errors
bin/cli web node scripts/check-messages.mjs          # en.json and es.json match
bin/cli web npx --no biome check src/actions/music.ts src/components/music src/lib/music-params.ts src/lib/music-cover.ts
bin/comments web                                     # PASS
```

Then the manual pass, with every AC reachable from the UI except AC-13/AC-17 (log only).

## 0.2.0 — Artist accordions, downloaded-only copy

The slice above is implemented and stays as it is. This section is `web`'s whole brief for the
amendment. Read `../plan.md` § 0.2.0 and `../spec.md` REQ-12 and REQ-13 first. `api` filters
`/music` itself; `web` changes nothing in `MusicLibrary` but its empty-state copy.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/actions/music.ts` | Modified | `ALBUM_SUMMARY_FIELDS` gains `status` (a stored column on `api`'s side, no resolver cost). |
| `src/types/music.ts` | Modified | `MusicAlbumSummary.status: string` (moved up from `MusicAlbum`, which keeps inheriting it). |
| `src/lib/music-artist-groups.ts` | New | Pure: `isDownloadedAlbum(album)` = `album.inLibrary && album.status === "COMPLETED"` (locator `// Spec 125, REQ-12 REQ-13`), and `groupOf`/`groupAlbums` moved out of the artist page unchanged. |
| `src/components/music/ArtistAlbumGroup.tsx` | New | `"use client"`. Props: `title`, `downloadedCount`, `total`, `items: { key: string; downloaded: boolean; card: ReactNode }[]`. State: `isOpen` (initial `downloadedCount > 0`) and `filter` (`"downloaded" \| "all"`, initial `"downloaded"` when `downloadedCount > 0`, else `"all"`). Header: a button toggling open with the season accordion's `ChevronDown` rotation, the group name, `t("artist.downloadedCount", { downloaded, total })`, and a two-button `fieldset` (`aria-pressed`) for **Bajado**/**Todo**, with **Bajado** `disabled` when `downloadedCount === 0`. Body (only when open): the existing `GRID_CLASS` grid of the filtered cards. |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | Imports the grouping from the new lib; for each group renders one `ArtistAlbumGroup`, building each card exactly as today (`AlbumCard` + `ArtistAlbumAction`/owned badge) as a node. `GRID_CLASS` moves into the component. Empty-artist and pending notices unchanged. |
| `messages/en.json`, `messages/es.json` | Modified | `music.artist.downloadedCount` (es `{downloaded} de {total} bajados`), `music.artist.filter.downloaded` (`Bajado`), `music.artist.filter.all` (`Todo`), `music.artist.filter.label` (sr-only legend, `Mostrar`); `music.library.empty.*` and `emptyGenre` reworded to "downloaded" (es: `Todavía no bajaste ningún álbum completo`, `Todavía no hay artistas con álbumes bajados`, `Todavía no hay géneros en tus álbumes bajados`, `Ningún álbum bajado tiene este género`). |
| `CLAUDE.md` | Modified | The music section: `/music` lists downloaded albums only (filtered by `api`); the artist page's groups are `ArtistAlbumGroup` accordions with a client-side Bajado/Todo filter. |

### Existing code to reuse

- `SeasonAccordion`'s header pattern (button + `ChevronDown` with `rotate-180`) — copy the markup,
  do not import the component, which is episode-specific.
- `MusicLibraryToolbar`'s `fieldset` + `aria-pressed` buttons and its `viewButtonClass` look for the
  two-way filter. If `viewButtonClass` is local to the toolbar, export it rather than restyle.
- `AlbumCard`, `ArtistAlbumAction`, `Badge`, `musicTypeLabel` unchanged.

### Steps

1. Types, query field, `music-artist-groups.ts`.
2. `ArtistAlbumGroup`.
3. The artist page.
4. Copy in both catalogs (Rioplatense for `es`), key parity.
5. `CLAUDE.md`.

### Decisions made while planning (not in the spec)

- The group state is plain `useState` inside a component keyed by group name, so the page's
  Refresh (`router.refresh()`, while the discography is pending) keeps a group's open/filter state;
  a group appearing for the first time starts by REQ-13's rule.
- A group whose filter is **Bajado** never renders empty: **Bajado** is disabled at 0, and the
  count only changes on a new render.

### Tests

None: `web` has no test runner, and the one rule that could fail silently
(`isDownloadedAlbum`) is a single expression checked by AC-22/AC-23 in the manual pass.

### Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/cli web npx --no biome check src/actions/music.ts src/components/music src/lib/music-artist-groups.ts "src/app/(dashboard)/music"
bin/comments web
```

pass and the manual pass in `../plan.md` § 0.2.0 reaches steps 4 and 5. Never run
`bin/npm web run build` while the dev stack is up.

## 0.6.0 — Artist page order, genres, grid or list

The slices above are implemented and stay as they are. This section is `web`'s whole brief for the
amendment. Read `../plan.md` § 0.6.0 and `../spec.md` REQ-13 (the four bullets marked Amendments
0.6.0) and AC-26 to AC-30 first. `api` changes nothing: `MusicArtist.albums` and
`appearsOn { album }` already return `genres` (`144`'s effective list) and `firstReleaseDate`.

### Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/actions/music.ts` | Modified | The artist query only (`albums { … }` and `appearsOn { album { … } }`) adds `genres` and `firstReleaseDate` after `${ALBUM_SUMMARY_FIELDS}`. `ALBUM_SUMMARY_FIELDS` itself is untouched. |
| `src/types/music.ts` | Modified | `MusicArtistAlbum = MusicAlbumSummary & { genres: string[]; firstReleaseDate: string \| null }`; `MusicArtist.albums` and `MusicArtistAppearance.album` use it. `MusicAlbum` keeps its own fields. |
| `src/lib/music-artist-groups.ts` | Modified | `compareNewestFirst(a, b)` (locator `// Spec 125, REQ-13`): key = `firstReleaseDate` padded to `YYYY-MM-DD` (`YYYY` → `-01-01`, `YYYY-MM` → `-01`), else `${year}-01-01`, else none; keyed albums before unkeyed, keys descending, then `title.localeCompare(other, undefined, { sensitivity: "base" })`, then `id` so the order is total. `groupAlbums` sorts with it instead of `year`. Typed over `{ firstReleaseDate, year, title, id }` so it takes both list shapes. |
| `src/lib/music-artist-view.ts` | New | Pure, `search-filter.ts`'s shape: `MUSIC_ARTIST_VIEW_COOKIE = "perceptor_music_artist_view"`, `ARTIST_VIEWS = ["grid", "list"]`, `parseArtistView(raw)` (anything else → `"grid"`), `writeArtistViewCookie(view)` (`document.cookie`, `path=/; max-age=` one year`; samesite=lax`, with the same `biome-ignore lint/suspicious/noDocumentCookie` justification `search-filter.ts` carries). Locator `// Spec 125, REQ-13`. |
| `src/components/music/ArtistAlbumView.tsx` | New | `"use client"`. Context provider plus switch. Props: `initialView`, `children`. `useState(initialView)`; renders a right-aligned `fieldset` of two icon buttons (`LayoutGrid`/`List`, `aria-pressed`, `aria-label`/`title`) above `children`; a click sets state and calls `writeArtistViewCookie`. Exports `useArtistAlbumView()`. Never reads `document.cookie`. |
| `src/components/music/ArtistAlbumGroup.tsx` | Modified | `Item` gains `row: ReactNode`. Reads the view from `useArtistAlbumView()`; when open, renders `GRID_CLASS` of `card`s (today) or a `divide-y` list of `row`s. Open/filter state and the header are unchanged. |
| `src/components/music/AlbumRow.tsx` | New | Server-compatible. Props: `title`, `artistName: string \| null`, `year`, `genres`, `coverUrl`, `href`, `action`, `catalog`. Left to right: a 48 px `MusicCover` (linked when `href`), a block with the title (linked when `href`), the artist name when given and `catalog` (the appearance tracks), the genres, then the year, then `action` at the end. No type label. Stacks on mobile so the action keeps its 44 px target. |
| `src/components/music/AlbumCard.tsx` | Modified | `artistName` becomes `string \| null` (null renders no line); new optional `genres?: string[]` rendered with `MusicGenreChips` directly after `action`, inside a `mt-2` wrapper only when non-empty (AC-27: no blank row). Every other caller passes its name as today. |
| `src/components/music/MusicGenreChips.tsx` | Modified | Optional `size?: "md" \| "sm"` (default `"md"`, today's look); `"sm"` uses `px-2 py-0.5 text-xs` (Tailwind's own size: `text-theme-xs` is not defined in `globals.css`) and a `gap-1` list, for cards and rows. |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | Reads `MUSIC_ARTIST_VIEW_COOKIE` with `cookies()` and wraps the groups block (not the empty notice) in `<ArtistAlbumView initialView={parseArtistView(raw)}>`. Sorts `appearsOn` with `compareNewestFirst`. Own-album cards pass `artistName={null}` and `genres`; `Aparece en` cards keep the name and pass `genres`. Each item also gets a `row` built from `AlbumRow` with the same `href`/`action` (and, for `Aparece en`, the name and track list). The page locator already names `Spec 125, REQ-13`; no new locator. |
| `messages/en.json`, `messages/es.json` | Modified | `music.artist.view.label` (sr-only legend, es `Vista`), `music.artist.view.grid` (`Vista de grilla`), `music.artist.view.list` (`Vista de lista`). Copy the `es` strings from `media.library.view.*` so the two switches read the same. |
| `CLAUDE.md` | Modified | Music section: artist page order rule, genres on cards, the grid/list switch and its cookie. |

### Existing code to reuse

- `src/lib/search-filter.ts` — the client cookie write and its `biome-ignore` justification. Copy
  the shape; do not add a Server Action.
- `src/components/media/LibraryToolbar.tsx` — the icon switch markup and `viewButtonClass` look
  (`h-11 w-11`, brand fill when pressed). Copy the markup; the toolbar is wired to `117`'s URL
  state and must not be imported.
- `MusicGenreChips` for every chip (unlinked here: the card already links to the album).
- `MusicCover`, `StatusBadge`, `ArtistAlbumAction`, `isDownloadedAlbum`, `groupAlbums` unchanged
  in behaviour.

### Steps

1. Types, artist query fields, `compareNewestFirst` and `groupAlbums`.
2. `music-artist-view.ts`.
3. `MusicGenreChips` size, `AlbumCard` (nullable name, genres), `AlbumRow`.
4. `ArtistAlbumView`, then `ArtistAlbumGroup` reading it.
5. The artist page.
6. Copy in both catalogs, key parity.
7. `CLAUDE.md`.

### Decisions made while planning (not in the spec)

- **Title order** uses `localeCompare` with base sensitivity (`Ñ`, accents and case compare as the
  reader expects), and `id` breaks a final tie so two renders never disagree.
- **A month-only and a day date on the same first day** (`2014-03` and `2014-03-01`) count as
  equal and fall to title order, as the spec's "first day" rule implies.
- **The switch sits above the groups, right-aligned**, and is not rendered when the artist has no
  albums at all (the empty notice has nothing to switch).
- **The cookie is not `httpOnly`**, unlike `117`'s, because the browser writes it. It holds no
  secret.
- **Card chips are compact** (`size="sm"`); the artist header keeps today's size.
- **No type label in a row**, per the spec; the card keeps `year · type`.

### Tests

None: `web` has no test runner. The one rule that could fail silently, `compareNewestFirst`, is
checked by AC-26 in the manual pass (three equal-year albums plus a dateless one), and
`parseArtistView` by AC-29.

### Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/cli web npx --no biome check src/actions/music.ts src/types/music.ts src/components/music src/lib/music-artist-groups.ts src/lib/music-artist-view.ts "src/app/(dashboard)/music"
bin/comments web
```

pass and the manual pass in `../plan.md` § 0.6.0 reaches every step. Never run
`bin/npm web run build` while the dev stack is up.
