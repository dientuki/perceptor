// Defends against the global ValidationPipe ({ whitelist: true }) stripping every
// property of an input class that carries no class-validator decorator: the report
// then arrives with no entries and the playlist read fails for good, with no error
// in unit tests that skip the pipe.
import { ValidationPipe } from '@nestjs/common';
import { YoutubePlaylistReadInput } from './youtube-playlist-read.entity';

describe('YoutubePlaylistReadInput through the global ValidationPipe', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true });

  it('keeps the title and every entry field', async () => {
    const out = (await pipe.transform(
      {
        youtubePlaylistId: 'PLabc',
        title: 'Ghostlights',
        ownerName: null,
        coverUrl: null,
        entries: [
          {
            position: 1,
            videoId: 'vid00000001',
            title: 'Mystery of a Blood Red Rose',
            artistLine: 'Avantasia',
            artistIsMusicArtist: true,
            durationMs: 240000,
          },
          {
            position: 2,
            videoId: '',
            title: 'Unavailable',
            artistLine: 'Avantasia',
            artistIsMusicArtist: false,
            durationMs: null,
          },
        ],
        truncated: false,
      },
      { type: 'body', metatype: YoutubePlaylistReadInput },
    )) as YoutubePlaylistReadInput;

    expect(out.title).toBe('Ghostlights');
    expect(out.entries).toHaveLength(2);
    expect(out.entries[0]).toMatchObject({
      position: 1,
      videoId: 'vid00000001',
      title: 'Mystery of a Blood Red Rose',
      artistLine: 'Avantasia',
      artistIsMusicArtist: true,
      durationMs: 240000,
    });
    expect(out.entries[1].videoId).toBe('');
    expect(out.truncated).toBe(false);
  });
});
