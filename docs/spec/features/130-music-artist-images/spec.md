---
title: Music artist images
spec_version: 0.1.0
author: Juan "Dientuki" Farias
created_at: 2026-12-01
last_updated: 2026-12-01
status: Implemented
services: [api, web, infra]
---

# SPEC: Music artist images (`spec.md`)

## Context & Goal

Since `125-music-catalog`, a registered music artist is a MusicBrainz record and nothing more: a
name, a sort name, a type, a country and genres. MusicBrainz holds no images, and the Cover Art
Archive that gives every album its cover (`MusicAlbum.coverUrl`, `services/api/src/music/cover.ts`)
covers releases only. So every artist in "Mi música" (`/music`, artist view) is drawn by `web`'s
`components/music/ArtistCard.tsx` as a grey square with a microphone icon, and the artist page
(`/music/artists/[id]`) has no image at all. In a library of dozens of artists, every card looks
the same.

Two public services index artist artwork by the same MusicBrainz artist id (MBID) Perceptor
already stores on `MusicArtist.mbid`, so no name search and no matching is needed. **fanart.tv**
(`webservice.fanart.tv/v3/music/<mbid>`) carries the band logos (`hdmusiclogo`, the older
`musiclogo`) and artist photos (`artistthumb`). It is the source Jellyfin, Kodi and Lidarr use, and
it asks for one API key per application, the same shape as Perceptor's OpenSubtitles key (`107`).
**TheAudioDB** (`artist-mb.php?i=<mbid>`) carries `strArtistLogo` and `strArtistThumb` with a
public free key, with less coverage than fanart.tv, so it serves as a fallback.

Once this ships, `api` looks up an artist's logo and thumb once, in the background, when the
artist is registered (whatever path registered it: search, an album, a Spotify import), and
stores the two image URLs on the artist. The browser loads them directly from those hosts, as it
already does for album covers. No page view ever makes `api` call an external service. Older
artists are filled in once at boot, and an opt-in monthly re-check catches artwork uploaded later.
This touches the **Search catalog / Register title** stage for music (`api`'s `src/music/`, a new
client under `src/clients/`), the published `api` image's secret wiring (`infra`), and `web`'s
artist card and artist page.

## Requirements

### Functional Requirements

- [ ] **REQ-1 (Lookup on registration)**: When an artist is registered (a new `MusicArtist` row,
      from any registration path), `api` must look up its images in the background. Registration
      must never wait for, or fail because of, that lookup.
- [ ] **REQ-2 (Two kinds, two sources)**: The lookup must resolve two images, independently: a
      **logo** and a **thumb**. Each kind is taken from fanart.tv first and, only when fanart.tv has
      none of that kind, from TheAudioDB. TheAudioDB is not asked when fanart.tv already supplied
      both.
- [ ] **REQ-3 (Choosing among fanart.tv images)**: For the logo, fanart.tv's `hdmusiclogo` must
      be preferred over `musiclogo`. Within one list, the image with the most likes wins, and a tie
      goes to the first one listed. The thumb comes from `artistthumb` by the same rule.
- [ ] **REQ-4 (Stored as URLs)**: `api` must store each image as the URL the source returned and
      never download or copy the image itself. An artist with no image of a kind stores nothing for
      that kind.
- [ ] **REQ-5 (Exposed on the artist)**: `MusicArtist` must expose the two URLs (see the contract
      delta), everywhere a `MusicArtist` is returned, including the library page's artist view.
- [ ] **REQ-6 (Artist card)**: `web`'s artist card must show the thumb; with no thumb, the logo;
      with neither, the existing microphone placeholder.
- [ ] **REQ-7 (Artist page)**: The artist page must show the logo in its header, with the
      artist's name kept as the page heading's accessible text. With no logo, it must show the
      thumb beside the name. With neither, it must show the name as text only, as today.
- [ ] **REQ-8 (Broken image)**: When a stored URL fails to load in the browser (the source deleted
      the image), `web` must fall back to the next option of REQ-6/REQ-7 instead of showing a broken
      image.
- [ ] **REQ-9 (Boot backfill)**: At boot, `api` must look up every artist whose images were never
      looked up (every artist registered before this feature), in the background, without delaying
      the health check.
- [ ] **REQ-10 (Monthly re-check)**: A new scheduled task, `refresh_artist_images`, opt-in and off
      by default like every other scheduled task, must re-look-up each artist that is missing the
      logo or the thumb and whose last completed lookup is at least 30 days old. An artist that has
      both images is never looked up again by it. A re-check may add an image that was missing. It
      must never clear an image already stored.
- [ ] **REQ-11 (Project key)**: fanart.tv must be called with Perceptor's own project API key,
      one per application and never one per user, read the way `OPENSUBTITLES_API_KEY` is read
      (`107`): the `FANART_API_KEY` environment variable in development, else a file baked into the
      published `api` image from a GitHub Actions secret. Without a key, fanart.tv is skipped and
      TheAudioDB alone is asked.
