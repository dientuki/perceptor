---
title: Music Provenance Tags — api slice
service: api
last_updated: 2026-12-04
status: Implemented
---

# PLAN: Music Provenance Tags — `api` (`api/plan.md`)

## Scope

`api` keeps the source facts of every music track download and hands the worker the four
`provenance*` values, already built, in `MusicFileDetails.tags`. Concretely:

- the migration;
- recording `downloadedAt` and `sourcePath` when a source becomes available;
- accepting and storing the five `source*` arguments of `musicTrackConverted`;
- building `provenanceProvider`, `provenanceSource`, `provenanceEncodedAt` and
  `provenanceSourceQuality`, including REQ-3's codec-default table.

It does **not** probe files, read MP3 headers or write tags; the worker does. It does not know the
Perceptor version: the worker writes `PERCEPTOR_VERSION` from its own image. Nothing in `api` touches
a library file (Article XII).

## Files

| File | New / Modified | What changes |
| :-- | :-- | :-- |
| `prisma/schema.prisma` | Modified | seven nullable columns on `MusicTrackDownload` (`../plan.md` § Migrations) |
| `prisma/migrations/<ts>_music_provenance/migration.sql` | New | the `ALTER TABLE` |
| `src/music-acquisition/source-quality.ts` | New | pure `formatSourceQuality(facts)` (REQ-3) and `normalizeBitrateMode` |
| `src/music-acquisition/source-quality.spec.ts` | New | the REQ-3 table |
| `src/music-acquisition/provenance.ts` | New | pure `musicProvenance(row, sourceKind)`, which returns the four `provenance*` values |
| `src/music-acquisition/provenance.spec.ts` | New | provider, URL, path, `ENCODED_AT` choice, never `downloadUrl` |
| `src/music-acquisition/entities/music-file-tags.entity.ts` | Modified | four nullable fields, descriptions from the spec SDL |
| `src/music-acquisition/music-service.resolver.ts` | Modified | five nullable `@Args` on `musicTrackConverted` |
| `src/music-acquisition/music-conversion.service.ts` | Modified | `converted()` stores the source facts in its existing guarded `updateMany` |
| `src/music-acquisition/music-reports.service.ts` | Modified | `downloaded()` writes `downloadedAt` and fills a null `videoId` |
| `src/music-acquisition/music-torrent.service.ts` | Modified | the scan match `updateMany` writes `sourcePath` and `downloadedAt` |
| `src/music-acquisition/music-filing.service.ts` | Modified | `tags()` merges `musicProvenance(...)`; `details()` selects what it needs |
| `src/schema.gql` | Regenerated | never hand-edited (Article IV) |

## Existing code to reuse

- `MusicConversionService.converted()`: its single guarded `updateMany` (`PENDING_CONVERSION`) is
  where the `source*` columns go, in the same write as `convertedAt`. Do not add a second write. Its
  idempotent early return (`convertedAt !== null`) must keep ignoring a repeated report's facts.
- `MusicReportsService.downloaded()`: its `updateMany` from `DOWNLOADING` to `READY` gains
  `downloadedAt: new Date()`. `videoId` is set to `row.videoId ?? track.youtubeVideoId` when the row's
  is null. Reuse the exact expression of `details()` (line ~104) so `SOURCE` names the video the
  `music` service was told to download.
- `MusicTorrentService`'s scan match (`relativePath: stored.get(...)`, ~line 508): `sourcePath` gets
  the same value as `relativePath` in the same `updateMany`, plus `downloadedAt`. That value is
  already downloads-root-relative and validated by `MusicFilesService.resolveInSource`.
- `MusicFilingService.tags()`: extend its return value; keep it the one builder of `MusicFileTags`.
  `details()` already loads the row and source; widen its `select` rather than querying again.
- `MediaSource.kind` (`YOUTUBE_MUSIC`, `TORRENT_SEARCH`, `TORRENT_FILE`) is the provider. Do not add
  a provider column.
- `VIDEO_ID` (`music-reports.service.ts`) is the id validator; build the URL only from a value that
  passes it.

## Steps

1. Schema and migration: the seven columns, all nullable, no default. Run
   `bin/npm api run prisma:migrate` and check that the generated SQL is only `ADD COLUMN`.
