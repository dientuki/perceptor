---
title: Music Compilations, Track Artists and "Aparece en" — worker slice
service: worker
last_updated: 2026-12-10
status: Implemented
---

# PLAN: Music Compilations, Track Artists and "Aparece en" — `worker` (`worker/plan.md`)

## Scope

`worker` writes one more tag, `ARTISTS`, from `MusicFileTags.artists`, on the two jobs that write
tags: `music-file` (filing, `128`) and `music-retag` (`144`). It never splits a credit and never
decides whether an album is a compilation: `albumArtist`, `compilation` and `artists` arrive
already decided from `api`, and `ALBUMARTIST`/`COMPILATION` keep being written exactly as today.

Writes are confined to `services/worker/` and this directory.

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `src/api/music-file-reports.ts`, `src/api/music-retag-reports.ts` | Modified | Select `tags { artists }` |
| `src/music/write-tags.ts` | Modified | `MusicFileTags.artists: string[]` |
| `python/music_tag.py` | Modified | Write `ARTISTS` in the three containers |
| `src/music/write-tags.spec.ts` | Modified | Cases below |

## Existing code to reuse

- `python/music_tag.py` — `vorbis_entries()` already repeats `GENRE` and `MUSICBRAINZ_ARTISTID`
  per value; `ARTISTS` follows the same loop. The ID3 `txxx()` helper and the MP4 `freeform()`
  helper (which takes a list) are the writers to use.
- The retag path's tag clearing and `PERCEPTOR_*` preservation (`144`) — unchanged; `ARTISTS` is an
  ordinary tag, rewritten like `ARTIST`.

## Steps

1. Add `artists` to both GraphQL selections and to `MusicFileTags`.
2. `music_tag.py`: Vorbis (FLAC, Opus, Ogg) one `ARTISTS` entry per non-empty value, in order; ID3
   one `TXXX:ARTISTS` frame with the values joined by `/`; MP4 `----:com.apple.iTunes:ARTISTS`
   with one value per artist. An empty list writes nothing.
3. Tests.

## Contract obligations

Consumes `MusicFileTags.artists: [String!]!` from `musicFileDetails` and `musicRetagDetails`
(`../spec.md`). No new error: a missing field means an older `api`, which the shared
`PERCEPTOR_TAG` rules out; the existing report-failure handling applies unchanged.

## Tests

- `src/music/write-tags.spec.ts` — `['Seal', 'Mikey Dread']` reads back as two `ARTISTS` values in
  FLAC and Opus, `Seal/Mikey Dread` in MP3's `TXXX:ARTISTS`, two values in M4A; `ARTIST` stays the
  full credit; an empty list writes no `ARTISTS` key in any container; the audio-packet check still
  passes. Defends against a silent single-value or missing tag that no media server would flag.

## Done when

```bash
bin/cli worker npx --no tsc --noEmit
bin/npm worker test
bin/comments worker
```
