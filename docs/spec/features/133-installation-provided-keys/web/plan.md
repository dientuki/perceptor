---
title: Third-party keys entered by the administrator — web slice
service: web
last_updated: 2026-12-03
status: Implemented
---

# PLAN: Third-party keys entered by the administrator — `web` (`web/plan.md`)

## Scope

`web` lets the administrator enter the three keys: an "API key" field in the OpenSubtitles
provider modal (Settings → Subtítulos), the fanart.tv field relabelled as the one fanart.tv key, and
a new TheAudioDB field beside it (Settings → Música). It reads `SubtitleProvider.appKeySet` and
sends `SubtitleProviderInput.appKey`.

Not this slice: storing, validating or using the keys (`api`), the TMDB onboarding (unchanged:
`071`'s `TmdbKeyOnboarding` already tells a fresh install where to enter the key), and anything
outside `services/web/`.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/types/subtitle-providers.ts` | Modified | `appKeySet: boolean` on the provider, `appKey` on the save input |
| `src/actions/subtitle-providers.ts` | Modified | Query selects `appKeySet`; save sends `appKey` |
| `src/components/subtitle-providers/SubtitleProviderModal.tsx` | Modified | Third field for OpenSubtitles only, password-type, empty means keep; "stored" hint when `appKeySet` |
| `src/components/subtitle-providers/SubtitleProviderRow.tsx` | Modified | Only if the row lists stored credentials: add the key |
| `src/components/settings/MusicArtworkPanel.tsx` | Modified | fanart.tv label/hint as the one key; new `theaudiodb_api_key` field with its hint and link |
| `src/components/settings/SettingsForm.tsx` | Modified | Pass `theaudiodb_api_key` to the panel and include it in the Música save |
| `src/actions/settings.ts` | Modified | Only if it lists the keys it reads or sends: add `theaudiodb_api_key` |
| `messages/en.json`, `messages/es.json` | Modified | Field labels and hints; `app_key_missing` → "Falta la clave de API de OpenSubtitles." / "The OpenSubtitles API key is missing." |
| `services/web/CLAUDE.md` | Modified | The two Settings panels |

## Existing code to reuse

- `SubtitleProviderModal`'s existing `secret` field and its `modal.secretKeepHint` ("empty keeps the stored value") — the API key field is the same control with the same rule.
- `MusicArtworkPanel`'s fanart.tv field and `t.rich` link pattern — the TheAudioDB field is a copy.
- The existing error rendering in the provider modal for `field_not_allowed` and `app_key_missing` — both keys already exist in the catalogs; only the Spanish/English text of `app_key_missing` changes.

## Steps

1. Types and the two actions.
2. Provider modal: the API key field (OpenSubtitles only), the stored hint.
3. Música panel: relabel fanart.tv, add TheAudioDB; wire it through `SettingsForm`.
4. Messages in both catalogs.
5. `services/web/CLAUDE.md`.

## Contract obligations

Consumes `SubtitleProvider.appKeySet: Boolean!` and sends `SubtitleProviderInput.appKey: String`
(null or `""` keeps the stored key). Handles, on the provider modal:

- `error.subtitleProvider.app_key_missing` → the message under the form; the modal stays open.
- `error.subtitleProvider.field_not_allowed` → existing handling (never sent by this UI for Subdivx, since the field is not shown).

`theaudiodb_api_key` and `fanart_client_key` go through the existing `settings`/`updateSettings`
handling of catalog `secret` Settings, errors included.

## Tests

Nothing in this slice fails silently: every error is a keyed message rendered by existing code,
and a missing field shows up on the screen. No new test; typecheck and lint are the gate.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments web
```

Typecheck and `bin/comments web` clean, lint adds no error in a touched file, and on the dev stack
the OpenSubtitles modal shows the API key field and the Música tab shows both keys.
