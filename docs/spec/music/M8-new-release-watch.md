# M8 — Watching registered artists for new releases (sketch)

Status: sketch, not a spec.
Depends on: M1; M2 for automatic acquisition.
Services: api, web.

## Goal

The reason artists are registered like series: when a registered artist releases something new,
Perceptor notices, and optionally downloads it, the way `refresh_shows` (`074`) picks up a new
season and `acquire_episodes` (`073`) fetches aired episodes.

## In scope

- A scheduled, opt-in task (`refresh_artists`) re-reading each registered artist's discography from
  its catalog (Spotify, or MusicBrainz for artists not on Spotify), creating new albums and never
  deleting existing ones.
- A per-owner "download automatically" switch on the artist (like `autoAcquire`, `109`), off by
  default; with it on, an opt-in `acquire_music` sweep acquires new albums through M2.
- New releases visible in the existing `/calendar` (`062`) by release date.

## Open questions

- Cadence: weekly? Monthly for an inactive artist, like ended series in `074`?
- Which release types trigger: albums only, or singles and EPs too (which later reappear on the
  album, downloading the same track twice)?
- Pre-release: register an announced album with a future date and acquire it on release day?
