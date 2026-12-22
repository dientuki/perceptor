import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { CatalogSourcesService } from '@/music/catalog/catalog-sources.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  STRANGER,
} from '@/music-acquisition/testing/music-harness';
import { YoutubeAlbumRegistrar } from './youtube-album-registrar';
import { YoutubeLinkService } from './youtube-link.service';
import { YoutubePlaylistReadService } from './youtube-playlist-read.service';
import { MusicPlaylistsService } from './music-playlists.service';
import { YoutubePlaylistReadInput } from './entities/youtube-playlist-read.entity';

// An album link only registers and owns the album (the rule of spec 152, then spec 161 requirement six): if the import
// acquired, queued a download row or pinned a video outside the album window, the user's click on
// "add this album" would start downloading from YouTube or attach the wrong video to a track, and
// nothing would report it. A failed match must also end the import as FAILED with the artist and
// name the web builds its search link from, or the row reads "reading" for ever.
describe('YouTube album link', () => {
  let h: MusicHarness;
  let registration: {
    findAlbumId: jest.Mock;
    linkOwners: jest.Mock;
    registerAppleCollection: jest.Mock;
    addAlbum: jest.Mock;
  };
  let catalog: {
    isEnabled: jest.Mock;
    searchAlbums: jest.Mock;
    album: jest.Mock;
  };
  let links: YoutubeLinkService;
  let reads: YoutubePlaylistReadService;
  let acquire: jest.SpyInstance;
  let importYoutube: jest.Mock;

  const VIDEOS = ['vid00000001', '', 'vid00000003'];
  const entries = VIDEOS.map((videoId, index) => ({
    position: index + 1,
    videoId,
    title: `Song ${index + 1}`,
    artistLine: 'Gustavo Cerati',
    artistIsMusicArtist: true,
    durationMs: 180_000,
  }));
  const report = (
    over: Partial<YoutubePlaylistReadInput> = {},
  ): YoutubePlaylistReadInput => ({
    youtubePlaylistId: 'OLAK5uy_x',
    title: 'Album - Gustavo Cerati',
    albumTitle: 'Amor Amarillo',
    albumArtist: 'Gustavo Cerati',
    entries,
    truncated: false,
    ...over,
  });

  beforeEach(async () => {
    h = await createMusicHarness();
    const artist = h.prisma.seed('musicArtist', { name: 'Gustavo Cerati' });
    const registered = h.prisma.seed('musicAlbum', {
      artistId: artist.id,
      title: 'Amor Amarillo Deluxe',
      genres: [],
      genreOverrides: [],
    });
    [1, 2, 3].forEach((position) =>
      h.prisma.seed('musicTrack', {
        albumId: registered.id,
        discNumber: 1,
        position,
        title: `Song ${position}`,
        durationMs: 180_000,
      }),
    );
    registration = {
      findAlbumId: jest.fn().mockResolvedValue(null),
      linkOwners: jest.fn().mockResolvedValue(undefined),
      registerAppleCollection: jest
        .fn()
        .mockResolvedValue({ id: registered.id }),
      addAlbum: jest.fn(),
    };
    catalog = {
      isEnabled: jest.fn().mockResolvedValue(true),
      searchAlbums: jest.fn().mockResolvedValue([
        {
          sourceId: 'apple-1',
          title: 'Amor Amarillo',
          artistName: 'Gustavo Cerati',
          trackCount: 3,
        },
      ]),
      album: jest.fn().mockResolvedValue({
        sourceId: 'apple-1',
        tracks: [1, 2, 3].map((position) => ({
          discNumber: 1,
          position,
          title: `Song ${position}`,
          artistCredit: 'Gustavo Cerati',
          durationMs: 180_000,
        })),
      }),
    };
    importYoutube = jest.fn().mockResolvedValue({ id: 9 });
    acquire = jest.spyOn(h.acquisition, 'acquireTracks');
    reads = new YoutubePlaylistReadService(
      h.prisma as unknown as PrismaService,
      {
        enqueueRead: jest.fn().mockResolvedValue(true),
        withdrawRead: jest.fn().mockResolvedValue(true),
      } as unknown as MusicQueueService,
      h.reports,
    );
    links = new YoutubeLinkService(
      h.prisma as unknown as PrismaService,
      { assertMusicEnabled: jest.fn() } as unknown as MediaCapabilitiesService,
      { importYoutube } as unknown as MusicPlaylistsService,
      reads,
      new YoutubeAlbumRegistrar(
        h.prisma as unknown as PrismaService,
        catalog as unknown as CatalogSourcesService,
        {
          searchAlbumReleaseGroups: jest.fn().mockResolvedValue([]),
        } as unknown as MusicBrainzClient,
        registration as unknown as MusicRegistrationService,
        h.acquisition,
      ),
    );
  });

  afterEach(() => h.cleanup());

  const album = (id: string) => `https://music.youtube.com/playlist?list=${id}`;
  const albumTracks = () =>
    h.prisma.rows('musicTrack', {}).filter((t) => t.title.startsWith('Song'));

  it('registers and owns the matched album, pins the videos by position and queues nothing', async () => {
    const { albumImport } = await links.import(
      'https://music.youtube.com/playlist?list=OLAK5uy_x',
      OWNER,
    );
    await reads.report(albumImport!.id, report());

    const [first, unavailable, third] = albumTracks();
    expect(registration.registerAppleCollection).toHaveBeenCalledWith(
      'apple-1',
      'US',
      OWNER,
    );
    expect([
      first.youtubeVideoId,
      unavailable.youtubeVideoId,
      third.youtubeVideoId,
    ]).toEqual(['vid00000001', null, 'vid00000003']);
    expect(h.prisma.rows('musicTrackDownload', {})).toHaveLength(0);
    expect(acquire).not.toHaveBeenCalled();
    const row = h.prisma.rows('youtubePlaylistRead', {
      id: albumImport!.id,
    })[0];
    expect([row.state, row.albumId]).toEqual(['DONE', first.albumId]);
  });

  it('reuses an album that is already registered instead of registering it again', async () => {
    await reads.report(
      (await links.import(album('OLAK5uy_x'), OWNER)).albumImport!.id,
      report(),
    );
    registration.registerAppleCollection.mockClear();

    await reads.report(
      (await links.import(album('OLAK5uy_y'), STRANGER)).albumImport!.id,
      report({ albumTitle: 'Amor Amarillo Deluxe' }),
    );

    expect(registration.registerAppleCollection).not.toHaveBeenCalled();
    expect(registration.linkOwners).toHaveBeenCalledWith(
      albumTracks()[0].albumId,
      [STRANGER],
    );
  });

  it('fails with youtube_album_no_match and the artist and name when no catalog album qualifies', async () => {
    catalog.searchAlbums.mockResolvedValue([]);
    const { albumImport } = await links.import(album('OLAK5uy_x'), OWNER);

    await reads.report(albumImport!.id, report({ albumTitle: 'Nowhere' }));

    const row = h.prisma.rows('youtubePlaylistRead', {
      id: albumImport!.id,
    })[0];
    expect([row.state, row.errorKey, row.errorParams]).toEqual([
      'FAILED',
      'error.music.youtube_album_no_match',
      { artist: 'Gustavo Cerati', name: 'Nowhere' },
    ]);
    expect(registration.registerAppleCollection).not.toHaveBeenCalled();
  });

  it('returns the READING import of the same id instead of queueing a second read', async () => {
    const first = await links.import(album('OLAK5uy_x'), OWNER);
    const second = await links.import(album('OLAK5uy_x'), OWNER);

    expect(second.albumImport!.id).toBe(first.albumImport!.id);
    expect(h.prisma.rows('youtubePlaylistRead', {})).toHaveLength(1);
  });

  // Losing asAlbum splits a compilation into one album per song and reports nothing.
  describe('a playlist link declared as a record', () => {
    const longer = entries.map((entry, index) => ({
      ...entry,
      videoId: `vid0000000${index + 1}`,
      durationMs: 240_000,
    }));
    const list = report({
      title: 'Amor Amarillo',
      albumTitle: null,
      albumArtist: null,
      entries: longer,
    });

    it('registers one album despite video-length durations and stores no playlist', async () => {
      const { kind, albumImport } = await links.import(
        album('PLrecord'),
        OWNER,
        true,
      );
      await reads.report(albumImport!.id, list);

      expect(kind).toBe('ALBUM');
      expect(importYoutube).not.toHaveBeenCalled();
      expect(registration.registerAppleCollection).toHaveBeenCalledTimes(1);
      expect(
        h.prisma.rows('youtubePlaylistRead', { id: albumImport!.id })[0].state,
      ).toBe('DONE');
      expect(h.prisma.rows('musicTrackDownload', {})).toHaveLength(0);
    });

    it('pins a reordered list by title', async () => {
      const { albumImport } = await links.import(
        album('PLrecord'),
        OWNER,
        true,
      );
      const swapped = [entries[2], entries[0]].map((entry, index) => ({
        ...entry,
        position: index + 1,
      }));
      const middle = { ...entries[1], videoId: 'vid00000002', position: 3 };
      await reads.report(albumImport!.id, {
        ...list,
        entries: [...swapped, middle],
      });

      expect(albumTracks().map((track) => track.youtubeVideoId)).toEqual([
        'vid00000001',
        'vid00000002',
        'vid00000003',
      ]);
    });

    it('refuses a catalog album the list covers too little of', async () => {
      const { albumImport } = await links.import(
        album('PLrecord'),
        OWNER,
        true,
      );
      await reads.report(albumImport!.id, {
        ...list,
        entries: longer.slice(0, 2),
      });

      expect(registration.registerAppleCollection).not.toHaveBeenCalled();
      expect(
        h.prisma.rows('youtubePlaylistRead', { id: albumImport!.id })[0],
      ).toMatchObject({
        state: 'FAILED',
        errorParams: { artist: 'Gustavo Cerati', name: 'Amor Amarillo' },
      });
    });

    it('stays a playlist when it is not declared', async () => {
      const { kind } = await links.import(album('PLrecord'), OWNER);

      expect(kind).toBe('PLAYLIST');
      expect(importYoutube).toHaveBeenCalledWith('PLrecord', OWNER);
    });
  });

  it('still refuses an album link whose durations do not fit', async () => {
    const { albumImport } = await links.import(album('OLAK5uy_x'), OWNER);
    await reads.report(
      albumImport!.id,
      report({
        entries: entries.map((entry) => ({ ...entry, durationMs: 240_000 })),
      }),
    );

    expect(registration.registerAppleCollection).not.toHaveBeenCalled();
  });

  it("lists only the caller's READING and FAILED imports, and dismissing cancels one", async () => {
    const mine = (await links.import(album('OLAK5uy_a'), OWNER)).albumImport!;
    const failed = (await links.import(album('OLAK5uy_b'), OWNER)).albumImport!;
    const done = (await links.import(album('OLAK5uy_c'), OWNER)).albumImport!;
    await links.import(album('OLAK5uy_d'), STRANGER);
    await reads.fail(failed.id, 'error.music.playlist_not_found');
    await reads.complete(done.id, {});

    const listed = await links.list(OWNER);

    expect(listed.map((i) => i.id).sort()).toEqual([mine.id, failed.id].sort());
    expect(await links.dismiss(mine.id, STRANGER)).toBe(false);
    expect(await links.dismiss(mine.id, OWNER)).toBe(true);
    expect((await links.list(OWNER)).map((i) => i.id)).toEqual([failed.id]);
  });
});
