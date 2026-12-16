---
title: YouTube full-album video split
spec_version: 0.6.0
author: Juan "Dientuki" Farias
created_at: 2026-12-12
last_updated: 2026-12-15
status: Approved
services: [api, web, music, worker]
---

# SPEC: YouTube full-album video split (`spec.md`)

## Context & Goal

Many albums reach YouTube only as one long video: the whole disc glued together, with the
tracklist and each track's start (sometimes start and end) written in the description, from which
YouTube often builds chapters. A typical title reads `Artist - Album (Year, CD 3) (Full Album)`.
Perceptor cannot use such a video today. The `126` matcher scores videos per track and a full-album
video fails every duration window, a hand choice (`setMusicTrackYoutubeVideo`) would file the whole
hour as one track, and `161`'s disc input on the album page takes playlists only (`161` REQ-2 and
REQ-16 refuse a single video). For some editions (a karaoke disc, a bonus CD, a regional release)
that video is the only source on YouTube.

This spec lets an owner paste such a video in `161`'s disc input on the album page. Perceptor reads
the video's cut points, from YouTube's chapters or else from the description, and pairs them with
that disc's tracks by order. The pairing needs the same number of segments as the disc has tracks,
and each segment's length must agree with its track. Once paired, the video is downloaded **once**,
and each track is cut out of it and then converted, tagged and filed by the existing stages (`127`,
`128`, `136`). `141` does the same for a FLAC disc image and its `.cue`. When the video carries no
cut points at all, Perceptor offers to cut it by the catalog durations of the disc's tracks, laid
end to end. This happens only after the user accepts a warning that the cuts may land off.

As in `161` REQ-17, a disc video **replaces** the disc. If the disc holds files or work in flight,
the user must accept the warning first (`force`). Nothing is cancelled or cleaned until the read
paired successfully, and only a fully successful clean writes anything. Only `music` talks to
YouTube (root `CLAUDE.md`, Topology). `music` reads the video's metadata and downloads its audio as
served, never cut or converted (`services/music/CLAUDE.md`, "Never convert, remux or tag";
`ytdlp-args.spec.ts` already forbids `--split-chapters`). `api` parses and pairs, and `worker` cuts
in its `music-convert` pass, as it cuts a `141` image.

Pipeline stages touched: **Find release** (a disc's tracks get a segment of one video as their
source), **Download** (one download feeds several tracks), and **Scan/Transcode** (`worker` cuts a
lossy input by time, beside `141`'s FLAC cut). It is written on top of `161`, whose disc input,
`YoutubePlaylistRead` row, read job, replacement order and refusals it reuses.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Accepted link)**: `161`'s disc input on the album page must also accept a link to one
      YouTube video: `youtube.com/watch?v=<id>` or `music.youtube.com/watch?v=<id>` (also `m.`) with
      no `list`, and `youtu.be/<id>`. A `watch` link that carries a `list` stays a playlist (`161`
      REQ-1). Every other link `161` REQ-16 refuses is still refused there. The paste bar on `/music`
      still refuses a single video (`161` REQ-2).
- [ ] **REQ-2 (Same gates as a disc playlist)**: A disc video must pass every check `161` REQ-17
      makes before queueing a read: ownership, an existing disc, `album_replace_required` without
      `force`, `album_torrent_active`, and the clean/retag/edition-switch/rename refusals. The same
      checks run again when the read is reported and before the replacement starts.
- [ ] **REQ-3 (Read by `music`)**: The video is read by `music`, anonymously and through the
      YouTube pacer, as a `161` read job that is not queued behind downloads (`161` REQ-3, REQ-4).
      Nothing is downloaded at this stage. `music` reports the video's title, channel, duration,
      YouTube's chapters (title and start of each, as YouTube lists them; none when YouTube has
      none) and the full description text.
- [ ] **REQ-4 (Where the segments come from)**: `api` must take the video's segments from, in order:
      1. **YouTube's chapters**, when there are any: each chapter starts at its start and ends at
         the next one's, the last at the end of the video.
      2. Otherwise the **description**: the longest run of consecutive lines that each carry a
         timestamp (`M:SS`, `MM:SS` or `H:MM:SS`, optionally inside `[]` or `()`), with a leading
         track number, the separator after the timestamp and an `Artist - ` prefix that names the
         video's channel ignored. A line with two timestamps (`0:00 - 4:12 Title`, also `–`, `~` or
         `to`) gives the start and the end, and audio between one end and the next start belongs
         to no track. A line with one timestamp ends where the next one starts, and the last ends
         at the end of the video.
      3. Otherwise, still from the **description**, the longest run of consecutive lines that each
         **end** with a timestamp (`M:SS`, `MM:SS` or `H:MM:SS`, optionally inside `[]` or `()`, for
         example `03. The Haunting 16:02`), with the same ignored prefix and separator. Each such time
         is the track's start; a segment ends where the next one starts, the last at the end of the
         video. A line that starts with a timestamp belongs to rule 2, never to this one.
      A run counts only with at least two lines whose starts strictly increase and lie inside the
      video. A run that fails this is ignored, as if absent. These rules are provisional and are
      measured against real full-album videos before the spec closes. The measurement is recorded
      as an amendment, as `126` and `139` measured the scorer.
- [ ] **REQ-5 (Pairing)**: Segments pair with the disc's tracks by order: segment 1 with the track at
      position 1, and so on. The pairing must hold:
      - the number of segments equals the disc's track count, or (0.6.0) the whole album's: then
        the disc takes its own run of segments, after the tracks of every earlier disc in disc and
        position order, keeping their times in the video; otherwise the read fails with
        `error.music.youtube_disc_segment_count_mismatch`;
      - each segment's length is within `max(8 s, 8 %)` of its track's catalog duration (provisional,
        measured with REQ-4). A track with no catalog duration passes this check. Since 0.4.0 a
        segment outside the window no longer fails the read: the read waits for review (REQ-16).
      A failed pairing, and a pairing waiting for review, replaces, cancels and cleans nothing.
- [ ] **REQ-6 (No cut points: catalog durations, after a warning)**: When neither source gives a
      run, the read does not fail. It stops in a state that asks the user to confirm and shows a
      warning: the video carries no times, the cuts would come from the catalog durations of the
      tracks laid end to end, and they may land off. On confirmation, segment N starts at the sum of
      the durations of tracks 1…N−1 and lasts track N's duration. This requires:
      - every track of the disc has a catalog duration; otherwise
        `error.music.youtube_disc_track_duration_unknown`;
      - the sum of the durations is within `max(10 s, 2 %)` of the video's length (provisional);
        when the disc's sum misses but the whole album's fits (0.6.0), the cut is laid over the
        album's tracks end to end and the disc takes its own run, and the warning names the
        album's total; otherwise `error.music.youtube_disc_video_duration_mismatch`, naming the
        disc's sum.
      These checks run before the warning is shown, so the user is never asked to confirm a cut
      that cannot work. Declining (dismissing) changes nothing. Any owner of the album may confirm.
