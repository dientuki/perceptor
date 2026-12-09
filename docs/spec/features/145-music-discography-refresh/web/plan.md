---
title: Music Discography Refresh — web slice
service: web
last_updated: 2026-12-08
status: Implemented
---

# PLAN: Music Discography Refresh — `web` (`web/plan.md`)

## Scope

`web` adds the "Actualizar discografía" button on the artist page, renders album entries on
`/calendar`, and labels the new scheduled task in Settings → Scheduling. It decides nothing about
who is due, which albums are linked, or which dates are full days: `api` answers all of that.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/music/RefreshDiscographyButton.tsx` | New | The button, inline error, `router.refresh()` |
| `src/actions/music.ts` | Modified | `refreshMusicArtistAction(id)` |
| `src/app/(dashboard)/music/artists/[id]/page.tsx` | Modified | Render the button for followers |
| `src/types/calendar.ts` | Modified | `ALBUM` kind; `artistName`, `artistId`, `inLibrary` |
| `src/actions/calendar.ts` | Modified | Select the three fields |
| `src/components/calendar/Calendar.tsx` | Modified | `href` for `ALBUM` |
| `src/components/calendar/CalendarEventContent.tsx` | Modified | Icon and kind label for `ALBUM` |
| `src/lib/calendar-label.ts` | Modified | Album label `Artist — Title` |
| `messages/en.json`, `messages/es.json` | Modified | Button copy, calendar kind, task label, error key |

## Existing code to reuse

- `AcquireArtistButton.tsx` — the shape of a follower-only artist action: a client component calling
  an action and rendering the refusal inline. Copy its structure, without the YouTube notice (a
  refresh downloads nothing).
- `DiscographyPendingNotice` — already rendered by the artist page while
  `artist.discographyPending`. The button needs no notice of its own.
- `src/actions/music.ts`'s client-action shape — `redirectIfUnauthenticated`, a
  `{ success: true } | { error, errorKey }` union through `toActionError`.
- `Calendar.tsx`'s `renderEventContent`/`href` and `CalendarEventContent.tsx`'s kind switch — extend
  them, do not fork them. Use `lucide-react`'s `Disc3` (or the icon `MusicCover` uses for its disc
  placeholder) for the album kind.
- `lib/calendar-label.ts`'s `calendarEntryLabel` — add the `ALBUM` branch there so the event title
  and the event content cannot disagree.
- `lib/status-tone.ts`'s `statusTone` — colours the entry like every other status.
- `SchedulingPanel.tsx` — renders every task `scheduledTasks` returns. Only the label keys under the
  existing `refresh_artist_images` sibling in the catalogs are needed, and the panel already locks an
  unavailable task.

## Steps

1. `refreshMusicArtistAction(id)` in `src/actions/music.ts`, sending
   `mutation { refreshMusicArtist(id) { id discographyPending } }`, returning the result union with
   `errorKey`.
2. `RefreshDiscographyButton.tsx` (one component in its file): a `Button` with the `RefreshCw`
   icon and "Actualizar discografía". It is busy while the action runs. On success it calls
   `router.refresh()`. On error it shows the translated message inline, and also calls
   `router.refresh()` for `error.music.discography_refresh_in_progress`, so the pending notice
   appears.
3. Artist page: render it inside the existing `artist.followed &&` block, beside
   `AcquireArtistButton`.
4. Calendar types and query: `CalendarEntryKind` gains `"ALBUM"`; `CalendarEntry` gains
   `artistName: string | null`, `artistId: number | null`, `inLibrary: boolean | null`; the query
   selects them.
5. `Calendar.tsx`: `href` for `ALBUM` is `/music/albums/<mediaId>` when `inLibrary`, else
   `/music/artists/<artistId>`. `CalendarEventContent`: icon and `t("kindAlbum")`. Label:
   `<artistName> — <title>`.
6. Catalogs (`en`/`es`, same keys, Rioplatense `es`):
   - `music.artist.refreshDiscography` — "Actualizar discografía";
   - `calendar.kindAlbum` — "Álbum";
   - the `refresh_artists` task's name and description, beside `refresh_artist_images`;
   - `errors.music.discography_refresh_in_progress` — "Ya se está actualizando la discografía de este
     artista.".
7. Leave `/calendar`'s gating alone. Neither the sidebar entry (`AppSidebar.tsx`) nor
   `calendar/page.tsx` is gated on a capability (checked 2026-12-08), so the page stays reachable
   when only music is on.

`src/actions/settings.ts` also needs `schedule_refresh_artists_enabled` in `BOOLEAN_KEYS`, or Save
never sends the task's switch.

## Contract obligations

Consumes exactly `../spec.md` § GraphQL Contract Delta:

- `refreshMusicArtist(id: Int!): MusicArtist!`. Errors:
  - `error.music.discography_refresh_in_progress`: inline, plus a refresh;
  - `error.music.not_available`: inline, since the page is stale;
  - `error.media.type_disabled`: inline;
  - anything else: the translated fallback message.
- `CalendarEntryKind.ALBUM` and the three nullable fields. An `ALBUM` entry with a null `artistId`
  and `inLibrary: false` must not crash: it renders with no link. An unknown status renders raw,
  like every other kind.

## Tests

None, per `services/web/CLAUDE.md` (this service has no test runner, and adding one is its own
spec). The gate is the typecheck, Biome on the touched files, the catalog parity script, and the
manual pass in `../plan.md`.

## Done when

```bash
bin/cli web npx --no tsc --noEmit                          # 0 errors
bin/cli web node scripts/check-messages.mjs                # catalogs match
bin/cli web npx biome check <each touched file>            # clean
bin/comments web                                           # no violation
```

Do not run `bin/npm web run build` while the dev stack is up.