- [ ] **REQ-12 (Personal key)**: An admin may enter their own fanart.tv personal key in a new
      Setting, `fanart_client_key` (Settings → Música, kind `secret`, empty by default). When set,
      it is sent with every fanart.tv request alongside the project key. When empty, nothing changes.
- [ ] **REQ-13 (Music disabled)**: With `music_enabled` off, no lookup of REQ-1, REQ-9 or REQ-10
      may run.

### Non-Functional & Operational Requirements

- [ ] **NFR-1 (No per-view calls)**: No GraphQL query may cause an external request. Every image
      call happens in REQ-1, REQ-9 or REQ-10 only (deployment scale: conserve external API calls).
- [ ] **NFR-2 (Pacing)**: Lookups run one at a time. Requests to TheAudioDB must stay within its
      free-key limit (30 requests per minute at the time of writing, so at least 2 s apart). The
      boot backfill must not burst through hundreds of artists at once.
- [ ] **NFR-3 (What counts as a completed lookup)**: A lookup is completed, and its time recorded,
      only when every source it asked answered definitively: an image list, an empty one, or "no
      entry" (fanart.tv's 404, TheAudioDB's `artists: null`). A timeout, a network error, a 5xx or
      a rejected key (401/403) leaves the artist as not looked up, so the next boot or sweep tries
      again. It is logged and never surfaced to a user.
- [ ] **NFR-4 (Key confidentiality)**: Neither the project key nor `fanart_client_key` may appear
      in a log line, a GraphQL response other than the admin `settings` query's existing handling of
      `secret` values, or a URL returned to `web`. The stored image URLs must not carry a key.
- [ ] **NFR-5 (Image hosts)**: `web` must allow exactly the image hosts the two sources serve from
      (fanart.tv's asset host and TheAudioDB's image host; the plan confirms the current hostnames),
      the same way `coverartarchive.org` is allowed today. A stored URL on any other host must not
      be rendered.
- [ ] **NFR-6 (Release guard)**: `release.yml` must refuse to publish an `api` image when the
      `FANART_API_KEY` secret is empty, as it does for `OPENSUBTITLES_API_KEY`, and only the `api`
      leg receives it, through a BuildKit secret mount.
- [ ] **NFR-7 (TheAudioDB key)**: TheAudioDB is called with its published free key, not a
      Setting. The plan confirms the current value, which TheAudioDB has changed before.
- [ ] **NFR-8 (Privacy)**: Hotlinking means the viewer's browser contacts fanart.tv and TheAudioDB
      when it renders an artist, exactly as it already contacts the Cover Art Archive for album
      covers. This is accepted. No user data is sent to either service by `api` beyond the MBID and
      the keys.

## GraphQL Contract Delta

Two nullable fields on the existing `MusicArtist` type:

```graphql
type MusicArtist {
  # … existing fields unchanged …

  """Band logo URL (fanart.tv, else TheAudioDB), null when none is known (spec 130, REQ-2)."""
  logoUrl: String

  """Artist photo URL (fanart.tv, else TheAudioDB), null when none is known (spec 130, REQ-2)."""
  thumbUrl: String
}
```

One new Settings key in the existing key vocabulary, read and written through the existing
`settings` / `updateSettings(entries: [SettingInput!]!)` operations:

| Key | Kind | Default | Who |
| :-- | :-- | :-- | :-- |
| `fanart_client_key` | `secret` | `''` | admin |

The scheduler's existing operations gain one task id, `refresh_artist_images`, with its
`schedule_refresh_artist_images_enabled` (default `false`) and `schedule_refresh_artist_images_cron`
keys, derived the same way as every other task's.

No new query, mutation or error. Every image failure is absorbed in `api` (NFR-3). `web` reads two
nullable strings and treats `null` and a failed load the same way (REQ-6 to REQ-8).

| Condition | HTTP / GraphQL error | Message the user sees |
| :-- | :-- | :-- |
| None. A missing image is `null`, not an error. | — | — |

## Data Model Changes

| Model | Change | Nullable / default | Backfill needed? |
| :-- | :-- | :-- | :-- |
| `MusicArtist` | add `logoUrl String? @db.VarChar(512)` | nullable, no default | Yes, by lookup at boot (REQ-9), not by migration |
| `MusicArtist` | add `thumbUrl String? @db.VarChar(512)` | nullable, no default | same |
| `MusicArtist` | add `imagesCheckedAt DateTime?` (last completed lookup, NFR-3) | nullable, no default | `null` for every existing row is what marks it for REQ-9 |
| `Setting` (seed) | add `fanart_client_key` | `''` | seeded by the production seed |

## Acceptance Criteria

- [ ] **AC-1**: Given `FANART_API_KEY` is set and music is enabled, when a user registers an artist
      that fanart.tv has a logo and a thumb for (e.g. Radiohead), then within a minute the
      `music_artists` row has `logoUrl` and `thumbUrl` on fanart.tv's asset host and
      `imagesCheckedAt` set, and its card in `/music` shows the photo.
