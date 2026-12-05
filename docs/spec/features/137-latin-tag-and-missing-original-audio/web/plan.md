---
title: Latin-tagged Spanish tracks and encoding without the original audio — web slice
service: web
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Latin-tagged Spanish tracks and encoding without the original audio — `web` (`web/plan.md`)

## Scope

`web` adds the "Permitir sin audio original" checkbox to the title language modal for films and
series (REQ-5). It shows the stored state, translates the new `error.encode.no_allowed_audio` key,
and adds REQ-10's hint under a `no_original_audio` error.

`web` decides nothing about tracks. It does not compute the effective value: `Movie`/
`Show.allowMissingOriginalAudio` is the caller's own value, shown as is. Writes are confined to
`services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/actions/languages.ts` | Modified | `setMovieAllowMissingOriginalAudioAction`, `setShowAllowMissingOriginalAudioAction` |
| `src/components/media/TitleLanguagesForm.tsx` | Modified | the checkbox, its state, saved in the existing submit `Promise.all` |
| `src/components/media/TitleLanguagesModal.tsx` | Modified | passes the new props through, if it lists them explicitly |
| `src/components/movies/Movie.tsx` | Modified | reads `movie.allowMissingOriginalAudio`, binds the action |
| `src/components/shows/Show.tsx` (and `SeasonAccordion.tsx` if it forwards the form props) | Modified | the series twin |
| `src/types/media.ts` | Modified | `allowMissingOriginalAudio: boolean` on the film and series types |
| the film and series detail queries (where `audioMandatory` is selected) | Modified | select the field |
| `src/components/downloads/DownloadRow.tsx` (`DownloadErrorLine`) | Modified | REQ-10's hint when `error.key === 'error.encode.no_original_audio'` |
| `messages/en.json`, `messages/es.json` | Modified | the checkbox label and help text, the hint, `error.encode.no_allowed_audio` |

## Existing code to reuse

- `src/actions/languages.ts`'s `setMovieAudioMandatoryAction` and `setShowAudioMandatoryAction`
  (~101/~178): copy the shape exactly (`fetchGraphQL`, error handling, `revalidatePath`).
- `TitleLanguagesForm.tsx`'s `audioMandatory` handling (`useState(audioMandatory)`, the third member
  of the submit `Promise.all`, its result check): add a fourth member the same way. A failed save
  shows the existing inline error and leaves the modal open.
- `Movie.tsx`'s `setMovieAudioMandatoryAction.bind(…)` (~90) is the binding pattern.
- `src/lib/graphql-error.ts`'s `translateErrorKey` renders the new key with no code change once the
  catalog has it. `{languages}` is a plain string param.
- `DownloadErrorLine` is the one place a `Download.lastError` is rendered, for `/downloads` and for
  the detail pages' panels. The hint goes there once.

## Steps

1. Catalog strings, `es` in the existing Rioplatense register:
   - label `Permitir codificar sin el audio original`;
   - help `Si el archivo no trae el idioma original, se codifica igual con los idiomas elegidos.`;
   - hint `Podés permitir codificar sin el audio original desde «Cambiar» en los idiomas del título.`;
   - `error.encode.no_allowed_audio`: `El archivo no tiene ninguna pista de audio en los idiomas elegidos ({languages})`.
   English equivalents in `en.json`.
2. The two actions.
3. Types and query selections.
4. The form checkbox and the wiring from `Movie.tsx`/`Show.tsx`.
5. The hint in `DownloadErrorLine`.

## Contract obligations

Consumes from `../spec.md`:
- `Movie.allowMissingOriginalAudio`, `Show.allowMissingOriginalAudio` (`Boolean!`).
- `setMovieAllowMissingOriginalAudio(movieId, allow)`, `setShowAllowMissingOriginalAudio(showId,
  allow)`. Each error is handled:
  - `error.movie.not_found` / `error.show.not_available` / `045`'s disabled-type key: shown as the
    form's inline error, the checkbox reverted to the stored value;
  - any other error: the same, through `translateErrorKey`'s fallback.
- `error.encode.no_allowed_audio` (`{languages}`) arrives on `Download.lastError` and is rendered by
  `DownloadErrorLine`. `error.encode.no_original_audio` gets the hint added under its existing text.

## Tests

`web` has no test runner for components (see `services/web/CLAUDE.md`), so nothing here is owed a
unit test. The silent failures are:
- an action never called (the checkbox looks saved but is not) — covered by AC-9's reload check;
- a missing catalog key (rendered as the raw key) — `bin/npm web run lint` and the `es` pass catch
  it.

Both are in the manual pass in `../plan.md`.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

Typecheck and lint are clean. Then, in the browser, the box is in "Cambiar" for a film and for a
series, it survives a reload, and the hint shows on a `no_original_audio` row.
