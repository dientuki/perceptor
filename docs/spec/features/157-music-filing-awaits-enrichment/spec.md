---
title: Music Filing Awaits Enrichment
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-11
last_updated: 2026-12-11
status: Implemented
services: [api, web]
---

# SPEC: Music Filing Awaits Enrichment (`spec.md`)

## Context & Goal

An album registered from Apple Music (`ITUNES`) or Spotify (`SPOTIFY`) starts with no MusicBrainz
identity. `api`'s `MusicEnrichmentService` (spec `140`, `142`) fills it in the background: release
group and release MBIDs (`MusicAlbum.mbid`, `editionMbid`), each track's recording MBID and ISRCs,
and MusicBrainz genres. It records the end of a complete run in `MusicAlbum.enrichmentCheckedAt`.
Acquisition does not wait for it. A track is downloaded, converted (`127`) and filed (`128`'s
`music-file` job, which writes every tag and the cover and places the file) as fast as it can. The
tags are built from what the album holds at that moment (`music-file-tags.ts`). A track filed
before enrichment finishes is written without `MUSICBRAINZ_ALBUMID`, `MUSICBRAINZ_RELEASEGROUPID`,
`MUSICBRAINZ_TRACKID` and `ISRC`, with Apple's genre alone (or no genre for a Spotify album).
Nothing rewrites it later: `144`'s retag only runs when an owner asks.

Media servers group albums by `MUSICBRAINZ_ALBUMID` first (Navidrome's default album identity is
`musicbrainz_albumid|albumartistid,album,albumversion,releasedate`). An album where some tracks
were filed before enrichment and some after is shown as two albums. Measured on 2026-12-11:

- Vomitron, *No NES for the Wicked (Reset)* (album 1416, `ITUNES`): enrichment settled 75 s after
  registration. Track 02 was filed before it, with no MusicBrainz ids, no ISRC and genres `Metal`
  against the other 13 tracks' `Heavy metal; Progressive metal; Metal`.
- Tee Lopes, *Teenage Mutant Ninja Turtles: Shredder's Revenge (Original Game Soundtrack)* (album
  2007, `SPOTIFY`): enrichment settled 888 s after registration. 25 of its 28 tracks were filed
  before it, with no MusicBrainz ids, no ISRC and no genre.

The database held the missing data afterwards; only the files lacked it. Enrichment is slow
because it is one in-process FIFO chain, one album at a time, behind a MusicBrainz request gate of
at least 1.1 s. A followed artist's whole discography (`125`, `145`) queues ahead of an album
the user is downloading. Since 2026-12-08, an `ITUNES` album settled on average ~8 min after
registration (maximum ~17 h), a `SPOTIFY` one ~58 min (maximum ~25 h).

Once this ships, download and conversion still run as soon as possible. Only the filing step waits,
up to a fixed 10 minutes, for the album's enrichment to settle. An album that is being acquired
moves to the front of the enrichment queue, so the wait is usually seconds, not minutes. Every
track of the album is then filed once, with the album's full identity, and the album stays one
album in the media server. This changes the "Transcode" stage of the root `CLAUDE.md` pipeline
table (music filing) and the "Register title in DB" stage (enrichment ordering). Its status does
not change: both stay working.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Which albums wait)**: A track's filing must wait only while its album is *awaiting
      enrichment*: its `source` is `ITUNES` or `SPOTIFY`, its `editionSource` is not `MUSICBRAINZ`,
      and its `enrichmentCheckedAt` is null. An album with source `MUSICBRAINZ` or `DISCOGS`,
      an album on a MusicBrainz edition (`148`), and an album whose enrichment has settled file
      exactly as today.
