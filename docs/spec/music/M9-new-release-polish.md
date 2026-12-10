# M9 — New release watch follow-ups (sketch)

Status: sketch, not a spec.
Depends on: M8 (`155-music-new-release-watch`).
Services: api, web.

## Goal

Rough edges noticed while implementing and verifying `155`. None of them blocks it.

## Items

### The "not a new release" error is never readable

Ticking an album that has just stopped being new is refused with `error.music.not_new_release`, but
the refresh that follows removes the card, and the message goes with it.

### Carousel card layout

The check sits between the cover and the title. With the `acquire_music` task off, the orange hint
repeats on every card and wraps to three lines.

### Failing albums can hold back newer ones

The sweep takes at most 10 albums per run, oldest first. Ten that fail every time keep the whole
quota until they leave the 30-day window.

### Tracklist re-read versus MusicBrainz enrichment

Rewriting the tracklist of an Apple or Spotify album clears its MusicBrainz ids and runs the
enrichment again. If that run fails, the album is left without them, and nothing guards against an
enrichment already in progress.

### Smaller ones

- A partial release date (year or month only) reads "Próximamente" until its whole period passes.
- The carousel also shows above the TMDB key onboarding on the home page.

## Open questions

- Hint when the task is off: once above the carousel instead of per card?
- Failing albums: a retry limit, or newest first?
