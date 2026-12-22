---
title: Spotify playlist import — Implementation Plan
spec_version: 0.2.0
last_updated: 2026-12-01
status: Implemented
---

# PLAN: Spotify playlist import (`plan.md`)

> `129` 0.3.0 (REQ-18, a playlist waits for Download) is planned in
> [`161`'s plan](../161-youtube-playlist-import/plan.md), § Amendment 0.9.0. This file is what was
> built up to 0.2.0.

## Approach

`api` gains one new module, `music-playlists/`, the music twin of `tmdb-lists/`. The rest is
built from pieces that already exist.

- **Reading the playlist.** A new adapter under `clients/spotify-embed/` makes one anonymous `GET`
  of the embed page and parses `__NEXT_DATA__` with a pure parser. It is a plain class, like every
  other `clients/` entry. The parser is the part that will break when Spotify changes the page, so
  it is pure and has its own fixture test.
- **Finding a track.** `MusicBrainzClient` gains one method, a recording search, which goes through
  its existing 1.1 s gate and 503 handling (`125` NFR-1). No second client and no second gate. The
  scoring rule is `126`'s. `api` cannot import `services/music`, so the normalizer and the duration
  rule are **copied** from `services/music/src/match/score.ts` into
  `music-playlists/recording-match.ts`, the same posture as `128`'s `safeSegment` copy in
  `music-acquisition/library-path.ts`. The copy is the deliberate duplication Article X allows by
  spec-level decision, and the reason is the service boundary (Article II).
- **Registering the album.** `MusicRegistrationService.addAlbum(mbid, userId)` already does exactly
  REQ-5's first half: reuse or register, link the owner, never follow the artist. It is called as
  it is.
- **Acquiring.** `MusicAcquisitionService.acquireTrack(trackId, userId)` already does REQ-6: owner
  check, held-file adoption, one live row per track under the album lock, and idempotence. It is
  called as it is.
- **Removing.** `MusicLibraryService.removeAlbum`/`removeArtist` gain one write each, inside their
  existing transaction: the caller's REQ-10b marks. That is the only change to `125`/`126` code.

The background work is an **in-process detached run** with a Redis `SET NX` claim per playlist,
the same shape as `125`'s discography fetch (`music-registration.service.ts`'s `syncDiscography`,
`onApplicationBootstrap` releasing leftover claims). There is no BullMQ queue. The work is
`api`-only calls (MusicBrainz plus its own services), so a queue would add a consumer for nothing.
Exactly one `api` runs, and that is already what makes the discography claim sound. A run walks the
playlist's entries in order and, for each one:

1. skip the entry if the caller has a REQ-10b mark for it;
2. look up the shared match (`SpotifyTrackMatch`), and search only when there is none;
3. `addAlbum`;
4. match the track inside the album's current edition;
5. upsert the shared match unless a hand choice exists;
6. `acquireTrack`.

`web` gains a paste bar on `/music`, a playlists list and a playlist page, and a correction dialog
that reuses the existing `searchMusic`/`addMusicAlbum`/`musicAlbum` actions. While a sync runs, the
page shows the same "pending + Actualizar" notice as `125`'s artist page. It is a manual
`router.refresh()`, not polling, which matches the rest of `web` (nothing in `web` polls).

