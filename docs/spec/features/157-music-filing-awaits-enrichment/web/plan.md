---
title: Music Filing Awaits Enrichment — web slice
service: web
last_updated: 2026-12-11
status: Implemented
---

# PLAN: Music Filing Awaits Enrichment — `web` (`web/plan.md`)

## Scope

`web` shows that a converted track is waiting for its album's data before it is tagged, and
until when (REQ-8). It reads one new nullable field and renders one line. It changes no status,
no badge, no button and no action. It does not decide when a track is held; `api` does. Writes
stay inside `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/lib/download-fields.ts` | Modified | Add `filingHeldUntil` to the `musicTracks { … }` selection |
| `src/types/downloads.ts` | Modified | `MusicTrackDownload.filingHeldUntil: string \| null` |
| `src/lib/format.ts` | Modified | `formatTime(iso)`: local `HH:MM`, 24-hour, as `formatDateTime` already formats its time part |
| `src/components/downloads/MusicTrackDownloadRow.tsx` | Modified | Under the track label, when `filingHeldUntil` is non-null, one muted line |
| `messages/es.json`, `messages/en.json` | Modified | `downloads.music.filingHeld` |

## Existing code to reuse

- `src/components/downloads/MusicTrackDownloadRow.tsx`: the only place a music track row is
  rendered. `DownloadsPanel` uses it both on `/downloads` and on the album page, so one change
  covers both (REQ-8).
- `src/lib/format.ts` `formatDateTime`: copy its `pad2` hour:minute part into `formatTime`.
  `096` makes every stamp 24-hour, and month order does not apply to a time.
- The `downloads.music` namespace already loaded by the row (`useTranslations("downloads.music")`).
  Add the key there; no new namespace.

## Steps

1. Add `filingHeldUntil` to the fragment and the type.
2. Add `formatTime` to `format.ts`.
3. In `MusicTrackDownloadRow`, below `trackLabel` and above any error line, render
   `t("filingHeld", { time: formatTime(track.filingHeldUntil) })` in the muted text style the row
   already uses for secondary text, only when the field is non-null.
4. Messages:
   - `es`: `"filingHeld": "Esperando datos del álbum para etiquetar (hasta las {time})"`
   - `en`: `"filingHeld": "Waiting for the album's data to tag it (until {time})"`

## Contract obligations

Consumes `MusicTrackDownload.filingHeldUntil: DateTime` (nullable ISO string) from `../spec.md`.
Null renders the row exactly as today. No error condition is added, so the existing handling of
the downloads query is unchanged. The field must be requested in the same fragment as the other
track fields. Requesting it against an `api` without it fails the whole query, which is why `api`
ships first.

## Tests

None owed. `web` has no test runner for components, and the line is a pure render of one field.
A wrong render is visible on the first manual pass (`../plan.md` § Verification, step 1), not
silent.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments web
```

All three are green. On the dev stack, a held track on `/downloads` and on its album page shows
the line with a time 10 minutes or less ahead.