- [ ] **REQ-7 (Replacement after a good pairing)**: Once paired (REQ-5) or confirmed (REQ-6), the
      disc is replaced exactly as `161` REQ-17 replaces it: work in flight unwound, every library
      file of the disc, adopted ones included, through `146`'s clean (constitution Article XII,
      exception 5), and nothing written unless the clean refused and failed no item
      (`error.music.youtube_disc_replace_clean_failed` otherwise). Other discs are untouched.
- [ ] **REQ-8 (One download)**: After the replacement, the video's audio is downloaded **once** by
      `music`, best audio stream as served (`126`), into the album's downloads folder, in the
      caller's name. Every track of the disc reads `DOWNLOADING` with that download's progress.
      The download is subject to `149`'s held queue, `139`'s age-restricted retry with cookies and
      `126`'s failure keys, and a failure is written to every track of the disc that it feeds.
- [ ] **REQ-9 (Cut, then the existing stages)**: When the download is reported, each track of the
      disc is cut from it by its segment in `worker`'s `music-convert` pass, then filed as any
      track (`128`):
      - with conversion on and a target format different from the source's codec, the cut and
        the conversion are one lossy step (one generation, as `141` REQ-6);
      - otherwise (conversion off, or the source already in the target or a lossy codec `127` never
        turns into FLAC), the cut copies the stream without re-encoding. It lands on the nearest
        packet boundary of the source, and consecutive tracks neither repeat nor lose a packet;
      - the input video is never modified, and each cut is a new file beside it.
- [ ] **REQ-10 (The track remembers its segment)**: Each track of the disc records the video id and
      its segment as its YouTube source, set as a hand choice (`youtubeChosenByUser` true):
      - a Retry or Play of a failed track cuts again from the downloaded video while it is still in
        the folder, and downloads the video again otherwise;
      - a later `setMusicTrackYoutubeVideo` on the track, or a search result after the track was
        reset, drops the segment;
      - a later disc playlist (`161`) or disc video on the same disc replaces the segments.
- [ ] **REQ-11 (The video outlives its tracks)**: The downloaded video must not be deleted while any
      track of the disc still needs it, including a failed track that can be retried. It is
      removed once every track it feeds is `COMPLETED` or discarded, or when the source or album
      is deleted, inside the downloads root only (`141` NFR-2).
- [ ] **REQ-12 (Provenance)**: `PERCEPTOR_SOURCE` (`136`) is the video's `www.youtube.com` watch URL
      followed by ` [H:MM:SS-H:MM:SS]`, the segment. `PERCEPTOR_SOURCE_QUALITY` describes the
      video's audio stream. `ENCODED_AT` follows `136`.
- [ ] **REQ-13 (Visible state)**: The disc shows a disc video through the states of `161` REQ-18, plus
      the confirmation of REQ-6. While reading it shows the reading copy. While waiting it shows
      the warning with `Cortar igual` and `Descartar`. Once done it shows how many tracks were cut
      and where the segments came from (chapters, description or catalog durations). A failure
      shows its error. `/downloads` lists the album with one child per track as today, every child
      following the one download. Only the latest disc playlist or video per album and disc is
      kept (`161` REQ-18). A newer paste, or the album's removal by its last owner, cancels an
      earlier read or a waiting confirmation through `161` REQ-15's path.
