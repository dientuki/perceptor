# M7 — Sync music to a phone connected to another PC (sketch, second stage)

Status: sketch, not a spec. Second stage: not started until M1–M6 work.
Depends on: M4 (a filed library).
Services: to be decided — likely a small client program on the other PC, plus api and web.

## Goal

From Perceptor, keep a phone's music in sync with the library (or with chosen artists, albums or
playlists), even though the phone is plugged into a different computer than the one running
Perceptor.

## The core problem

Perceptor runs on a server; the phone is connected by USB to another PC. Perceptor cannot see the
phone. Something has to run on that PC (or on the phone itself) and talk to Perceptor.

## Options to evaluate

1. **Desktop agent on the other PC**: a small program that registers with Perceptor, sees the phone
   over USB (MTP on Android, which is awkward on Linux; iPhone is far harder) and copies files.
2. **App or sync tool on the phone, no PC needed**: the phone pulls from Perceptor over the network
   (Wi-Fi), e.g. a Subsonic-compatible client with offline mode, or Syncthing pointed at an export
   folder. Simpler, and it skips the "other PC" entirely.
3. **Export folder + existing tool**: Perceptor builds a per-device folder (selected albums,
   converted to a phone-friendly format) and an existing sync tool on the PC copies it.

## Open questions

- Android, iPhone, or both?
- Is the "connected to another PC" part essential, or would a Wi-Fi sync from the phone itself be
  acceptable?
- What gets synced: everything, chosen artists/albums, playlists (M5)?
- Convert to a smaller format for the phone (M3's downward rule applies), or copy as is?
- Two-way (delete on the phone when removed in Perceptor), or copy-only?
