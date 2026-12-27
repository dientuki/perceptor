import { Prisma } from '@prisma/client';
import { MbReleaseGroup, MbRecording } from '@/clients/musicbrainz/types';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { EmbedAlbum, EmbedEntry } from '@/clients/spotify-embed/parse';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from '@/music-acquisition/testing/music-harness';
import { MusicPlaylistsService } from './music-playlists.service';
import { SpotifyLinkKind } from './entities/spotify-link-import.entity';
import { SpotifyLinkService } from './spotify-link.service';
import { PlaylistTrackResolver } from './playlist-track-resolver';
import { SpotifyAlbumRegistrar } from './spotify-album-registrar';
import { AppleTrackStep } from './apple-track-step';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import { CatalogAlbum, CatalogTrack } from '@/music/catalog/types';
import { itunesError } from '@/clients/itunes/errors';

// This suite exists because a pasted album or track link goes wrong with no error anywhere: an
// album link that also writes a playlist row or quietly starts downloading an edition nobody chose,
// that stores another catalog's titles, that reuses a deluxe twin and shows the wrong track list, or
// that stops working because Apple is down, a no-match that loses the artist and name the UI needs
// for its search link, a track link that registers and never acquires, clears another user's removal
// mark or searches MusicBrainz again for a Spotify track already matched, and the old playlist
// mutation quietly widening to take album links. It runs the real MusicAcquisitionService and
// PlaylistTrackResolver over the in-memory music fake, so "acquired" means a MusicTrackDownload row
// exists.

// Spec 142, REQ-11 REQ-12 NFR-3
const ALBUM_ID = '1XsTzL5v2XMwF8eOZeZrZA';
const TRACK_ID = '4uLU6hMCjMI75M1A2tKUQC';
const RG = 'a0000000-0000-4000-8000-000000000001';
const REC_A = '10000000-0000-4000-8000-00000000000a';
const REC_B = '20000000-0000-4000-8000-00000000000b';

const ENTRY_A: EmbedEntry = {
  spotifyTrackId: TRACK_ID,
  title: 'Showdown',
  artistLine: 'LukHash',
  durationMs: 156_000,
};
const ENTRY_B: EmbedEntry = {
  spotifyTrackId: 'bbbbbbbbbbbbbbbbbbbbb2',
  title: 'Pixel Crush',
  artistLine: 'LukHash',
  durationMs: 189_000,
};
const ALBUM_PAGE: EmbedAlbum = {
  name: 'Neon Airlines',
  artistLine: 'LukHash',
  entries: [ENTRY_A, ENTRY_B],
  coverUrl: 'https://i.scdn.co/image/neon',
};
const SPOTIFY_ARTIST_ID = '7wjvo55aw6958lhNBlodwt';

function group(): MbReleaseGroup {
  return {
    mbid: RG,
    title: 'Neon Airlines',
    primaryType: 'Album',
    secondaryTypes: [],
    firstReleaseDate: '2026-11-06',
    year: 2026,
    artistMbid: null,
    artistName: 'LukHash',
    genres: [],
  };
}

function recording(entry: EmbedEntry, mbid: string): MbRecording {
  return {
    mbid,
    title: entry.title,
    disambiguation: null,
    durationMs: entry.durationMs,
    artistCredit: entry.artistLine,
    firstArtistName: entry.artistLine,
    releases: [
      {
        mbid: `rel-${RG}`,
        releaseGroupMbid: RG,
        status: 'Official',
        date: '2026-11-06',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: '2026-11-06',
      },
    ],
  };
}

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as {
      getResponse: () => { i18n: { key: string; params?: unknown } };
    };
  }
  throw new Error('expected a rejection');
}

