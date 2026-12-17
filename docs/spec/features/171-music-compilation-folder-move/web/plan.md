---
title: Music compilation switch moves the album folder — web slice
service: web
last_updated: 2026-12-17
status: Implemented            # Draft | Approved | Implemented
---

# PLAN: Music compilation switch moves the album folder — `web` (`web/plan.md`)

## Scope

`web` shows the switch in its new states (locked, busy while a move runs), drops the "folder does
not move" note, words a compilation move's progress and outcome as a move, and handles the new
`compilation_locked` error. It decides nothing about the target or the lock: both come from `api`.
It must never show the requested flag before `api` stores it.

Writes are confined to `services/web/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/components/music/CompilationToggle.tsx` | Modified | `locked`/`busy` props, no optimistic value, note removed, lock hint |
| `src/app/(dashboard)/music/albums/[id]/page.tsx` | Modified | passes `compilationLocked` and whether `lastRetag` is `QUEUED`/`RUNNING` |
| `src/components/music/AlbumRetagStatus.tsx` | Modified | `rename.kind === "COMPILATION"` line and outcome wording |
| `src/actions/music.ts` | Modified | album query selects `compilationLocked`; `lastRetag.rename` selects `kind`, `toCompilation` |
| `src/types/music.ts` | Modified | `MusicAlbum.compilationLocked`, `MusicAlbumRename.kind`/`toCompilation` |
| `messages/es.json`, `messages/en.json` | Modified | new keys below; `music.compilation.folderNote` removed |

## Existing code to reuse

- `CompilationToggle` and `setMusicAlbumCompilationAction` — keep the action; its error path
  (`"error" in result` → inline message and `switchKey` reset) already handles any keyed error,
  `compilation_locked` and `rename_target_exists` included, once the catalog has them.
- `AlbumRetagStatus` — already polls with `router.refresh()` every 4 s while a run is queued or
  running and renders `rename`; extend its branch, do not add a second poller.
- `Switch` (`src/components/form/switch/Switch.tsx`) — has `disabled`.
- The existing `error.music.rename_*` catalog entries and the translation helper the retag status
  already uses for `rename.reasonKey`.

## Steps

1. **Types and queries.** Add the fields to `src/types/music.ts` and to the album page's GraphQL
   selection in `src/actions/music.ts` (`compilationLocked` on the album, `kind` and `toCompilation`
   inside `lastRetag { rename { … } }`).
2. **Toggle.** `CompilationToggle` takes `compilation`, `locked`, `busy`. Checked state comes from
   the `compilation` prop only; key the `Switch` on `compilation` (plus the error reset counter) so a
   `router.refresh()` resyncs it. On success, do not `setValue(next)`; just `router.refresh()`.
   Disabled while `pending`, while `busy`, or while `locked && compilation`. When
   `locked && compilation`, show `music.compilation.lockedHint`. Remove the `hasLibraryFile` prop
   and the `folderNote` paragraph.
3. **Page.** Pass `locked={album.compilationLocked}` and
   `busy={album.lastRetag?.status === "QUEUED" || album.lastRetag?.status === "RUNNING"}`.
4. **Retag status.** For `rename.kind === "COMPILATION"`: the line reads
   `music.retag.moveTo` with the destination (`toCompilation ? compilations : artist`), pending
   reads `music.retag.movePending`, `FAILED` uses `music.retag.moveRefused` for
   `error.music.rename_refused` and `music.retag.moveFailed` for `error.music.rename_failed` (any
   other key falls back to its own catalog entry). `TITLE` renders exactly as today.
5. **Catalog.** Add to both locales:
   - `error.music.compilation_locked`: `Este álbum es de Varios artistas en el catálogo: no se puede desmarcar como recopilación.`
   - `music.compilation.lockedHint`: `Es de Varios artistas en el catálogo, así que siempre es una recopilación.`
   - `music.retag.moveTo`: `Carpeta movida a {destination}` with `music.retag.moveToCompilations` (`la carpeta de recopilaciones`) and `music.retag.moveToArtist` (`la carpeta del artista`)
   - `music.retag.movePending`: `Moviendo la carpeta…`
   - `music.retag.moveRefused`: `No se pudo mover la carpeta del álbum; no se cambió nada.`
   - `music.retag.moveFailed`: `No se pudo mover la carpeta del álbum.`
   English entries are translations of these; `es` keeps the Rioplatense register.

## Contract obligations

Consumes `MusicAlbum.compilationLocked`, `MusicAlbumRename.kind`/`toCompilation`, and
`setMusicAlbumCompilation` whose returned flag may be the old one (a move is pending). Errors from
the mutation: `error.music.compilation_locked` and `error.music.rename_target_exists` inline, switch
back to the stored value; `retag_running`/`retag_busy`/`clean_running` inline as today;
`not_available`/`type_disabled` as the album page already handles them. Outcome `reasonKey`s
`rename_refused`/`rename_failed` worded by kind.

## Tests

None owed. `web` has no unit test harness for these components, and every failure here is visible
on the page during the manual pass (a wrong checked state, a missing hint, an untranslated key in
the retag line), not silent. The catalog's completeness is caught by the existing missing-key
warning in dev.

## Done when

```bash
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments web
```

and the album page, in the dev stack, shows the locked, busy and moved states of `../plan.md`
§ Verification.
