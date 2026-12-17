---
title: Music album de-duplication — 0.4.0 manual pass (dev stack)
last_updated: 2026-12-17
status: Done            # AC-14, AC-15, AC-17, AC-18 seen; AC-16 skipped by the author; AC-13 needs ptor
---

# 0.4.0 manual pass (T019)

This installation's dev stack, artist 990010 (The Seatbelts). Nothing acquired.

| AC | Result |
| :-- | :-- |
| AC-14 | Seen. After the boot pass one `COWBOY BEBOP Tank! the! Best!` row (990131) holds editions `1521448872` and `1522249883`; alias `ea45e38c-6882-30e2-b58b-a85945c700b6` is on it and its `mbid` is set; its 12 tracks are unchanged. |
| AC-15 | Seen. One Knockin' row (990130) holds editions `489778026`, `1521444530` and `1869537396`; alias `d717a824-…` is on it; 24 tracks unchanged. `mbid` is still null there (the MusicBrainz match runs on its own schedule). |
| AC-16 | Not run: unfollowing deletes the artist's albums from the dev library, so it needs the author's OK. |
| AC-17 | Seen in the UI: searching "Cowboy Bebop Tank The Best" lists the Apple result `1522249883` with a Go link to `/music/albums/990131`, the existing row, and no Add button. |
| AC-18 | Seen. The first run (hot reload) failed on a `PrismaClientValidationError` and wrote no marker; after the fix the pass folded and wrote `music_album_apple_dedup_done_at`; the next boot logged "Apple album normalization already ran". Two started rows skipped is a unit test. |

A pre-pass backup of the music tables and `settings` is in the session scratchpad
(`dev-music-before.sql`).
