---
title: Subtitle Translation and Adaptation — web slice
service: web
last_updated: 2026-12-23
status: Implemented
---

# PLAN: Subtitle Translation and Adaptation — `web` (`web/plan.md`)

Read first: `../spec.md` (frozen contract), `../plan.md`, `services/web/CLAUDE.md`,
`.claude/agents/web.md`.

## Scope

Three surfaces and one behaviour:

1. **A translation section in Settings → Subtítulos** (administrators only; REQ-18): title, description,
   a disabled "Tipo de modelo" select, then list providers, create/edit/delete them,
   add/edit/delete models, choose the one in use, press "Probar". Its own server actions; it is not part of the Settings
   form's Save button.
2. **A "Traducir subtítulos" button and modal** on the film's detail page and on each episode of the
   season accordion: pick source and target; confirm; show the
   in-flight translation, its progress and its result.
3. **A "Traducir a" select in the upload dialog** (REQ-19), `No traducir` by default.
4. **A poll** (REQ-16): while the translation on screen is not terminal, re-read just that
   translation every few seconds.

It does **not** decide availability, derive the mode, validate languages or models, name files, or
know anything about providers beyond their display fields. The
base URL is only on the admin side. There is no API key anywhere.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/media.ts` | Modified | `MediaCapabilities.subtitleTranslationAvailable`; `SubtitleTranslationSource`; `SubtitleTranslation` (+ status string union); `SubtitleUploadInput.translateToTag`; `Movie.latestSubtitleTranslation`, `Episode.latestSubtitleTranslation`. |
| `src/types/translation.ts` | New | `LlmProvider`, `LlmModel`, `LlmProviderKind`, `LlmModelTestResult`, input types (admin side only). |
| `src/actions/translation.ts` | New | Server actions: `getLlmProviders`, `createLlmProviderAction`, `updateLlmProviderAction`, `deleteLlmProviderAction`, `createLlmModelAction`, `updateLlmModelAction`, `deleteLlmModelAction`, `useLlmModelAction`, `testLlmModelAction`, `getTranslationSourcesAction` (movie/episode), `requestSubtitleTranslationAction`, `getSubtitleTranslationAction` (the poll). |
| `src/actions/movies.ts`, `src/actions/shows.ts` | Modified | Add `latestSubtitleTranslation { … }` to the film and series queries (next to `latestSubtitleSearch`). |
| `src/actions/media.ts` (or wherever `mediaCapabilities` is read) | Modified | Add `subtitleTranslationAvailable` to the capabilities selection. |
| `src/components/settings/TranslationPanel.tsx` | New | The section: title, description, disabled type select, provider list + forms + model rows + "Probar". Client component. |
| `src/components/settings/LlmProviderForm.tsx`, `LlmModelRow.tsx` | New | Name, base URL, enabled, with NFR-5's help text; model rows with "Probar". |
| `src/components/settings/SettingsForm.tsx` | Modified | No new tab. Render `TranslationPanel` inside the existing `subtitles` tab's `div`, below `SubtitleProvidersPanel`, with `providers` as a prop. That `div` is already outside `StatefulForm`, and the form is already hidden on this tab. |
| `src/app/(dashboard)/settings/page.tsx` | Modified | Fetch `getLlmProviders()` inside the existing `Promise.all`, after the admin check (the page is already admin-gated) and pass it down. |
| `src/components/media/TranslateSubtitlesButton.tsx` | New | Button + state (idle / in flight with progress / failed / completed), opens the modal, runs the poll. |
| `src/components/media/TranslateSubtitlesModal.tsx` | New | Source list, target select, confirm, error line. Nothing else: no model, no mode. |
| `src/components/media/UploadSubtitlesModal.tsx`, `UploadSubtitlesButton.tsx` | Modified | "Traducir a" select per row (Step 4b); both take `translationAvailable`. |
| `src/hooks/useTranslationPoll.ts` | New | The poll (below). |
| `src/components/movies/Movie.tsx` | Modified | Render the button beside `SearchSubtitlesButton`, gated like it. |
| `src/components/shows/SeasonAccordion.tsx` | Modified | Render the button in the "Pistas" cell of each episode, next to `SearchSubtitlesButton`. |
| `messages/en.json`, `messages/es.json` | Modified | `settings.translation.*`, `media.translateSubtitles.*`, and `errors.llm.*` / `errors.subtitleTranslation.*` for **every** key in the spec's tables (thrown and outcome). `es` stays Rioplatense. |

## Existing code to reuse

- `components/media/EmbedSubtitlesButton.tsx` + `EmbedSubtitlesModal.tsx` — the structure of a
  button that shows in-flight/failed/warning states and opens a modal (`useModal`, `translateErrorKey`
  with the `errors` namespace, `router.refresh()` after a terminal state). Follow it; do not invent a
  second modal idiom.
- `components/media/SearchSubtitlesButton.tsx` and the `subtitleSearchAvailable` prop threading
  through `app/(dashboard)/movies/[id]/page.tsx` → `Movie.tsx` and `shows/[id]/page.tsx` →
  `SeasonAccordion.tsx` — thread `subtitleTranslationAvailable` the same way.
- `components/subtitle-providers/` (`SubtitleProvidersPanel`, `SubtitleProviderRow`,
  `SubtitleProviderModal`, `RemoveSubtitleProviderModal`) and `actions/subtitle-providers.ts` (`121`) — the
  closest precedent: a Settings tab with its own list, modals and actions, outside the form's Save.
- `actions/movies.ts`' `searchMovieSubtitlesAction` — the exact action shape: `fetchGraphQL`, the
  `network.connectionFailed` fallback, `redirectIfUnauthenticated`, `toActionError`.
- `lib/graphql-error.ts` `translateErrorKey` and the `errors.*` catalog layout (`errors.subtitleEmbed.*`).
- `components/ui/modal`, `components/ui/button/Button`, `components/ui/badge`, `components/ui/tabs/TabNav`.
- `hooks/useModal.ts`.

## Steps

1. **Types and queries.** Retype by hand from the spec delta (there is no codegen). Add
   `latestSubtitleTranslation { id status sourceLanguageIso3 sourceTitle targetTag
   cuesDone cuesTotal errorKey createdAt finishedAt }` to the
   film query and to the episode selection of the series query; add the capability flag.
2. **Actions** in `actions/translation.ts`. The admin actions return `{ error } | { ok }` shaped like
   `actions/subtitle-providers.ts`. The sources action maps `null`
   (never read) distinctly from `[]`. `getSubtitleTranslationAction(id)` calls `subtitleTranslation(id)`
   and returns the row or `null`.
3. **Settings section** (REQ-18).
   - `TranslationPanel` opens with the title, the description and the "Tipo de modelo" select: three options
     (`internet`, `localPc`, `localContainer`), value fixed to `localPc`, `disabled`, with its help text. The type
     is a display constant in this component: never sent, stored or added to `types/translation.ts`. Do not
     build empty panels for the other two types.
   - `TranslationPanel` lists providers (`name`, base URL, enabled switch) with their
     models; "Add provider" opens `LlmProviderForm`.
   - `LlmProviderForm`: name, base URL, enabled. It always sends `kind: "OLLAMA"`; the form has no kind selector
     (the section's disabled select is the only one). Help text: `localhost` does not work, use the LAN address, and Ollama must listen on
     the network (`OLLAMA_HOST=0.0.0.0`).
   - Model rows: model string (free text, help text naming REQ-2's two measured models), optional label, a radio "Usar este modelo" (one across every provider, calls `useLlmModelAction`), "Probar" (calls
     `testLlmModelAction`, can take up to 3 minutes: show it is working; then success + elapsed time or the translated `errorKey` inline), delete.
   - Every `error.llm.*` key goes to the form's error line and **keeps the user's input** (spec).
   - Only reachable by administrators (the page already 404s others).
4. **Button and modal.**
   - Visibility: `subtitleTranslationAvailable && status === "COMPLETED"` — the same gate as
     `SearchSubtitlesButton`. (`web` cannot see `filePath`/`mediaServerPresentAt`; this matches `106`.
     A title that reads another status because a replacement is in flight simply hides the button.)
   - On open, fetch `getTranslationSourcesAction` (movie or episode).
     Sources `null` → the line `Todavía no se leyó el archivo; probá en un momento.` and confirm disabled.
     Sources `[]` → "no translatable subtitles". A source with `languageIso3 === null` is listed
     greyed and not selectable.
   - Target select lists the user's available languages from the existing languages source used by
     `TitleLanguagesForm` (all `Language` rows, by `tag`, labelled by `name`).
   - The confirm button always reads "Traducir". Neither the mode nor the model appears anywhere.
   - Confirm → `requestSubtitleTranslationAction`. Handle per the spec: `busy` / `unavailable` →
     show the message and `router.refresh()` (the button then shows the in-flight translation, or
     disappears); `source_not_found` → message + reload the source list; `no_library_path` /
     `media_server_unavailable` → message and confirm disabled; any other thrown key → the modal's error line.
   - `WAITING_EMBED` is in flight too: the button is disabled with
     `Esperando que se incruste el subtítulo subido`. `EMBEDDING` reads `Incrustando la traducción…`.
   - In flight (`QUEUED` / `EXTRACTING` / `TRANSLATING` / `EMBEDDING`): the button is disabled and shows the
     status and, while `TRANSLATING` with `cuesTotal`, `cuesDone / cuesTotal`. The count moves once per array, every
     minute or two on a slow server, so also say that it can take a while and that the page can be left. `FAILED`: the translated
     `errorKey`. `COMPLETED`: `Traducción incrustada`.
4b. **Upload dialog** (REQ-19). In each row, a "Traducir a" select: first option `No traducir` (empty value, the
   default), then the languages the dialog already loads, with its `labelOf`. Rendered only when
   `translationAvailable`; disabled, and reset to empty, when the row is forced. Choosing a language resets the
   other rows, as `setDefault` does. Send `translateToTag` only when set. When set, a line says
   `Se incrustan los dos: el que subís y su traducción.` The new keys go to the dialog's existing error
   line. After the upload, `router.refresh()` already shows the waiting translation.
5. **Poll** (`hooks/useTranslationPoll.ts`): input is the `id` and status of the latest translation
   rendered by the server component. If status is non-terminal, `setInterval` (one exported constant,
   `TRANSLATION_POLL_MS`, ~4000) calls `getSubtitleTranslationAction(id)` and replaces local state; on the
   first terminal status it clears the interval and calls `router.refresh()` once (so the film's
   subtitle box and the sources reflect the new track). The interval is cleared on unmount, when the
   id changes, and never created when the status is already terminal or absent. A poll error leaves the
   state as is and keeps polling. No WebSocket, SSE or subscription. `SearchSubtitlesButton` polls
   with `router.refresh()`; do **not** copy that here, REQ-16 asks to re-read only the translation.
6. **Catalog.** Add every key to both `en.json` and `es.json`: section title and description, type select options and help, panel and form strings, both
   help texts, status labels, the upload dialog's strings, the "not read yet" line, and the spec's message for every
   thrown and outcome key under `errors.llm.*` and `errors.subtitleTranslation.*` (`es` uses the
   spec's Spanish text verbatim).
7. `bin/comments web`, biome, typecheck.

## Contract obligations

Consumes exactly `../spec.md` § GraphQL Contract Delta. Every error condition in the spec table has a
planned handling above: thrown keys are shown on the form/modal error line (with the three special
cases listed in step 4); outcome keys (`model_not_found`, `provider_unavailable`, `invalid_response`, `source_*`, `file_gone`,
`embed_busy`, `embed_failed`, `upload_not_embedded`, `interrupted`) are only ever read from a stored translation's
`errorKey` and translated through `translateErrorKey`; an unknown key falls back to the
generic message. `latestSubtitleTranslation` may be `null` (never requested).

If the delta looks wrong, stop and report — do not adapt it locally.

## Tests

`web` has no test runner configured in this repository (no `test` script in `package.json`), and
nothing in this slice produces a silent wrong *result* — a bug here is visible on screen. The one
silent failure worth naming is the poll never stopping (a leaked interval hammering `api`
forever); it is covered by the manual pass (leave the page, confirm in the browser's network tab
that polling ends on navigation and on a terminal status) and by keeping the hook to a single
effect with an explicit cleanup. If the plan or the user later adds a unit test runner to `web`,
`useTranslationPoll` is the first unit owed one. State this in the final report.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

All three exit 0, and both catalogs have identical key sets (`en.json` ↔ `es.json`). Then the
manual pass in `../plan.md` § Verification items 1–4 renders as described.
