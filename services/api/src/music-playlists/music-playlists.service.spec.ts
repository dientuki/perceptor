import { Prisma } from '@prisma/client';
import { MbRecording } from '@/clients/musicbrainz/types';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { EmbedEntry, EmbedPlaylist } from '@/clients/spotify-embed/parse';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { SettingsService } from '@/settings/settings.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from '@/music-acquisition/testing/music-harness';
import { MusicQueueService } from '@/queue/music-queue.service';
import { YoutubePlaylistReadService } from './youtube-playlist-read.service';
import { MusicPlaylistsService } from './music-playlists.service';
import { playlistClaimKey, PlaylistRunService } from './playlist-run.service';

// This suite exists because playlist state goes stuck or misapplied with no error anywhere: an
// import that writes a half playlist when Spotify could not be read, a Sync that wipes the stored entries on a failed read, two runs of one
// playlist at once, a hand-picked match silently replaced for every user by an automatic one, a
// correction applied to whatever entry a Sync moved into that position, an album the user removed
// brought back by the next Sync, an entry searched with its " - Remaster" suffix (which MusicBrainz
// answers with nothing), a YouTube playlist whose read is applied over the wrong entries, loses its
// stored entries on a failed read or accepts a correction naming the other service's key, and one MusicBrainz failure or music being turned off handled as
// anything other than a per-entry error or a stopped run. It runs the real MusicAcquisitionService
// over the in-memory music fake, so "acquired" means a MusicTrackDownload row exists, not that a
// mock was called.

const SPOTIFY_PLAYLIST = '37i9dQZF1DX4sWSpwq3LiO';
const URL = `https://open.spotify.com/playlist/${SPOTIFY_PLAYLIST}?si=abc`;
const TRACK_X = 'xxxxxxxxxxxxxxxxxxxxx1';
const TRACK_Y = 'yyyyyyyyyyyyyyyyyyyyy2';
const RG_AUTO = 'a0000000-0000-4000-8000-000000000001';
const RG_HAND = 'b0000000-0000-4000-8000-000000000002';
const RG_OTHER = 'c0000000-0000-4000-8000-000000000003';
const REC_X = '10000000-0000-4000-8000-00000000000a';
const REC_Y = '20000000-0000-4000-8000-00000000000b';

const ENTRY_X: EmbedEntry = {
  spotifyTrackId: TRACK_X,
  title: 'De música ligera',
  artistLine: 'Soda Stereo',
  durationMs: 211_000,
};
const ENTRY_Y: EmbedEntry = {
  spotifyTrackId: TRACK_Y,
  title: 'Persiana americana',
  artistLine: 'Soda Stereo',
  durationMs: 290_000,
};

function page(entries: EmbedEntry[], name = 'Rock nacional'): EmbedPlaylist {
  return {
    name,
    ownerName: 'Spotify',
    coverUrl: 'https://i.scdn.co/image/cover',
    entries,
    possiblyTruncated: false,
  };
}

function recordingFor(
  entry: EmbedEntry,
  mbid: string,
  releaseGroupMbid: string,
): MbRecording {
  return {
    mbid,
    title: entry.title,
    disambiguation: null,
    durationMs: entry.durationMs,
    artistCredit: entry.artistLine,
    firstArtistName: entry.artistLine,
    releases: [
      {
        mbid: `rel-${releaseGroupMbid}`,
        releaseGroupMbid,
        status: 'Official',
        date: '1990-01-01',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: '1990-01-01',
      },
    ],
  };
}

class RedisFake {
  readonly store = new Map<string, string>();
  set(key: string, value: string, _ex: string, _ttl: number, mode?: string) {
    if (mode === 'NX' && this.store.has(key)) return Promise.resolve(null);
    this.store.set(key, value);
    return Promise.resolve('OK');
  }
  del(...keys: string[]) {
    return Promise.resolve(keys.filter((key) => this.store.delete(key)).length);
  }
  exists(key: string) {
    return Promise.resolve(this.store.has(key) ? 1 : 0);
  }
  expire() {
    return Promise.resolve(1);
  }
  scan(_cursor: string, _match: string, pattern: string) {
    const prefix = pattern.replace('*', '');
    return Promise.resolve([
      '0',
      [...this.store.keys()].filter((key) => key.startsWith(prefix)),
    ]);
  }
}

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

