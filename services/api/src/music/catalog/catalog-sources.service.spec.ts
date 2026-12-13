import { DiscogsClient } from '@/clients/discogs/client';
import { ItunesClient } from '@/clients/itunes/client';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { SettingsService } from '@/settings/settings.service';
import { CatalogSourcesService } from './catalog-sources.service';

// This suite exists because a source switched off but still queried, or one left
// out when it should be on, raises nothing: results just carry (or lack) a
// catalog the administrator did not choose (Spec 140, REQ-2 REQ-3).
describe('CatalogSourcesService enabled sources', () => {
  function service(settings: Record<string, string>) {
    return new CatalogSourcesService(
      { getMap: () => Promise.resolve(settings) } as unknown as SettingsService,
      {} as MusicBrainzClient,
      {} as DiscogsClient,
      {} as ItunesClient,
    );
  }

  // Spec 142, REQ-11
  it('never sends a Spotify reference to another catalog', async () => {
    const untouched = {
      artist: jest.fn(),
      album: jest.fn(),
      albumsOfArtist: jest.fn(),
    };
    const catalog = new CatalogSourcesService(
      {} as SettingsService,
      {} as MusicBrainzClient,
      untouched as unknown as DiscogsClient,
      untouched as unknown as ItunesClient,
    );

    await expect(catalog.artist('SPOTIFY', '1')).rejects.toMatchObject({
      source: 'SPOTIFY',
    });
    await expect(catalog.albumsOfArtist('SPOTIFY', '1')).rejects.toMatchObject({
      source: 'SPOTIFY',
    });
    expect(untouched.artist).not.toHaveBeenCalled();
    expect(untouched.albumsOfArtist).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing stored', {}, ['MUSICBRAINZ', 'ITUNES']],
    [
      'a token stored',
      { discogs_token: 'abc' },
      ['MUSICBRAINZ', 'DISCOGS', 'ITUNES'],
    ],
    ['a blank token', { discogs_token: '  ' }, ['MUSICBRAINZ', 'ITUNES']],
    [
      'Discogs switched off with a token',
      { discogs_token: 'abc', music_catalog_discogs_enabled: 'false' },
      ['MUSICBRAINZ', 'ITUNES'],
    ],
    [
      'iTunes switched off',
      { music_catalog_itunes_enabled: 'false' },
      ['MUSICBRAINZ'],
    ],
  ])('with %s', async (_label, settings, expected) => {
    await expect(
      service(settings as Record<string, string>).enabledSources(),
    ).resolves.toEqual(expected);
  });
});
