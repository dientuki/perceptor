---
title: Music Cover Size and Genre Count Settings — web slice
service: web
last_updated: 2026-12-05
status: Implemented
---

# PLAN: Music Cover Size and Genre Count Settings — `web` (`web/plan.md`)

## Scope

`web` adds the two controls to Settings → Música, sends `music_cover_size` and `music_genres_max`
through the existing settings save, and shows the two validation errors. It does **not** validate
the range as the guard (`api` does, spec NFR-2 — the input limits are a convenience), and it does
not read or show either value anywhere else.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/components/settings/MusicTagsPanel.tsx` | New | Cover size number input; "Un género" / "Varios géneros" radio; maximum input shown only for "Varios géneros"; one hidden `music_genres_max` input carrying the effective value; help text including the MP3 note |
| `services/web/src/components/settings/SettingsForm.tsx` | Modified | Renders `MusicTagsPanel` in the music tab, after `MusicLibraryPanel`, fed by `getSettingValue` |
| `services/web/src/actions/settings.ts` | Modified | `music_cover_size` and `music_genres_max` appended to `EDITABLE_KEYS` |
| `services/web/messages/es.json`, `messages/en.json` | Modified | Panel copy under `settings.music`; `errors.setting.expected_int` and `errors.setting.out_of_range` |

## Existing code to reuse

- `components/form/input/Radio.tsx` with `name=""` plus a hidden input carrying the value — the
  idiom `CompressionPanel.tsx` uses for `compression_resolution` (spec 044 REQ-6). Here the hidden
  input is `music_genres_max`, holding `1` when "Un género" is selected and the maximum otherwise.
- `components/form/input/InputField.tsx` (`type="number"`, `min`/`max`) and `Label.tsx`, as
  `MusicLibraryPanel.tsx` uses them.
- `updateSettingsAction`'s `EDITABLE_KEYS` path — both values are always non-empty numbers, so they
  belong there (blank values are skipped, never sent).
- `translateGraphQLError` (`src/lib/graphql-error.ts`) — resolves `error.setting.*` keys from the
  `errors` catalog with the `{ key, min, max }` params; the form already shows the returned
  `error` string. Nothing new to wire, only catalog entries.

## Steps

1. `MusicTagsPanel.tsx`, props `coverSize: string`, `genresMax: string`:
   - cover size: `name="music_cover_size"`, `type="number"`, `min=100`, `max=3000`, `step=1`,
     `defaultValue` from the prop (500 when the prop is not a number);
   - genres: state `mode` = `"single"` when the stored value is `1`, else `"multi"`; state `max` =
     the stored value when it is 2–10, else 3. Radio `"single"` / `"multi"`. The number input for the
     maximum (`min=2`, `max=10`, no `name`) renders only in `"multi"`. Hidden
     `<input name="music_genres_max">` = `1` in `"single"`, `max` in `"multi"`;
   - the maximum keeps its last value while toggling, so "Varios géneros" shows 3 the first time
     after a stored 1 (spec REQ-7, AC-7) and the user's own number afterwards;
   - help text: the cover is always square, centre-cropped, never enlarged; MP3 files keep a single
     genre whatever is chosen (spec REQ-9); changes apply only to tracks filed from now on (REQ-10).
2. Render it in `SettingsForm.tsx`'s music tab.
3. `EDITABLE_KEYS` += both keys.
4. Catalog copy, `es` (Rioplatense, matching the existing panel) and `en`:
   - `settings.music.coverSizeLabel` "Tamaño de portada (px)" / "Cover size (px)";
   - `settings.music.genresLabel` "Géneros" / "Genres";
   - `settings.music.genresSingle` "Un género" / "One genre";
   - `settings.music.genresMulti` "Varios géneros" / "Several genres";
   - `settings.music.genresMaxLabel` "Máximo de géneros" / "Maximum genres";
   - `settings.music.tagsHint` with the three facts above;
   - `errors.setting.expected_int` "El valor de {key} tiene que ser un número entero" /
     "{key} must be a whole number";
   - `errors.setting.out_of_range` "El valor de {key} tiene que estar entre {min} y {max}" /
     "{key} must be between {min} and {max}".

## Contract obligations

Consumes from `../spec.md`:

- Sends `music_cover_size` and `music_genres_max` as string integers through the existing
  `updateSettings`.
- `error.setting.expected_int` `{ key }` → the catalog string above, shown on the form, nothing
  saved, the typed values kept (the form is uncontrolled for the cover input and keeps state for
  the genre controls, so a failed save does not reset them).
- `error.setting.out_of_range` `{ key, min, max }` → the catalog string above, same handling.

The delta is read-only. If it is wrong, stop and report.

## Tests

`web` has no unit-test runner (`package.json` has only `lint`), and nothing in this slice fails
silently: a missing hidden input would make `api` keep the old value, which the manual pass sees
(spec AC-1, AC-7, AC-8). No test is owed; the manual pass in `../plan.md` § Verification covers
the panel.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/npm web run lint
bin/comments web
```

Do **not** run `bin/npm web run build` while the dev stack is up — it clobbers the dev `.next`.