- [ ] **REQ-2 (Download and conversion never wait)**: Download (YouTube, torrent, upload) and
      conversion (`127`, including `141`'s cue cuts) must proceed exactly as today for an album
      awaiting enrichment. Only filing waits.
- [ ] **REQ-3 (Filing waits)**: A converted track of an album awaiting enrichment must not be
      filed. It stays converted, with its input in the downloads root, until the hold ends. This
      applies to every path that queues a filing today: a finished conversion, `api`'s boot pass
      (`128` NFR-9), the end of an album clean (`147` REQ-8) and a retry of a failed filing.
      An orphaned filing that had already started (`128` NFR-4) is not held again.
- [ ] **REQ-4 (Hold deadline)**: The hold of an album starts the first time one of its tracks
      would have been filed while the album awaits enrichment. It ends at the earlier of the
      album's enrichment settling and **10 minutes** after it started. The 10 minutes are a fixed
      value, not a Setting. The deadline survives an `api` restart.
- [ ] **REQ-5 (Release)**: When the hold ends, every held track of the album must be queued for
      filing with no user action. When enrichment settled, the files carry the MusicBrainz ids,
      ISRCs and genres it found. When the deadline passed, they are filed with what the album
      holds then, exactly as today. A release still respects an open album clean (`147` REQ-8)
      and every other rule that defers a filing today.
- [ ] **REQ-6 (A passed deadline stays passed)**: Once an album's deadline has passed, its later
      tracks of the same or a later acquisition file without waiting, until the album's
      enrichment is reset again. An edition switch back to an Apple or Spotify edition (`148`,
      `151`) resets `enrichmentCheckedAt` and starts a new hold for the tracks acquired after it.
- [ ] **REQ-7 (Acquired albums enrich first)**: When an acquisition of an album awaiting
      enrichment starts, that album's enrichment must run before every queued enrichment of an
      album nobody is acquiring. This covers the album's Descargar button, a track download,
      a Spotify track or playlist entry, a torrent, magnet or upload, `131`'s fallback and the
      `155` `acquire_music` task. The album's enrichment must not run twice, and one already
      running is not interrupted. If the album awaits enrichment and none is queued (an earlier
      run did not complete, or `api` restarted before reaching it), one is queued at the front.
- [ ] **REQ-8 (Visible wait)**: While a track is held, the download row of that track
      (`/downloads` and the album page's download panel) must say that it is waiting for the
      album's data to tag it, and until when. The track and album statuses are not changed: a
      held track reads `DOWNLOADED`, as a converted, unfiled track does today.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (Prompt release)**: A held filing must be queued within 1 minute of its album's
      enrichment settling or its deadline passing, including after an `api` restart during the
      hold.
- [ ] **NFR-2 (No new external requests)**: The hold must cause no MusicBrainz, Apple or Spotify
      request of its own. Reordering the enrichment queue changes the order of requests, never
      their number or the 1.1 s gate.
- [ ] **NFR-3 (Library writes unchanged)**: The filing job, its tags, its paths, adoption and
      Article XII's rules are unchanged. A held track's input stays in the downloads root only.
- [ ] **NFR-4 (Logged)**: A hold that ends on its deadline must log the album id and that it
      filed without settled enrichment, so a later "Actualizar etiquetas" (`144`) can be traced to it.
- [ ] **NFR-5 (Tests)**: The release (by enrichment and by deadline), the boot pass and
      clean-end paths respecting the hold, and the enrichment queue order must have tests
      (Article IX: each failure is silent, a mis-tagged file is noticed only in the media server).

## GraphQL Contract Delta

One read-only field on an existing type:

```graphql
type MusicTrackDownload {
  """
  While this track is converted but its filing waits for the album's MusicBrainz enrichment (157),
  the moment the wait ends at the latest. Null otherwise.
  """
  filingHeldUntil: DateTime
}
```

No mutation, no query, no argument and no error is added or changed. The deadline is the
REQ-4 value. The field is null once the track is filed, discarded or failed, or once the
album's hold has ended.

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| — | none | — |

`web` reads the field where it already reads `MusicTrackDownload` (`download-fields.ts`,
`DownloadRow`). A non-null value shows a translated line, e.g. `es`: *Esperando datos del álbum
para etiquetar (hasta las HH:MM)*, using the user's time format (`096`). A null value shows the
row exactly as today. `worker` and `music` read nothing new.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicAlbum` | `filingHoldSince DateTime?`: when the album's current hold started (REQ-4, REQ-6). Set at the first held filing, cleared when `enrichmentCheckedAt` is reset. | nullable, no default | No: null means no hold has started, and an album with converted unfiled tracks at upgrade time gets its hold started by the boot pass |
| `MusicTrackDownload` | `filingHeldAt DateTime?`: this row's filing was held and not yet queued (REQ-3, REQ-5). Set instead of queueing, cleared in the same guarded write that releases it. | nullable, no default | No: no row is held before this ships |

The deadline must be stored, not derived from conversion times. Deriving it would restart the 10
minutes for every later track of an album whose deadline already passed (REQ-6). The per-row
marker is what lets the release queue exactly the rows that were held, once: re-queueing a filing
that is already waiting moves it to the back of the `music-convert` queue (its job is removed and
added again), so a release that re-queued every converted, unfiled row each minute would starve
them.

## Acceptance Criteria

- [ ] **AC-1**: Given a fresh `SPOTIFY` or `ITUNES` album with MusicBrainz reachable, when an owner
      presses Descargar, then once filed every track carries the same `MUSICBRAINZ_ALBUMID`, a
      `MUSICBRAINZ_TRACKID`, its ISRC and the same `GENRE` list (`ffprobe -show_entries
      stream_tags`), and Navidrome shows one album.
- [ ] **AC-2**: Given an artist whose discography was just followed (many albums queued for
      enrichment), when an owner presses Descargar on one of its Apple albums, then that album's
      `enrichmentCheckedAt` is set before the queued albums registered ahead of it.
- [x] **AC-3**: Given an album awaiting enrichment with converted tracks, while it waits, then
      `/downloads` shows those tracks reading "Esperando datos del álbum para etiquetar (hasta las
      HH:MM)", no file of theirs exists under the library, and their converted input is still in
      the downloads root.
- [x] **AC-4 (failure)**: Given MusicBrainz is unreachable (e.g. its host blocked from the `api`
      container), when an Apple album is acquired, then its tracks convert, wait, and are filed
      10 minutes (+ at most 1) after the first one converted, without MusicBrainz tags. The `api`
      log names the album as filed without settled enrichment, and no track ends in `ERROR`.
- [ ] **AC-5 (failure)**: Given an album whose deadline passed (AC-4), when another of its tracks is
      acquired later, then it is filed right after conversion, with no new 10-minute wait.
- [ ] **AC-6**: Given a held album, when `api` is restarted during the hold, then the tracks are
      still held after the restart and are filed when enrichment settles or at the original
      deadline, whichever is first, not 10 minutes after the restart.
- [ ] **AC-7**: Given an album with source `MUSICBRAINZ`, or an Apple album whose enrichment settled
      before the acquisition, when it is acquired, then each track is filed right after its
      conversion, as today, and `filingHeldUntil` is null throughout.
- [ ] **AC-8**: Given a held album, when an owner starts an album clean (`146`/`147`) during the
      hold, then nothing is filed while the clean runs, and the held tracks are filed after it ends
      (and after the hold ends, whichever is later).
- [ ] **AC-9**: Given an album acquired by torrent or upload, while it awaits enrichment, then its
      matched tracks are converted and held exactly like a YouTube acquisition (AC-3).

## Out of Scope

- **Retagging files already in the library.** The files filed before this ships (AC-1's two
  albums among them) stay as they are. `144`'s "Actualizar etiquetas" is the remedy, owner by
  owner.
- **Retagging after a late enrichment.** If enrichment settles after the deadline (AC-4), the
  files filed at the deadline are not rewritten automatically. An automatic retag would be a new
  case under Article XII's fourth exception and needs its own spec.
- **Using MusicBrainz data in the YouTube match.** The match (`126`, `139`) starts at download
  time, which this spec does not delay, so the recording disambiguation may still be missing then.
  Waiting before download was rejected because it would delay the whole acquisition.
- **Persisting the enrichment queue.** The queue stays in memory. After a restart, `api`'s
  existing boot pass re-queues unsettled albums, and REQ-7 puts an acquired one first.
- **Holding MusicBrainz-source albums for Apple data.** A `MUSICBRAINZ` album is also filled from
  other catalogs (cover, date), but its identity tags are complete from registration, so it is
  never held (REQ-1).
- **Orphan files from older editions.** A file left by an edition switch before `151` (e.g.
  Dream Theater's `1-01 Untethered Angel.opus`) is unrelated and stays a manual cleanup.
