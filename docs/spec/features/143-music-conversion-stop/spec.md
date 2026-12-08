---
title: Stop and resume a music conversion from the album
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-07
last_updated: 2026-12-07
status: Implemented
services: [api, web]
---

# SPEC: Stop and resume a music conversion from the album (`spec.md`)

## Context & Goal

A music album's download row has Stop and Play (`126` REQ-8, `131` REQ-12), but they only reach the
download half of the pipeline. `MusicAcquisitionService.stop`
(`services/api/src/music-acquisition/music-acquisition.service.ts`) pauses only the track downloads
still `PENDING`, `QUEUED` or `DOWNLOADING`; a torrent-backed album stops its torrent and nothing else.
Once a track is downloaded and sits in the worker's `music-convert` queue (`127`), it reads
`ENCODING`, and `web`'s `DownloadRow` hides Stop for it (`MUSIC_STOPPABLE` is `QUEUED`/`DOWNLOADING`
only). A user who wants to free the worker, or who started an album by mistake, can only Delete the
album or Discard each track, both of which throw the downloaded audio away. Films and series have
had the equivalent since `097`: while a source encodes, its Stop and Play act on the encode.

Everything needed to interrupt a conversion is already there. `127` built the `music-convert:cancel`
Redis channel, the worker's per-track `AbortSignal`, the rule that a cancelled conversion reports
nothing and deletes its `.convert.part`, and `api`'s `cancelConversion` (publish when the conversion
has started, withdraw the queued job otherwise), used today by Delete, Discard and correction. What
is missing is a state for "the user stopped this conversion and may want it back": today a cancelled
conversion is always followed by the row being deleted or discarded.

Once this ships, the album's Stop also stops every track of that album that is waiting for or running
its conversion. Those tracks read `PAUSED`, never `ERROR`, keep their downloaded input in the
downloads root, and Play puts them back on the `music-convert` queue, converting each one again from
the start without downloading it again. This works the same for an album downloaded from YouTube
(`126`) and one downloaded by torrent (`131`/`132`). It also ships the `web` change that makes the
control reachable where the user is: the album detail page (`/music/albums/<id>`) shows the same
`DownloadsPanel` films and series have, limited to that album's downloads. This changes the
**Transcode** stage for music (it gains a user-initiated pause) and the **Download** stage's row
controls; no stage is added or removed.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Album panel)**: The music album detail page must show the downloads panel films and
      series show on their detail pages, listing only the downloads of that album, with the same
      filters, Refresh, row controls and per-track child rows as `/downloads`. It appears only when
      the album is in the caller's library.
- [ ] **REQ-2 (Stop reaches the conversion)**: `downloadStop` on a music album's source must, besides
      what it already stops, stop every live (not discarded) track download of that source whose
      conversion is queued or running (`127`'s `ENCODING`): a running conversion is cancelled, a
      queued one is withdrawn. Each such track reads `PAUSED` with progress 0 and no `lastError`.
- [ ] **REQ-3 (Stop is offered while converting)**: `web` must offer the album row's Stop while any of
      its tracks reads `ENCODING`, in addition to `QUEUED`/`DOWNLOADING` as today.
- [ ] **REQ-4 (Input kept)**: Stopping a conversion must leave the track's downloaded input in the
      downloads root untouched. Only the conversion's own scratch (`<input>.convert.part` and any
      output the cancelled conversion already wrote) is removed.
- [ ] **REQ-5 (Play resumes the conversion)**: `downloadStart` on that source must put every track
      paused during its conversion back on the `music-convert` queue, to be converted again from
      the start, and must not download it again. The track reads `ENCODING` from then on, exactly as
      a freshly downloaded track does. Tracks paused before their download finished keep today's
      behaviour (download again).
- [ ] **REQ-6 (Both sources)**: REQ-2 and REQ-5 apply to a YouTube album and to a torrent album. For
      a torrent album, Stop still stops the torrent when it is running (`131` REQ-12), and also stops
      the album's conversions; Play still starts a paused torrent and also resumes the album's
      paused conversions. Neither touches the torrent client when the torrent has already completed
      and been stopped by `api`.
- [ ] **REQ-7 (Shared torrent)**: For a torrent shared by several albums (`132`), the conversions
      stopped or resumed are those of the album whose row was pressed; the torrent rule stays as
      `132` defines it (acting for every sharing album).
- [ ] **REQ-8 (Late report)**: A conversion report (`musicConvertStarted`, `musicTrackConverted`,
      `musicConvertFailed`) about a track paused during its conversion must be answered
      `error.music.download_gone`, so a conversion that finished in the same instant as Stop is
      abandoned by the worker and the track stays `PAUSED`. The input is never deleted by that path.
- [ ] **REQ-9 (Album status)**: The album's and each track's derived status follow the track rows as
      today: an album with paused conversions and nothing else in flight reads `PAUSED`.
- [ ] **REQ-10 (Retry and Discard unchanged)**: A track paused during its conversion offers Discard
      (unchanged behaviour: the track and its input are discarded). It does not offer Retry; Play on
      the album is how it resumes.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No automatic resume)**: Nothing but Play resumes a conversion the user stopped: not
      `api`'s boot pass that enqueues downloads not yet converted (`127`), not the orphan recovery
      after a worker crash, not `musicServiceStarted`, not a torrent's progress tick.
