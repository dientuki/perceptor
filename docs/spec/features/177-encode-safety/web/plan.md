---
title: Encode Safety — web slice
service: web
last_updated: 2026-12-22
status: Approved
---

# PLAN: Encode Safety — `web` (`web/plan.md`)

## Scope

Show and change the mark on both detail pages (REQ-11), and render the new error with its hint (REQ-16).
The encode bar (REQ-15) needs **no** change: `DownloadRow.tsx` already follows
`download.compressionEnabled`, which `api` now combines with the mark.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/media/SkipEncodeSwitch.tsx` | New | the control |
| `src/components/movies/Movie.tsx`, `src/components/shows/Show.tsx` | Modified | render it after `GrainModeSelect` |
| `src/actions/movies.ts`, `src/actions/shows.ts` | Modified | field in the detail query and type; one action each |
| `src/components/downloads/DownloadErrorLine.tsx` | Modified | hint for the new key |
| `messages/en.json`, `messages/es.json` | Modified | label, hint, error, error hint |

## Existing code to reuse

- `AutoAcquireSwitch.tsx`: copy its shape, including the remount that reverts a refused change.
- `setMovieGrainModeAction` / `setShowGrainModeAction`: same error handling and return type.
- `DownloadErrorLine.tsx`: it already has one key-specific hint (`noOriginalAudioHint`) and is used by
  both the parent row and a pack's child row, so one change covers both.

## Steps

1. Add `skipEncode` to the two **detail** queries and types. The listing queries do not need it.
2. Add `setMovieSkipEncodeAction` and `setShowSkipEncodeAction`.
3. Add `SkipEncodeSwitch` and render it on both pages.
4. Add the hint in `DownloadErrorLine`.
5. Add the copy to both catalogs:
   - label: `No recodificar`;
   - hint: `El archivo se guarda tal como se descargó. No cambia lo que ya está en la biblioteca.`;
   - `errors.error.encode.output_invalid`: the exact text of the spec's error table;
   - error hint: `Podés reintentar, o marcar el título como "No recodificar" y reintentar para guardar el original.`

## Contract obligations

Consumes `Movie.skipEncode`, `Show.skipEncode` and the two mutations. Every error in the spec's table
reaches the user: the ownership and disabled-type errors inline under the switch, through
`translateGraphQLError`; `output_invalid` and `move_failed` through `DownloadErrorLine`.

## Tests

None. A missing translation is caught by `check-messages.mjs`, and a refused change shows inline. The
live pass covers AC-9, AC-12 and AC-13.

## Done when

```bash
bin/cli web npx tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Do not run `bin/npm web run build` while the dev stack is up.
