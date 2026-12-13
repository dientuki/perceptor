---
title: Remove ISRC From Music — web slice
service: web
last_updated: 2026-12-13
status: Implemented
---

# PLAN: Remove ISRC From Music — `web` (`web/plan.md`)

## Scope

`web` stops selecting `MusicTrack.isrcs`. It never rendered it, so nothing visible changes. It
does **not** change any component, message catalog entry or other query. It ships before `api`
removes the field (`../plan.md` Order of Work). Writes stay inside `services/web/` and this
directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `services/web/src/actions/music.ts` | Modified | Remove `isrcs` from `TRACK_FIELDS` (line ~81). |
| `services/web/src/types/music.ts` | Modified | Remove `isrcs: string[]` from `MusicTrack` (line ~105). |

## Existing code to reuse

None added. `TRACK_FIELDS` is the one selection every music track query shares, so removing the
line there covers every action that reads a track.

## Steps

1. Delete `isrcs` from `TRACK_FIELDS` in `src/actions/music.ts`.
2. Delete `isrcs` from the `MusicTrack` interface in `src/types/music.ts`.
3. `bin/cli web npx --no -- tsc --noEmit` — an error means a component or a test fixture read the
   field. The spec found none; if one appears, report it instead of working around it.

## Contract obligations

Consumes the `MusicTrack` type of `../spec.md` after the removal. No error condition is added or
changed, and none of this slice's actions handle one for this field.

## Tests

Nothing here can fail silently: the type check fails loudly on any remaining read, and the field
was never rendered. No test is owed. If an existing test fixture builds a `MusicTrack` with
`isrcs`, the type check will flag it; edit that fixture.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments web
grep -rni isrc services/web/src
```

The `grep` finds nothing.
