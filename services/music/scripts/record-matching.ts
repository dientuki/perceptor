import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TrackQuery } from '../src/match/candidate';
import { searchYoutubeMusic } from '../src/match/search';
import type { MatchingFixture } from './matching-fixture';

type AlbumInput = { album: string; artist: string; releaseId?: string; tracks: TrackQuery[] };

function slug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function main() {
  const [inputPath] = process.argv.slice(2);
  if (!inputPath) {
    console.error('usage: record-matching <albums.json>');
    process.exit(2);
  }
  const albums = JSON.parse(readFileSync(inputPath, 'utf8')) as AlbumInput[];
  const dir = join(__dirname, '..', 'fixtures', 'matching');
  for (const album of albums) {
    const file = join(dir, `${slug(album.artist)}-${slug(album.album)}.json`);
    if (existsSync(file)) {
      console.log(`[record] ${file} exists, skipped`);
      continue;
    }
    const fixture: MatchingFixture = {
      artist: album.artist,
      album: album.album,
      musicbrainzReleaseId: album.releaseId ?? null,
      recordedAt: new Date().toISOString().slice(0, 10),
      note: '',
      tracks: [],
    };
    for (const track of album.tracks) {
      const candidates = await searchYoutubeMusic(track);
      console.log(`[record] ${track.artistName} - ${track.trackTitle}: ${candidates.length} candidates`);
      fixture.tracks.push({ track, candidates, acceptable: [], note: '' });
    }
    writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
    console.log(`[record] wrote ${file}`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