- [x] **AC-2**: The artist page of AC-1's artist shows the band logo in the header, and a screen
      reader still reads the artist's name as the heading. *(Verified 2026-12-01: LukHash's page shows TheAudioDB's logo; the name is the `sr-only` `h2` heading. The page never had an `h1`.)*
- [ ] **AC-3**: Given an artist fanart.tv has `musiclogo` but no `hdmusiclogo` for, then `logoUrl`
      is the `musiclogo` with the most likes.
- [ ] **AC-4**: Given an artist fanart.tv has no entry for (404) but TheAudioDB has a logo for,
      then `logoUrl` is on TheAudioDB's image host and the API logs show one TheAudioDB request for
      that artist.
- [ ] **AC-5**: Given an artist neither source has anything for, then `logoUrl` and `thumbUrl` are
      `NULL`, `imagesCheckedAt` is set, the card shows the microphone placeholder and the artist
      page shows the name as text, with no broken image anywhere.
- [ ] **AC-6** (failure): Given fanart.tv is unreachable (e.g. its host blocked from the `api`
      container), when an artist is registered, then registration succeeds, the artist appears in
      `/music` with the placeholder, `imagesCheckedAt` stays `NULL`, the `api` log names the
      failure without the key, and after unblocking and restarting `api` the boot backfill fills
      the images.
- [ ] **AC-7** (failure): Given `FANART_API_KEY` is unset in development, when an artist is
      registered, then no request goes to fanart.tv, TheAudioDB is asked, and registration
      succeeds.
- [x] **AC-8** (failure): Given a stored `thumbUrl` whose image no longer exists (edit the row to a
      404ing URL on the same host), then the card falls back to the logo, or to the placeholder
      when there is no logo, with no broken-image icon. *(Verified 2026-12-01: a 404ing thumb on the card fell back to the logo; a 404ing logo on the page fell back to the thumb beside the name; with both `NULL`, the microphone and plain name showed. No broken image anywhere.)*
- [x] **AC-9**: Given artists registered before this feature, after the upgrade boots, every one
      of them has `imagesCheckedAt` set within a few minutes (allowing for NFR-2's pacing), and
      the `api` container's health check went green without waiting for that. *(Verified 2026-12-01: the one pre-existing artist, LukHash, was stamped by the boot backfill, and `api` reported healthy, since the backfill does not block startup.)*
- [x] **AC-10**: Given `refresh_artist_images` enabled and an artist with no logo whose
      `imagesCheckedAt` is 31 days old, when the task runs, that artist is looked up again. An
      artist with both images, and one checked 10 days ago, is not. A run never sets an existing URL
      to `NULL`. *(Verified 2026-12-01 through Run now: a complete, fresh artist processed 0. With no logo and checked 31 days ago, the artist was looked up again: its logo was refilled and its thumb kept. With no logo and checked 10 days ago, it was left untouched.)*
- [ ] **AC-11**: Given `music_enabled` off, when `api` boots with unchecked artists, no request
      goes to fanart.tv or TheAudioDB.
- [ ] **AC-12**: Given an admin saves a `fanart_client_key` in Settings → Música, the next fanart.tv
      request carries it as `client_key`. The value appears in no log line and in no `MusicArtist`
      URL.
- [ ] **AC-13**: A release run with the `FANART_API_KEY` secret empty fails the `api` build leg
      with an error naming the secret, and the published `api` image contains the key file only
      when the secret is set.
- [x] **AC-14**: `bin/npm api run test` covers the source choice (REQ-2/REQ-3), the
      completed-versus-retry rule (NFR-3) and the never-clear rule (REQ-10), each with a failing
      case. *(Verified 2026-12-01: the fanart `select`/`client`, `artist-images.service` and `refresh-artist-images` specs, 2602 tests green.)*

## Out of Scope

- **Backgrounds, banners, CD art and album artwork from fanart.tv.** Only the logo and the thumb
  were asked for. Album covers stay on the Cover Art Archive.
- **Downloading or serving images from Perceptor.** URLs are hotlinked like album covers (REQ-4).
  Local copies would need storage, a serving route and cleanup on removal, for a cosmetic gain.
- **Images on artist search results.** A search result is not registered and has no stored URL.
  Fetching on search would be a per-view external call (NFR-1).
- **Writing `logo.png` / `folder.jpg` into the music library.** Jellyfin and Plex fetch their own
  artist artwork from the same sources. Writing into the library is also governed by Article XII.
- **A per-artist Refresh button or choosing among several logos by hand.** The monthly re-check
  covers new uploads. A manual pick would need a picker UI and a stored override, which can be a
  later spec if the automatic choice proves wrong often.
- **Spotify artist images.** The embed page Perceptor reads (`129`) is for playlists, albums and
  tracks, and artist links are refused.
