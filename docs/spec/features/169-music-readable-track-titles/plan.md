---
title: Readable music track titles and artist names — Implementation Plan
spec_version: 0.1.0
last_updated: 2026-12-15
status: Implemented
---

# PLAN: Readable music track titles and artist names (`plan.md`)

## Approach

This is `144` 0.2.0's hand album title applied to two more columns, plus a converter. The split
between an effective value and a catalog value is already established: `album-title.ts`'s
`effectiveAlbumTitle` and `rows.ts`'s `toMusicAlbum` (`title` effective, `catalogTitle` raw). This
feature adds `MusicTrack.titleOverride` and `MusicArtist.nameOverride` and follows the same rule:
**every matcher already reads the raw Prisma column, so it stays untouched**. Only the places that
show, tag or path a name switch to the effective value. The plan therefore lists those places
explicitly. Anything not listed keeps the catalog value, which is the safe default.

The conversion runs in `api` with two npm packages, measured on 2026-12-15 against album 4392's 41
Japanese titles (see Risks):

- `kuromoji` 0.1.2 (Apache-2.0): a Japanese morphological analyser with its IPADIC dictionary in
  the package. It gives kanji their reading (敏感 → ビンカン) and splits words.
- `wanakana` 5.3.1 (MIT): kana to romaji.

`npm audit --omit=dev` over both reports 0 vulnerabilities. The dictionary is about 40 MB on disk
and about 90 MB of heap once loaded, built in about 0.8 s. It is loaded **for each
`musicReadableNames` request and dropped afterwards**, never kept: the button is pressed rarely,
and the host is small (memory `deployment-scale`).

The letters are deterministic. Word breaks are not: kuromoji treats a katakana run such as
ソウゲンノカゼ as one unknown word, and splits the same run in hiragana wrongly half the time
(そう|げん, き|ぼう). The measured rule that works best splits on the particles ノ and ヲ first,
then uses kuromoji inside each piece only to break before a known content word of two or more kana,
and treats a trailing に/と/で as a particle. It matches the video's spelling exactly in 20 of 41
titles, and 37 of 41 have the same letters. The four with different letters are the video's own
mistakes (`Atatakai` for アタタカナ, `Asayaka` for アザヤカ, `Chikaduku` for チカヅク). This is why
REQ-3 makes the owner review every row: the proposal is a draft.

The retag of filed tracks reuses `154`'s owed-retag mark (`MusicAlbum.retagOwedAt`/
`retagOwedById`, swept every minute by `music-owed-retag.service.ts`). `168` already marks albums
that way from `music-artist-merge.service.ts`'s private `owe()`. That method moves to a shared
helper, and both `168` and this feature call it. A mark is used for the saved album too, not a
direct `createRetag`: an artist rename touches many albums, and one path for all of them is
simpler than two. REQ-10's refusal is still answered at save time, by checking the saved album's
`busyReason` in the same transaction.

Alternative considered: keep the dictionary loaded after the first use. Rejected: it holds about
90 MB of heap for the life of the process, for a button pressed a few times per album.

## Order of Work

| Step | Service | Why it must come here |
| :-- | :-- | :-- |
| 1 | `api`: migration, dependencies, converter, effective-value helpers, query and mutation, `schema.gql` | owns the schema; `web` retypes the SDL by hand |
| 2 | `api`: switch every display, tag and path site to the effective value | independent of `web`, but must land before the manual pass |
| 3 | `web`: types, actions, the button and its table, the two-line title, the catalog name in torrent searches | consumes step 1's SDL |
| 4 | `[docs]`: `docs/spec/graphql-contract.md` gains the 169 delta | after the SDL is generated |
| 5 | verify, then the manual pass on album 4392 | needs everything |

Step 3 can start against the frozen delta while steps 1 and 2 are in flight. It cannot be verified
until step 1 lands.

## Contract Freeze

The `## GraphQL Contract Delta` in `spec.md` is frozen as of this approval. Things an implementer
will want to change and must not:

- **`MusicTrack.title` and `MusicArtist.name` change meaning to the effective value.** Every
  consumer that sends a name back to a *search* must read `catalogTitle`/`catalogName` instead:
  `web`'s album and artist torrent searches (`SearchMusicTorrentModal`'s `artistName`), as the album
  title already does with `catalogTitle`. Leaving `name` there gives no error: the torrent search
  silently queries the romaji.