2. `source-quality.ts`, which turns `{ codec, bitrateKbps, bitrateMode, bitDepth, sampleRateHz }`
   into a string or `null`:
   - display names: `mp3` → `MP3`, `aac` → `AAC`, `opus` → `Opus`, `vorbis` → `Vorbis`,
     `flac` → `FLAC`, `alac` → `ALAC`, any `pcm_*` → `WAV`; anything else upper case;
   - lossless set: `flac`, `alac`, `pcm_*`, `wavpack`, `ape`, `tta`, `tak`. Lossless is formatted as
     `<NAME> <bits>-bit <kHz> kHz`, with each part dropped when null and kHz written without trailing
     zeros (`44100` → `44.1`, `48000` → `48`);
   - lossy: the mode is the stored one, else the default (`opus`/`vorbis` → `VBR`, `aac`/`mp3` →
     `CBR`, others none). CBR is `<NAME> <kbps> kbps CBR`, VBR is `<NAME> VBR <kbps> kbps`, and with
     no mode it is `<NAME> <kbps> kbps`. With no bitrate, drop the number and keep the name (and the
     mode when it is VBR);
   - no codec → `null`.

   `normalizeBitrateMode(s)` returns `'CBR' | 'VBR' | null` (upper case, anything else → null).
3. `provenance.ts`: `musicProvenance({ kind, videoId, sourcePath, conversion, convertedAt,
   downloadedAt, source facts })`:
   - provider: `youtube` for `YOUTUBE_MUSIC`, `torrent` for `TORRENT_*`, else `null`;
   - source: for YouTube, `https://www.youtube.com/watch?v=<videoId>` when `VIDEO_ID` passes, else
     `null`. For a torrent, `sourcePath` when it is relative and non-empty, else `null`;
   - encodedAt: `convertedAt` when `conversion === 'CONVERTED'`, else `downloadedAt`;
   - sourceQuality: `formatSourceQuality(...)`.

   It takes no `MusicTorrent` row and no `downloadUrl` argument at all, so a magnet cannot get in.
4. `musicTrackConverted` resolver: add `sourceCodec`, `sourceBitrateKbps`, `sourceBitrateMode`,
   `sourceBitDepth` and `sourceSampleRateHz`, all nullable, and pass them into `converted()` as one
   object.
5. `converted()`: store them in the existing `updateMany`. Truncate `sourceCodec` to 64 characters.
   A non-positive number becomes null, and the mode goes through `normalizeBitrateMode`.
6. `downloaded()` and the torrent scan match: step "Existing code to reuse" above.
7. `MusicFileTags` entity and `tags()`: add the four nullable fields and fill them from
   `musicProvenance`.
8. Regenerate `schema.gql` by booting the dev `api` and diff it against the spec SDL.

## Contract obligations

Exposes exactly the spec's delta:

- `musicTrackConverted` gains five nullable arguments. A report without them is still valid (an
  older worker) and stores nulls.
- An unrecognized `sourceBitrateMode` is stored as null and the report is **accepted**. It is never
  an error.
- `MusicFileTags` gains `provenanceProvider: String`, `provenanceSource: String`,
  `provenanceEncodedAt: DateTime` and `provenanceSourceQuality: String`, each nullable, and null
  means "omit".
- No new error key. Every existing `musicTrackConverted`/`musicFileDetails` refusal
  (`download_gone`, `convert_failed`, auth) is unchanged.

## Tests

Owed under Article IX, where a bug would sit silently in every filed file:

- `source-quality.spec.ts` covers each REQ-3 row: MP3 CBR from the stored mode, MP3 VBR, MP3 with a
  null mode (CBR default), Opus null (VBR default), AAC null (CBR), an unknown lossy codec with no
  mode, FLAC `16-bit 44.1 kHz`, `24-bit 96 kHz`, `pcm_s16le` → `WAV`, a missing bit depth, no codec →
  null, and a garbage mode normalized to null.
- `provenance.spec.ts`:
  - a torrent row whose `sourcePath` is set yields that path, with no `magnet:`, `tr=` or leading
    `/`;
  - an invalid `videoId` yields `source: null`;
  - `CONVERTED` picks `convertedAt`, and `REMUXED`/`KEPT` pick `downloadedAt`;
  - a pre-feature row with every new column null yields the provider, `source` for YouTube, and
    nulls for the rest (AC-8).
- Extend `music-conversion.service.spec.ts`: the facts are stored on first report, and a repeated
  report with different facts does not overwrite them.
- Extend `music-reports.service.spec.ts`: `downloaded()` fills a null `videoId` from the track and
  leaves a set one alone.
- Extend `music-torrent-scan.spec.ts`: a matched row gets `sourcePath === relativePath` and
  `downloadedAt`.
- Extend `music-filing.service.spec.ts`: `details().tags` carries the four fields.

Not owed: the resolver argument plumbing, since the conversion test covers it through the service
signature.

## Done when

```bash
bin/cli api npx --no tsc --noEmit
bin/npm api test -- music-acquisition
bin/cli api npx prisma migrate status
bin/comments api
```

All green, and `schema.gql` shows exactly the spec's SDL delta and nothing else.
