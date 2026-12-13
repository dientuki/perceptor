import { PrismaService } from '@/prisma/prisma.service';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { EmbedAlbum, parseEmbedAlbum } from '@/clients/spotify-embed/parse';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { CatalogAlbum } from '@/music/catalog/types';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { SpotifyAlbumRegistrar } from './spotify-album-registrar';

const SPOTIFY_ID = '564QhHk9uWBLfCSG1guclu';

function entry(artistLine: string, index: number) {
  return {
    spotifyTrackId: `track${index}`,
    title: `Track ${index}`,
    artistLine,
    durationMs: 200000,
  };
}

// This suite exists because Spotify's own artist separator, a comma followed by
// U+00A0, is erased when the credit is stored: split too late, "Seal, Mikey
// Dread" is one artist forever, and split on any comma, "Earth, Wind & Fire"
// becomes two. A Various Artists album stored without the flag is filed under an
// artist folder. None of them raises (Spec 154, REQ-2 REQ-4b REQ-10).
describe('SpotifyAlbumRegistrar', () => {
  async function register(page: EmbedAlbum): Promise<CatalogAlbum> {
    let content: CatalogAlbum | undefined;
    const registrar = new SpotifyAlbumRegistrar(
      {
        musicAlbum: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService,
      {
        album: jest.fn().mockResolvedValue(page),
        albumPage: jest
          .fn()
          .mockResolvedValue({ releaseDate: '2004-02-03', artistId: 'x' }),
      } as unknown as SpotifyEmbedClient,
      {
        isEnabled: jest.fn().mockResolvedValue(false),
      } as unknown as CatalogSourcesService,
      {
        searchAlbumReleaseGroups: jest.fn().mockResolvedValue([]),
      } as unknown as MusicBrainzClient,
      {
        findAlbumId: jest.fn().mockResolvedValue(null),
        findArtistId: jest.fn().mockResolvedValue(null),
        addSpotifyAlbum: jest.fn((written: CatalogAlbum) => {
          content = written;
          return Promise.resolve({ id: 1 });
        }),
      } as unknown as MusicRegistrationService,
    );
    await registrar.register(SPOTIFY_ID, 'user-a');
    return content!;
  }

  const page = (artistLine: string, ...lines: string[]): EmbedAlbum => ({
    name: '50 First Dates',
    artistLine,
    entries: lines.map(entry),
    coverUrl: null,
  });

  it('splits a track on the separator Spotify writes between its own artists', async () => {
    const content = await register(
      page('Various Artists', 'Seal, Mikey Dread'),
    );

    expect(content.tracks[0].artists.map((artist) => artist.name)).toEqual([
      'Seal',
      'Mikey Dread',
    ]);
    expect(content.tracks[0].artistCredit).toBe('Seal, Mikey Dread');
  });

  it('keeps a name that holds an ordinary comma whole', async () => {
    const content = await register(
      page('Various Artists', 'Earth, Wind & Fire'),
    );

    expect(content.tracks[0].artists).toEqual([
      {
        name: 'Earth, Wind & Fire',
        mbid: null,
        source: 'SPOTIFY',
        sourceId: null,
      },
    ]);
  });

  it.each([
    ['Various Artists', true],
    ['The Offspring', false],
  ])(
    'derives the flag from the album artist line %s',
    async (artistLine, expected) => {
      expect(
        (await register(page(artistLine, 'Wayne Wonder'))).compilation,
      ).toBe(expected);
    },
  );

  it('keeps a track Spotify marks unplayable', () => {
    const entity = {
      type: 'album',
      name: '50 First Dates',
      subtitle: 'Various Artists',
      trackList: [
        {
          uri: `spotify:track:${SPOTIFY_ID}`,
          title: 'Amber',
          subtitle: '311',
          isPlayable: false,
        },
      ],
    };
    const data = JSON.stringify({
      props: { pageProps: { state: { data: { entity } } } },
    });

    const parsed = parseEmbedAlbum(
      `<script id="__NEXT_DATA__">${data}</script>`,
    );

    expect(parsed.entries).toHaveLength(1);
  });
});