- [ ] **REQ-14 (Stop, Play, Delete)**: The album row's Stop, Play and Delete act on the video
      download while it runs (no per-track Stop exists for it), and on the cuts afterwards as on
      any conversion (`143`). Discard of one track drops only that track's cut. A cancelled
      download leaves no partial file (`126`'s scratch rule).
- [ ] **REQ-15 (Read failures)**: A video YouTube reports as private, deleted, nonexistent or
      unavailable fails the read with `error.music.video_unavailable`. A live stream or an
      unfinished premiere fails it with `error.music.youtube_disc_video_not_vod`. Any other
      failure fails it with `error.music.playlist_unavailable` (retryable by pasting again). A
      block holds the queue as `161` REQ-14 says.
- [ ] **REQ-16 (Review instead of failing, 0.4.0)**: When REQ-5's count holds but at least one
      segment is outside its track's window, the read does not fail. It stops in a new state,
      `AWAITING_REVIEW`, holding the proposed segments as REQ-4 read them, and the disc shows the
      review table (REQ-17). REQ-5's count mismatch still fails the read: the table never adds,
      removes or reorders a row. From `AWAITING_CONFIRMATION` (REQ-6), the warning also offers
      `Revisar cortes`, which opens the same table seeded with the catalog-duration segments; it
      changes nothing on the server until the user confirms.
- [ ] **REQ-17 (Review table, 0.4.0)**: The table has one row per track of the disc, in order, with:
      the position and title; an editable start and end (`M:SS` or `H:MM:SS`, whole seconds); the
      segment's length; the track's catalog duration; and the difference, marked when it lies
      outside the track's window. A row's end defaults to the next row's start, the last row's to
      the video's end. An end set earlier than the next start leaves a gap whose audio goes to no
      track, as REQ-4's ranges do. Editing one row's start does not move the previous row's end
      unless the two were contiguous, in which case both move together. The length, difference and
      marks recompute as the user types, against the window `api` sends per row (`toleranceMs`), so
      `web` never restates REQ-5's rule. Beside each start and end, a link opens the video at that
      second in a new tab (`https://www.youtube.com/watch?v=<id>&t=<seconds>s`, `noopener
      noreferrer`). The link is the user's browser going to YouTube. Perceptor makes no request for
      it, and the page embeds no player.
- [ ] **REQ-18 (Suggestions, 0.4.0)**: The table offers fixes per row as buttons. Each fills the row's
      fields when pressed, nothing is applied on its own, and every suggestion is recomputed from
      the rows as they stand:
      - **Move the boundary.** Two contiguous rows N and N+1, at least one of them outside its
        window (marked), whose differences have opposite signs,
        where moving their shared boundary by −(N's difference) puts both inside their windows:
        `Mover el inicio de «{next}» {±}{seconds} s`.
      - **Trim a surplus.** A row longer than its track by more than its window, when no boundary
        move applies to it: `Recortar el final` (end = start + track duration) and
        `Recortar el principio` (start = end − track duration), side by side, because the extra
        audio (applause, talk, an encore tease) can sit on either side and nothing tells which.
      - A row shorter than its track with no neighbour to borrow from gets no suggestion: audio that
        is not in the video cannot be added.
- [ ] **REQ-19 (Confirm the reviewed segments, 0.4.0)**: `Cortar` sends every row's start and end.
      `api` validates them before anything else: as many segments as tracks; each start before its
      end; starts strictly increasing (dropped in 0.5.0, REQ-22); no segment overlapping the next
      (since 0.5.0: no two segments overlapping, in any order); every value inside the video. Every segment must also be inside its track's window. When one is not, `web` shows a
      checkbox, `Cortar igual los temas marcados`, warning that those tracks may carry part of the
      neighbouring one. The request then carries `acceptOutOfWindow`, and without it `api` refuses
      with REQ-5's duration key. Then REQ-2's gates run again (`forceAccepted`, 0.2.0) and REQ-7
      onward proceeds exactly as after a good pairing, with these segments. Any owner may confirm,
      and the first confirmation wins: a second one answers `youtube_disc_nothing_to_confirm`.
      `Descartar` drops the read and changes nothing, as in REQ-6.
- [ ] **REQ-20 (What a reviewed cut records, 0.4.0)**: The read keeps its `segmentSource` (where the
      starting segments came from) and gains `segmentsReviewed`, true when they were confirmed from
      the table. The done copy appends `, revisados a mano`. Each track's `youtubeSegmentStartMs`/
      `EndMs` and `PERCEPTOR_SOURCE` (REQ-12) carry the reviewed segment, so the file itself still
      records exactly what was cut.
- [ ] **REQ-21 (A video in another order, 0.5.0)**: When REQ-5's count holds but pairing by order
      leaves at least one segment outside its window, `api` also tries pairing by title:
      - a segment's title is its chapter's title (REQ-4 rule 1) or its description line's title
        (rules 2 and 3), after REQ-4's ignored prefix; a segment with an empty title takes part only
        in the order step below;
      - a track's titles are its catalog title and, when it has one, its readable title (`169`);
      - both sides are compared after the title normalization `api` already applies to `129`/`161`
        entry matching (case, spacing, punctuation, brackets), with no typo tolerance;
      - a segment is **pinned** to a track when its normalized title equals a title of exactly one
        track of the disc, and no other segment's title equals a title of that track. A pin holds
        whether or not the segment fits that track's window; REQ-17's marking shows it if not;
      - the segments left unpinned pair with the tracks left unpinned by order, each side in its own
        order (the first unpinned segment with the first unpinned track, and so on).
      `api` keeps this pairing only when it differs from the order pairing and leaves fewer segments
      outside their windows than the order pairing does. Then the read waits for review (REQ-16)
      with the table seeded with it, even when every segment fits, and the table says, above the
      rows, `El video tiene los temas en otro orden; revisá los cortes antes de cortar.` Otherwise
      the table is seeded by order, as before. A pairing by title is never cut without the owner's
      `Cortar`. Building it makes no request outside `api`. On album 4392 the description's
      `colorless wind ~Short size~` (the first line) equals track 42's catalog title, so track 42 is
      pinned to 0:00–1:39 without any readable title, and tracks 1 to 41 and 43 take the other 42
      lines in order; a readable title saved through `169` only adds pins (decided 2026-12-15).
- [ ] **REQ-22 (Rows may point anywhere in the video, 0.5.0)**: The table keeps one row per track,
      in track order, but a row's segment may lie anywhere in the video: REQ-19 no longer requires
      starts that increase with the track order, only that no two segments overlap, in any order.
      REQ-17's rule that editing a start moves the previous end applies to the two rows whose
      segments touch in the video, not to adjacent rows. REQ-18's boundary move applies to such
      touching segments too. A row whose segment was moved out of order shows its place in the video
      (`3.º en el video`) beside its position.
- [ ] **REQ-23 (Swap suggestion, 0.5.0)**: REQ-18 gains a suggestion: for two rows both marked, when
      exchanging their segments puts both inside their windows, `Intercambiar con «{other}»`. It
      fills both rows when pressed and is recomputed like the others.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (`api` never talks to YouTube; `music` never cuts)**: No YouTube request leaves `api`.
      `music` keeps writing the file exactly as YouTube served it: no `--split-chapters`,
      `--download-sections`, `-x` or other post-processing (`ytdlp-args.spec.ts` stays as is). The
      only YouTube traffic added is one metadata read per paste and one download per disc video
      (plus a re-download after REQ-10 or REQ-11 lost the file), all under the pacer.
- [ ] **NFR-2 (Downloads root only)**: The video, its scratch and every cut are written inside the
      album's folder in the downloads root (constitution Articles V and XII). The library is
      written only by `128`'s filing and `146`'s clean, both existing. No new Article XII exception
      is needed.
- [ ] **NFR-3 (Recovery)**: A `music` crash mid-download requeues it as `126`'s boot requeue does for a
      track. A `worker` crash mid-cut recovers as a conversion does (`127`): requeued once, then
      `error.music.convert_interrupted`.
- [ ] **NFR-4 (Queue payloads frozen)**: The new `music` job, the widened `music:cancel` payload and
      the widened `music-convert` segment are added to `services/api/src/queue/types.ts` and copied
      by hand into `services/music/src/queue/types.ts` and `services/worker/src/queue/types.ts`
      (Article VIII).
- [ ] **NFR-5 (Tests where failure is silent)**: Article IX tests must cover the following, each of
      which goes wrong with no error anywhere:
      - the description parser (REQ-4): a stray timestamp line, a range read as two starts, or an
        hour read as minutes shifts every cut;
      - the pairing checks (REQ-5, REQ-6): one segment off silently files every later track with
        its neighbour's audio;
      - REQ-19's validation (0.4.0, widened by REQ-22 in 0.5.0): an overlap or a window check
        accepted by mistake files two tracks with each other's audio. Out-of-order segments that
        overlap must be refused as adjacent ones are;
      - REQ-21's pairing by title (0.5.0): a segment given to two tracks, or a title that matches
        two tracks pinning either, files the wrong audio under a title. Album 4392's video
        (`Av44Dsq-zaE`) must pair track 42 with 0:00–1:39 and every other track with its own line,
        with and without readable titles; a readable title must pin like a catalog one; a pairing
        that leaves as many segments outside their windows as the order one must not be kept. REQ-18's suggestions are not owed a test: a wrong one leaves
        its rows marked on screen, and `api` refuses them unless the user ticks the checkbox;
      - the order of REQ-7: a disc cleaned before a pairing that then fails deletes library files
        for nothing;
      - the stream-copy cut boundaries (REQ-9): a repeated or lost packet at every seam.
- [ ] **NFR-6 (Migration)**: No backfill. Existing tracks have no segment, existing reads are `161`
      kinds.

## GraphQL Contract Delta

Additive to `161`'s delta. `web` consumes the user-facing part. `music` and `worker` consume the
service-only part, with the same principal check as `musicTrackDownloadDetails`.

```graphql
enum YoutubePlaylistReadKind {
  PLAYLIST
  ALBUM
  DISC
  """A single video pasted in the disc input (162 REQ-1)."""
  DISC_VIDEO
}

enum YoutubeAlbumImportState {
  READING
  DONE
  FAILED
  """162 REQ-6 only: a disc video with no cut points waiting for confirmation. Album imports never read it."""
  AWAITING_CONFIRMATION
  """162 0.4.0 REQ-16 only: a disc video whose segments disagree with the tracks, waiting for review."""
  AWAITING_REVIEW
}

enum YoutubeDiscSegmentSource {
  CHAPTERS
  DESCRIPTION
  TRACK_DURATIONS
}

type MusicAlbumDiscYoutubePlaylist {
  # 161 fields unchanged; for a disc video youtubePlaylistId reads the video id and youtubeUrl its watch URL.
  """PLAYLIST for 161's disc playlist, DISC_VIDEO for a full-album video."""
  kind: YoutubePlaylistReadKind!
  """DISC_VIDEO only, once paired or confirmed."""
  segmentSource: YoutubeDiscSegmentSource
  """DISC_VIDEO only: the video's length, for the warning."""
  videoDurationMs: Int
  """DISC_VIDEO only, AWAITING_CONFIRMATION: the sum of the disc's catalog durations."""
  tracksDurationMs: Int
  """
  DISC_VIDEO only (0.4.0): the proposed segments, one per track in order. Filled in
  AWAITING_REVIEW (as REQ-4 read them) and AWAITING_CONFIRMATION (by catalog durations); null otherwise.
  """
  reviewSegments: [YoutubeDiscSegmentReviewRow!]
  """DISC_VIDEO only (0.4.0): true when the segments cut were confirmed from the review table."""
  segmentsReviewed: Boolean!
}

"""0.4.0, REQ-17."""
type YoutubeDiscSegmentReviewRow {
  position: Int!
  trackTitle: String!
  """null when the track has no catalog duration; its row is never marked."""
  trackDurationMs: Int
  """REQ-5's window for this track, max(8 s, 8 %); null when trackDurationMs is null."""
  toleranceMs: Int
  startMs: Int!
  endMs: Int!
}

"""0.4.0, REQ-19."""
input YoutubeDiscSegmentInput {
  startMs: Int!
  endMs: Int!
}

type MusicTrack {
  # existing fields unchanged.
  """Set when the track's source is a segment of a full-album video (REQ-10); null otherwise."""
  youtubeSegmentStartMs: Int
  youtubeSegmentEndMs: Int
}

input YoutubeVideoChapterInput {
  title: String!
  startMs: Int!
}

input YoutubeVideoReadInput {
  youtubeVideoId: String!
  title: String!
  channelName: String
  durationMs: Int!
  isLive: Boolean!
  chapters: [YoutubeVideoChapterInput!]!
  description: String!
}

type MusicDiscVideoDownloadDetails {
  id: Int!
  youtubeVideoId: String!
  """Resolved container directory inside the downloads root, as MusicTrackDownloadDetails.outputDir."""
  outputDir: String!
  youtubeCookies: String
}

type MusicConvertSegment {
  # 141's MusicSegment widened: exactly one of the two ranges is set.
  """141: FLAC image, CD frames."""
  startFrame: Int
  endFrame: Int
  """162: lossy video audio, milliseconds; endMs null means to the end of the input."""
  startMs: Int
  endMs: Int
  trackNumber: Int!
}

type Mutation {
  """
  161's mutation, widened (REQ-1): a single-video link now queues a DISC_VIDEO read. Same force
  semantics and refusals.
  """
  setMusicAlbumDiscYoutubePlaylist(albumId: Int!, discNumber: Int!, url: String!, force: Boolean = false): MusicAlbumDiscYoutubePlaylist!

  """REQ-6: accept cutting by catalog durations. Any owner. Re-runs REQ-2's checks."""
  confirmMusicAlbumDiscVideoDurations(albumId: Int!, discNumber: Int!): MusicAlbumDiscYoutubePlaylist!

  """
  0.4.0, REQ-19: cut with these segments, one per track in order. Accepted while the disc's latest
  read is AWAITING_REVIEW or AWAITING_CONFIRMATION. Any owner. Re-runs REQ-2's checks.
  """
  confirmMusicAlbumDiscVideoSegments(albumId: Int!, discNumber: Int!, segments: [YoutubeDiscSegmentInput!]!, acceptOutOfWindow: Boolean = false): MusicAlbumDiscYoutubePlaylist!

  """REQ-6 / REQ-13: drop a FAILED or AWAITING_CONFIRMATION disc read. Any owner. Changes no track."""
  dismissMusicAlbumDiscYoutubePlaylist(albumId: Int!, discNumber: Int!): Boolean!

  """Service only. Idempotent; download_gone once the read was cancelled. Failures use youtubePlaylistReadFailed (161)."""
  youtubeVideoRead(id: Int!, video: YoutubeVideoReadInput!): Boolean!

  """Service only, all idempotent and answered error.music.download_gone once cancelled or deleted."""
  musicDiscVideoDownloadStarted(id: Int!): Boolean!
  musicDiscVideoDownloadProgress(id: Int!, progress: Float!): Boolean!
  musicDiscVideoDownloaded(id: Int!, relativePath: String!, container: String!, codec: String!, bitrateKbps: Int, durationMs: Int): Boolean!
  musicDiscVideoDownloadFailed(id: Int!, errorKey: String!, retryable: Boolean!): Boolean!
}

type Query {
  """Service only."""
  musicDiscVideoDownloadDetails(id: Int!): MusicDiscVideoDownloadDetails!
}
```

Queue:

- **Reading.** `161`'s `music-youtube-playlist` job reads a `DISC_VIDEO` too: `music` sees the kind in
  `youtubePlaylistReadDetails` and reports through `youtubeVideoRead`.
- **Downloading.** New job on the `music` queue, `music-disc-video`, payload
  `{ discVideoDownloadId: number }`, `jobId` `music-disc-video-<id>`, one attempt, removed on
  complete/fail, queued like a track download. yt-dlp writes `<outputDir>/disc-video-<id>.<ext>`.
- **Cancelling.** `music:cancel` widens to `{ trackDownloadId?: number, discVideoDownloadId?: number }`,
  exactly one set.
- **Converting.** `music-convert`'s `MusicConvertDetails.segment` takes `MusicConvertSegment`. A
  millisecond range on a non-FLAC input is cut as REQ-9 says. For it `conversion` is `CONVERTED`
  when re-encoded and `REMUXED` when stream-copied. `durationMs` is the cut's, and `source*` are
  the video's.

Rules the SDL cannot express:

- **The disc input stays one field.** `web` sends any YouTube link to
  `setMusicAlbumDiscYoutubePlaylist`, and `api` classifies it. The placeholder becomes
  `Pegá la playlist o el video del disco de YouTube`.
- **Description is data.** It is stored only on the read row, never shown, and parsed by `api` alone.
  `music` sends it verbatim, truncated to 20,000 characters.
- **Confirmation figures.** `videoDurationMs` and `tracksDurationMs` are filled whenever the state is
  `AWAITING_CONFIRMATION`, and `web` shows both in the warning.
- **Mismatch params.** `youtube_disc_segment_count_mismatch` carries `{ segments, tracks, source }`.
  `youtube_disc_segment_duration_mismatch` carries `{ position, title, segment, track }` (durations
  formatted `M:SS` by `web` from the ms values in params). `youtube_disc_video_duration_mismatch`
  carries `{ video, tracks }`.
- **Review rows (0.4.0).** `reviewSegments` is read from the read row's `segments` plus the disc's
  tracks at query time, so a title fixed meanwhile shows. `toleranceMs` is computed by `api` from
  REQ-5's rule. `web` formats every value as `M:SS` (`H:MM:SS` from one hour) and parses the same
  forms back. A field it cannot parse disables `Cortar` and sends nothing. REQ-18's suggestions are
  computed in `web` from the rows and `toleranceMs`, since they follow every keystroke; `api`
  trusts none of them and validates the result (REQ-19).
- **`dismissMusicAlbumDiscYoutubePlaylist`** also drops an `AWAITING_REVIEW` read (0.4.0).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| Disc input: a single-video link that is a `youtu.be`/`watch` link with no id | `BadRequestException`, `error.music.playlist_url_invalid` (existing) | its existing copy, inline, text kept |
| Every `161` refusal of the disc input (not owned, disc missing, `album_replace_required`, `album_torrent_active`, clean/retag/switch/rename running) | unchanged keys | unchanged copy |
| Video private, deleted, nonexistent or unavailable (REQ-15) | stored on the read: `error.music.video_unavailable` (existing) | its existing copy, on the disc |
| Live stream or unfinished premiere (REQ-15) | stored: `error.music.youtube_disc_video_not_vod` (**new**) | `Ese video es un directo o todavía no se estrenó; no se puede cortar.` |
| Other read failure | stored: `error.music.playlist_unavailable` (existing) | its existing copy; paste again |
| Segment count differs from the disc's track count (REQ-5) | stored: `error.music.youtube_disc_segment_count_mismatch` (**new**) | `El video marca {segments} temas y este disco tiene {tracks}. No se cambió nada.` |
| A segment's length disagrees with its track (REQ-5) | stored: `error.music.youtube_disc_segment_duration_mismatch` (**new**) | `El corte {position} («{title}») dura {segment} y el tema dura {track}. No se cambió nada.` |
| No cut points and a track with no catalog duration (REQ-6) | stored: `error.music.youtube_disc_track_duration_unknown` (**new**) | `El video no trae los tiempos de los temas y no conocemos la duración de todos; no se puede cortar.` |
| No cut points and the durations' sum disagrees with the video (REQ-6) | stored: `error.music.youtube_disc_video_duration_mismatch` (**new**) | `El video dura {video} y los temas del disco suman {tracks}; cortar por duración no daría bien.` |
| Clean refused or failed an item (REQ-7) | stored: `error.music.youtube_disc_replace_clean_failed` (`161`) | its `161` copy |
| `confirmMusicAlbumDiscVideoDurations` when the disc's latest read is not `AWAITING_CONFIRMATION` | `ConflictException`, `error.music.youtube_disc_nothing_to_confirm` (**new**) | `No hay nada para confirmar en este disco; actualizá la página.` |
| `confirmMusicAlbumDiscVideoSegments` when the disc's latest read is neither `AWAITING_REVIEW` nor `AWAITING_CONFIRMATION` (0.4.0) | `ConflictException`, `error.music.youtube_disc_nothing_to_confirm` (existing) | its existing copy |
| `confirmMusicAlbumDiscVideoSegments` with a wrong count, a start not before its end, two segments overlapping in any order or a value outside the video (0.4.0, REQ-19; since 0.5.0, REQ-22, starts need not increase with the track order) | `BadRequestException`, `error.music.youtube_disc_segments_invalid` (**new**), params `{ position }` | `Revisá el corte {position}: tiene que empezar antes de terminar, no pisar otro corte y estar dentro del video.` (0.5.0; was `…después del anterior…`) |
| `confirmMusicAlbumDiscVideoSegments` with a segment outside its window and no `acceptOutOfWindow` (0.4.0, REQ-19) | `BadRequestException`, `error.music.youtube_disc_segment_duration_mismatch` (existing) | its existing copy |
| `confirm…`/`dismiss…` on an album the caller does not own | `NotFoundException`, `error.music.not_available` (existing) | its existing copy |
| Video download fails | on every fed track: `126`'s keys (`video_unavailable`, `age_restricted`/`_with_cookies`, `download_failed`), `149`'s hold for blocks | their existing copy on each track row |
| `music` or `worker` reports on a cancelled read or download | `error.music.download_gone` (existing) | none; abandoned silently |
| A service-only operation called by a user | the existing service-principal refusal | none |

`web` does with each: the inline refusals under the disc input as in `161`; a stored read error on
the disc with `Descartar`; the download errors on each track row as today.

Strings (`es`): waiting for confirmation, `Este video no trae los tiempos de cada tema.` /
`Podemos cortarlo con las duraciones del catálogo ({tracks} en total, el video dura {video}), pero los
cortes pueden quedar corridos y un tema puede empezar o terminar en el de al lado.` / `Cortar igual` /
`Descartar`. Done: `{replaced} temas cortados del video` plus, by `segmentSource`,
` (por capítulos)`, ` (por la descripción)` or ` (por duración del catálogo)`. Reading:
`Leyendo el video de YouTube…` with `Actualizar`.

Strings (`es`, 0.4.0): review, `Algunos cortes no coinciden con la duración de los temas.` /
`Revisá dónde empieza y termina cada uno; con ▶ lo escuchás en YouTube en ese segundo.`; columns
`Tema`, `Inicio`, `Fin`, `Dura`, `Catálogo`, `Diferencia`; suggestions
`Mover el inicio de «{next}» {delta} s`, `Recortar el final`, `Recortar el principio`; out of window,
`Cortar igual los temas marcados` with `Esos temas pueden llevar parte del de al lado.`; buttons
`Cortar` and `Descartar`; from the REQ-6 warning, `Revisar cortes`. Done suffix
`, revisados a mano`.

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `YoutubePlaylistReadKind` (`161`) | + `DISC_VIDEO` | — | No |
| `YoutubeAlbumImportState` (`161`) | + `AWAITING_CONFIRMATION`, + `AWAITING_REVIEW` (0.4.0) | — | No |
| `YoutubePlaylistRead` (`161`) | + `segmentSource` (`YoutubeDiscSegmentSource`), + `segments` (JSON: ordered `{ startMs, endMs }`), + `videoDurationMs`, + `videoTitle`, + `description` (`Text`, REQ-3, kept for re-measuring REQ-4), + `forceAccepted` (0.2.0: whether the paste carried `force`, so the re-run gates of a report or a confirmation know the warning was accepted), + `segmentsReviewed` (0.4.0, REQ-20). Since 0.4.0 `segments` is also written when the read enters `AWAITING_REVIEW` or `AWAITING_CONFIRMATION`, and overwritten by the confirmed ones | null; `forceAccepted` and `segmentsReviewed` default `false` | No |
| `MusicDiscVideoDownload` | new: `id`, `albumId` (cascade), `discNumber`, `readId` (→ `YoutubePlaylistRead`, `SetNull`), `mediaSourceId` (→ the album's `MediaSource`, cascade), `youtubeVideoId`, `status`, `progress`, `relativePath`, `container`, `codec`, `bitrateKbps`, `durationMs`, `errorKey`, `retryable`, timestamps | all but keys/`status` null | No |
| `MusicTrackDownload` | + `discVideoDownloadId` (→ `MusicDiscVideoDownload`, `SetNull`): the track is fed by that download (REQ-8) | null | No |
| `MusicTrackDownload` | + `segmentStartMs`, + `segmentEndMs` (0.2.0): the segment copied onto the row when the video is downloaded, read by `music-convert` and cleared once the cut is recorded, as `141`'s `cueStartFrame`/`cueEndFrame`; the existing `cueTrackNumber` holds the track's position for the `.track-NN` names | null | No |
| `MusicTrack` | + `youtubeSegmentStartMs`, + `youtubeSegmentEndMs` (REQ-10) | null | No |

## Acceptance Criteria

- [ ] **AC-1 (Chapters)**: On an owned single-disc album with every track `MISSING`, pasting a
      full-album video that YouTube shows with chapters under the track list asks no confirmation
      and shows `Leyendo el video de YouTube…`. After `Actualizar` it shows
      `N temas cortados del video (por capítulos)`. `music`'s log shows one read and one yt-dlp
      run, no search, and every track ends `COMPLETED` with its own file in the album folder.
- [ ] **AC-2 (Description with start times only)**: Same with a video whose tracklist is only in the
      description as `0:00 Title` lines (no chapters). It reads `(por la descripción)`, and each
      filed file's length (`ffprobe`) is within 1 s of its segment.
- [ ] **AC-3 (Description with ranges)**: A description with `00:00 - 04:12 Title` lines and a gap
      between two ranges files tracks that leave out the gap's audio.
- [ ] **AC-4 (Multi-disc)**: On a three-disc album, pasting `CD 3`'s video under `Disco 3`
      (e.g. the `Ghostlights` karaoke disc, `watch?v=Wg9rIYnKGxA`) changes only disc 3's tracks.
- [ ] **AC-5 (Count mismatch, failure path)**: A video whose chapters list 12 segments, pasted under
      a 10-track disc, shows the `youtube_disc_segment_count_mismatch` copy naming 12 and 10. No
      yt-dlp run appears in `music`'s log, and no track, file or video id of the disc changes.
- [ ] **AC-6 (Duration mismatch goes to review)**: A video whose segment 3 is a minute longer than
      track 3 shows the review table with row 3 marked, and nothing changes until a confirmation
      (`bin/mysql`: no track, file or video id of the disc changed, no yt-dlp run). Amended in 0.4.0;
      it used to fail the read.
- [ ] **AC-7 (No times: warning)**: A full-album video with no chapters and no timestamps in the
      description shows the warning with both durations. `Descartar` removes it and changes nothing.
      Pasting again and pressing `Cortar igual` downloads once and files every track, reading
      `(por duración del catálogo)`.
- [ ] **AC-8 (No times: impossible, failure path)**: The same with a video 3 minutes longer than the
      disc's summed durations shows the `youtube_disc_video_duration_mismatch` copy directly, with no
      `Cortar igual`.
- [ ] **AC-9 (Replacement)**: On a disc with filed tracks (one adopted), pasting a video opens `161`'s
      replacement confirmation, and cancelling changes nothing. After accepting and a successful
      pairing, the disc's library files are cleaned, other discs are untouched, and the disc is
      filed again from the video. Pasting a video that then fails pairing (AC-5's) after accepting
      leaves every file of the disc in place.
- [ ] **AC-10 (Stream copy)**: With `music_conversion_enabled` off, the filed files keep the video's
      codec (`ffprobe` shows Opus or AAC), `music_tracks.audioConversion` reads `REMUXED`, and the
      summed lengths of the files equal the video's length within 0.1 s.
- [ ] **AC-11 (One conversion)**: With conversion on and `music_format` MP3, each file is MP3 and
      reads `CONVERTED`, and its `PERCEPTOR_SOURCE_QUALITY` names the video's Opus/AAC stream.
- [ ] **AC-12 (Provenance)**: A filed track's `PERCEPTOR_SOURCE` reads
      `https://www.youtube.com/watch?v=<id> [0:04:12-0:08:40]` with its segment.
- [ ] **AC-13 (Retry re-cuts)**: Making one track's cut fail (discarding its converted file mid-run)
      and pressing Retry cuts it again without a new yt-dlp run while the video is still in the
      folder. After every track is `COMPLETED`, the video file is gone from the downloads folder.
- [ ] **AC-14 (Stop and Delete)**: Stop on the album row during the video download stops yt-dlp, and
      every disc track reads `PAUSED`. Play resumes it. Delete leaves no `disc-video-*` file in the
      folder.
- [ ] **AC-15 (Hand choice drops the segment)**: After AC-1, `setMusicTrackYoutubeVideo` on one track
      sets `youtubeSegmentStartMs`/`EndMs` to null (`bin/mysql`), and its next acquisition downloads
      that video alone.
- [ ] **AC-16 (Private video, failure path)**: Pasting a private video shows the `video_unavailable`
      copy on the disc, and nothing changes.
- [ ] **AC-17 (Paste bar unchanged)**: Pasting a single video in `/music`'s bar still shows
      `playlist_url_invalid`, and queues no job.
- [x] **AC-19 (Moved boundary, 0.4.0)**: Pasting `FQBbUNPPfJI` under disc 1 of `El Concierto
      Subacuático` (album 4042 on ptor) shows the table with rows 7, 20 and 21 marked. Row 7 offers
      `Mover el inicio de «Rezo Por Vos» +26 s`, and pressing it sets row 8's start to `29:03`,
      leaving rows 7 and 8 unmarked.
- [x] **AC-20 (Trimmed surplus, 0.4.0)**: On the same table, rows 20 and 21 offer `Recortar el final`
      and `Recortar el principio`. After choosing one for each by listening through ▶, no row is
      marked, `Cortar` files the disc, the done copy ends in `, revisados a mano`, and the files of
      tracks 20 and 21 last their catalog durations within 1 s. Their `PERCEPTOR_SOURCE` carries the
      chosen segments.
- [x] **AC-21 (Out of window, 0.4.0)**: Leaving one row marked and pressing `Cortar` without the
      checkbox shows the `youtube_disc_segment_duration_mismatch` copy, and nothing changes. Ticking
      `Cortar igual los temas marcados` cuts.
- [ ] **AC-22 (Invalid segments, failure path, 0.4.0)**: A row whose start is after its own end, or
      before the previous row's end, shows the `youtube_disc_segments_invalid` copy naming it. Sending
      the same through GraphQL directly gets the same refusal, and nothing changes.
- [x] **AC-23 (From the catalog-duration warning, 0.4.0)**: On AC-7's video, `Revisar cortes` opens the
      table seeded with the catalog durations end to end. Editing one start and pressing `Cortar`
      files the disc with that start.
- [x] **AC-24 (No request from the table, 0.4.0)**: While the table is open and edited, `music`'s log
      shows no new YouTube request, and the page's network panel shows no request to a YouTube host
      until a ▶ link is clicked.
- [x] **AC-25 (Another order, 0.5.0)**: Pasting `https://www.youtube.com/watch?v=Av44Dsq-zaE` under
      album 4392's disc opens the table with the notice of REQ-21, track 42
      (`colorless wind ~Short size~`) on 0:00–1:39 marked `1.º en el video`, track 1 on 1:39–2:43 and
      no row marked. `Cortar` files the disc, and track 42's file lasts its segment (1:39) within
      1 s.
- [ ] **AC-28 (Readable titles pin, 0.5.0)**: On a disc whose catalog titles are all in Japanese,
      with readable titles saved through `169` that equal the video's lines and the video in another
      order, the table opens with REQ-21's notice and every row on its own line. With the readable
      titles removed it opens seeded by order, with the out-of-window rows marked.
- [ ] **AC-30 (Whole-album video under each disc, 0.6.0)**: On a two-disc album, a video holding
      both discs, with one chapter (or description time) per track of the album, pasted under
      `Disco 2` pins disc 2's tracks on their own cuts (disc 2's first track starting where disc
      1's last ends) and changes nothing on disc 1; with no times at all, the confirmation names
      the album's total, and confirming pins the same run.
- [ ] **AC-29 (Ambiguous title, failure path, 0.5.0)**: When two tracks of the disc share a
      normalized title, neither is pinned by it, and a pairing that would not leave fewer segments
      outside their windows than the order one is not offered: the table opens seeded by order with
      no notice.
- [x] **AC-26 (Swap, 0.5.0)**: In AC-25's table, exchanging the segments of tracks 1 and 42 by hand
      marks both rows and offers `Intercambiar con «…»` on each; pressing it clears both marks.
- [ ] **AC-27 (Overlap out of order, failure path, 0.5.0)**: Setting track 42 to 0:00–1:45 while
      track 1 starts at 1:39 shows the `youtube_disc_segments_invalid` copy naming one of them.
      Sending the same through GraphQL directly gets the same refusal, and nothing changes.
- [ ] **AC-18 (Measurement)**: `REQ-4`'s parser and the REQ-5/REQ-6 windows are measured over at least
      10 real full-album video descriptions, and the result is recorded in this spec's Amendments.

## Out of Scope

- **A full-album video in the `/music` paste bar.** It would mean guessing the album from the
  video's title. The album page already knows which tracks the video holds, so the video is pasted
  there.
- **A video holding several discs, or pairing across discs.** One paste replaces one disc. Since
  0.6.0 a video holding the whole album is pasted under each disc and each takes its own run
  (REQ-5, REQ-6); any other glued set is refused by the count check. Each disc still downloads the
  video on its own: one download shared across discs is not done.
- **Skipping a segment, or cutting by title without review.** Segments pair by order, or since
  0.5.0 by title (REQ-21) for review only, with every check passing, or nothing changes. A title in
  another script is compared only through a readable title an owner saved (`169`): `api` never
  transliterates a description line itself, and a title close but not equal never pins.
- **Adding or removing segments in the review table** (0.4.0). The table edits the start and end
  of each track's segment, nothing else; since 0.5.0 a segment may sit anywhere in the video
  (REQ-22). A count mismatch still fails the read.
  (Until 0.4.0 this item excluded editing cut points altogether.)
- **An embedded YouTube player, waveform or audio preview in the table** (0.4.0). The ▶ links send
  the user to YouTube in their own tab. An embedded player would load YouTube inside Perceptor's
  page, and a waveform would mean downloading before the cuts are confirmed.
- **Sub-second editing** (0.4.0). Whole seconds; the stream-copy cut lands on a packet boundary
  anyway.
- **Reviewing a disc after it was cut.** Re-cutting a filed disc is pasting the video again.
- **Using full-album videos from the automatic search.** The `126` matcher keeps scoring one video
  per track. A full-album video is only ever used because an owner pasted it.
- **Sample-exact cuts of lossy audio.** Stream copy lands on packet boundaries (a few tens of
  milliseconds), and re-encoding only to cut more finely would add a lossy generation.
- **Downloading only a section with yt-dlp (`--download-sections`).** It is post-processing in
  `music`, which NFR-1 keeps out, and it would cost one YouTube request per track.

## Amendments

### 0.2.0 — 2026-12-12 (planning)

- `MusicTrackDownload.segmentStartMs`/`segmentEndMs` added, and `cueTrackNumber` reused for the
  segment number. `141` keeps its segment on the download row, not the track, and the conversion
  reads the row, so the video segment follows the same seam.
- `YoutubePlaylistRead.forceAccepted` added. A disc video can wait in `AWAITING_CONFIRMATION` for
  a long time. When it is confirmed, the gates run again (REQ-2) and must know whether the paste
  accepted the replacement warning. If the paste was unforced and the disc has gained files since,
  confirming fails the read with `album_replace_required`, and the user pastes again.
- Pending, recorded here when measured: REQ-4/REQ-5/REQ-6's rules and windows over at least 10 real
  videos (AC-18). The other two items are measured below.

### 0.3.0 — 2026-12-12 (found while testing by hand)

- REQ-4 gains a third source: description lines that END with the track's start time. `Wg9rIYnKGxA`
  lists its 12 tracks as `NN. Title H:MM:SS` (0:00, 3:51, 16:02, …), which rules 1 and 2 cannot read
  because the time is not at the start of the line, so it fell to REQ-6's warning. Source reported as
  `DESCRIPTION`; no contract change. (The first draft of this amendment read the trailing times as
  lengths, which was wrong; the real description shows they are starts.)

### 0.4.0 — 2026-12-13 (found while testing by hand)

- REQ-16 to REQ-20 added: a pairing whose count holds but whose lengths disagree waits for review in
  a table of editable starts and ends, with suggested fixes, instead of failing. REQ-5 and AC-6
  amended; the "editing cut points by hand" exclusion narrowed; contract, error table, strings and
  data model widened (`AWAITING_REVIEW`, `reviewSegments`, `segmentsReviewed`,
  `confirmMusicAlbumDiscVideoSegments`, `youtube_disc_segments_invalid`).
- Found on `FQBbUNPPfJI` (Charly García, *El Concierto Subacuático*, 1:23:24), pasted under disc 1 of
  album 4042 on ptor: read 15 failed with `youtube_disc_segment_duration_mismatch` at position 7
  (segment 3:32, track 3:58). The description (rule 3, trailing times, 21 lines for 21 tracks)
  carries two distinct faults that REQ-5 alone could only refuse:
  - **A start off by 26 s.** `Rezo Por Vos: 28:37` should read about `29:03`. Track 7 is 26 s short
    and track 8 21 s long. Moving their shared boundary puts both inside their windows
    (3:58 / 3:58 and 4:44 / 4:49). This is REQ-18's first suggestion.
  - **Audio that belongs to no track.** Track 20 (`No Toquen`) is 5:32 against 4:01 (+91 s), and
    the last, track 21, 2:18 against 2:06 (+12 s, outside its 10 s window) because it runs to the
    end of the video. Its neighbours do not compensate, so shifting a boundary would only move the
    error onto them. The fix is a gap, which is REQ-18's second suggestion. Which side the surplus
    sits on is not knowable from lengths, hence both trims and the ▶ links.
  - Every other segment of that video is within 8 s of its track.
- Planned the same day (`plan.md`, `api/plan.md`, `web/plan.md` § 0.4.0). Two calls the spec left
  open were made there: the table opens in a modal over the album page, and REQ-18's suggestions
  live in `web` with no unit test (NFR-5 narrowed to say why), since `web` has no unit suite and
  a wrong suggestion is visible, not silent.

### 0.6.0 — 2026-12-15 (user decision, after `161` 0.7.0)

- REQ-5 and REQ-6 accept a video holding the whole album: chapters or description times numbering
  the album's tracks, or with no times an album sum that fits where the disc's does not. Each disc
  takes its own run, the same rule `161` 0.7.0 gives a whole-album playlist, so the same link is
  pasted under every disc. `tracksDurationMs` reads the album total for such a cut, recomputed from
  the catalog rather than stored. AC-30, Out of Scope amended.
- Each disc downloads the video on its own (`MusicDiscVideoDownload` stays keyed by disc and video):
  sharing one download across discs would change when the file is removed and how `/downloads`
  shows it, and was left out on purpose (decided 2026-12-15). `api` only, no SDL, no migration.

### 0.5.0 — 2026-12-15 (found on album 4392)

- REQ-21 to REQ-23 added, REQ-19's validation and its error copy widened, NFR-5, AC-25 to AC-27
  and two Out of Scope items amended. No SDL change: `confirmMusicAlbumDiscVideoSegments` already
  sends one segment per track in track order, and only what `api` accepts in it changes.
- Found on `Av44Dsq-zaE` (*sola Original Soundtrack - Soukyu no Hate*, 1:10:33), meant for disc 1
  of album 4392 on ptor (43 tracks). The description lists all 43 as `0:00 - Title`, but track 42
  (`colorless wind ~Short size~`, the opening theme) comes first, then tracks 1 to 41 and 43 in
  order. The count holds and pairing by order puts every one of the first 42 segments on the
  wrong track. Before 0.5.0 the review table could not fix it at all: starts had to increase with
  the track order, so track 42's audio at 0:00 could never be given to it.
- REQ-21 pairs by title, not by length (decided 2026-12-15). Length alone was measured on 4392 and
  does not work: most tracks last 1:30 to 2:00, so only 2 of 43 segments fit a single track, and
  moving one segment gives two valid answers (track 42 or 43). Titles are compared normalized, with
  no typo tolerance, against the catalog title and, since `169` shipped, the readable title too;
  `169` REQ-7 is amended in its 0.3.0 for this one use. Until 0.5.0 Out of Scope excluded pairing by
  title because most of 4392's catalog titles are katakana; the line that pins 4392
  (`colorless wind ~Short size~`) is Latin in the catalog too.
- Planned 2026-12-15: `plan.md`, `api/plan.md` and `web/plan.md` § Amendment 0.5.0 (`api` and `web` only; no SDL, no migration).

### Measured during implementation — 2026-12-12

- **`youtubei.js` 18.3.0 video read (`music`).** One call, `yt.getInfo(videoId)`. Fields:
  `basic_info.title`, `basic_info.channel?.name` (fallback `basic_info.author`),
  `basic_info.duration` (seconds, 0 for a live video), `basic_info.is_live`, `basic_info.is_upcoming`,
  `basic_info.short_description` (the complete description: 973 characters for `Wg9rIYnKGxA`, whole
  tracklist included) and, for YouTube's own chapters,
  `player_overlays.decorated_player_bar.player_bar.markers_map[]` with `marker_key`
  `DESCRIPTION_CHAPTERS` and `value.chapters[]` (`title.text`, `time_range_start_millis`, already in
  milliseconds). A video with no chapters has no `markers_map`. `Wg9rIYnKGxA` has no chapters although
  its description has a 12-line tracklist, so it goes through the description rule. Not measured: a
  description of 5,000 characters or more, the message of a truly private video (the classifier's
  patterns are a best guess), and an `AUTO_CHAPTERS` marker (read by assumption).
- **Stream-copy seek side (`worker`).** With `-c:a copy`, input-side `-ss`/`-to` repeats one packet at
  every seam (WebM/Opus: track N+1 starts 129 ms early because of the Opus pre-roll; M4A/AAC: the seam
  packet appears in both tracks). Output-side `-ss`/`-to` neither repeats nor drops a packet in either
  container. A stream-copied cut therefore seeks on the output side; a re-encoded cut seeks on the
  input side. Not measured: a decode of the first milliseconds of an output-side Opus cut for a click.
- **Blocked runs (`api`).** The delta has no disc-video `musicServiceBlocked`. `music` reports a bot
  check, 429 or IP block as `musicDiscVideoDownloadFailed` with `error.music.youtube_blocked`
  (`_with_cookies`), and `api` arms `149`'s hold for those two keys instead of failing the fed rows.
  No contract change.
- **Boundary suggestion needs a marked row (`web`).** Seen by hand on `Wg9rIYnKGxA` (all rows inside
  their windows): `Mover el inicio de …` appeared with `+0 s` and `±1 s`. REQ-18's move now requires
  at least one of the two rows to be outside its window. No contract change.
- **Manual pass 0.5.0, dev album 990122 (the 4392 release), 2026-12-15 (`T023`).** AC-25 held:
  pasting `Av44Dsq-zaE` stored `AWAITING_REVIEW` with entry 42 at `startMs` 0, the notice and
  `1.º en el video` showed, no row was marked, and `Cortar` made all 43 tracks `COMPLETED` under
  `Music-dev` (`ffprobe`: track 1 64.02 s, track 42 99.02 s, track 43 98.66 s). AC-25 said track
  42 lasts its **catalog** duration within 1 s; the file lasts its **segment** (0:00–1:39,
  99.02 s) while the catalog says 1:43 (102.6 s), 3.5 s apart and inside the window, which is the
  4 s the table itself shows. The AC now says "its segment", as AC-20 does. AC-26 held (both rows
  marked, both offered `Swap with «…»`, pressing it cleared both); the exchange was seeded in
  `youtube_playlist_reads.segments` because typing a boundary moves the touching neighbour's, so
  the table cannot be hand-swapped one field at a time. AC-27 held in the UI (`Check cut 1: …`,
  read still `AWAITING_REVIEW`, nothing replaced); the GraphQL repeat was not run, the same
  `validateReviewedSegments` serves both. AC-28 and AC-29 rest on the service tests: 4392's one
  Latin line pins by itself.
- **Readable title in the review table (`api`, found in the manual pass).** The row's
  `trackTitle` was the catalog title (Japanese), unlike the track list beside it. `reviewRowsOf`
  now reads `effectiveTrackTitle` (`169` REQ-6); no matcher and no SDL changed.
- **Manual pass 0.4.0 remainder, 2026-12-15 (`T014`).** AC-21 held on album 990122 (read 8): with
  row 3 cut 30 s short the row was marked and `Cortar` stayed disabled until the box was ticked;
  then it cut (`DONE`, `segmentsReviewed=1`, `replacedCount=43`) and track 3 lasts 97.02 s, its 127 s
  segment minus the 30 s trimmed by hand. The server's own refusal without the box is asserted by
  `disc-video-pairing.spec.ts` and the service spec; no token was available to call GraphQL directly.
  AC-23 held on album 990032 (one track, 211 s) with `dQw4w9WgXcQ` (213 s, no chapters or times):
  the read waited in `AWAITING_CONFIRMATION` (`TRACK_DURATIONS`), `Revisar cortes` seeded 0:00–3:31,
  a start edited to 0:02 stored `startMs` 2000 and the file lasts 209.02 s. The same video on album
  990082 (tracks summing 19:10) went to `FAILED` with `youtube_disc_video_duration_mismatch` (video
  3:33, tracks 19:10): the failure copy of AC-8, though not AC-8's own setup (a video 3 minutes
  longer). AC-22 and AC-27 stay unticked: their GraphQL-direct half was not run for lack of a token.
