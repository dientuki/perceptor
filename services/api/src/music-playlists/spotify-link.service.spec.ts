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
import { SpotifyTrackResolver } from './spotify-track-resolver';

// This suite exists because a pasted album or track link goes wrong with no error anywhere: an
// album link that also writes a playlist row or leaves the album unacquired, a no-match that
// leaves a half-registered album behind or loses the artist and name the UI needs for its search
// link, a track link that clears another user's removal mark or searches MusicBrainz again for a
// Spotify track already matched, and the old playlist mutation quietly widening to take album
// links. It runs the real MusicAcquisitionService and SpotifyTrackResolver over the in-memory
// music fake, so "acquired" means a MusicTrackDownload row exists.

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
};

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
    albumReleaseYear: jest.Mock;
    track: jest.Mock;
    playlist: jest.Mock;
  };
  let musicBrainz: {
    searchAlbumReleaseGroups: jest.Mock;
    searchRecordings: jest.Mock;
  };
  let registration: { addAlbum: jest.Mock };
  let playlists: { import: jest.Mock };
  let service: SpotifyLinkService;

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

  beforeEach(async () => {
    h = await createMusicHarness();
    embed = {
      album: jest.fn().mockResolvedValue(ALBUM_PAGE),
      albumReleaseYear: jest.fn().mockResolvedValue(2013),
      track: jest.fn().mockResolvedValue(ENTRY_A),
      playlist: jest.fn(),
    };
    musicBrainz = {
      searchAlbumReleaseGroups: jest.fn().mockResolvedValue([group()]),
      searchRecordings: jest
        .fn()
        .mockResolvedValue([recording(ENTRY_A, REC_A)]),
    };
    registration = {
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
    const resolver = new SpotifyTrackResolver(
      asPrisma,
      musicBrainz as unknown as MusicBrainzClient,
      registration as unknown as MusicRegistrationService,
      h.acquisition,
    );
    service = new SpotifyLinkService(
      asPrisma,
      new MediaCapabilitiesService({
        getMap: async () => ({ ...h.settings }),
      } as unknown as SettingsService),
      embed as unknown as SpotifyEmbedClient,
      musicBrainz as unknown as MusicBrainzClient,
      registration as unknown as MusicRegistrationService,
      h.acquisition,
      playlists as unknown as MusicPlaylistsService,
      resolver,
    );
  });

  afterEach(() => h.cleanup());

  // Spec 129, REQ-15 AC-19 AC-20
  describe('album link', () => {
    it('registers the album, acquires every track and writes no playlist', async () => {
      const result = await service.import(
        `https://open.spotify.com/album/${ALBUM_ID}?si=x`,
        OWNER,
      );

      expect(result.kind).toBe(SpotifyLinkKind.ALBUM);
      expect(result.playlist).toBeNull();
      expect(result.track).toBeNull();
      expect(result.album?.id).toBe(h.prisma.rows('musicAlbum', { mbid: RG })[0].id);
      expect(registration.addAlbum).toHaveBeenCalledTimes(1);
      expect(registration.addAlbum).toHaveBeenCalledWith(RG, OWNER, {
        year: 2013,
        trackCount: ALBUM_PAGE.entries.length,
      });
      expect(downloads()).toHaveLength(2);
      expect(h.prisma.rows('userMusicPlaylist')).toHaveLength(0);
      expect(embed.album).toHaveBeenCalledWith(ALBUM_ID);
      expect(musicBrainz.searchAlbumReleaseGroups).toHaveBeenCalledWith(
        'Neon Airlines',
        'LukHash',
      );
    });

    it('pasting it again adds no second album and no second live download', async () => {
      const url = `spotify:album:${ALBUM_ID}`;
      await service.import(url, OWNER);
      await service.import(url, OWNER);

      expect(h.prisma.rows('musicAlbum', { mbid: RG })).toHaveLength(1);
      expect(downloads()).toHaveLength(2);
    });

    it('fails with the album key, artist and name, and writes nothing when no group qualifies', async () => {
      musicBrainz.searchAlbumReleaseGroups.mockResolvedValue([
        { ...group(), artistName: 'Someone Else' },
      ]);

      const error = await rejection(
        service.import(`https://open.spotify.com/album/${ALBUM_ID}`, OWNER),
      );

      expect(error.getResponse().i18n).toEqual({
        key: ERROR_KEYS.MUSIC_SPOTIFY_ALBUM_NO_MATCH,
        params: { artist: 'LukHash', name: 'Neon Airlines' },
      });
      expect(registration.addAlbum).not.toHaveBeenCalled();
      expect(h.prisma.rows('musicAlbum', { mbid: RG })).toHaveLength(0);
      expect(downloads()).toHaveLength(0);
    });
  });

  // Spec 129, REQ-16 AC-21 AC-23
  describe('track link', () => {
    const url = `https://open.spotify.com/intl-es/track/${TRACK_ID}`;

    it('acquires only that track and stores the shared match', async () => {
      const result = await service.import(url, OWNER);

      expect(result.kind).toBe(SpotifyLinkKind.TRACK);
      expect(result.track?.recordingMbid).toBe(REC_A);
      expect(result.album?.id).toBe(h.prisma.rows('musicAlbum', { mbid: RG })[0].id);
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
