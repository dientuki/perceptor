---
title: Split CUE disc images — web slice
service: web
last_updated: 2026-12-07
status: Implemented
---

# PLAN: Split CUE disc images — `web`

## Scope

Copy only. No new screen, status or query.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `messages/es.json`, `messages/en.json` | Modified | new `error.music.cue_invalid`; reword `cue_image_unsupported` |

## Existing code to reuse

The `error.music.*` catalog block both keys resolve through.

## Steps

1. Spanish strings verbatim from `../spec.md`'s error table; English equivalents.

## Contract obligations

Translate `error.music.cue_invalid` and `error.music.cue_image_unsupported`.

## Tests

None: a missing key shows as a visible raw key, not a silent failure.

## Done when

```bash
bin/cli web npx --no tsc --noEmit
```
