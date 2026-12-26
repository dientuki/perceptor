---
title: Latin names for Japanese guests in track credits — api slice
service: api
last_updated: 2026-12-26
status: Implemented        # Draft | Approved | Implemented
---

# PLAN: Latin names for Japanese guests in track credits — `api` (`api/plan.md`)

## Scope

Everything. The MusicBrainz mapper gives a track's credited artist the same Latin name it gives a
registered one. This slice adds no migration, GraphQL change, boot pass, stored field or catalog
request, and does not change when a credit is replaced.

Writes are confined to `services/api/`. Anything else is a stop-and-report.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/clients/musicbrainz/types.ts` | Modified | `MbRawArtistCredit.artist` becomes `MbRawArtist` |
| `src/clients/musicbrainz/mappers.ts` | Modified | `latinArtistName` handles `, The`; `trackCredit` uses it for `mainName` |
| `src/clients/musicbrainz/mappers.spec.ts` | Modified | Cases below |
| `src/music/credit-names.spec.ts` | Modified | Cases below |
| `CLAUDE.md` | Modified | The `180` paragraph: what `mainName` holds now |

## Existing code to reuse

- `latinArtistName` and `isLatin` (`src/clients/musicbrainz/mappers.ts`). Do not write a second rule.
- `creditName` (`src/music/credit-names.ts`): already does REQ-3, REQ-4 and AC-5. Do not edit it.
- The `mainName` round trip of `180` (`rows.ts`, `track-artists.ts`, `edition-switch-target.ts`): not
  edited.

## Steps

1. **Types.** Type the credit's artist as `MbRawArtist`. Its extra fields are optional, so existing
   fixtures still compile.
2. **Article rule.** In `latinArtistName`, a Latin sort name ending in `, The` returns `The ` plus
   the rest, whatever the artist's type. The person rule and the fallback stay as they are.
3. **Main name.** In `trackCredit`, `mainName` is `latinArtistName(c.artist)` when the artist has a
   name, and is still omitted when it has none. `name`, `artistCredit`, `artistMbids` and the ids do
   not change.
4. **Locators.** Mark both changes with `// Spec 179, REQ-…` (Article XI).
5. **Docs.** `services/api/CLAUDE.md`.

## Contract obligations

None. `src/schema.gql` must not change.

## Tests

A wrong name is written to the file with no error, so these are owed under Article IX.

- `src/clients/musicbrainz/mappers.spec.ts`, from a raw release to the parsed credit:
  - `山根ミチル` / `Yamane, Michiru` / `Person` → `Michiru Yamane`, with the printed name kept;
  - `シートベルツ` / `Seatbelts, The` / `Group` → `The Seatbelts`, also through `mapArtist`;
  - a group with any other sort name → that sort name;
  - a sort name in Japanese, and a missing one → the MusicBrainz name;
  - a missing type → the sort name as it is;
  - a Latin main name (`Bliss`) → unchanged. `180`'s existing cases must pass unedited.
- `src/music/credit-names.spec.ts`:
  - a Japanese credit with a Latin `mainName` and no row → the Latin name;
  - the same credit with a row → the row's effective name;
  - a Japanese `mainName` → the printed name;
  - a Cyrillic credit with a Latin `mainName` → the printed name.

No matcher spec may need an edit: if one does, REQ-5 is broken.

## Done when

```bash
bin/cli api npx --no -- tsc --noEmit   # 0 errors
bin/npm api test                       # every suite passes
bin/comments api                       # PASS
```