- [ ] **NFR-2 (Worker unchanged)**: The worker's behaviour is what `127` already defines: on
      `music-convert:cancel` it stops, removes what it wrote and reports nothing; on
      `error.music.download_gone` it abandons and removes what it wrote. No change in
      `services/worker` is expected; if planning finds one is needed, the spec is amended first.
- [ ] **NFR-3 (Cancel failure)**: If publishing the cancel or withdrawing the queued job fails, the
      failure is logged and the track still reads `PAUSED`; REQ-8 makes any later report from that
      conversion harmless.
- [ ] **NFR-4 (Music disabled)**: With `music_enabled` off, Play behaves as `126` defines today for a
      music source (no acquisition resumes); Stop still works.
- [ ] **NFR-5 (Filing excluded)**: A track already converted and waiting to be filed (`128`, reads
      `DOWNLOADED`) is not stopped; filing is short and finishes on its own.

## GraphQL Contract Delta

None in the SDL. `downloadStop(mediaSourceId: Int!): Download!` and
`downloadStart(mediaSourceId: Int!): Download!` keep their signatures and error tables; only what
they do for a music source widens (REQ-2, REQ-5). `MusicTrackDownload.status` already carries
`PAUSED` and `ENCODING`.

Two behavioural rules the schema cannot express, to be recorded in `docs/spec/graphql-contract.md`
under a `143` section:

| Condition | GraphQL error | What the consumer does |
| :-- | :-- | :-- |
| `musicConvertStarted`/`musicTrackConverted`/`musicConvertFailed` for a track paused during its conversion | `error.music.download_gone` (existing key) | `worker`: abandon, remove what it wrote, report nothing (unchanged `127` rule) |
| `downloadStop`/`downloadStart` with nothing to stop or resume | none, returns the `Download` unchanged (as today) | `web`: refreshes the row |

The queue table row for `music-convert:cancel` gains "Stop" beside "Delete, Discard and correction".

## Data Model Changes

None expected. A track paused during its conversion is told apart from one paused before its
download finished by facts the row already holds (it has a downloaded input and no
`convertedAt`). If planning finds the existing columns cannot tell the two apart for every source
(YouTube, torrent, a `141` cue segment), a nullable marker column with no backfill is acceptable and
must be added to this table before the spec is approved.

## Acceptance Criteria

- [ ] **AC-1**: Given an album in the caller's library with a download, when the user opens
      `/music/albums/<id>`, then a Downloads panel lists that album's download and no other title's.
      An album not in the library shows no panel.
- [ ] **AC-2**: Given a YouTube album with one track `ENCODING` (worker running FFmpeg) and others
      queued for conversion, when the user presses Stop on the album row, then the worker logs
      `cancelled, reporting nothing` for the running one, every one of those tracks reads `PAUSED`,
      the album reads `PAUSED`, and each track's downloaded file is still in the downloads root.
- [ ] **AC-3**: Given AC-2's stopped album, when the user presses Play, then those tracks read
      `ENCODING` in turn, the worker converts them without `music` downloading anything (no new
      `music` job in its log), and each ends `COMPLETED` in the library.
- [ ] **AC-4**: Given a torrent album whose torrent completed and whose tracks are converting, when
      the user presses Stop and then Play, then the conversions stop and resume as in AC-2/AC-3, and
      qBittorrent receives no start or stop call (the torrent stays as `api` left it).
- [ ] **AC-5**: Given AC-2's stopped album, when `api` is restarted (`docker compose restart api`)
      and the worker is restarted, then the tracks still read `PAUSED` and no conversion runs.
- [ ] **AC-6 (failure)**: Given a track paused during its conversion whose downloaded input was
      removed from the downloads root by hand, when the user presses Play, then the track reads
      `ERROR` with one of `127`'s existing retryable conversion keys and a visible message, never
      stays `ENCODING`.
- [ ] **AC-7 (failure)**: Given a conversion that finishes at the moment Stop is pressed, when the
      worker's `musicTrackConverted` arrives after the track is `PAUSED`, then it is answered
      `error.music.download_gone`, the worker logs that it removed what it wrote, the input is still
      on disk and the track still reads `PAUSED`.
- [ ] **AC-8**: Given a track paused during its conversion, when the user presses Discard on its
      child row, then it is discarded as `126` defines and its input is deleted.

**Verification status** (2026-12-07). **Una corrida de pipeline.** No conversion was run: `worker`,
`music` and `torrent` were not up. AC-2 to AC-5, AC-7 and AC-8 rest on `api` tests; AC-6 on `127`'s
existing keys. AC-1 was seen for an owned album only (the signed-in admin owns every album).

## Out of Scope

- **Per-track Stop/Play.** Decided with the user: album level only. Per-track Retry and Discard stay
  as they are. It would need new mutations and a child-row control like `097`'s `encodeJobStop`.
- **Stopping the filing step (`128`).** A filing is a copy and a tag rewrite; it finishes in seconds.
- **Resuming a conversion where it stopped.** It restarts from 0, as `097` does for video.
- **Playback.** Perceptor never plays audio; Stop/Play here are pipeline controls.
