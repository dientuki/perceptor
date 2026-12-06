---
title: YouTube Music Matching False Negatives — web slice
service: web
last_updated: 2026-12-05
status: Implemented
---

# PLAN: YouTube Music Matching False Negatives — `web` (`web/plan.md`)

## Scope

`web` shows the two new stored keys, `error.music.age_restricted` and
`error.music.age_restricted_with_cookies`, in both locales. Nothing else: the Reintentar button on a
music track row already appears from `retryable` (`MusicTrackDownloadRow.tsx`, `canRetry`), the
retry action already exists, and `recordingDisambiguation` is a service-only field `web` never
reads. Matching, classification and storage are `music`'s and `api`'s.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `messages/es.json` | Modified | `errors.music.age_restricted`, `errors.music.age_restricted_with_cookies` |
| `messages/en.json` | Modified | The same two keys in English |

## Existing code to reuse

- `errors.music.youtube_blocked` / `youtube_blocked_with_cookies` in both catalogs — the pattern and
  tone for the pair (the `_with_cookies` text says the stored cookies may have expired and where to
  upload new ones).
- The existing key resolution for `MusicTrack.lastError` / `MusicTrackDownload.errorKey` — the new
  keys resolve through it with no code change.

## Steps

1. Add both keys under `errors.music` in `es.json`, with the exact Spanish strings from
   `../spec.md` § GraphQL Contract Delta (Rioplatense register, "Configuración → Música",
   "Reintentar").
2. Add the English pair to `en.json`: "YouTube asks to confirm age for this video. Upload a
   cookies.txt from an adult account in Settings → Music and press Retry." and "YouTube asks to
   confirm age even though cookies are stored. They may have expired or the account may not be
   allowed to see this content: upload new ones in Settings → Music." — matching how `en.json`
   names that screen today.
3. Do **not** treat the age keys as a queue hold. `DownloadRow.tsx`'s `MUSIC_HOLD_KEY_PREFIX`
   matches `error.music.youtube_blocked` only; the new keys must not start with that prefix (they
   don't), so a row with an age key renders as a per-track error, not as the held-queue banner.

## Contract obligations

From `../spec.md` § GraphQL Contract Delta: two stored keys, never thrown, both `retryable: true`.
`web` renders each from the catalog wherever a music track's error is shown and offers Reintentar
because `retryable` is true; a key missing from the catalog falls back as every key does today,
which is exactly the bug this slice prevents. No query, mutation or field changes.

## Tests

None owed. The change is two catalog entries per locale with no logic. A key present in one locale
and missing in the other is caught by the existing parity script, `scripts/check-messages.mjs`
(run below); a key missing from both is caught by AC-7's manual pass. No component, action or type
changes.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/cli web node scripts/check-messages.mjs
```

Both pass, and `messages/en.json` and `messages/es.json` hold the same key set under
`errors.music`.
