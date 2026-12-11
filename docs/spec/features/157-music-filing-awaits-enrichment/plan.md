---
title: Music Filing Awaits Enrichment — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-11
status: Implemented
---

# PLAN: Music Filing Awaits Enrichment (`plan.md`)

## Approach

The hold sits at the one place every filing passes through on its way into the queue: the call to
`MusicConvertQueueService.enqueueFiling`. Today four call sites reach it with a fresh row:
`MusicConversionService.converted()`, `MusicAcquisitionService.retryFiling()`,
`MusicFilingService.backfill()` and `MusicFilingService.enqueuePendingForAlbum()`. All four
already check `hasOpenClean` (`music-acquisition/clean-run.ts`, spec `147`), and the hold is a
second check of the same shape next to it. When an album awaits enrichment, the row is marked
`filingHeldAt` instead of queued, and the album's `filingHoldSince` is stamped if it is still
null (first writer wins). `reconcileOrphans()` is left alone: a started filing is never held
again (REQ-3).

The release is a one-minute sweep plus a boot pass, the same shape as `154`'s
`MusicOwedRetagService` (`@Cron(EVERY_MINUTE)`, a `ticking` guard, `onApplicationBootstrap`). It
reads the held rows whose album's hold has ended (enrichment settled, or `filingHoldSince` + 10
minutes passed). It clears each row's marker in a guarded write and queues it. NFR-1 allows a
minute. A direct call from the enrichment run to the filing service was rejected: `MusicModule`
already imports `MusicAcquisitionModule`, so the reverse call needs a token and `ModuleRef`. That
would be a second path doing what the sweep already does within the minute.

The decision "is this album holding?" is one pure function, shared by the gate, the sweep and
the GraphQL projection. Its inputs are the album's `source`, `editionSource`,
`enrichmentCheckedAt` and `filingHoldSince`, and now. The three never disagree about what "held"
means.

