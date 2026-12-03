---
title: Music audio format and downward-only conversion — web slice
service: web
last_updated: 2026-11-28
status: Implemented
---

# PLAN: Music audio format and downward-only conversion — `web` (`web/plan.md`)

## Scope

`web` adds the following:

- the two settings, `music_format` (a select) and `music_conversion_enabled` (a switch), on
  Settings → Música, with REQ-1's MP3 hint;
- display of the new `ENCODING` status on music tracks, albums and the `/downloads` children;
- the three new error keys in both catalogs;
- the admin-only `audioConversion` value on the album page's track list.

`web` decides nothing about conversion. It does not branch on error keys to choose between
re-converting and re-downloading, because `api` decides that behind the same Retry
(spec amendment 0.1.1). It does not gate `audioConversion` itself: `api` returns `null` to a
non-admin, so `web` shows the value whenever it is non-null.

Writes are confined to `services/web/` and this directory. User-facing copy goes through
`messages/{en,es}.json`. `es` keeps the Rioplatense register.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/settings/MusicFormatPanel.tsx` | New | the select and the switch, plus the MP3 hint, rendered inside the Settings form |
| `src/components/settings/SettingsForm.tsx` | Modified | the Música tab now shows `MusicPanel` (cookies, outside the form, unchanged) **and** a `panelClass("music")` block inside `StatefulForm` with `MusicFormatPanel`; `"music"` leaves the list of tabs that hide the form |
| `src/actions/settings.ts` | Modified | `music_conversion_enabled` joins `BOOLEAN_KEYS`; `music_format` joins the editable keys sent on save |
| `src/types/music.ts`, `src/actions/music.ts` | Modified | `audioConversion: string \| null` on `MusicTrack` and in the query's selection |
| `src/components/music/TrackList.tsx` | Modified | show `audioConversion` (translated: Convertido / Reempaquetado / Original) beside the track's status when non-null; `ENCODING` is neither acquirable nor correctable |
| `src/components/downloads/MusicTrackDownloadRow.tsx` | Modified | an `ENCODING` child shows the status badge and no progress bar; Retry shows on `ERROR` + `retryable` as today |
| `src/components/downloads/DownloadRow.tsx` | Modified | `N de M` keeps counting `DOWNLOADED` only (already true, check it stays so); `ENCODING` is not in `MUSIC_STOPPABLE` (Stop does not interrupt conversions, REQ-11) |
| `messages/en.json`, `messages/es.json` | Modified | `settings.music.format*`, `conversion*`, `mp3Hint`, the three `error.music.convert_*` strings from the spec's error table, the three `audioConversion` labels |

## Existing code to reuse

- `src/components/settings/CompressionPanel.tsx` is the pattern for a switch plus a select bound to
  settings keys inside the form. Copy its field components (`Label`, the switch, the select), not
  its contents.
- `src/actions/settings.ts`'s `BOOLEAN_KEYS` handling is what makes an unchecked switch save
  `"false"`. Without the entry the setting can be turned on but never off, silently.
- `src/components/status/StatusBadge.tsx` and `src/lib/status-tone.ts` already render `ENCODING`
  (label "Comprimiendo" from the film path). Reuse them, adding no new tone.
- The existing music error rendering in `MusicTrackDownloadRow.tsx` (`lastError.key` translated
  through the catalog) picks up the three new keys once they are in the catalogs.

## Steps

1. Add the catalog strings in both languages. The Spanish copy for the errors is in the spec's
   error table. For the MP3 hint, use the Spanish sentence "Convertir una fuente con pérdida (Opus,
   AAC) a MP3 pierde calidad."
2. Add `MusicFormatPanel`, wired to `music_format` and `music_conversion_enabled`:
   - the select offers FLAC, Opus and MP3;
   - the hint shows while the select reads `mp3`.
3. Rearrange the Música tab in `SettingsForm.tsx`: keep the cookies panel where it is and show the
   form with only the music panel visible. Save posts the whole form, as on every other tab.
4. Add `music_conversion_enabled` to `BOOLEAN_KEYS` and `music_format` to the saved keys.
5. Add `audioConversion` to the type and the query, and render it in `TrackList`.
6. Check every music status switch (`TrackList`'s `canAcquire`/`canCorrect`, `DownloadRow`'s
   `MUSIC_STOPPABLE`, `MusicTrackDownloadRow`) for `ENCODING`. It falls to the safe default
   everywhere: no acquire, no correct, no stop, no progress bar.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta (0.1.1):

- **Settings:** the two keys go through the existing `settings`/`updateSettings`.
  `music_conversion_enabled` is sent as `"true"`/`"false"` explicitly on every save.
  `error.setting.expected_enum` and `error.setting.expected_boolean` show on the save banner like
  every settings error.
- **Statuses:** `MusicTrack.status`, `MusicAlbum.status` and `MusicTrackDownload.status` are strings
  that may now read `ENCODING`. An unknown value must still render through `StatusBadge`'s default
  rather than crash.
- **`MusicTrack.audioConversion`:** `String`, nullable, one of `CONVERTED`/`REMUXED`/`KEPT`. Show an
  unknown value raw.
- **Errors** shown as a track's `lastError`:
  - `error.music.convert_failed`, `error.music.convert_unreadable` and
    `error.music.convert_interrupted`: translated message, with Retry when `retryable`.
  - `error.music.download_gone`: never reaches `web`.

## Tests

None owed under Article IX. Every change is rendering or a form field, and a mistake shows up on
screen, not silently. The one silent risk is a switch that can never be saved off. That is covered
by reusing `BOOLEAN_KEYS` rather than new code, and checked by AC-9's manual pass (save with
conversion off, reload, and it is still off).

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All pass. Do **not** run `bin/npm web run build` while the dev stack is up: it overwrites the dev
`.next` and un-hydrates every page.
