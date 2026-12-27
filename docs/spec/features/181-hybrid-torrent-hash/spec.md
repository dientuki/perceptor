---
title: Hybrid torrents are matched by their v1 infohash
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-25
last_updated: 2026-12-25
status: Implemented
services: [api]
---

# SPEC: Hybrid torrents are matched by their v1 infohash (`spec.md`)

## Context & Goal

A hybrid torrent (BitTorrent v1 + v2) has two infohashes. Perceptor stores the v1 one
(`MediaSource.infoHash`, `MusicTorrent.infoHash`), whether it came from the indexer, a `.torrent` or a
magnet's `btih`. qBittorrent identifies the same torrent by its v2 hash cut to 40 characters: that is
the `hash` field of its answers and the only value its API accepts as a torrent id. For a v1 torrent
the two are equal, so every ordinary release works. For a hybrid one they never match.

Nothing reports the mismatch. The title reads `QUEUED` with no progress while qBittorrent downloads.
Start, Stop and Delete answer 200 and do nothing, so Delete removes the row and leaves the torrent
downloading. When the torrent finishes, the AutoRun hook sends the v1 hash (`%I`), `api` asks
qBittorrent for it, gets an empty list and ignores the completion (`135` REQ-3): the file is never
scanned or encoded. Films, episodes, season packs and music albums are all affected.

Once this ships, a hybrid torrent behaves like any other in the "Download" and "Detect completion,
enqueue" stages. This touches one service, no schema and no GraphQL, so constitution Article VII does
not require a spec. It has one because the failure is silent, crosses two pipeline stages and needs its
reproduction on record.

## Reproduction

### Observed case (2026-12-25, qBittorrent v5.3.1, Web API 2.16.2)

| Title | Stored (`v1`) | qBittorrent `hash` | `infohash_v2` starts with | qBittorrent | Perceptor |
| :-- | :-- | :-- | :-- | :-- | :-- |
| Rush Hour 3 | `a75c385347c9ee23447b3cc7c28b94fe19ddedb1` | `5b54fff19cf5576748d1bd568fd911b7aa9107a6` | `5b54fff1…` | `downloading`, 32 % | `QUEUED` |
| Rush Hour 2 | `d8468703018a23f8c14605fbb20cd24f0e547962` | `6a0945298e2bc8cb2da671310b3a8d02634d4fc8` | `6a094529…` | `stalledDL`, 0 % | `QUEUED` |
| Young Sheldon S02 (v1 only) | `5f9e73ecba63ef45d9974e2e5b699991d6c64711` | the same | empty | finished | scanned, encoding |

Rush Hour 2 receiving no data is a separate matter: its two complete peers were not serving it.

### From scratch

1. Start two qBittorrent v5.3.1 instances, `seed` and `leech`, on an isolated network, `leech` with the
   project's AutoRun hook.
2. On `seed`, `POST /api/v2/torrentcreator/addTask` with any file as `sourcePath` and `format=hybrid`,
   then `GET /api/v2/torrentcreator/torrentFile?taskID=…`.
3. Add that `.torrent` to `leech`, stopped, and read `GET /api/v2/torrents/info`: `hash` equals the
   first 40 characters of `infohash_v2` and differs from `infohash_v1`.
4. Call each endpoint with each hash.
5. Let `leech` finish the download from `seed` and read what the hook sent.

| Call on `leech` | With `infohash_v1` | With `hash` |
| :-- | :-- | :-- |
| `info?hashes=` | 200, empty list | the torrent |
| `files?hash=` | 404 | 200 |
| `filePrio` | 404 | 200 |
| `start`, `stop` | 200, state unchanged | 200, state changes |
| `delete` | 200, torrent still held | not run |

The hook sent `infohash_v1`.

## Requirements

### Functional Requirements

- [x] **REQ-1 (Live state)**: A torrent read from qBittorrent must be matched to the source or music
      torrent that stores its v1 infohash, so status, progress and speed show for a hybrid torrent as
      for any other.
- [x] **REQ-2 (Controls)**: Start, stop, delete (one or several hashes) and file priority, asked with a
      stored v1 infohash, must act on that torrent in qBittorrent.