- **`musicReadableNames` lists only Japanese names.** `web` must not filter again or show the
  readable ones as rows.
- **A save is all or nothing**, tracks and artists together in one transaction. `web` does not split
  it into two calls.
- **`hasJapaneseNames` comes from `api`.** `web` must not run its own script test: REQ-1's set of
  scripts lives in one place.
- **Proposals are drafts.** `api` never writes a proposal; only `setMusicReadableNames` writes.

## Migrations

One migration, `api`'s, `<timestamp>_music_readable_names`:

1. `music_tracks` + `titleOverride VARCHAR(1024) NULL`.
2. `music_artists` + `nameOverride VARCHAR(512) NULL`.

No backfill: every row reads its catalog value until an owner saves. Reversible by dropping both
columns, which loses the saved readable names and nothing else (file tags already written keep
them until the next retag).

## Risks

| Risk | How it fails | Mitigation |
| :-- | :-- | :-- |
| A matcher reads the effective value | YouTube, torrent or MusicBrainz searches with romaji and finds nothing or the wrong thing; no error anywhere | matchers read raw Prisma columns and are not touched; the effective value is produced only in the listed display, tag and path sites; an `api` test asserts that `MusicTrackDownloadDetails` and the torrent artist query still carry the catalog values after a save (NFR-3) |
| `web` sends the effective artist name to a torrent search | the artist page's default query becomes `Touma Hitoshi` | Contract Freeze above; `web` plan names both call sites |
| A path or tag site is missed | a file is filed with the Japanese title although the page shows romaji | `music-file-tags.ts` and `music-library-paths.service.ts` are the only two builders the filing and the retag use; a test on each (NFR-3) |
| The dictionary is kept in memory | about 90 MB of heap held for the life of `api` | the tokenizer is built inside the request and not stored on the service; a test asserts a second call builds it again |
| The dictionary is missing in the `prod` image | the button answers a 500 | the package is a production dependency and ships its `dict/` folder; the manual pass runs on the `prod` image |
| Wrong word breaks or kanji readings | a proposal reads oddly | it is a draft the owner edits (REQ-3); the converter's test pins all 41 outputs for album 4392, with the measured differences from the video recorded, so a change in behaviour shows as a test diff |
| A renamed artist's other albums are busy | their tags lag | the owed-retag sweep waits for each album to be idle, as it already does for `163`/`168` |
| `168` merges two rows with readable names | one name silently lost | REQ-8: the survivor keeps its own, else takes the other's; covered in `music-artist-merge.service.spec.ts` |

## Verification

```bash
bin/cli api npx --no -- tsc --noEmit
bin/npm api run test
bin/comments api
bin/audit api
bin/cli api npx prisma migrate status
bin/cli web npx --no -- tsc --noEmit
bin/cli web node scripts/check-messages.mjs
bin/comments web
```

Manual pass, dev stack. Dev music files under `Music-dev` (check Settings → Música). Register
album 4392's release group on dev and acquire one or two tracks first so a filed file exists:

1. AC-1: the album page shows "Convertir a legible" beside the title header. An all-Latin album
   shows none.
2. AC-2: press it. 41 tracks and `藤間仁` are listed with the expected proposals. The browser's
   network panel and `docker compose logs api --since 2m` show no outside request.
3. AC-3/AC-4: save. Check the album page, `/downloads`, artist 302's page, and
   `bin/mysql -e 'select position, title, titleOverride from music_tracks where albumId=<id> limit 3'`.
   Acquire a Japanese track and check in `docker compose logs music` that it searched with the
   catalog title.
4. AC-5/AC-6: a track filed after the save has `Sougen no Kaze` in its file name. A track filed
   before keeps its name, and after the owed retag runs (within a minute) its tags read the readable
   values, checked with `ffprobe -show_format`.
5. AC-7/AC-8: empty a row and save, then press "Volver a buscar en MusicBrainz" and "Actualizar
   discografía". The readable values stay.
6. AC-9/AC-10: save during a retag. Then send `setMusicReadableNames` by hand with another album's
   track and with an artist the album does not credit. All three are refused and change nothing.
7. Run steps 1 and 2 once on the `prod` image (`bin/prod`), to prove the dictionary ships.
