import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { markRemovedForCaller } from '@/music/playlist-removal-marks';
import { PlaylistRunService } from './playlist-run.service';
import { PlaylistTrackResolver } from './playlist-track-resolver';

// A walk over a YouTube playlist re-registers an album the user removed from the library when
// the removal mark is not read through the entry's own key: the Spotify mark table never holds a
// video id, so the entry would look unmarked and the album would come back on every Sync with no
// error anywhere. This also pins that removing the album writes the YouTube mark, not only the
// Spotify one.
describe('PlaylistRunService over a YouTube entry', () => {
  const USER = 'user-1';
  const VIDEO = 'dQw4w9WgXcQ';

  function setup() {
    const fake = new MusicPrismaFake();
    const artist = fake.seed('musicArtist', { name: 'A' });
    const album = fake.seed('musicAlbum', { artistId: artist.id, title: 'T' });
    const track = fake.seed('musicTrack', { albumId: album.id });
    fake.seed('userMusicAlbum', { userId: USER, albumId: album.id });
    fake.seed('youtubeVideoMatch', {
      youtubeVideoId: VIDEO,
      trackId: track.id,
    });
    const playlist = fake.seed('userMusicPlaylist', {
      userId: USER,
      source: 'YOUTUBE',
      youtubePlaylistId: 'PL1',
      name: 'p',
      syncState: 'SYNCING',
    });
    fake.seed('userMusicPlaylistEntry', {
      playlistId: playlist.id,
      position: 0,
      youtubeVideoId: VIDEO,
      title: 't',
      artistLine: 'a',
      errorKey: null,
    });
    const resolver = {
      sharedMatch: jest.fn((key: { kind: string; id: string }) =>
        Promise.resolve(
          key.kind === 'youtube' && key.id === VIDEO
            ? { trackId: track.id, albumId: album.id, chosenByUser: false }
            : null,
        ),
      ),
      resolve: jest
        .fn()
        .mockResolvedValue({ trackId: track.id, albumId: album.id }),
    };
    const redis = {
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(1),
    };
    const run = new PlaylistRunService(
      fake as unknown as PrismaService,
      redis as unknown as RedisService,
      {} as MusicBrainzClient,
      {} as MusicRegistrationService,
      {} as MusicAcquisitionService,
      { assertMusicEnabled: jest.fn() } as unknown as MediaCapabilitiesService,
      resolver as unknown as PlaylistTrackResolver,
    );
    return { fake, album, playlist, resolver, run };
  }

  it('does not re-add an album removed from the library that a video matched', async () => {
    const { fake, album, playlist, resolver, run } = setup();

    await markRemovedForCaller(fake as never, USER, [album.id]);
    expect(
      fake.rows('userMusicPlaylistYoutubeRemoval', {
        userId: USER,
        youtubeVideoId: VIDEO,
      }),
    ).toHaveLength(1);
    fake.tables.userMusicAlbum.length = 0;

    await run.runClaimed(playlist.id);

    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(
      fake.rows('userMusicPlaylist', { id: playlist.id })[0].syncState,
    ).toBe('READY');
  });

  it('resolves the entry when it carries no removal mark', async () => {
    const { playlist, resolver, run } = setup();

    await run.runClaimed(playlist.id);

    expect(resolver.resolve).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ key: { kind: 'youtube', id: VIDEO } }),
    );
  });
});