**Alternative rejected: the Spotify Web API.** It was ruled out in `spec.md`. A dev-mode app
cannot read playlists the user does not own.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api` | Owns the migration, the MusicBrainz recording search, the embed reader and every new operation. `web` reads the generated `schema.gql` for field names. |
| 2 | `web` | Renders and calls what step 1 exposes. |
| 3 | `[orch]` / `[docs]` | `docs/spec/graphql-contract.md` § 129, the root `CLAUDE.md` "Register title in DB" row, both service `CLAUDE.md` files, the M5 link (already done), `docs/spec/history.md`. |
| 4 | `[verify]` | The matcher corpus measurement (REQ-4) and the manual pass. |

`web` can start in parallel with `api` once this plan is approved. The contract is frozen, and
`web` codes against `spec.md`'s SDL, not against a running `api`. `web`'s live check waits for
`api`. Inside `api`, the embed parser and the recording matcher are independent pure units and can
be written in either order.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of `status: Approved` (2026-11-30). These
are the parts an implementer will want to change and must not:

- **`setMusicPlaylistEntryTrack`/`restoreMusicPlaylistEntry` take both `position` and
  `spotifyTrackId`.** From inside `web`, `position` looks like enough. It is not: a Sync between
  page load and click shifts positions, and a correction applies to every user. `api` refuses a
  mismatch with `error.music.playlist_entry_not_found`, and never applies it to whatever entry now
  sits at that position.
- **`MusicPlaylistEntry.match` is derived, not stored.**
  - `MATCHED`: a `SpotifyTrackMatch` row exists.
  - `UNMATCHED`: no row, and the entry's stored key is `error.music.playlist_no_match` or
    `error.music.playlist_track_not_in_album`.
  - `PENDING`: everything else, including `error.music.catalog_unavailable`, which is
    `lastError` on a **pending** entry (NFR-5).

  Do not add a stored match column. It would drift from the shared match on another user's
  correction.
- **`musicPlaylists` returns `entries: []`.** The list view does not resolve entries. Do not make it
  resolve them to fill the card counts, which are their own fields (`entryCount`, `matchedCount`,
  `completedCount`).
- **`removeMusicPlaylist` returns `Boolean!`, not `TitleRemoval`.** A playlist is not a title, and
  there are no other owners to report.
- **Errors on entries are `DownloadError` (`{ key, retryable }`).** Do not add a message field. `web`
  translates the key, like every other `DownloadError`.
- **`error.media.type_disabled` also gates the two queries.** `web` already hides the area when
  music is off. The gate is the `api`-side truth, the same as `125`'s reads.

If the contract has to change mid-flight: stop, amend `spec.md`, re-approve, and re-brief `api` and
`web` (Article VIII).

## Migrations

1. `music_playlists` is one migration, created through `bin/npm api run prisma:migrate`. It adds
   the enum `MusicPlaylistSyncState` and four tables:
   - `user_music_playlists`: unique (`userId`, `spotifyId`), cascade on `User`.
   - `user_music_playlist_entries`: id (`playlistId`, `position`), cascade on the playlist, and an
     index on `spotifyTrackId`.
   - `spotify_track_matches`: unique `spotifyTrackId`, `trackId` → `music_tracks` with
     `ON DELETE CASCADE`, index on `trackId`.
   - `user_music_playlist_removals`: id (`userId`, `spotifyTrackId`), cascade on `User`.
2. Backfill: none. Every table starts empty (NFR-6), and no existing row or column changes.

Reversibility: dropping the four tables and the enum loses only playlist data. No `125`–`128` row
depends on them. The `spotify_track_matches` cascade points from `music_tracks` into the new table,
so `MusicTrack` deletes behave exactly as before.

Watch one thing: MariaDB writes `''` into a new JSON column on existing rows (see `128`'s second
migration). This migration adds no JSON column to an existing table, so that does not apply. Keep it
that way.

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| Spotify changes the embed page shape | **Silent if parsed leniently.** An optional-chained reader yields 0 entries or blank titles, and the import "succeeds" with an empty or garbage playlist. | The parser requires every field it reads and throws a typed error naming the first missing one (NFR-1). A fixture test feeds the saved real page plus mutated copies (blob removed, `trackList` renamed, an entry without `uri`) and checks each throws. On Sync the stored entries are replaced only after a successful parse. |
| A wrong automatic match becomes installation-wide | **Silent.** The wrong song is downloaded for every user who imports that track, and nothing errors. | The REQ-4 thresholds are copied from `126`, which was measured. The `[verify]` corpus task measures them again on real playlists before close (REQ-4). REQ-8b gives the fix. Version-marker rejection runs in both directions: a live recording never matches a studio entry. |
| Correction applied to the wrong entry after a Sync shifted positions | **Silent.** Another track's shared match is overwritten for every user. | `spotifyTrackId` is a required argument and checked against the stored entry (Contract Freeze). A test fault-injects removing the check. |
| Comma inside an artist name ("Tyler, the Creator", "Earth, Wind & Fire") | Splitting the artist line on `, ` searches the wrong artist, and the entry reads `no_match` for a track MusicBrainz has. | The query uses the first segment, but scoring compares the normalized **whole line** and the first segment against the recording's artist credit and keeps the better score. A test covers both shapes. |
| Removal mark written for the wrong user, or not at all | **Silent.** A Sync re-adds an album the user removed (REQ-10b broken), or hides it from another user. | Marks are written inside `removeAlbum`/`removeArtist`'s existing transaction, keyed by the caller only. A test fault-injects dropping the `userId` filter. |
| A run dies mid-way (restart) and the claim stays held | Entries sit `PENDING` forever with no error. | The claim has a TTL refreshed per entry, `onApplicationBootstrap` releases leftover claims (as `125` does), and `musicPlaylist`/`syncMusicPlaylist` resume a `SYNCING` playlist whose claim is free (NFR-4). |
| Two runs of the same Spotify track from two playlists race on the shared match | Two `SpotifyTrackMatch` writes. A hand choice could be overwritten by an automatic one. | The automatic write is a create that tolerates `P2002` (re-read). It is never an update over `chosenByUser = true`. Only REQ-8b updates, and it always sets `chosenByUser`. |
| Music turned off mid-run keeps acquiring | Downloads start while music is off. | `acquireTrack` already calls `assertMusicEnabled()` and throws `type_disabled`. The run catches exactly that key, stops, and marks the playlist `FAILED` (REQ-13). |
| A 100-entry run starves interactive MusicBrainz searches | Users' searches hang behind the batch. | Both share the FIFO gate, and `125`'s 10-minute search cache softens it. The run makes at most one search plus one `addAlbum` (2–3 requests) per new entry. AC-16 checks this live. Accepted: minutes per large playlist. |
| An editorial playlist rotates weekly and each Sync acquires new songs | Disk grows. Not a bug. | It is manual Sync only (REQ-9). Nothing re-reads by itself. |

## Verification

```bash
bin/npm api run prisma:migrate
bin/cli api npx --no tsc --noEmit
bin/npm api test -- music-playlists spotify-embed musicbrainz music-library
bin/npm api run lint
bin/cli web npx --no tsc --noEmit
bin/npm web run lint
bin/comments api
bin/comments web
```

Do not run `bin/npm web run build` while the dev stack is up. It clobbers the dev `.next`.

**Corpus measurement (REQ-4, before close).**

1. Pick about 10 real public playlists across genres and languages, including one editorial
   playlist, one with live versions, and one with a comma in an artist name.
2. Record, per entry, the outcome of the automatic match against a hand-checked expected album.
3. Write the precision/recall into `spec.md` as an amendment, and adjust the thresholds there if the
   numbers disagree.

The corpus files live next to `126`'s, under `services/api/src/music-playlists/testing/`.

**Manual pass**, with music on, two users A and B, and the dev stack up:

1. A pastes an editorial playlist link with `?si=` (AC-1). The card reads `SYNCING`, the page fills
   on Actualizar, and the albums appear in Mi música → Álbumes (AC-2). `/downloads` shows only the
   playlist's tracks.
2. A 100-entry playlist shows the truncation notice. A 50-entry one does not (AC-3).
3. B imports a playlist sharing a track. The `api` debug log shows no recording search for it, and
   `bin/mysql -e 'select * from spotify_track_matches where spotifyTrackId="…"'` shows one row (AC-4).
4. A corrects a wrong entry through the dialog. B's Sync picks it up, and a second Sync keeps it
   (AC-4b). Calling the mutation with a `trackId` of an album A does not hold is refused (AC-4c).
5. Bad link (album URL), private playlist, and `open.spotify.com` blocked from the container
   (`docker compose exec api sh -c 'echo "0.0.0.0 open.spotify.com" >> /etc/hosts'`, revert
   after). Expect `playlist_url_invalid`, `playlist_not_found` and `playlist_unavailable`, with no
   rows written and a Sync leaving the entries intact (AC-5 to AC-7).
6. The saved-page fixture with the blob removed is covered by the parser test. The `api` log names
   the field and holds no body (AC-8).
7. Add the album of an unmatched entry by hand, then Sync. The entry turns `MATCHED` (AC-9).
8. Remove an entry on Spotify and Sync. The entry is gone and the album and file stay (AC-10).
   Remove an imported album and Sync. It is not re-added. Volver a agregar restores it, and B is
   unaffected (AC-10b). Remove the playlist, and the albums and downloads stay (AC-11).
9. Double import and double Sync start one run (AC-12). Run `docker compose restart api`
   mid-sync and open the page; it resumes to `READY` (AC-13).
10. B opens A's playlist URL (AC-14). Turn music off: import is refused and remove still works
    (AC-15).
11. During a fresh 100-entry run, the debug log shows MusicBrainz starts at least 1 100 ms apart,
    and a header search still answers (AC-16).
12. Capture the Spotify request with `docker compose exec api` plus a temporary log of outgoing
    headers in the adapter's test, or a request bin (AC-17). In a fresh browser profile, the first
    import shows the YouTube notice (AC-18).

## 0.2.0 — Album and track links

Everything above is implemented and unchanged. This section is the whole plan for the amendment
(REQ-1, REQ-14 to REQ-17, NFR-2, `importSpotifyLink`, AC-5 and AC-19 to AC-24).

### Approach

- **One more mutation, three kinds of link.** `importSpotifyLink(url)` parses the link into
  `{ kind, id }` and dispatches. `PLAYLIST` calls the existing import path and wraps its result.
  `ALBUM` and `TRACK` run synchronously inside the request (REQ-17) and return the album, plus the
  track for `TRACK`. `importMusicPlaylist` stays exactly as it is, playlists only. `web`'s bar
  switches to the new mutation; nothing else in `web` calls `importMusicPlaylist` afterwards, and it
  is kept, not removed, because removing a frozen operation is a contract change the spec did not
  make.
- **Reading.** The embed reader learns two more entity types. `embed/album/<id>` has the playlist
  shape (`name`, `subtitle` = artist line, `trackList`). `embed/track/<id>` is one entity with
  `title`, `artists[].name` and `duration`; its artist line is the names joined with `", "`, which
  `primaryArtist`'s `/,\s/u` split already handles. Same anonymous `GET`, same User-Agent, same
  typed shape errors and the same three error keys (NFR-1, NFR-2).
- **Album → release group.** `MusicBrainzClient` gains a fielded release-group search
  (`releasegroup:"<base title>" AND artist:"<first artist>"`) beside the free-text one `125` uses,
  through the same gate. A pure `chooseAlbumReleaseGroup` in `recording-match.ts` applies REQ-15:
  title and artist scores against the copied normalizer, version markers both ways (REQ-4's list
  plus the album markers `deluxe`, `remaster`/`remastered`, `anniversary`, `edition`), then REQ-4's
  order from step 2 on. Step 1 (`Official`) does not apply: a release-group search result carries
  no release status, and every release group MusicBrainz returns has at least one release. The
  result is then `addAlbum` and `acquireAlbum`, both unchanged. Nothing is stored about the Spotify
  album.
- **Track.** The run's per-entry core (shared match → recording search → `addAlbum` →
  `matchInEdition` → `recordMatch` → `acquireTrack`) is lifted out of
  `PlaylistRunService.processEntryUnguarded` into one method that takes a bare Spotify track
  (`spotifyTrackId`, `title`, `artistLine`, `durationMs`) and returns the matched track or throws a
  keyed error, without knowing about playlists. The run keeps its playlist bookkeeping (entry keys,
  removal-mark skip) around it; the track link calls it directly after deleting the caller's
  removal mark (REQ-16). One code path, so a track link and a playlist entry can never match the
  same Spotify track differently.
- **No-match params.** The two no-match keys raised by `importSpotifyLink` carry
  `params: { artist, name }` (contract). `web` builds the `/search` link from them with the
  existing `playlistEntrySearchHref`.

### Order of Work

| Step | Service | Why |
| :-- | :-- | :-- |
| 1 | `api` | The mutation, the reader, the release-group search and the refactor. |
| 2 | `web` | Codes against `spec.md`'s SDL; may start in parallel with step 1, live check waits for it. |
| 3 | `[docs]` | `graphql-contract.md` § 129, `services/api/CLAUDE.md`, `services/web/CLAUDE.md`, root `CLAUDE.md` row, `history.md`. |
| 4 | `[verify]` | AC-5 and AC-19 to AC-24 live. |

### Contract Freeze (0.2.0)

- **`SpotifyLinkImport` fields are filled by `kind`.** `PLAYLIST` fills `playlist` only; `ALBUM`
  fills `album` only; `TRACK` fills `album` and `track`. Do not fill `album` for a playlist.
- **`importMusicPlaylist` keeps refusing album and track links** with `playlist_url_invalid`. Only
  `importSpotifyLink` accepts them. Do not widen the old mutation.
- **The three existing keys keep their names.** Only their copy changes, in `api`'s English and in
  both `web` catalogs.
- **No-match params are `artist` and `name`**, verbatim from Spotify, on exactly
  `spotify_album_no_match` and `playlist_no_match` when raised by `importSpotifyLink`.

### Migrations

None. REQ-16 reuses `SpotifyTrackMatch` and `UserMusicPlaylistRemoval`; REQ-15 stores nothing.

### Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| The release-group choice picks the wrong album | **Silent.** A deluxe edition, a compilation typed as `Album`, or a same-named album by a namesake artist is registered and every track downloaded. | Version markers both ways, artist score ≥ 0.85, REQ-4's type order. A test feeds recorded release-group answers for both example albums plus a deluxe/standard pair and a namesake. The cost of a wrong pick is visible: the album page opens at once, and the user removes it. |
| The refactor changes what a playlist entry does | **Silent.** Entries that matched before stop matching, or the removal-mark skip is lost. | The extracted method is called by the run with the same arguments; the existing `playlist-run` tests and the 11-playlist corpus spec run unchanged and must stay green. The mark skip stays in the run, outside the shared method. |
| A synchronous request outlives the browser or proxy timeout | MusicBrainz 503s back off up to 31 s per request (`125`), so an album link can take minutes on a bad day; the server action dies while `api` keeps going. | `api` finishes regardless (registration and acquisition are idempotent; a re-paste is a no-op). `web` shows the button busy and, on a transport failure, the generic connection error; the album appears in the library anyway. Accepted, noted in REQ-17. |
| A track link bypasses the removal mark silently for a playlist | Not a failure: REQ-16 clears the mark on purpose. | A test asserts the mark is gone only for the caller and that the run still skips other users' marks. |

### Verification

```bash
bin/cli api npx --no -- tsc --noEmit -p tsconfig.json
bin/npm api test -- music-playlists spotify-embed musicbrainz
bin/cli web npx --no tsc --noEmit
bin/comments api
bin/comments web
```

Manual pass (music on, dev stack up):

1. Paste `open.spotify.com/artist/<id>`: refused, no row (AC-5).
2. Paste the *Follow the Cipher* album link: the album page opens, every track is in `/downloads`,
   `/music/playlists` unchanged (AC-19). Paste it again: nothing new (AC-20).
3. Paste a track link of a track MusicBrainz has, on an album not held: only that track acquired; a
   `spotify_track_matches` row exists (AC-21).
4. Paste a Peaceful Piano catalogue album (or any album MusicBrainz lacks): the no-match message and
   a `/search` link built from the Spotify artist and name, no row (AC-22).
5. Remove the album from step 3 and paste the track link again: back, acquired, mark gone (AC-23).
6. `spotify:album:<id>` and an `intl-es/track/` link; then music off → `type_disabled` (AC-24).