describe('SpotifyLinkService', () => {
  let h: MusicHarness;
  let embed: {
    album: jest.Mock;
    albumPage: jest.Mock;
    track: jest.Mock;
    playlist: jest.Mock;
  };
  let musicBrainz: {
    searchAlbumReleaseGroups: jest.Mock;
    searchRecordings: jest.Mock;
    editionsOfReleaseGroup: jest.Mock;
  };
  let registration: {
    addAlbum: jest.Mock;
    addSpotifyAlbum: jest.Mock;
    findArtistId: jest.Mock;
    findAppleArtistId: jest.Mock;
    linkOwners: jest.Mock;
    registerAppleCollection: jest.Mock;
    findAlbumId: jest.Mock;
    joinAlbum: jest.Mock;
  };
  let catalog: {
    isEnabled: jest.Mock;
    searchAlbums: jest.Mock;
    searchSongs: jest.Mock;
    album: jest.Mock;
  };
  let playlists: { import: jest.Mock };
  let service: SpotifyLinkService;
  let registrar: SpotifyAlbumRegistrar;

  const registerAlbum = () => {
    const album = h.prisma.seed('musicAlbum', {
      mbid: RG,
      artistId: h.artist.id,
      title: 'Neon Airlines',
      secondaryTypes: [],
      genres: [],
      editionMbid: `ed-${RG}`,
    });
    [
      [REC_A, ENTRY_A],
      [REC_B, ENTRY_B],
    ].forEach(([rec, entry], index) =>
      h.prisma.seed('musicTrack', {
        albumId: album.id,
        discNumber: 1,
        position: index + 1,
        recordingMbid: rec as string,
        title: (entry as EmbedEntry).title,
        durationMs: (entry as EmbedEntry).durationMs,
      }),
    );
    return album;
  };
  const downloads = () => h.prisma.rows('musicTrackDownload');
  const marks = () => h.prisma.rows('userMusicPlaylistRemoval');
  const expectNothingAcquired = () => {
    expect(downloads()).toHaveLength(0);
    expect(h.prisma.rows('mediaSource')).toHaveLength(0);
  };

  beforeEach(async () => {
    h = await createMusicHarness();
    embed = {
      album: jest.fn().mockResolvedValue(ALBUM_PAGE),
      albumPage: jest.fn().mockResolvedValue({
        releaseDate: '2026-11-06',
        artistId: SPOTIFY_ARTIST_ID,
      }),
      track: jest.fn().mockResolvedValue(ENTRY_A),
      playlist: jest.fn(),
    };
    musicBrainz = {
      searchAlbumReleaseGroups: jest.fn().mockResolvedValue([group()]),
      searchRecordings: jest
        .fn()
        .mockResolvedValue([recording(ENTRY_A, REC_A)]),
      editionsOfReleaseGroup: jest.fn().mockResolvedValue([]),
    };
    catalog = {
      isEnabled: jest.fn().mockResolvedValue(true),
      searchAlbums: jest.fn().mockResolvedValue([]),
      searchSongs: jest.fn().mockResolvedValue([]),
      album: jest.fn(),
    };
    const own = (userId: string, albumId: number) => {
      if (h.prisma.rows('userMusicAlbum', { userId, albumId }).length === 0)
        h.prisma.seed('userMusicAlbum', { userId, albumId });
    };
    registration = {
      findArtistId: jest.fn().mockResolvedValue(null),
      findAppleArtistId: jest.fn().mockResolvedValue(null),
      linkOwners: jest.fn(async (albumId: number, userIds: string[]) =>
        userIds.forEach((userId) => own(userId, albumId)),
      ),
      registerAppleCollection: jest.fn(),
      findAlbumId: jest.fn(
        async (source: string, sourceId: string) =>
          h.prisma.rows('musicAlbum', { source, sourceId })[0]?.id ?? null,
      ),
      joinAlbum: jest.fn(),
      addSpotifyAlbum: jest.fn(
        async (content: CatalogAlbum, _artist: unknown, userId: string) => {
          const { tracks, genres: _genres, ...data } = content;
          const album = h.prisma.seed('musicAlbum', {
            ...data,
            artistId: h.artist.id,
            genres: [],
          });
          tracks.forEach((track) =>
            h.prisma.seed('musicTrack', { ...track, albumId: album.id }),
          );
          own(userId, album.id);
          return { id: album.id };
        },
      ),
      addAlbum: jest.fn(async (mbid: string, userId: string) => {
        const album =
          h.prisma.rows('musicAlbum', { mbid })[0] ?? registerAlbum();
        if (
          h.prisma.rows('userMusicAlbum', { userId, albumId: album.id })
            .length === 0
        )
          h.prisma.seed('userMusicAlbum', { userId, albumId: album.id });
        return { id: album.id };
      }),
    };
    playlists = { import: jest.fn().mockResolvedValue({ id: 7 }) };

    const create = h.prisma.spotifyTrackMatch.create;
    h.prisma.spotifyTrackMatch.create = async (args: {
      data: { spotifyTrackId: string };
    }) => {
      if (h.prisma.rows('spotifyTrackMatch', args.data)[0])
        throw uniqueViolation();
      return create(args);
    };

    const asPrisma = h.prisma as unknown as PrismaService;
    const asCatalog = catalog as unknown as CatalogSourcesService;
    const asRegistration = registration as unknown as MusicRegistrationService;
    const asMusicBrainz = musicBrainz as unknown as MusicBrainzClient;
    const resolver = new PlaylistTrackResolver(
      asPrisma,
      asMusicBrainz,
      asRegistration,
      h.acquisition,
      new AppleTrackStep(asPrisma, asCatalog, asRegistration),
    );
    registrar = new SpotifyAlbumRegistrar(
      asPrisma,
      embed as unknown as SpotifyEmbedClient,
      asCatalog,
      asMusicBrainz,
      asRegistration,
    );
    service = new SpotifyLinkService(
      asPrisma,
      new MediaCapabilitiesService(
        {
          getMap: async () => ({ ...h.settings }),
        } as unknown as SettingsService,
        { llmModel: { findFirst: () => Promise.resolve(null) } } as never,
      ),
      embed as unknown as SpotifyEmbedClient,
      registrar,
      playlists as unknown as MusicPlaylistsService,
      resolver,
      h.acquisition,
    );
  });

  afterEach(() => h.cleanup());

  // Spec 142, REQ-11 AC-7 AC-8 AC-11
  describe('album link', () => {
    const url = `spotify:album:${ALBUM_ID}`;
    const spotifyAlbums = () =>
      h.prisma.rows('musicAlbum', { source: 'SPOTIFY' });
    const seedArtistAlbum = (title: string, durations: number[]) => {
      const artist = h.prisma.seed('musicArtist', { name: 'LukHash' });
      const album = h.prisma.seed('musicAlbum', {
        source: 'ITUNES',
        sourceId: '100',
        artistId: artist.id,
        title,
        secondaryTypes: [],
        genres: [],
      });
      durations.forEach((durationMs, index) =>
        h.prisma.seed('musicTrack', {
          albumId: album.id,
          discNumber: 1,
          position: index + 1,
          title: `Apple ${index + 1}`,
          durationMs,
        }),
      );
      return album;
    };

    it('registers the embed titles in order, acquires nothing and writes no playlist', async () => {
      const result = await service.import(
        `https://open.spotify.com/album/${ALBUM_ID}?si=x`,
        OWNER,
      );

      expect(result.kind).toBe(SpotifyLinkKind.ALBUM);
      expect(result.playlist).toBeNull();
      const [content, artist] = registration.addSpotifyAlbum.mock.calls[0];
      expect(content).toMatchObject({
        source: 'SPOTIFY',
        sourceId: ALBUM_ID,
        title: 'Neon Airlines',
        firstReleaseDate: '2026-11-06',
        coverOriginalUrl: ALBUM_PAGE.coverUrl,
      });
      expect(
        content.tracks.map((t: CatalogTrack) => [
          t.discNumber,
          t.position,
          t.title,
        ]),
      ).toEqual([
        [1, 1, 'Showdown'],
        [1, 2, 'Pixel Crush'],
      ]);
      expect(artist).toMatchObject({
        source: 'SPOTIFY',
        sourceId: SPOTIFY_ARTIST_ID,
      });
      // Spec 152, REQ-1 NFR-2 AC-1
      expectNothingAcquired();
      const tracks = h.prisma.rows('musicTrack', { albumId: result.album!.id });
      expect(tracks.map((track) => track.status)).toEqual([
        'MISSING',
        'MISSING',
      ]);
      expect(h.prisma.rows('userMusicPlaylist')).toHaveLength(0);
    });

    // Spec 152, REQ-3 AC-5
    it('pasting it again changes nothing', async () => {
      await service.import(url, OWNER);
      await service.import(url, OWNER);

      expect(spotifyAlbums()).toHaveLength(1);
      expect(
        h.prisma.rows('userMusicAlbum', {
          userId: OWNER,
          albumId: spotifyAlbums()[0].id,
        }),
      ).toHaveLength(1);
      expectNothingAcquired();
    });

    // Spec 152, REQ-3
    it('adds the caller as owner of an album another user holds, acquiring nothing', async () => {
      await service.import(url, STRANGER);

      const result = await service.import(url, OWNER);

      expect(spotifyAlbums()).toHaveLength(1);
      expect(
        h.prisma
          .rows('userMusicAlbum', { albumId: result.album!.id })
          .map((row) => row.userId),
      ).toEqual([STRANGER, OWNER]);
      expectNothingAcquired();
    });

    // Spec 152, AC-7
    it('succeeds during a YouTube block and leaves the held download paused', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const held = h.liveOf(h.tracks[0].id);
      Object.assign(held, {
        status: 'PAUSED',
        errorKey: ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
      });

      const result = await service.import(url, OWNER);

      expect(result.kind).toBe(SpotifyLinkKind.ALBUM);
      expect(held.status).toBe('PAUSED');
      expect(downloads()).toHaveLength(1);
    });

    it('reuses a registered album with the same title, count and durations', async () => {
      const album = seedArtistAlbum('Neon Airlines', [157_000, 189_500]);

      const result = await service.import(url, OWNER);

      expect(result.album?.id).toBe(album.id);
      expect(registration.addSpotifyAlbum).not.toHaveBeenCalled();
      expectNothingAcquired();
      // Spec 150, REQ-4 REQ-6
      expect(registration.joinAlbum).toHaveBeenCalledWith(album.id, [
        { source: 'SPOTIFY', sourceId: ALBUM_ID },
      ]);
    });

    // Spec 150, REQ-6
    it('lands a folded Spotify id on the album that holds it, whatever its title', async () => {
      const album = seedArtistAlbum('Another Title', [157_000, 189_500]);
      registration.findAlbumId.mockResolvedValue(album.id);

      const result = await service.import(url, OWNER);

      expect(result.album?.id).toBe(album.id);
      expect(registration.addSpotifyAlbum).not.toHaveBeenCalled();
    });

    it('does not reuse a deluxe twin', async () => {
      seedArtistAlbum(
        'Neon Airlines (Deluxe Edition)',
        [157_000, 189_500, 200_000],
      );

      await service.import(url, OWNER);

      expect(spotifyAlbums()).toHaveLength(1);
    });

    // Spec 148, REQ-4
    it('tracksOf reads the disc split without registering anything', async () => {
      catalog.searchAlbums.mockResolvedValue([
        {
          sourceId: '500',
          title: 'Neon Airlines',
          artistName: 'LukHash',
          trackCount: 2,
        },
      ]);
      catalog.album.mockResolvedValue({
        artistSourceId: '55',
        primaryType: 'Album',
        tracks: [
          { discNumber: 2, position: 1, durationMs: 189_000 },
          { discNumber: 1, position: 1, durationMs: 156_000 },
        ],
      });

      const tracks = await registrar.tracksOf(ALBUM_ID);

      expect(tracks.map((t) => [t.discNumber, t.position, t.title])).toEqual([
        [1, 1, 'Showdown'],
        [2, 1, 'Pixel Crush'],
      ]);
      expect(registration.addSpotifyAlbum).not.toHaveBeenCalled();
    });

    it('takes the disc split and the artist from the matching Apple collection', async () => {
      catalog.searchAlbums.mockResolvedValue([
        {
          sourceId: '500',
          title: 'Neon Airlines',
          artistName: 'LukHash',
          trackCount: 2,
        },
      ]);
      catalog.album.mockResolvedValue({
        artistSourceId: '55',
        primaryType: 'Album',
        tracks: [
          { discNumber: 2, position: 1, durationMs: 189_000 },
          { discNumber: 1, position: 1, durationMs: 156_000 },
        ],
      });
      registration.findAppleArtistId.mockResolvedValue(77);

      await service.import(url, OWNER);

      const [content, artist] = registration.addSpotifyAlbum.mock.calls[0];
      expect(
        content.tracks.map((t: CatalogTrack) => [t.discNumber, t.title]),
      ).toEqual([
        [1, 'Showdown'],
        [2, 'Pixel Crush'],
      ]);
      expect(artist).toBe(77);
    });

    // Spec 142, REQ-17
    const twoDiscRelease = () => ({
      title: 'Neon Airlines',
      tracks: [
        { discNumber: 1, position: 1, durationMs: 156_000 },
        { discNumber: 2, position: 1, durationMs: 189_000 },
      ],
    });
    const musicBrainzHas = (groups: MbReleaseGroup[]) => {
      musicBrainz.searchAlbumReleaseGroups.mockResolvedValue(groups);
      musicBrainz.editionsOfReleaseGroup.mockImplementation(
        async (mbid: string) => [
          {
            mbid: `${mbid}-release`,
            trackCount: 2,
            status: 'Official',
            date: null,
            country: null,
          },
        ],
      );
      Object.assign(musicBrainz, {
        release: jest.fn(async (mbid: string) => ({
          mbid,
          ...twoDiscRelease(),
        })),
      });
    };
    const discs = () =>
      registration.addSpotifyAlbum.mock.calls[0][0].tracks.map(
        (t: CatalogTrack) => t.discNumber,
      );

    it('takes the disc split from one of several releases of one release group', async () => {
      musicBrainzHas([group()]);
      musicBrainz.editionsOfReleaseGroup.mockResolvedValue(
        ['one', 'two'].map((mbid) => ({
          mbid,
          trackCount: 2,
          date: null,
          country: null,
        })),
      );

      await service.import(url, OWNER);

      expect(discs()).toEqual([1, 2]);
    });

    it('takes no disc split when two release groups both match', async () => {
      musicBrainzHas([group(), { ...group(), mbid: 'other-group' }]);

      await service.import(url, OWNER);

      expect(discs()).toEqual([1, 1]);
    });

    it('still registers from Spotify with Apple down and MusicBrainz knowing nothing', async () => {
      catalog.searchAlbums.mockRejectedValue(itunesError('unavailable'));
      musicBrainz.searchAlbumReleaseGroups.mockResolvedValue([]);

      await service.import(url, OWNER);

      expect(spotifyAlbums()).toHaveLength(1);
      expectNothingAcquired();
    });
  });

  // Spec 129, REQ-16 AC-21 AC-23
  describe('track link', () => {
    const url = `https://open.spotify.com/intl-es/track/${TRACK_ID}`;

    it('acquires only that track and stores the shared match', async () => {
      const result = await service.import(url, OWNER);

      expect(result.kind).toBe(SpotifyLinkKind.TRACK);
      expect(result.track?.recordingMbid).toBe(REC_A);
      expect(result.album?.id).toBe(
        h.prisma.rows('musicAlbum', { mbid: RG })[0].id,
      );
      expect(downloads()).toHaveLength(1);
      expect(
        h.prisma.rows('spotifyTrackMatch', { spotifyTrackId: TRACK_ID }),
      ).toHaveLength(1);
    });

    it('clears the caller mark and leaves another user mark alone', async () => {
      h.prisma.seed('userMusicPlaylistRemoval', {
        userId: OWNER,
        spotifyTrackId: TRACK_ID,
      });
      h.prisma.seed('userMusicPlaylistRemoval', {
        userId: STRANGER,
        spotifyTrackId: TRACK_ID,
      });

      await service.import(url, OWNER);

      expect(marks().map((mark) => mark.userId)).toEqual([STRANGER]);
    });

    it('reuses a shared match without searching MusicBrainz again', async () => {
      await service.import(url, OWNER);
      musicBrainz.searchRecordings.mockClear();

      await service.import(url, STRANGER);

      expect(musicBrainz.searchRecordings).not.toHaveBeenCalled();
      expect(
        h.prisma.rows('userMusicAlbum', { userId: STRANGER }),
      ).toHaveLength(1);
    });

    it('fails with the no-match key carrying artist and name when no recording qualifies', async () => {
      musicBrainz.searchRecordings.mockResolvedValue([]);

      const error = await rejection(service.import(url, OWNER));

      expect(error.getResponse().i18n).toEqual({
        key: ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH,
        params: { artist: 'LukHash', name: 'Showdown' },
      });
      expect(downloads()).toHaveLength(0);
      expect(
        h.prisma.rows('spotifyTrackMatch', { spotifyTrackId: TRACK_ID }),
      ).toHaveLength(0);
    });
  });

  // Spec 142, REQ-12 AC-9 AC-11
  describe('track link resolved on Apple Music', () => {
    const url = `spotify:track:${TRACK_ID}`;
    const SONG = {
      collectionId: '500',
      sourceTrackId: '9001',
      title: 'Showdown',
      collectionTitle: 'Neon Airlines',
      artistName: 'LukHash',
      artistSourceId: '55',
      discNumber: 1,
      position: 1,
      durationMs: 156_000,
    };

    it('registers the Apple album holding the track and never asks MusicBrainz', async () => {
      catalog.searchSongs.mockResolvedValue([SONG]);
      registration.registerAppleCollection.mockImplementation(async () => {
        const album = registerAlbum();
        h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: album.id });
        return { id: album.id };
      });

      const result = await service.import(url, OWNER);

      expect(registration.registerAppleCollection).toHaveBeenCalledWith(
        '500',
        'US',
        OWNER,
        {
          selectCollection: true,
        },
      );
      expect(result.track?.title).toBe('Showdown');
      expect(musicBrainz.searchRecordings).not.toHaveBeenCalled();
      expect(downloads()).toHaveLength(1);
    });

    it('falls back to MusicBrainz when Apple is down', async () => {
      catalog.searchSongs.mockRejectedValue(itunesError('unavailable'));

      const result = await service.import(url, OWNER);

      expect(result.track?.recordingMbid).toBe(REC_A);
      expect(musicBrainz.searchRecordings).toHaveBeenCalled();
    });

    it('does not ask Apple when iTunes is switched off', async () => {
      catalog.isEnabled.mockResolvedValue(false);

      await service.import(url, OWNER);

      expect(catalog.searchSongs).not.toHaveBeenCalled();
      expect(musicBrainz.searchRecordings).toHaveBeenCalled();
    });
  });

  describe('dispatch', () => {
    it('hands a playlist link to the playlist import and wraps the result', async () => {
      const link = 'https://open.spotify.com/playlist/37i9dQZF1DX4sWSpwq3LiO';
      const result = await service.import(link, OWNER);

      expect(result).toEqual({
        kind: SpotifyLinkKind.PLAYLIST,
        playlist: { id: 7 },
        album: null,
        track: null,
      });
      expect(playlists.import).toHaveBeenCalledWith(link, OWNER);
    });

    it('refuses an artist link before any request', async () => {
      const key = await rejectionKey(
        service.import(
          'https://open.spotify.com/artist/0gxyHStUsqpMadRV0Di1Qt',
          OWNER,
        ),
      );

      expect(key).toBe(ERROR_KEYS.MUSIC_PLAYLIST_URL_INVALID);
      expect(embed.album).not.toHaveBeenCalled();
      expect(embed.track).not.toHaveBeenCalled();
    });

    it('is refused while music is turned off', async () => {
      h.settings.music_enabled = 'false';

      const key = await rejectionKey(
        service.import(`spotify:album:${ALBUM_ID}`, OWNER),
      );

      expect(key).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
      expect(embed.album).not.toHaveBeenCalled();
    });
  });
});