describe('MusicPlaylistsService', () => {
  let h: MusicHarness;
  let redis: RedisFake;
  let embed: { playlist: jest.Mock };
  let musicBrainz: { searchRecordings: jest.Mock };
  let catalog: Map<
    string,
    {
      title: string;
      tracks: { recordingMbid: string; title: string; durationMs: number }[];
    }
  >;
  let registration: { addAlbum: jest.Mock; linkOwners: jest.Mock };
  let runner: PlaylistRunService;
  let service: MusicPlaylistsService;
  let reads: YoutubePlaylistReadService;
  let runs: jest.SpyInstance;

  const settle = async () => {
    for (let i = 0; i < runs.mock.results.length; i++)
      await runs.mock.results[i].value;
  };
  const playlists = () => h.prisma.rows('userMusicPlaylist');
  const entries = (playlistId: number) =>
    h.prisma
      .rows('userMusicPlaylistEntry', { playlistId })
      .sort((a, b) => a.position - b.position);
  const match = (spotifyTrackId: string) =>
    h.prisma.rows('spotifyTrackMatch', { spotifyTrackId })[0];
  const albumByMbid = (mbid: string) =>
    h.prisma.rows('musicAlbum', { mbid })[0];
  const trackOf = (mbid: string, recordingMbid: string) =>
    h.prisma.rows('musicTrack', {
      albumId: albumByMbid(mbid).id,
      recordingMbid,
    })[0];
  const owns = (userId: string, mbid: string) =>
    h.prisma.rows('userMusicAlbum', { userId, albumId: albumByMbid(mbid)?.id })
      .length > 0;

  const registerAlbum = (mbid: string) => {
    const content = catalog.get(mbid)!;
    const album = h.prisma.seed('musicAlbum', {
      mbid,
      artistId: h.artist.id,
      title: content.title,
      secondaryTypes: [],
      genres: [],
      editionMbid: `ed-${mbid}`,
    });
    content.tracks.forEach((track, index) =>
      h.prisma.seed('musicTrack', {
        albumId: album.id,
        discNumber: 1,
        position: index + 1,
        ...track,
      }),
    );
    return album;
  };

  beforeEach(async () => {
    h = await createMusicHarness();
    redis = new RedisFake();
    embed = { playlist: jest.fn().mockResolvedValue(page([ENTRY_X, ENTRY_Y])) };
    musicBrainz = {
      searchRecordings: jest.fn(async (title: string) =>
        title === ENTRY_X.title
          ? [recordingFor(ENTRY_X, REC_X, RG_AUTO)]
          : title === ENTRY_Y.title
            ? [recordingFor(ENTRY_Y, REC_Y, RG_AUTO)]
            : [],
      ),
    };
    catalog = new Map([
      [
        RG_AUTO,
        {
          title: 'Canción animal',
          tracks: [
            { recordingMbid: REC_X, title: ENTRY_X.title, durationMs: 211_000 },
            { recordingMbid: REC_Y, title: ENTRY_Y.title, durationMs: 290_000 },
          ],
        },
      ],
      [
        RG_HAND,
        {
          title: 'Gira me verás volver',
          tracks: [
            {
              recordingMbid: 'hand-rec',
              title: `${ENTRY_X.title} (en vivo)`,
              durationMs: 230_000,
            },
          ],
        },
      ],
      [
        RG_OTHER,
        {
          title: 'Dynamo',
          tracks: [
            {
              recordingMbid: 'other-rec',
              title: 'Primavera 0',
              durationMs: 200_000,
            },
          ],
        },
      ],
    ]);
    registration = {
      addAlbum: jest.fn(async (mbid: string, userId: string) => {
        const album = albumByMbid(mbid) ?? registerAlbum(mbid);
        if (
          h.prisma.rows('userMusicAlbum', { userId, albumId: album.id })
            .length === 0
        ) {
          h.prisma.seed('userMusicAlbum', { userId, albumId: album.id });
        }
        return { id: album.id };
      }),
      linkOwners: jest.fn(async (albumId: number, userIds: string[]) => {
        for (const userId of userIds) {
          if (h.prisma.rows('userMusicAlbum', { userId, albumId }).length === 0)
            h.prisma.seed('userMusicAlbum', { userId, albumId });
        }
      }),
    };

    const create = h.prisma.spotifyTrackMatch.create;
    h.prisma.spotifyTrackMatch.create = async (args: {
      data: { spotifyTrackId: string };
    }) => {
      if (match(args.data.spotifyTrackId)) throw uniqueViolation();
      return create(args);
    };

    const asPrisma = h.prisma as unknown as PrismaService;
    const capabilities = new MediaCapabilitiesService(
      {
        getMap: async () => ({ ...h.settings }),
      } as unknown as SettingsService,
      { llmModel: { findFirst: () => Promise.resolve(null) } } as never,
    );
    runner = new PlaylistRunService(
      asPrisma,
      redis as unknown as RedisService,
      musicBrainz as unknown as MusicBrainzClient,
      registration as unknown as MusicRegistrationService,
      h.acquisition,
      capabilities,
    );
    runs = jest.spyOn(runner, 'runClaimed');
    reads = new YoutubePlaylistReadService(
      asPrisma,
      h.queue as unknown as MusicQueueService,
      h.reports,
    );
    service = new MusicPlaylistsService(
      asPrisma,
      capabilities,
      embed as unknown as SpotifyEmbedClient,
      runner,
      h.acquisition,
      reads,
    );
  });

  afterEach(() => h.cleanup());

  describe('reading Spotify', () => {
    it('writes no row when the import cannot read the playlist', async () => {
      embed.playlist.mockRejectedValue(
        i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE),
      );

      expect(await rejectionKey(service.import(URL, OWNER))).toBe(
        ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
      );
      expect(playlists()).toHaveLength(0);
      expect(h.prisma.rows('userMusicPlaylistEntry')).toHaveLength(0);
    });

    it('keeps the stored entries and reads FAILED when a Sync cannot read the playlist', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      const before = entries(imported.id).map((entry) => ({ ...entry }));

      embed.playlist.mockRejectedValue(
        i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE),
      );
      expect(await rejectionKey(service.sync(imported.id, OWNER))).toBe(
        ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
      );

      expect(entries(imported.id)).toEqual(before);
      expect(playlists()[0]).toMatchObject({
        syncState: 'FAILED',
        lastErrorKey: ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
      });
      expect(redis.store.has(playlistClaimKey(imported.id))).toBe(false);
    });
  });

  describe('one run at a time', () => {
    it('starts nothing for a second Sync or import while the claim is held', async () => {
      let unblock!: () => void;
      const blocked = new Promise<void>((resolve) => (unblock = resolve));
      musicBrainz.searchRecordings.mockImplementationOnce(async () => {
        await blocked;
        return [recordingFor(ENTRY_X, REC_X, RG_AUTO)];
      });

      const imported = await service.import(URL, OWNER);
      const again = await service.sync(imported.id, OWNER);
      const reimported = await service.import(URL, OWNER);

      expect(again.syncState).toBe('SYNCING');
      expect(reimported.id).toBe(imported.id);
      expect(embed.playlist).toHaveBeenCalledTimes(1);
      expect(runs).toHaveBeenCalledTimes(1);
      expect(playlists()).toHaveLength(1);

      unblock();
      await settle();
      expect(playlists()[0].syncState).toBe('READY');
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
    });

    it('resumes a SYNCING playlist whose claim is free when its page is opened', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      playlists()[0].syncState = 'SYNCING';

      redis.store.set(playlistClaimKey(imported.id), '1');
      await service.get(imported.id, OWNER);
      expect(runs).toHaveBeenCalledTimes(1);

      redis.store.clear();
      await service.get(imported.id, OWNER);
      await settle();
      expect(runs).toHaveBeenCalledTimes(2);
      expect(playlists()[0].syncState).toBe('READY');
    });
  });

  describe('shared match', () => {
    it("reuses another user's match with no recording search and gives the caller the album", async () => {
      await service.import(URL, OWNER);
      await settle();
      expect(musicBrainz.searchRecordings).toHaveBeenCalledTimes(2);

      embed.playlist.mockResolvedValue(page([ENTRY_X]));
      await service.import(URL, STRANGER);
      await settle();

      expect(musicBrainz.searchRecordings).toHaveBeenCalledTimes(2);
      expect(owns(STRANGER, RG_AUTO)).toBe(true);
      expect(
        h.prisma.rows('spotifyTrackMatch', { spotifyTrackId: TRACK_X }),
      ).toHaveLength(1);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
    });

    it('never replaces a hand-picked match, even when one lands while the automatic search runs', async () => {
      const hand = registerAlbum(RG_HAND);
      const handTrack = h.prisma.rows('musicTrack', { albumId: hand.id })[0];
      musicBrainz.searchRecordings.mockImplementationOnce(async () => {
        h.prisma.seed('spotifyTrackMatch', {
          spotifyTrackId: TRACK_X,
          trackId: handTrack.id,
          chosenByUser: true,
        });
        return [recordingFor(ENTRY_X, REC_X, RG_AUTO)];
      });

      const imported = await service.import(URL, OWNER);
      await settle();

      expect(match(TRACK_X)).toMatchObject({
        trackId: handTrack.id,
        chosenByUser: true,
      });
      expect(owns(OWNER, RG_HAND)).toBe(true);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);

      await service.sync(imported.id, OWNER);
      await settle();
      expect(match(TRACK_X)).toMatchObject({
        trackId: handTrack.id,
        chosenByUser: true,
      });
    });
  });

  describe('correction', () => {
    it('refuses a correction whose Spotify track is no longer at that position and changes nothing', async () => {
      musicBrainz.searchRecordings.mockResolvedValue([]);
      const imported = await service.import(URL, OWNER);
      await settle();
      const hand = registerAlbum(RG_HAND);
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: hand.id });
      const handTrack = h.prisma.rows('musicTrack', { albumId: hand.id })[0];

      expect(
        await rejectionKey(
          service.setEntryTrack(
            imported.id,
            1,
            { spotifyTrackId: TRACK_Y },
            handTrack.id,
            OWNER,
          ),
        ),
      ).toBe(ERROR_KEYS.MUSIC_PLAYLIST_ENTRY_NOT_FOUND);
      expect(h.prisma.rows('spotifyTrackMatch')).toHaveLength(0);
      expect(
        h.prisma.rows('musicTrackDownload', { trackId: handTrack.id }),
      ).toHaveLength(0);
    });

    it('refuses a track of an album the caller does not hold and keeps the shared match', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      const before = { ...match(TRACK_X) };
      const other = registerAlbum(RG_OTHER);
      h.prisma.seed('userMusicAlbum', { userId: STRANGER, albumId: other.id });
      const otherTrack = h.prisma.rows('musicTrack', { albumId: other.id })[0];

      expect(
        await rejectionKey(
          service.setEntryTrack(
            imported.id,
            1,
            { spotifyTrackId: TRACK_X },
            otherTrack.id,
            OWNER,
          ),
        ),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(match(TRACK_X)).toEqual(before);
      expect(
        h.prisma.rows('musicTrackDownload', { trackId: otherTrack.id }),
      ).toHaveLength(0);
    });
  });

  // A playlist that downloads before the user asks looks exactly like the old behaviour, so every
  // path that used to acquire is checked for download rows.
  describe('waiting for Download', () => {
    const downloads = () =>
      h.prisma.rows('musicTrackDownload').map((row) => row.trackId);

    it('acquires nothing on import, Sync or correction', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      await service.sync(imported.id, OWNER);
      await settle();
      const hand = registerAlbum(RG_HAND);
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: hand.id });
      await service.setEntryTrack(
        imported.id,
        1,
        { spotifyTrackId: TRACK_X },
        h.prisma.rows('musicTrack', { albumId: hand.id })[0].id,
        OWNER,
      );

      expect(downloads()).toEqual([]);
    });

    it('acquires only the matched tracks, once', async () => {
      embed.playlist.mockResolvedValue(page([ENTRY_X]));
      const imported = await service.import(URL, OWNER);
      await settle();

      await service.download(imported.id, OWNER);
      const view = await service.download(imported.id, OWNER);

      expect(downloads()).toEqual([trackOf(RG_AUTO, REC_X).id]);
      expect(view.entries).toHaveLength(1);
    });

    it('leaves an album the caller took out of the library alone', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      await h.prisma.userMusicAlbum.deleteMany({
        where: { userId: OWNER, albumId: albumByMbid(RG_AUTO).id },
      });

      await service.download(imported.id, OWNER);

      expect(downloads()).toEqual([]);
    });

    it('goes on after a refused track and keeps the refusal on its entry', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      jest
        .spyOn(h.acquisition, 'acquireTrack')
        .mockRejectedValueOnce(
          i18nError.conflict(ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE),
        );

      const view = await service.download(imported.id, OWNER);

      expect(view.entries.map((entry) => entry.lastError?.key ?? null)).toEqual(
        [ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE, null],
      );
      expect(downloads()).toEqual([trackOf(RG_AUTO, REC_Y).id]);

      const again = await service.download(imported.id, OWNER);
      expect(again.entries[0].lastError).toBeNull();
    });

    it("refuses another user's playlist", async () => {
      const imported = await service.import(URL, OWNER);
      await settle();

      expect(await rejectionKey(service.download(imported.id, STRANGER))).toBe(
        ERROR_KEYS.MUSIC_NOT_AVAILABLE,
      );
      expect(downloads()).toEqual([]);
    });
  });

  describe('removal marks', () => {
    it('skips an entry whose album the caller removed, and Volver a agregar brings it back', async () => {
      const imported = await service.import(URL, OWNER);
      await settle();
      h.prisma.seed('userMusicPlaylistRemoval', {
        userId: OWNER,
        spotifyTrackId: TRACK_X,
      });
      h.prisma.seed('userMusicPlaylistRemoval', {
        userId: OWNER,
        spotifyTrackId: TRACK_Y,
      });
      await h.prisma.musicAlbum.delete({
        where: { id: albumByMbid(RG_AUTO).id },
      });
      musicBrainz.searchRecordings.mockClear();

      await service.sync(imported.id, OWNER);
      await settle();

      expect(musicBrainz.searchRecordings).not.toHaveBeenCalled();
      expect(albumByMbid(RG_AUTO)).toBeUndefined();
      const view = await service.get(imported.id, OWNER);
      expect(view!.entries.map((entry) => entry.removedFromLibrary)).toEqual([
        true,
        true,
      ]);
      expect(view!.syncState).toBe('READY');

      const restored = await service.restoreEntry(
        imported.id,
        1,
        { spotifyTrackId: TRACK_X },
        OWNER,
      );

      expect(restored).toMatchObject({
        match: 'MATCHED',
        removedFromLibrary: false,
      });
      expect(owns(OWNER, RG_AUTO)).toBe(true);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(
        h.prisma.rows('userMusicPlaylistRemoval', {
          userId: OWNER,
          spotifyTrackId: TRACK_X,
        }),
      ).toHaveLength(0);
      expect(
        h.prisma.rows('userMusicPlaylistRemoval', {
          userId: OWNER,
          spotifyTrackId: TRACK_Y,
        }),
      ).toHaveLength(1);
    });
  });

  describe('recording search', () => {
    it('searches with the base title and still matches the full Spotify title', async () => {
      embed.playlist.mockResolvedValue(
        page([{ ...ENTRY_Y, title: `${ENTRY_Y.title} - Remasterizado 2007` }]),
      );

      const imported = await service.import(URL, OWNER);
      await settle();
      const view = await service.get(imported.id, OWNER);

      expect(musicBrainz.searchRecordings).toHaveBeenCalledWith(
        ENTRY_Y.title,
        ENTRY_Y.artistLine,
      );
      expect(view!.entries[0]).toMatchObject({ match: 'MATCHED' });
    });
  });

  describe('failures during a run', () => {
    // Nothing in a shared match asks whether music is on, so the run would carry on unnoticed.
    it('stops on an already matched entry once music is off', async () => {
      await service.import(URL, OWNER);
      await settle();
      const linked = registration.linkOwners.mock.calls.length;
      registration.linkOwners.mockImplementationOnce(async () => {
        h.settings.music_enabled = 'false';
      });

      await service.import(URL, STRANGER);
      await settle();

      expect(registration.linkOwners).toHaveBeenCalledTimes(linked + 1);
      expect(playlists().find((row) => row.userId === STRANGER)).toMatchObject({
        syncState: 'FAILED',
        lastErrorKey: ERROR_KEYS.MEDIA_TYPE_DISABLED,
      });
    });

    it('stops before the next entry and reads FAILED when music is turned off mid-run', async () => {
      musicBrainz.searchRecordings.mockImplementationOnce(async () => {
        h.settings.music_enabled = 'false';
        return [recordingFor(ENTRY_X, REC_X, RG_AUTO)];
      });

      await service.import(URL, OWNER);
      await settle();

      expect(playlists()[0]).toMatchObject({
        syncState: 'FAILED',
        lastErrorKey: ERROR_KEYS.MEDIA_TYPE_DISABLED,
      });
      expect(musicBrainz.searchRecordings).toHaveBeenCalledTimes(1);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(redis.store.size).toBe(0);
    });

    it('records a MusicBrainz failure on its entry and carries on with the next', async () => {
      musicBrainz.searchRecordings.mockRejectedValueOnce(
        i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE),
      );

      const imported = await service.import(URL, OWNER);
      await settle();
      const view = await service.get(imported.id, OWNER);

      expect(view!.syncState).toBe('READY');
      expect(view!.entries[0]).toMatchObject({
        match: 'PENDING',
        lastError: expect.objectContaining({
          key: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE,
        }),
      });
      expect(view!.entries[1]).toMatchObject({
        match: 'MATCHED',
        lastError: null,
      });
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
    });

    it('reads FAILED only when every attempted entry hit a MusicBrainz failure', async () => {
      musicBrainz.searchRecordings.mockRejectedValue(
        i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE),
      );

      await service.import(URL, OWNER);
      await settle();

      expect(playlists()[0]).toMatchObject({
        syncState: 'FAILED',
        lastErrorKey: ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE,
      });
    });
  });

  describe('YouTube playlists', () => {
    const LIST = 'PLabcdefghij';
    const VIDEO_X = 'vidXxxxxxx1';
    const VIDEO_Y = 'vidYyyyyyy2';
    const read = (entries: Parameters<typeof reads.report>[1]['entries']) => ({
      youtubePlaylistId: LIST,
      title: 'Mi lista',
      ownerName: null,
      coverUrl: null,
      entries,
      truncated: false,
    });
    const item = (position: number, videoId: string, entry: EmbedEntry) => ({
      position,
      videoId,
      title: entry.title,
      artistLine: entry.artistLine,
      artistIsMusicArtist: true,
      durationMs: entry.durationMs,
    });
    const openReads = () => h.prisma.rows('youtubePlaylistRead');

    it('creates a SYNCING row with no entries and one READING read', async () => {
      const view = await service.importYoutube(LIST, OWNER);

      expect(view).toMatchObject({
        source: 'YOUTUBE',
        youtubePlaylistId: LIST,
        syncState: 'SYNCING',
        spotifyId: '',
        spotifyUrl: '',
        sourceUrl: `https://www.youtube.com/playlist?list=${LIST}`,
      });
      expect(entries(view.id)).toHaveLength(0);
      expect(openReads()).toEqual([
        expect.objectContaining({ playlistId: view.id, state: 'READING' }),
      ]);

      await service.importYoutube(LIST, OWNER);
      expect(openReads()).toHaveLength(1);
    });

    it('fills the entries in order and lets the run match them', async () => {
      const view = await service.importYoutube(LIST, OWNER);
      await reads.report(
        openReads()[0].id,
        read([
          item(2, VIDEO_Y, ENTRY_Y),
          item(1, VIDEO_X, ENTRY_X),
          {
            ...item(3, '', ENTRY_X),
            title: '',
            artistLine: '',
            durationMs: null,
          },
        ]),
      );
      await settle();

      expect(entries(view.id).map((e) => e.youtubeVideoId)).toEqual([
        VIDEO_X,
        VIDEO_Y,
        null,
      ]);
      const after = await service.get(view.id, OWNER);
      expect(after!.entries.map((e) => e.match)).toEqual([
        'MATCHED',
        'MATCHED',
        'UNMATCHED',
      ]);
      expect(after!.syncState).toBe('READY');
      expect(h.prisma.rows('youtubeVideoMatch')).toHaveLength(2);
      expect(openReads()[0].state).toBe('DONE');
    });

    it('stores lastError and keeps the stored entries when a read fails', async () => {
      const view = await service.importYoutube(LIST, OWNER);
      await reads.report(openReads()[0].id, read([item(1, VIDEO_X, ENTRY_X)]));
      await settle();
      const before = entries(view.id).map((e) => ({ ...e }));

      await service.sync(view.id, OWNER);
      const second = openReads().find((r) => r.state === 'READING')!;
      await reads.reportFailed(second.id, ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND);

      expect(playlists()[0]).toMatchObject({
        syncState: 'FAILED',
        lastErrorKey: ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND,
      });
      expect(entries(view.id)).toEqual(before);
    });

    it('refuses an entry mutation naming the wrong key, both or neither', async () => {
      const view = await service.importYoutube(LIST, OWNER);
      await reads.report(openReads()[0].id, read([item(1, VIDEO_X, ENTRY_X)]));
      await settle();
      const hand = registerAlbum(RG_HAND);
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: hand.id });
      const handTrack = h.prisma.rows('musicTrack', { albumId: hand.id })[0];
      const attempt = (ref: {
        spotifyTrackId?: string;
        youtubeVideoId?: string;
      }) =>
        rejectionKey(
          service.setEntryTrack(view.id, 1, ref, handTrack.id, OWNER),
        );

      for (const ref of [
        { spotifyTrackId: TRACK_X },
        { youtubeVideoId: VIDEO_Y },
        { spotifyTrackId: TRACK_X, youtubeVideoId: VIDEO_X },
        {},
      ])
        expect(await attempt(ref)).toBe(
          ERROR_KEYS.MUSIC_PLAYLIST_ENTRY_NOT_FOUND,
        );
      expect(
        h.prisma.rows('youtubeVideoMatch', { chosenByUser: true }),
      ).toHaveLength(0);

      await service.setEntryTrack(
        view.id,
        1,
        { youtubeVideoId: VIDEO_X },
        handTrack.id,
        OWNER,
      );
      expect(
        h.prisma.rows('youtubeVideoMatch', { chosenByUser: true }),
      ).toHaveLength(1);
    });

    it('reads a Spotify playlist as source SPOTIFY with its own link', async () => {
      const view = await service.import(URL, OWNER);
      await settle();

      expect(view).toMatchObject({
        source: 'SPOTIFY',
        youtubePlaylistId: null,
        sourceUrl: `https://open.spotify.com/playlist/${SPOTIFY_PLAYLIST}`,
      });
      const full = await service.get(view.id, OWNER);
      expect(full!.entries[0].youtubeVideoId).toBeNull();
    });
  });
});
