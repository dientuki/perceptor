---
title: Additional music catalogs — worker slice
service: worker
last_updated: 2026-12-06
status: Implemented
---

# PLAN: Additional music catalogs — `worker` (`worker/plan.md`)

## Scope

A track of an album registered from Discogs or iTunes has no MusicBrainz ids. `api` sends
`recordingMbid`, `releaseMbid`, `releaseGroupMbid` and `albumArtistMbid` as `null`, and
`artistMbids` as `[]`. The `music-file` job must file such a track exactly like any other and
write no MusicBrainz tag for a missing id: omitted, never empty (spec REQ-16). The cover arrives
already staged by `api` (`coverPath`), so nothing changes on the cover side: it is squared and
sized by the existing `138` code whatever its origin.

The worker does not decide anything about catalogs, and it does not see `source`. Writes are
confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/music/write-tags.ts` | Modified | `MusicFileTags`: the four MBID fields become `string \| null` |
| `src/api/music-file-reports.ts` | Modified | The retyped response of the `musicFileDetails` query (same fields, nullable) |
| `python/music_tag.py` | Unchanged unless the test below fails | Already skips absent values via `present()`/`strings()` in all three writers (Vorbis `put`, ID3 `txxx` plus the `UFID` guard, MP4 `freeform`) |
| `src/music/write-tags.spec.ts` | Modified | The null-MBID case |

## Existing code to reuse

- `python/music_tag.py` `present()` and `strings()`: the existing omission rule. Do not add a second
  one in TypeScript (no stripping of nulls before the call; pass `null` through as JSON `null`).
- `src/music/write-tags.spec.ts`: it already runs the real script with the real mutagen over real
  Opus, MP3, FLAC and M4A files. Add the case there, not in a mocked test.

## Steps

1. Make the four fields nullable in `MusicFileTags` and in the query's response type, then fix
   whatever the type checker flags.
2. Add a `write-tags.spec.ts` case:
   - Write tags with all four MBIDs `null` and `artistMbids: []`, then read each container back.
   - Assert that no `MUSICBRAINZ_*` Vorbis field, no `MusicBrainz *` `TXXX`, no
     `http://musicbrainz.org` `UFID` and no `----:com.apple.iTunes:MusicBrainz *` atom exists.
   - Assert that title, artist, album, track/disc numbers, genres, the `PERCEPTOR_*` provenance
     and the cover are all present.
3. If that test fails for one container, fix `music_tag.py` for that container only.

## Contract obligations

Consumes `MusicFileTags` from `../spec.md` § GraphQL Contract Delta:
- `recordingMbid`, `releaseMbid`, `releaseGroupMbid` and `albumArtistMbid` are now `String`;
- `artistMbids` stays `[String!]!` and may be empty.

There is no new error: a null MBID is a normal value, never a reason to fail the job.

## Tests

- `src/music/write-tags.spec.ts`, the null-MBID case. Without it, an empty-string or `"None"` tag
  written for a missing id fails silently: the file files fine, and media players then group or
  look up the album by a bogus MusicBrainz id.

## Done when

```bash
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/comments worker
```

All exit 0.