Priority (REQ-7) changes `MusicEnrichmentService`'s serial chain (`private queue: Promise`) into
an explicit serial queue with two lanes and one entry per album. `enrich()` and
`adoptMusicBrainz()` keep their signatures and land in the normal lane. A new
`prioritize(albumId)` moves a queued entry to the front lane, or adds one there when the album
awaits enrichment and has none queued or running. The acquisition side cannot import
`MusicModule` (cycle), so it reaches `prioritize` through a string token resolved with
`ModuleRef.get(…, { strict: false })`. This is the pattern `SPOTIFY_ALBUM_TRACKS`
(`music/spotify-album-tracks.ts`) and `MUSIC_TORRENT_ATTACHER` already use. The token is called
after the acquisition transaction commits, at the three places an acquisition starts:
`MusicAcquisitionService.acquire()` (YouTube: the album, track and artist buttons, playlist and
Spotify entries, `155`'s task), `MusicTorrentService`'s attach (torrent, magnet, the `131`
fallback, the artist page's multi-album add) and `MusicUploadService`'s session open. It never
throws into the acquisition. A failure is logged, and the deadline still bounds the wait.

`web` reads one new nullable field and shows one translated line on the track row.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the hold, the sweep, the priority and the new GraphQL field. |
| 2 | `web` | Reads `MusicTrackDownload.filingHeldUntil`, which must exist in the schema first. |

The contract is a single read-only nullable field, frozen with this plan. `web` can be written in
parallel with `api` once this is approved, but it can only be verified against a running `api`
that has the field. A query for a field the schema lacks fails the whole downloads query.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved`.

- **`filingHeldUntil` is per row, not per album.** It looks redundant, since every held row of an
  album carries the same deadline. It is on the row because the row is what `web` renders and
  what the hold marks. A converted row of the same album that was queued before the hold started,
  or released early, must read null.
- **No new status value.** A held track reads `DOWNLOADED`, exactly as a converted, unfiled track
  does today. Adding a `WAITING`-like status would touch `pipeline-status/music-status.ts`, the
  album derivation, `activeDownloadCount` and every status badge in `web`. The spec chose a line
  of text instead (REQ-8).
- **The 10 minutes are a constant.** It is not a Setting, so there is no catalog entry and no
  Settings UI.

## Migrations

1. `music_filing_awaits_enrichment`: adds `music_albums.filingHoldSince DATETIME(3) NULL` and
   `music_track_downloads.filingHeldAt DATETIME(3) NULL`. No index is needed for the album
   column. The sweep reads `filingHeldAt IS NOT NULL` on downloads; add an index on it only if
   the plan's implementer finds the table large enough to warrant one (it holds one row per
   acquired track).
2. Backfill: none. Every existing row reads null, which means "not held". An album with
   converted, unfiled rows at upgrade time goes through `MusicFilingService.backfill()` at boot,
   which now applies the gate. If its enrichment is still unsettled, its rows are marked held and
   its hold starts then.

Reversibility: dropping both columns restores today's behaviour. A row marked held at that moment
is converted and unfiled, so the existing boot backfill queues it. Nothing is lost.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A path that queues a filing skips the gate | Silent: that path files untagged tracks exactly as today. The split album appears only in the media server. | The gate is one helper called by all four enqueue sites, each with a test that marks a row held for an unsettled album (fault injection: drop the call, the test fails). |
| A held row is never released | Silent: the track reads `DOWNLOADED` forever, its input sits in the downloads root, and nothing errors. | The sweep selects by `filingHeldAt`, independent of how the row got held. A test covers release by deadline with MusicBrainz never answering. The boot pass runs the same sweep. |
| The release re-queues a row that is already waiting | Silent: `MusicConvertQueueService.add` removes and re-adds an existing job id, so a waiting filing moves to the back of the queue every minute and starves. | The release clears `filingHeldAt` in a guarded `updateMany` (`filingHeldAt: { not: null }`) and queues only when it cleared it. A row is queued once per hold. |
| The deadline restarts on every track | Silent: an album whose MusicBrainz lookup keeps failing waits 10 minutes per track. | The deadline comes from `MusicAlbum.filingHoldSince`, stamped once with a first-writer-wins `updateMany … where filingHoldSince: null`. It is never derived from row times. A test checks that a later track of an expired album is queued immediately (AC-5). |
| An edition switch leaves an old `filingHoldSince` | Silent: the new edition's tracks never wait, because the hold reads as already expired. | The write that resets `enrichmentCheckedAt` in the edition switch also clears `filingHoldSince`, with a test. |
| Priority runs an album's enrichment twice | Two MusicBrainz passes. Harmless to data (enrichment only fills empty fields), but costs gate time. | One queue entry per album id across both lanes. `prioritize` of a running album is a no-op. Tested. |
| `prioritize` throws into an acquisition | A download that should start fails. | The acquisition side wraps the call and logs. The token's absence (module not loaded) is a logged no-op. |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api test -- music-filing-hold music-enrichment music-download.projection
bin/npm api test
bin/cli web npx --no -- tsc --noEmit
bin/npm web run lint
bin/comments api
bin/comments web
```

Manual pass, on the dev stack with music enabled:

1. AC-1 and AC-3: register a Spotify album link (`152`) and press Descargar. Watch `/downloads`.
   Converted tracks read "Esperando datos del álbum para etiquetar (hasta las HH:MM)" until the
   album's `enrichmentCheckedAt` is set (`bin/mysql -e 'select id, enrichmentCheckedAt,
   filingHoldSince from music_albums where id = …'`). Within a minute they file. `ffprobe -v quiet
   -show_entries stream_tags` on every filed track shows one `MUSICBRAINZ_ALBUMID`, a `TRACKID`,
   an `ISRC` and the same `GENRE`.
2. AC-2: follow an artist with a large discography, then immediately acquire one of its Apple
   albums. That album's `enrichmentCheckedAt` is set before those of albums registered ahead of
   it (compare by id).
3. AC-4 and AC-5: block MusicBrainz from the `api` container (e.g. point `musicbrainz.org` at
   `0.0.0.0` in its `/etc/hosts`). Acquire an Apple album, and the tracks file 10–11 minutes
   after the first conversion, with no MusicBrainz tags. `bin/cli api` logs name the album.
   Acquire one more track of it: it files right after conversion.
4. AC-6: during a hold, `docker compose restart api`. The held rows stay held and are released at
   the original deadline.
5. AC-7: acquire a MusicBrainz-source album. `filingHeldUntil` stays null and tracks file as they
   convert.
6. AC-8: during a hold, start a clean on the album. Nothing files until both have ended.
7. AC-9: acquire by magnet and by upload on a fresh Apple album, and see the same hold.