- [x] **REQ-3 (File list)**: The file list asked with a stored v1 infohash must be that torrent's.
- [x] **REQ-4 (Completion)**: A completion reported with the v1 infohash must be verified against that
      torrent (`135` REQ-2) and, when it is finished, processed.
- [x] **REQ-5 (Existing rows)**: Sources already stored with a v1 infohash must start matching with no
      user action and no data change.
- [x] **REQ-6 (Unknown hash)**: A hash qBittorrent does not hold under either form must behave as today:
      "not held" for a completion, 404 for a file list, no effect for the controls.

### Non-Functional & Operational Requirements

- [x] **NFR-1 (Ordinary torrents)**: A torrent with no v2 infohash must behave exactly as today.
- [x] **NFR-2 (Client calls)**: At most one extra qBittorrent read per control, file list or priority
      call, and one per completion only when the hash is not found directly. Listing torrents adds none.
      This relaxes `135` NFR-2.
- [x] **NFR-3 (No stored translation)**: qBittorrent's id must not be stored or cached: it is read each
      time, since it depends on what qBittorrent knows about the torrent at that moment.
- [x] **NFR-4 (Failed read)**: If the extra read fails, the operation must fail with the torrent client
      error callers already handle, and nothing may be sent under the wrong hash.
- [x] **NFR-5 (Tests)**: Article IX applies. The tests must reproduce the table above and fail before
      the fix.

## GraphQL Contract Delta

None. `Download.infoHash` keeps returning the stored v1 infohash, and `torrentCompleted` keeps its shape.

## Data Model Changes

None.

## Acceptance Criteria

- [x] **AC-1**: Given a hybrid torrent in qBittorrent and its v1 infohash, reading live torrents returns
      a row whose hash is the v1 infohash, with its state and progress.
- [x] **AC-2**: Given the same, start, stop and delete with the v1 infohash change qBittorrent's state,
      and after the delete it no longer holds the torrent.
- [x] **AC-3**: Given the same, the file list and a priority change with the v1 infohash succeed.
- [x] **AC-4**: Given a finished hybrid torrent, a `torrentCompleted` with its v1 infohash moves its
      source to `READY` and enqueues its scan.
- [x] **AC-5 (failure)**: Given an unfinished hybrid torrent, or a hash qBittorrent does not hold,
      `torrentCompleted` still answers "ignorado" and writes nothing.
- [x] **AC-6 (failure)**: Given qBittorrent refusing the extra read, a delete fails with the client error
      and sends no delete.
- [x] **AC-7**: Given a v1-only torrent, every operation sends the same hash as before.
- [x] **AC-8**: The new tests fail on the code before the fix and pass after it.
- [ ] **AC-9**: On the installation of the observed case, after updating, Rush Hour 3 shows its real
      state and progress in `/downloads` and is scanned and encoded when it finishes.

**Verification status** (2026-12-25): AC-1, AC-2 and AC-3 seen with the real client against a throwaway
qBittorrent v5.3.1 holding a hybrid torrent; AC-1 and the file list also read, without writing, from the
installation of the observed case. AC-4 to AC-7 rest on `hybrid-hash.spec.ts`, whose fake answers as
measured. AC-8: 10 of its 14 tests failed before the fix; the other 4 cover what must not change. AC-9
waits for a published version on that installation.

## Out of Scope

- **A source stored under a truncated v2 hash.** Nothing in `api` produces one; an indexer that announced
  it as the infohash would not match, as its completion did not before.

- **v2-only torrents.** They have no v1 infohash; a v2-only magnet is already refused
  (`error.magnet.v2_unsupported`).
- **A torrent that finished before the update.** Its hook call was ignored and qBittorrent does not
  repeat it. The live read then writes `READY` with no scan, an existing bug for every torrent drafted in
  `docs/security/28-downloads-read-writeback-ready.md`.
- **Torrents left in qBittorrent by an earlier Delete.** Perceptor has no row for them any more; they
  are removed by hand.
- **Slow or stalled downloads.** Rush Hour 2's 0 % depends on its peers.
