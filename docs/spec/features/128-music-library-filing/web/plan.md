---
title: Music tags, cover and library filing — web slice
service: web
last_updated: 2026-11-29
status: Implemented
---

# PLAN: Music tags, cover and library filing — `web` (`web/plan.md`)

## Scope

`web` shows and edits what this feature adds:

- the music folder (`path_music`) beside the film/series/shorts folders;
- the layout and the compilations folder on Settings → Música;
- `COMPLETED` tracks and albums;
- each track's artist credit when it differs from the album artist;
- the admin-only library path;
- the three new error keys with Retry, plus the new settings error.

`web` decides nothing about paths, tags, adoption or what Retry does: `api` does. It never shows a
container path (Article V): `libraryPath` already arrives as a host path. No new page, route or
server action.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/settings/MediaManagerPanel.tsx` | Modified | a `PathPicker`-style row for `path_music` under the music switch, the same component and props the three existing folders use |
| `src/components/settings/MusicFormatPanel.tsx` (or a sibling `MusicLibraryPanel.tsx` rendered beside it) | Modified / New | a `Select` for `music_library_layout` (three options, each label showing an example path) and a text input for `music_compilations_folder`, with the NFR-7 hint "applies to albums with nothing filed yet" |
| `src/components/settings/SettingsForm.tsx` | Modified | passes the three values in |
| `src/actions/settings.ts` | Modified | `path_music`, `music_library_layout` and `music_compilations_folder` join the editable key list (not `BOOLEAN_KEYS`) |
| `src/actions/music.ts`, `src/types/music.ts` | Modified | the track query selects `artistCredit` and `libraryPath`; the type gains both as `string \| null` |
| `src/components/music/TrackList.tsx` | Modified | the artist credit under the title when it is non-null and differs from the album artist; the `libraryPath` line for an admin when non-null |
| `messages/en.json`, `messages/es.json` | Modified | the settings labels, the three layout labels, the hint, `error.setting.expected_folder_name`, `error.music.file_failed`, `error.music.file_input_missing`, `error.music.file_interrupted` |
| `services/web/CLAUDE.md` | Modified | one line in the music section |

## Existing code to reuse

- **`MediaManagerPanel`'s existing folder rows** (`path_movies`/`path_shows`/`path_shorts`): the
  same picker and the same hidden-input naming. Do not build a second path input.
- **`MusicFormatPanel`'s `Select` and `Label` usage**, and its `useTranslations("settings.music")`
  namespace, for the two new Música fields.
- **`actions/settings.ts`'s key lists and error mapping.** The new `expected_folder_name` key comes
  back through the same `extensions.i18n` path as `expected_enum`. It needs only a catalog string
  taking `{key}`.
- **`StatusBadge` and `lib/status-tone.ts`** already map `COMPLETED` (films use it). `TrackList`,
  the album header and "Mi música" need no new status branch. Confirm the album status badge reads
  `COMPLETED` with the film label.
- **`DownloadRow`/`DownloadJobRow`/`DownloadErrorLine`** already render `lastError` by key with
  Retry when `retryable`. The three new keys only need catalog strings.
- **`TrackList`'s existing admin-only `audioConversion` rendering** (`127`) is the pattern for the
  admin-only `libraryPath` line: show it when the field is non-null, since `api` already returns null
  to non-admins.

## Steps

1. **Settings.**
   - Add `path_music` to `MediaManagerPanel` under the music switch. It is shown only while music is
     enabled, as the music switch's other dependents are.
   - Add the layout `Select` and the compilations folder input to the Música tab.
   - Add the three keys to `actions/settings.ts`.
   - Layout option labels show an example:
     - `perceptor`: `Artista/Álbum/01 Tema`;
     - `album_year`: `Artista/Álbum (Año)/01 - Tema`;
     - `disc_folders`: `Artista/Álbum (Año)/Disco 1/01 - Tema`.
2. **Track data.** Select `artistCredit` and `libraryPath` in the album page's track query and add
   them to the type.
3. **TrackList.**
   - Credit line: muted text under the title.
   - Admin path line: small, monospace, truncating with a `title` tooltip.
4. **Catalog strings**, `es` in the Rioplatense register:
   - `error.setting.expected_folder_name`: `El valor de {key} tiene que ser un nombre de carpeta válido, sin barras`;
   - `error.music.file_failed`: `No se pudo guardar el tema en la biblioteca. Probá de nuevo.`;
   - `error.music.file_input_missing`: `No se encontró el archivo descargado. Reintentá para descargarlo de nuevo.`;
   - `error.music.file_interrupted`: `El guardado en la biblioteca se interrumpió dos veces seguidas.`;
   - plus `en` equivalents and the settings labels and hint.
5. **Docs.** One line in `services/web/CLAUDE.md`'s music section.

## Contract obligations

Consumed from `../spec.md` § GraphQL Contract Delta (0.1.2):

- **Settings:**
  - `path_music` (path segment, host-side display like the others);
  - `music_library_layout`, one of `perceptor`/`album_year`/`disc_folders`;
  - `music_compilations_folder`, a free string.
  - Send all three on every save of their panels.
- **`MusicTrack.artistCredit: String`**, nullable.
- **`MusicTrack.libraryPath: String`**: nullable, already a host path, and null for non-admins.
  Never derive it client-side.
- **`MusicTrack.status` / `MusicAlbum.status`** may read `COMPLETED`.
- **Errors**, and what `web` does with each:
  - `error.setting.expected_folder_name` → shown on the Música tab's save, with `{key}`;
  - `error.setting.expected_enum` for a bad layout → existing copy;
  - `error.music.file_failed`, `error.music.file_input_missing`, `error.music.file_interrupted` →
    the track child's last error in `/downloads` and on the album page, with Retry when
    `retryable`. `api` decides what Retry does, so `web` has no branch on the key.
- The service-only query and mutations are not `web`'s. Never call them.

## Tests

Nothing in this slice fails silently in a way a test would catch better than the manual pass.

- An unknown error key renders through the existing fallback: visible, not silent.
- A missing setting key in `actions/settings.ts` is visible on the next reload as a value that did
  not save, and AC-1/AC-10 exercise it.
- `TrackList`'s two lines are plain conditional rendering.

No test file is owed (Article IX). Lint and typecheck are the gate.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All pass. In the dev stack, Settings shows the three fields, saving `a/b` as the compilations folder
shows the Spanish error, and a filed album's track list shows `COMPLETED` with, for an admin, its
host path.
