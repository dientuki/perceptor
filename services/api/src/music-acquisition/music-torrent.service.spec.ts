import { Prisma } from '@prisma/client';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { TorrentClientError } from '@/clients/torrent/client';
import {
  createMusicHarness,
  errorKeyOf,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';
import { METADATA_TIMEOUT_MS } from './music-torrent.service';

const HASH = 'b'.repeat(40);
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=Soda+Stereo+-+Cancion+Animal+FLAC`;
const URLS = ['http://indexer/download/1.torrent'];

const file = (index: number, name: string, size = 1_000, priority = 1) => ({
  index,
  name,
  size,
  priority,
  progress: 0,
});

// This suite exists because every failure of a music torrent's user side is silent (Spec 131,
// REQ-4 REQ-5 REQ-6 AC-4 AC-7 AC-11): a second source opened beside an active one downloads the
// album twice and files whichever finishes first; a YouTube trigger accepted under a running
// torrent splits the album between two sources; a forced replacement that leaves the old torrent
// in qBittorrent keeps downloading into a folder nothing points at; a magnet with no peers that
// is never timed out sits in QUEUED forever; a discography whose files are never deselected fills
// the disk; and a selection that is applied with no audio file, or with a path the torrent does
// not list, starts a download that can only end in `torrent_no_match`. The rows live in the
// in-memory Prisma fake and the torrent client is a recording double, because what is under test
// is which rows exist and which client calls were made, in which order.
describe('MusicTorrentService', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
  });

  afterEach(() => h.cleanup());

  const sources = () =>
    h.prisma.rows('mediaSource', { musicAlbumId: h.album.id });
  const torrentRow = () => h.prisma.rows('musicTorrent', { infoHash: HASH })[0];
  const torrentSource = () => {
    const torrent = torrentRow();
    return torrent
      ? h.prisma.rows('mediaSource', {
          musicAlbumId: h.album.id,
          musicTorrentId: torrent.id,
        })[0]
      : undefined;
  };
  const torrentOf = (source: Record<string, any>) =>
    h.prisma.rows('musicTorrent', { id: source.musicTorrentId })[0];
  const paramsOf = (failure: unknown) =>
    (failure as { response: { i18n: { params?: unknown } } }).response.i18n
      .params;
  const pendingSource = ({
    awaitingFileSelection = false,
    createdAt = new Date(),
    ...overrides
  }: Record<string, unknown> = {}) => {
    const downloadPath = `music-torrent/${h.album.id}-0123456789abcdef`;
    const torrent = h.prisma.seed('musicTorrent', {
      infoHash: HASH,
      downloadPath,
      awaitingFileSelection,
      createdAt,
      updatedAt: new Date(),
    });
    return h.prisma.seed('mediaSource', {
      kind: 'TORRENT_FILE',
      status: 'PENDING',
      musicAlbumId: h.album.id,
      musicTorrentId: torrent.id,
      downloadPath,
      updatedAt: new Date(),
      ...overrides,
    });
  };
  const rowsFor = (source: Record<string, any>) =>
    h.tracks.map((track) =>
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: source.id,
        trackId: track.id,
        status: 'QUEUED',
      }),
    );

  describe('adding a release', () => {
    it('opens one pending source covering every track, completed or not, added stopped at metadata', async () => {
      h.track(h.tracks[0].id).filePath =
        'Music/Soda Stereo/Cancion animal/01 Track 1.flac';

      const download = await h.torrents.addMagnet(
        h.album.id,
        MAGNET,
        true,
        OWNER,
      );

      const source = torrentSource()!;
      expect(source).toMatchObject({
        kind: 'TORRENT_FILE',
        status: 'PENDING',
        infoHash: null,
      });
      expect(torrentOf(source)).toMatchObject({
        infoHash: HASH,
        awaitingFileSelection: false,
        downloadPath: source.downloadPath,
      });
      expect(source.downloadPath).toMatch(
        new RegExp(`^${h.album.id}-[0-9a-f]{16}$`),
      );
      expect(source.downloadPath).not.toContain('music-torrent');
      expect(source.downloadPath).not.toContain('/');
      expect(
        h.prisma
          .rows('musicTrackDownload', { mediaSourceId: source.id })
          .map((row) => row.trackId),
      ).toEqual(h.tracks.map((track) => track.id));
      const [urls, tags, category, options] = h.torrent.add.mock.calls[0];
      expect(urls).toEqual([MAGNET]);
      expect(tags).toEqual([`music-album-${h.album.id}`]);
      expect(category).toBe('music');
      expect(options).toEqual({
        folder: source.downloadPath,
        stopCondition: 'MetadataReceived',
      });
      expect(download).toMatchObject({
        mediaSourceId: source.id,
        kind: 'TORRENT_FILE',
        infoHash: HASH,
      });
    });

    it('refuses with album_replace_required while a YouTube download is in flight, touching nothing', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      const failure = await h.torrents
        .addTorrent(
          h.album.id,
          { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
          OWNER,
        )
        .catch((err: unknown) => err);

      expect(errorKeyOf(failure)).toBe(ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED);
      expect(paramsOf(failure)).toEqual({ files: 0, inFlight: 1 });
      expect(sources()).toHaveLength(1);
      expect(sources()[0].kind).toBe('YOUTUBE_MUSIC');
      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(h.queue.withdraw).not.toHaveBeenCalled();
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
    });

    it('refuses with the file count when the album holds library files and nothing is in flight', async () => {
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      h.track(h.tracks[1].id).filePath = 'Music/b.flac';

      const failure = await h.torrents
        .addMagnet(h.album.id, MAGNET, false, OWNER)
        .catch((err: unknown) => err);

      expect(errorKeyOf(failure)).toBe(ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED);
      expect(paramsOf(failure)).toEqual({ files: 2, inFlight: 0 });
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('adds with no warning when the album holds no file and has nothing in flight', async () => {
      await h.torrents.addMagnet(h.album.id, MAGNET, false, OWNER);

      expect(torrentSource()).toBeDefined();
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
    });

    it('leaves the old source, its rows and the library untouched when the client rejects the add', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      const rowsBefore = h.prisma.rows('musicTrackDownload').length;
      h.torrent.add.mockRejectedValueOnce(new TorrentClientError('nope', 400));

      const key = await rejectionKey(
        h.torrents.addMagnet(h.album.id, MAGNET, true, OWNER),
      );

      expect(key).toBe(ERROR_KEYS.TORRENT_CLIENT_REJECTED);
      expect(sources().map((source) => source.kind)).toEqual(['YOUTUBE_MUSIC']);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(rowsBefore);
      expect(h.prisma.rows('musicTrackDownload', { discardedAt: null })).toHaveLength(
        rowsBefore,
      );
      expect(h.queue.withdraw).not.toHaveBeenCalled();
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
      expect(h.track(h.tracks[0].id).filePath).toBe('Music/a.flac');
    });

    it('does not adopt a stray file in the album folder: the release still covers every track', async () => {
      const spy = jest.spyOn(h.acquisition, 'adoptHeld');
      h.track(h.tracks[0].id).filePath = null;

      await h.torrents.addMagnet(h.album.id, MAGNET, true, OWNER);

      expect(spy).not.toHaveBeenCalled();
      expect(
        h.prisma.rows('musicTrackDownload', {
          mediaSourceId: torrentSource()!.id,
        }),
      ).toHaveLength(h.tracks.length);
    });

    it('with force, unwinds the YouTube source after the add and replaces every track, filed ones included', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const filed = h.liveOf(h.tracks[0].id);
      Object.assign(filed, {
        status: 'READY',
        relativePath: 'music/1/a.opus',
        convertedAt: new Date(),
        filedAt: new Date(),
      });
      h.track(h.tracks[0].id).filePath = 'Music/a.opus';
      h.track(h.tracks[1].id).filePath = 'Music/b.opus';
      h.track(h.tracks[1].id).fileAdopted = true;

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: 'Release', force: true },
        OWNER,
      );

      expect(sources().map((source) => source.kind)).toEqual([
        'TORRENT_SEARCH',
      ]);
      expect(h.queue.withdraw).toHaveBeenCalled();
      expect(h.torrent.add.mock.invocationCallOrder[0]).toBeLessThan(
        h.queue.withdraw.mock.invocationCallOrder[0],
      );
      expect(
        h.prisma.rows('musicTrackDownload').map((row) => row.trackId),
      ).toEqual(h.tracks.map((track) => track.id));
      const [run] = h.prisma.rows('musicAlbumClean');
      expect(run).toMatchObject({
        albumId: h.album.id,
        removeAfter: false,
        replaceSourceId: torrentSource()!.id,
      });
      const items = h.prisma.rows('musicAlbumCleanItem', { cleanId: run.id });
      expect(items.map((item) => [item.trackId, item.allowAdopted])).toEqual([
        [h.tracks[0].id, false],
        [h.tracks[1].id, true],
      ]);
      expect(h.convertQueue.enqueueClean).toHaveBeenCalledTimes(2);
    });

    it('with force over an active torrent, removes that torrent from qBittorrent once the new one is accepted', async () => {
      const { source: old } = seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
      );

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: null, force: true },
        OWNER,
      );

      expect(h.torrent.remove).toHaveBeenCalledWith('a'.repeat(40), true);
      expect(h.torrent.add.mock.invocationCallOrder[0]).toBeLessThan(
        h.torrent.remove.mock.invocationCallOrder[0],
      );
      expect(h.prisma.rows('mediaSource', { id: old.id })).toHaveLength(0);
      expect(sources()).toHaveLength(1);
    });

    it('rolls the new release back and keeps the old source when qBittorrent refuses to drop the old torrent', async () => {
      const { source: old } = seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
      );
      h.torrent.remove.mockRejectedValueOnce(
        new TorrentClientError('down', 500),
      );

      const key = await rejectionKey(
        h.torrents.addTorrent(
          h.album.id,
          { infoHash: HASH, urls: URLS, releaseTitle: null, force: true },
          OWNER,
        ),
      );

      expect(key).toBe(ERROR_KEYS.TORRENT_CLIENT_REJECTED);
      expect(h.prisma.rows('mediaSource', { id: old.id })).toHaveLength(1);
      expect(sources()).toHaveLength(1);
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
    });

    it('is not blocked by a torrent source whose rows all failed', async () => {
      seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
        'ERROR',
      );

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: null, force: false },
        OWNER,
      );

      expect(torrentSource()).toBeDefined();
    });

    it('deletes the new source and keeps the failed rows live when qBittorrent rejects the add', async () => {
      const { rows: failed } = seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
        'ERROR',
      );
      h.torrent.add.mockRejectedValueOnce(new TorrentClientError('nope', 400));

      const key = await rejectionKey(
        h.torrents.addTorrent(
          h.album.id,
          { infoHash: HASH, urls: URLS, releaseTitle: null, force: false },
          OWNER,
        ),
      );

      expect(key).toBe(ERROR_KEYS.TORRENT_CLIENT_REJECTED);
      expect(torrentSource()).toBeUndefined();
      expect(torrentRow()).toBeUndefined();
      expect(failed.every((row) => row.discardedAt === null)).toBe(true);
    });

    it('answers not_available to a caller who does not hold the album', async () => {
      expect(
        await rejectionKey(
          h.torrents.addMagnet(h.album.id, MAGNET, false, STRANGER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('refuses search and add while music is disabled', async () => {
      h.settings.music_enabled = 'false';

      expect(
        await rejectionKey(h.torrents.search(h.album.id, null, OWNER)),
      ).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
      expect(
        await rejectionKey(
          h.torrents.addMagnet(h.album.id, MAGNET, false, OWNER),
        ),
      ).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
      expect(h.indexer.search).not.toHaveBeenCalled();
    });
  });

  // This block exists because a shared music torrent fails silently in both directions (Spec 132,
  // REQ-2 REQ-4 AC-5 AC-8 AC-9 AC-11): an add that calls qBittorrent again for a hash it already
  // holds is ignored by the client while a second row waits forever on metadata that never comes;
  // a join that trusts a row qBittorrent already dropped leaves the album PENDING on nothing; a
  // forced add that unwinds an album the user did not tick deletes a download nobody asked to
  // replace; a busy refusal naming the wrong albums sends the user to the wrong confirmation; a
  // concurrent create that is not re-read as a join throws after the other add reached qBittorrent;
  // and a rollback that deletes a torrent row another album joined in the meantime orphans that
  // album's source. The rows live in the in-memory Prisma fake and the torrent client is a
  // recording double, because what is under test is which rows exist and which client calls ran.
  // Spec 157, T007
  describe('enrichment priority', () => {
    it('prioritizes the album a release was added for', async () => {
      await h.torrents.addMagnet(h.album.id, MAGNET, true, OWNER);

      expect(h.priority.prioritize).toHaveBeenCalledWith(h.album.id);
    });

    it('never fails the add when the token throws', async () => {
      h.priority.prioritize.mockImplementation(() => {
        throw new Error('boom');
      });

      await expect(
        h.torrents.addMagnet(h.album.id, MAGNET, true, OWNER),
      ).resolves.toBeDefined();
      expect(torrentSource()).toBeDefined();
    });
  });

  describe('shared torrents and several albums', () => {
    const addInput = (force = false) => ({
      kind: 'TORRENT_SEARCH' as const,
      infoHash: HASH,
      urls: URLS,
      releaseTitle: 'Soda Stereo - Discografia [FLAC]',
      force,
    });
    const otherAlbum = (title: string) => {
      const album = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title,
      });
      const tracks = [1, 2].map((position) =>
        h.prisma.seed('musicTrack', {
          albumId: album.id,
          discNumber: 1,
          position,
          title: `${title} ${position}`,
          durationMs: 180_000,
        }),
      );
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: album.id });
      return { album, tracks };
    };
    const shared = (albumId: number, status = 'DOWNLOADING') => {
      const torrent = h.prisma.seed('musicTorrent', {
        infoHash: HASH,
        downloadPath: `music-torrent/${albumId}-0123456789abcdef`,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const source = h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status,
        musicAlbumId: albumId,
        musicTorrentId: torrent.id,
        downloadPath: torrent.downloadPath,
      });
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: source.id,
        trackId: h.prisma.rows('musicTrack', { albumId })[0].id,
        status: status === 'PENDING' ? 'QUEUED' : status,
      });
      return { torrent, source };
    };
    const inClient = () =>
      h.torrent.info.mockResolvedValue([
        { hash: HASH.toUpperCase(), state: 'DOWNLOADING', progress: 0.4 },
      ]);
    const uniqueViolation = () =>
      new Prisma.PrismaClientKnownRequestError('duplicate infoHash', {
        code: 'P2002',
        clientVersion: 'test',
      });

    // Spec 132, REQ-4 REQ-5 T024
    it('joins a release another album shares while qBittorrent holds it, adding nothing and leaving the selection to the tick', async () => {
      const { album: signos } = otherAlbum('Signos');
      const { torrent, source: held } = shared(signos.id);
      inClient();

      const download = await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
        OWNER,
      );

      const joined = sources()[0];
      expect(joined).toMatchObject({
        musicTorrentId: torrent.id,
        status: 'PENDING',
        downloadPath: torrent.downloadPath,
      });
      expect(
        h.prisma.rows('musicTrackDownload', { mediaSourceId: joined.id }),
      ).toHaveLength(3);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(1);
      expect(torrentOf(joined).awaitingFileSelection).toBe(false);
      expect(h.prisma.rows('mediaSource', { id: held.id })[0].status).toBe(
        'DOWNLOADING',
      );
      expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(download).toMatchObject({
        mediaSourceId: joined.id,
        infoHash: HASH,
      });
    });

    it('leaves the picker to the metadata tick when no sharing source is past PENDING', async () => {
      const { album: signos } = otherAlbum('Signos');
      shared(signos.id, 'PENDING');
      inClient();

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
        OWNER,
      );

      expect(torrentOf(sources()[0]).awaitingFileSelection).toBe(false);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('retires a row qBittorrent no longer holds and adds the release again for this album only', async () => {
      const { album: signos } = otherAlbum('Signos');
      const { torrent: old, source: history } = shared(signos.id, 'SCANNED');

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
        OWNER,
      );

      expect(h.prisma.rows('musicTorrent', { id: old.id })[0]).toMatchObject({
        infoHash: null,
      });
      expect(
        h.prisma.rows('musicTorrent', { id: old.id })[0].retiredAt,
      ).toBeInstanceOf(Date);
      const fresh = torrentRow();
      expect(fresh.id).not.toBe(old.id);
      expect(sources()[0].musicTorrentId).toBe(fresh.id);
      expect(
        h.prisma.rows('mediaSource', { id: history.id })[0].musicTorrentId,
      ).toBe(old.id);
      expect(h.torrent.add).toHaveBeenCalledTimes(1);
      expect(h.torrent.add.mock.calls[0][1]).toEqual([
        `music-album-${h.album.id}`,
      ]);
    });

    it('returns the source unchanged for an album already sharing the torrent', async () => {
      const { torrent, source } = shared(h.album.id);
      inClient();

      const [download] = await h.torrents.addToAlbums(
        [h.album.id],
        addInput(),
        OWNER,
      );

      expect(download.mediaSourceId).toBe(source.id);
      expect(sources()).toHaveLength(1);
      expect(torrentRow().awaitingFileSelection).toBe(false);
      expect(torrent.infoHash).toBe(HASH);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('replaces an album own finished source on the torrent with a fresh one on the same torrent', async () => {
      const { album: signos } = otherAlbum('Signos');
      const { torrent } = shared(signos.id);
      const finished = h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_MATCH,
        musicAlbumId: h.album.id,
        musicTorrentId: torrent.id,
        downloadPath: torrent.downloadPath,
      });
      inClient();

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
        OWNER,
      );

      expect(h.prisma.rows('mediaSource', { id: finished.id })).toHaveLength(0);
      expect(sources()).toHaveLength(1);
      expect(sources()[0].musicTorrentId).toBe(torrent.id);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('refuses a release a film holds, on the singular and the plural path, before calling qBittorrent', async () => {
      h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status: 'DOWNLOADING',
        infoHash: HASH,
        movieId: 7,
        episodeId: null,
        seasonId: null,
      });
      (h.prisma as Record<string, any>).movie = {
        findUnique: async () => ({ title: 'Relatos salvajes' }),
      };

      expect(
        await rejectionKey(
          h.torrents.addMagnet(h.album.id, MAGNET, false, OWNER),
        ),
      ).toBe(ERROR_KEYS.MAGNET_ALREADY_ATTACHED);
      expect(
        await rejectionKey(
          h.torrents.addMagnetToAlbums([h.album.id], MAGNET, true, OWNER),
        ),
      ).toBe(ERROR_KEYS.MAGNET_ALREADY_ATTACHED);
      expect(sources()).toHaveLength(0);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(0);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('answers albums_required for an empty or duplicated list and not_available for an album not held', async () => {
      const foreign = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Ajena',
      });

      expect(
        await rejectionKey(h.torrents.addToAlbums([], addInput(), OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_ALBUMS_REQUIRED);
      expect(
        await rejectionKey(
          h.torrents.addToAlbums([h.album.id, h.album.id], addInput(), OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_ALBUMS_REQUIRED);
      expect(
        await rejectionKey(
          h.torrents.addToAlbums([h.album.id, foreign.id], addInput(), OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(
        await rejectionKey(
          h.torrents.addToAlbums([h.album.id], addInput(), STRANGER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(sources()).toHaveLength(0);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('refuses while music is disabled', async () => {
      h.settings.music_enabled = 'false';

      expect(
        await rejectionKey(
          h.torrents.addToAlbums([h.album.id], addInput(), OWNER),
        ),
      ).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
    });

    it('adds once and opens one source per album, returned in albumIds order', async () => {
      const { album: signos, tracks } = otherAlbum('Signos');

      const downloads = await h.torrents.addToAlbums(
        [signos.id, h.album.id],
        addInput(),
        OWNER,
      );

      const torrent = torrentRow();
      const bySignos = h.prisma.rows('mediaSource', {
        musicAlbumId: signos.id,
      });
      expect(bySignos).toHaveLength(1);
      expect(sources()).toHaveLength(1);
      expect(downloads.map((download) => download.mediaSourceId)).toEqual([
        bySignos[0].id,
        sources()[0].id,
      ]);
      for (const source of [bySignos[0], sources()[0]])
        expect(source).toMatchObject({
          musicTorrentId: torrent.id,
          status: 'PENDING',
          downloadPath: torrent.downloadPath,
        });
      expect(
        h.prisma
          .rows('musicTrackDownload', { mediaSourceId: bySignos[0].id })
          .map((row) => row.trackId),
      ).toEqual(tracks.map((track) => track.id));
      expect(h.torrent.add).toHaveBeenCalledTimes(1);
      expect(h.torrent.add.mock.calls[0][1]).toEqual([
        `music-album-${signos.id}`,
        `music-album-${h.album.id}`,
      ]);
    });

    it('refuses with albums_source_busy naming every busy album in albumIds order, adding nothing', async () => {
      const { album: signos } = otherAlbum('Signos');
      const { album: free } = otherAlbum('Dynamo');
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      await h.acquisition.acquireAlbum(signos.id, OWNER);
      const before = h.prisma.rows('mediaSource').length;

      const failure = await h.torrents
        .addToAlbums([signos.id, free.id, h.album.id], addInput(), OWNER)
        .catch((err: unknown) => err);

      expect(errorKeyOf(failure)).toBe(ERROR_KEYS.MUSIC_ALBUMS_SOURCE_BUSY);
      expect(
        (failure as { response: { i18n: { params: unknown } } }).response.i18n
          .params,
      ).toEqual({ albums: 'Signos, Canción animal' });
      expect(h.prisma.rows('mediaSource')).toHaveLength(before);
      expect(h.prisma.rows('musicTorrent')).toHaveLength(0);
      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(h.queue.withdraw).not.toHaveBeenCalled();
    });

    it('answers the plural key even with a single album, and the replace-required one on the album page', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(
        await rejectionKey(
          h.torrents.addToAlbums([h.album.id], addInput(), OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_ALBUMS_SOURCE_BUSY);
      expect(
        await rejectionKey(
          h.torrents.addTorrent(
            h.album.id,
            { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
            OWNER,
          ),
        ),
      ).toBe(ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED);
    });

    it('with force, deletes only the busy albums active sources before adding', async () => {
      const { album: signos } = otherAlbum('Signos');
      const { album: untouched } = otherAlbum('Dynamo');
      await h.acquisition.acquireAlbum(signos.id, OWNER);
      await h.acquisition.acquireAlbum(untouched.id, OWNER);
      const kept = h.prisma.rows('mediaSource', {
        musicAlbumId: untouched.id,
      })[0];

      await h.torrents.addToAlbums(
        [signos.id, h.album.id],
        addInput(true),
        OWNER,
      );

      expect(
        h.prisma
          .rows('mediaSource', { musicAlbumId: signos.id })
          .map((source) => source.kind),
      ).toEqual(['TORRENT_SEARCH']);
      expect(h.prisma.rows('mediaSource', { id: kept.id })).toHaveLength(1);
      expect(
        h.prisma.rows('musicTrackDownload', { mediaSourceId: kept.id }),
      ).toHaveLength(2);
      expect(h.queue.withdraw.mock.invocationCallOrder[0]).toBeLessThan(
        h.torrent.add.mock.invocationCallOrder[0],
      );
    });

    it('joins the torrent a concurrent add created instead of failing on the unique hash', async () => {
      const { album: signos } = otherAlbum('Signos');
      let raced: Record<string, any> | undefined;
      jest
        .spyOn(h.prisma.musicTorrent, 'create')
        .mockImplementationOnce(async () => {
          raced = shared(signos.id, 'PENDING').torrent;
          throw uniqueViolation();
        });

      await h.torrents.addTorrent(
        h.album.id,
        { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
        OWNER,
      );

      expect(h.prisma.rows('musicTorrent')).toHaveLength(1);
      expect(sources()).toHaveLength(1);
      expect(sources()[0].musicTorrentId).toBe(raced!.id);
      expect(h.torrent.add).not.toHaveBeenCalled();
    });

    it('keeps the torrent row an album joined while qBittorrent was refusing the add', async () => {
      const { album: signos } = otherAlbum('Signos');
      let joiner: Record<string, any> | undefined;
      h.torrent.add.mockImplementationOnce(async () => {
        joiner = h.prisma.seed('mediaSource', {
          kind: 'TORRENT_SEARCH',
          status: 'PENDING',
          musicAlbumId: signos.id,
          musicTorrentId: torrentRow().id,
        });
        throw new TorrentClientError('nope', 400);
      });

      const key = await rejectionKey(
        h.torrents.addTorrent(
          h.album.id,
          { infoHash: HASH, urls: URLS, releaseTitle: 'x', force: false },
          OWNER,
        ),
      );

      expect(key).toBe(ERROR_KEYS.TORRENT_CLIENT_REJECTED);
      expect(sources()).toHaveLength(0);
      expect(torrentRow()).toBeDefined();
      expect(h.prisma.rows('mediaSource', { id: joiner!.id })).toHaveLength(1);
    });
  });

  describe('YouTube triggers under an active torrent', () => {
    beforeEach(() => {
      seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
      );
    });

    it('refuses acquireAlbum, acquireTrack and setYoutube with album_torrent_active', async () => {
      h.track(h.tracks[0].id).youtubeVideoId = 'dQw4w9WgXcQ';

      expect(
        await rejectionKey(h.acquisition.acquireAlbum(h.album.id, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE);
      expect(
        await rejectionKey(h.acquisition.acquireTrack(h.tracks[0].id, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE);
      expect(
        await rejectionKey(
          h.acquisition.setYoutube(h.tracks[0].id, 'oHg5SJYRHA0', OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE);
      expect(sources()).toHaveLength(1);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });

    it('lets acquireArtist skip the album without an error', async () => {
      const downloads = await h.acquisition.acquireArtist(h.artist.id, OWNER);

      expect(downloads).toEqual([]);
      expect(sources()).toHaveLength(1);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('metadata tick', () => {
    it('fails a source with no metadata after the timeout, removing the torrent first', async () => {
      const source = pendingSource({
        createdAt: new Date(Date.now() - METADATA_TIMEOUT_MS - 1_000),
      });
      const rows = rowsFor(source);

      await h.torrents.tick();

      expect(h.torrent.remove).toHaveBeenCalledWith(HASH, true);
      expect(source).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
      });
      expect(
        rows.map((row) => [row.status, row.errorKey, row.retryable]),
      ).toEqual(
        rows.map(() => ['ERROR', ERROR_KEYS.MUSIC_TORRENT_NO_METADATA, true]),
      );
    });

    it('leaves a source pending before the timeout', async () => {
      const source = pendingSource({
        createdAt: new Date(Date.now() - METADATA_TIMEOUT_MS + 60_000),
      });

      await h.torrents.tick();

      expect(source.status).toBe('PENDING');
      expect(h.torrent.remove).not.toHaveBeenCalled();
    });

    it('keeps the source pending when qBittorrent refuses the removal at the timeout', async () => {
      const source = pendingSource({
        createdAt: new Date(Date.now() - METADATA_TIMEOUT_MS - 1_000),
      });
      h.torrent.remove.mockRejectedValueOnce(
        new TorrentClientError('down', 500),
      );

      await h.torrents.tick();

      expect(source.status).toBe('PENDING');
    });

    it('reads arrived metadata from the file list even when qBittorrent reports the torrent stopped', async () => {
      const source = pendingSource({
        createdAt: new Date(Date.now() - METADATA_TIMEOUT_MS - 1_000),
      });
      h.torrent.info.mockResolvedValue([
        {
          hash: HASH,
          state: 'PAUSED',
          rawState: 'stoppedDL',
          progress: 0,
          dlspeed: 0,
        },
      ]);
      h.torrent.files.mockResolvedValue([
        file(0, 'Album/01 Track 1.flac'),
        file(1, 'Album/02 Track 2.flac'),
        file(2, 'Album/03 Track 3.flac'),
        file(3, 'Album/cover.jpg'),
        file(4, 'Album/album.cue'),
      ]);

      await h.torrents.tick();

      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [3], 0);
      expect(h.torrent.start).toHaveBeenCalledWith(HASH);
      expect(
        h.torrent.setFilePriority.mock.invocationCallOrder[0],
      ).toBeLessThan(h.torrent.start.mock.invocationCallOrder[0]);
      expect(source.status).toBe('QUEUED');
      expect(torrentOf(source).awaitingFileSelection).toBe(false);
    });

    it('holds a manual discography for the file picker without starting it', async () => {
      const source = pendingSource();
      h.torrent.files.mockResolvedValue([
        file(0, 'Disco/1990 - A/01.flac'),
        file(1, 'Disco/1992 - B/01.flac'),
      ]);

      await h.torrents.tick();

      expect(source.status).toBe('PENDING');
      expect(torrentOf(source).awaitingFileSelection).toBe(true);
      expect(h.torrent.start).not.toHaveBeenCalled();
      expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
    });

    it('drops an auto-added release that needs the picker and falls back to YouTube', async () => {
      const source = pendingSource({ autoAdded: true });
      rowsFor(source);
      h.torrent.files.mockResolvedValue([
        file(0, 'Disco/A/01.flac'),
        file(1, 'Disco/B/01.flac'),
      ]);

      await h.torrents.tick();

      expect(h.torrent.remove).toHaveBeenCalledWith(HASH, true);
      expect(sources()).toHaveLength(0);
      expect(h.fallback.fallBackToYoutube).toHaveBeenCalledWith(h.album.id);
      expect(h.torrent.start).not.toHaveBeenCalled();
    });

    it('moves a started torrent and its rows to DOWNLOADING with the torrent progress', async () => {
      const source = pendingSource({ status: 'QUEUED' });
      const rows = rowsFor(source);
      h.torrent.info.mockResolvedValue([
        {
          hash: HASH,
          state: 'DOWNLOADING',
          rawState: 'downloading',
          progress: 0.4,
          dlspeed: 1_000,
        },
      ]);

      await h.torrents.tick();

      expect(source.status).toBe('DOWNLOADING');
      expect(rows.map((row) => [row.status, row.progress])).toEqual(
        rows.map(() => ['DOWNLOADING', 0.4]),
      );
      expect(h.album.status).toBe('DOWNLOADING');
    });
  });

  describe('file selection', () => {
    const DISCOGRAPHY = [
      file(0, 'Disco/1990 - A/01.flac', 30_000_000),
      file(1, 'Disco/1990 - A/cover.jpg', 50_000),
      file(2, 'Disco/1992 - B/01.flac', 30_000_000),
    ];

    it('lists the tree with the preselection ticked while the picker is open', async () => {
      const source = pendingSource({ awaitingFileSelection: true });
      h.torrent.files.mockResolvedValue(DISCOGRAPHY);

      const listed = await h.torrents.files(source.id, OWNER);

      expect(listed).toEqual([
        {
          path: 'Disco/1990 - A/01.flac',
          sizeBytes: 30_000_000,
          audio: true,
          selected: true,
          albumId: h.album.id,
          albumTitle: 'Canción animal',
        },
        {
          path: 'Disco/1990 - A/cover.jpg',
          sizeBytes: 50_000,
          audio: false,
          selected: false,
          albumId: h.album.id,
          albumTitle: 'Canción animal',
        },
        {
          path: 'Disco/1992 - B/01.flac',
          sizeBytes: 30_000_000,
          audio: true,
          selected: true,
          albumId: h.album.id,
          albumTitle: 'Canción animal',
        },
      ]);
    });

    it('applies the selection, deselecting everything else, then starts the torrent', async () => {
      const source = pendingSource({ awaitingFileSelection: true });
      h.torrent.files.mockResolvedValue(DISCOGRAPHY);

      const download = await h.torrents.setFiles(
        source.id,
        ['Disco/1990 - A/01.flac'],
        OWNER,
      );

      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [1, 2], 0);
      expect(h.torrent.start).toHaveBeenCalledWith(HASH);
      expect(source.status).toBe('QUEUED');
      expect(torrentOf(source).awaitingFileSelection).toBe(false);
      expect(download.awaitingFileSelection).toBe(false);
    });

    it.each([
      ['no audio file', ['Disco/1990 - A/cover.jpg']],
      [
        'a path the torrent does not list',
        ['Disco/1990 - A/01.flac', 'Disco/elsewhere.flac'],
      ],
      ['nothing', []],
    ])(
      'refuses %s with torrent_no_audio_selected and changes nothing',
      async (_name, paths) => {
        const source = pendingSource({ awaitingFileSelection: true });
        h.torrent.files.mockResolvedValue(DISCOGRAPHY);

        expect(
          await rejectionKey(h.torrents.setFiles(source.id, paths, OWNER)),
        ).toBe(ERROR_KEYS.MUSIC_TORRENT_NO_AUDIO_SELECTED);
        expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
        expect(h.torrent.start).not.toHaveBeenCalled();
        expect(torrentOf(source).awaitingFileSelection).toBe(true);
      },
    );

    it('refuses with torrent_selection_closed once the picker is closed, or on a YouTube source', async () => {
      const started = pendingSource({ status: 'QUEUED' });
      const youtube = h.prisma.seed('mediaSource', {
        kind: 'YOUTUBE_MUSIC',
        status: 'QUEUED',
        musicAlbumId: h.album.id,
      });

      expect(
        await rejectionKey(
          h.torrents.setFiles(started.id, ['Disco/1990 - A/01.flac'], OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_TORRENT_SELECTION_CLOSED);
      expect(await rejectionKey(h.torrents.files(youtube.id, OWNER))).toBe(
        ERROR_KEYS.MUSIC_TORRENT_SELECTION_CLOSED,
      );
      expect(h.torrent.files).not.toHaveBeenCalled();
    });

    it('answers not_available to a caller who does not hold the album', async () => {
      const source = pendingSource({ awaitingFileSelection: true });

      expect(await rejectionKey(h.torrents.files(source.id, STRANGER))).toBe(
        ERROR_KEYS.MUSIC_NOT_AVAILABLE,
      );
      expect(
        await rejectionKey(
          h.torrents.setFiles(source.id, ['x.flac'], STRANGER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    });
  });

  // This suite exists because a shared torrent's one file selection fails silently in three ways
  // (Spec 132, REQ-5 REQ-6, Amendment 0.1.1): a discography preselected whole downloads every
  // album nobody ticked; a selection that leaves one sharing album with no audio file starts a
  // download that can only end in `torrent_no_match` for that album; and a file an album already
  // converted and filed (its input deleted) left selected makes qBittorrent fetch it again on
  // resume. The files are real files under a `mkdtemp` downloads root, because the deselection is
  // decided by what is on disk.
  describe('shared file selection', () => {
    const FOLDER = `music-torrent/${1}-shared`;
    const SHARED_TREE = [
      { ...file(0, 'Soda Stereo/1990 - Canción animal/01.flac'), progress: 1 },
      { ...file(1, 'Soda Stereo/1990 - Canción animal/02.flac'), progress: 1 },
      file(2, 'Soda Stereo/1992 - Dynamo/01.flac', 1_000, 0),
      file(3, 'Soda Stereo/1992 - Dynamo/cover.jpg', 1_000, 0),
      file(4, 'Soda Stereo/1995 - Sueño Stereo/01.flac', 1_000, 0),
      file(5, 'Soda Stereo/Bonus/01.flac', 1_000, 0),
    ];
    const album = (title: string) => {
      const row = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title,
      });
      h.prisma.seed('musicTrack', {
        albumId: row.id,
        discNumber: 1,
        position: 1,
        title: `${title} 1`,
        durationMs: 180_000,
      });
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: row.id });
      return row;
    };
    const sharedTorrent = (members: { albumId: number; status: string }[]) => {
      const torrent = h.prisma.seed('musicTorrent', {
        infoHash: HASH,
        downloadPath: FOLDER,
        awaitingFileSelection: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return members.map(({ albumId, status }) =>
        h.prisma.seed('mediaSource', {
          kind: 'TORRENT_SEARCH',
          status,
          musicAlbumId: albumId,
          musicTorrentId: torrent.id,
          downloadPath: FOLDER,
          updatedAt: new Date(),
        }),
      );
    };

    it('labels every file with its album and preselects only the unscanned albums plus what was selected', async () => {
      const dynamo = album('Dynamo');
      album('Sueño Stereo');
      const [scanned] = sharedTorrent([
        { albumId: h.album.id, status: 'SCANNED' },
        { albumId: dynamo.id, status: 'PENDING' },
      ]);
      await h.writeDownloaded(`${FOLDER}/${SHARED_TREE[0].name}`);
      await h.writeDownloaded(`${FOLDER}/${SHARED_TREE[1].name}`);
      h.torrent.files.mockResolvedValue(SHARED_TREE);

      const listed = await h.torrents.files(scanned.id, OWNER);

      expect(
        listed.map(({ path, selected, albumId, albumTitle }) => [
          path,
          selected,
          albumId,
          albumTitle,
        ]),
      ).toEqual([
        [SHARED_TREE[0].name, true, h.album.id, 'Canción animal'],
        [SHARED_TREE[1].name, true, h.album.id, 'Canción animal'],
        [SHARED_TREE[2].name, true, dynamo.id, 'Dynamo'],
        [SHARED_TREE[3].name, false, dynamo.id, 'Dynamo'],
        [SHARED_TREE[4].name, false, null, null],
        [SHARED_TREE[5].name, false, null, null],
      ]);
    });

    // Spec 132, REQ-6 AC-15
    it('labels a folder by the stored choice, not by the album its name gives', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const [first] = sharedTorrent([
        { albumId: dynamo.id, status: 'PENDING' },
        { albumId: sueno.id, status: 'PENDING' },
      ]);
      torrentOf(first).folderAlbums = [
        { folder: 'Soda Stereo/1992 - Dynamo', albumId: sueno.id },
        { folder: 'Soda Stereo/Bonus', albumId: dynamo.id },
      ];
      h.torrent.files.mockResolvedValue(SHARED_TREE);

      const listed = await h.torrents.files(first.id, OWNER);

      expect(
        Object.fromEntries(listed.map((f) => [f.path, f.albumId])),
      ).toEqual({
        [SHARED_TREE[0].name]: null,
        [SHARED_TREE[1].name]: null,
        [SHARED_TREE[2].name]: sueno.id,
        [SHARED_TREE[3].name]: sueno.id,
        [SHARED_TREE[4].name]: sueno.id,
        [SHARED_TREE[5].name]: dynamo.id,
      });
    });

    it('reads a completed file missing on disk as unticked and drops it from the selection before resuming', async () => {
      const dynamo = album('Dynamo');
      const [, joined] = sharedTorrent([
        { albumId: h.album.id, status: 'SCANNED' },
        { albumId: dynamo.id, status: 'PENDING' },
      ]);
      await h.writeDownloaded(`${FOLDER}/${SHARED_TREE[1].name}`);
      h.torrent.files.mockResolvedValue(SHARED_TREE);

      const listed = await h.torrents.files(joined.id, OWNER);
      expect(listed.find((f) => f.path === SHARED_TREE[0].name)!.selected).toBe(
        false,
      );
      expect(listed.find((f) => f.path === SHARED_TREE[1].name)!.selected).toBe(
        true,
      );

      await h.torrents.setFiles(
        joined.id,
        [SHARED_TREE[0].name, SHARED_TREE[1].name, SHARED_TREE[2].name],
        OWNER,
      );

      const [hash, off, priority] = h.torrent.setFilePriority.mock.calls[0];
      expect([hash, priority]).toEqual([HASH, 0]);
      expect(off).toContain(0);
      expect(off).not.toContain(1);
      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [2], 1);
      expect(
        h.torrent.setFilePriority.mock.invocationCallOrder[0],
      ).toBeLessThan(h.torrent.start.mock.invocationCallOrder[0]);
      expect(joined.status).toBe('QUEUED');
    });

    // Spec 132, T025 AC-16
    it('refuses with torrent_albums_without_audio naming the unscanned album left with no audio file, changing nothing', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const [first] = sharedTorrent([
        { albumId: dynamo.id, status: 'PENDING' },
        { albumId: sueno.id, status: 'PENDING' },
      ]);
      h.torrent.files.mockResolvedValue(SHARED_TREE);

      const failure = await h.torrents
        .setFiles(first.id, [SHARED_TREE[2].name], OWNER)
        .catch((err: unknown) => err);

      expect(errorKeyOf(failure)).toBe(
        ERROR_KEYS.MUSIC_TORRENT_ALBUMS_WITHOUT_AUDIO,
      );
      expect(paramsOf(failure)).toEqual({ albums: 'Sueño Stereo' });
      expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
      expect(h.torrent.start).not.toHaveBeenCalled();
      expect(torrentOf(first).awaitingFileSelection).toBe(true);
    });

    it('still refuses a selection with no audio at all with torrent_no_audio_selected', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const [first] = sharedTorrent([
        { albumId: dynamo.id, status: 'PENDING' },
        { albumId: sueno.id, status: 'PENDING' },
      ]);
      h.torrent.files.mockResolvedValue(SHARED_TREE);

      expect(
        await rejectionKey(
          h.torrents.setFiles(first.id, [SHARED_TREE[3].name], OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_TORRENT_NO_AUDIO_SELECTED);
    });

    it('accepts an unassigned audio file for an album with no folder of its own, and releases every pending source', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const sources = sharedTorrent([
        { albumId: h.album.id, status: 'SCANNED' },
        { albumId: dynamo.id, status: 'PENDING' },
        { albumId: sueno.id, status: 'PENDING' },
      ]);
      h.torrent.files.mockResolvedValue(SHARED_TREE);

      await h.torrents.setFiles(
        sources[1].id,
        [SHARED_TREE[2].name, SHARED_TREE[5].name],
        OWNER,
      );

      expect(sources.map((source) => source.status)).toEqual([
        'SCANNED',
        'QUEUED',
        'QUEUED',
      ]);
      expect(torrentOf(sources[1]).awaitingFileSelection).toBe(false);
    });
  });

  // Spec 132, T025 REQ-5 REQ-6 AC-15 AC-16 AC-17. This block exists because a folder
  // choice is the one way out of a misassigned discography, and it fails silently in both
  // directions: a refused confirm that still stores its choice reshapes the scan of a selection
  // nobody accepted; a choice that moves a folder away from an album already scanned changes what
  // a finished album claims, so cleanup keeps or deletes the folder against a different answer;
  // and a selector whose `scanned` flag disagrees with the server offers a choice that can only be
  // refused. The layout is the live Black Mages discography, whose 2004 folder omits the "II".
  describe('folder choices in the picker', () => {
    const FOLDER = `music-torrent/${1}-mages`;
    const ROOT = 'The Black Mages - Discography';
    const I_DIR = `${ROOT}/2003 - The Black Mages`;
    const II_DIR = `${ROOT}/2004 - The Black Mages - The Skies Above`;
    const III_DIR = `${ROOT}/2008 - The Black Mages III - Darkness and Starlight`;
    const TREE = [
      file(0, `${I_DIR}/01 - Battle with the Four Fiends.flac`),
      file(1, `${II_DIR}/01 - Opening Bombing Mission.flac`, 1_000, 0),
      file(2, `${II_DIR}/album.cue`, 1_000, 0),
      file(3, `${III_DIR}/01 - Neo Exdeath.flac`, 1_000, 0),
      file(4, `${ROOT}/Covers/front.jpg`, 1_000, 0),
    ];
    const album = (title: string, tracks = 1) => {
      const row = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title,
      });
      for (let position = 1; position <= tracks; position++)
        h.prisma.seed('musicTrack', {
          albumId: row.id,
          discNumber: 1,
          position,
          title: `${title} ${position}`,
          durationMs: 180_000,
        });
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: row.id });
      return row;
    };
    const mages = (firstStatus = 'PENDING') => {
      const I = album('The Black Mages', 2);
      const II = album('The Black Mages II The Skies Above');
      const III = album('The Black Mages III Darkness and Starlight');
      const torrent = h.prisma.seed('musicTorrent', {
        infoHash: HASH,
        downloadPath: FOLDER,
        awaitingFileSelection: true,
        folderAlbums: [{ folder: `${ROOT}/Covers`, albumId: null }],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const source = (albumId: number, status: string) =>
        h.prisma.seed('mediaSource', {
          kind: 'TORRENT_SEARCH',
          status,
          musicAlbumId: albumId,
          musicTorrentId: torrent.id,
          downloadPath: FOLDER,
          updatedAt: new Date(),
        });
      const sources = [
        source(I.id, firstStatus),
        source(II.id, 'PENDING'),
        source(III.id, 'PENDING'),
      ];
      h.torrent.files.mockResolvedValue(TREE);
      return { I, II, III, torrent, sources };
    };
    const SELECTION = [TREE[1].name, TREE[2].name, TREE[3].name];

    it('names the album the misnamed folder starves when confirmed unchanged (AC-16)', async () => {
      const { sources } = mages();

      const failure = await h.torrents
        .setFiles(sources[1].id, [TREE[0].name, ...SELECTION], OWNER)
        .catch((err: unknown) => err);

      expect(errorKeyOf(failure)).toBe(
        ERROR_KEYS.MUSIC_TORRENT_ALBUMS_WITHOUT_AUDIO,
      );
      expect(paramsOf(failure)).toEqual({
        albums: 'The Black Mages II The Skies Above',
      });
    });

    it('accepts once the folder is given to its album, stores the choice and shows it in the file list (AC-15)', async () => {
      const { II, torrent, sources } = mages();

      await h.torrents.setFiles(
        sources[1].id,
        [TREE[0].name, ...SELECTION],
        OWNER,
        [{ folder: `${II_DIR}/`, albumId: II.id }],
      );

      expect(sources.map((source) => source.status)).toEqual([
        'QUEUED',
        'QUEUED',
        'QUEUED',
      ]);
      expect(torrent.awaitingFileSelection).toBe(false);
      expect(torrent.folderAlbums).toEqual([
        { folder: `${ROOT}/Covers`, albumId: null },
        { folder: II_DIR, albumId: II.id },
      ]);
      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [4], 0);
      const listed = await h.torrents.files(sources[1].id, OWNER);
      expect(
        listed
          .filter((entry) => entry.path.startsWith(`${II_DIR}/`))
          .map((entry) => [entry.albumId, entry.albumTitle]),
      ).toEqual([
        [II.id, 'The Black Mages II The Skies Above'],
        [II.id, 'The Black Mages II The Skies Above'],
      ]);
    });

    it('keeps the stored choices when folderAlbums is omitted or empty', async () => {
      const { torrent, sources } = mages();
      torrent.folderAlbums = [
        { folder: `${ROOT}/Covers`, albumId: null },
        { folder: II_DIR, albumId: sources[1].musicAlbumId },
      ];

      await h.torrents.setFiles(
        sources[1].id,
        [TREE[0].name, ...SELECTION],
        OWNER,
        [],
      );

      expect(torrent.awaitingFileSelection).toBe(false);
      expect(torrent.folderAlbums).toEqual([
        { folder: `${ROOT}/Covers`, albumId: null },
        { folder: II_DIR, albumId: sources[1].musicAlbumId },
      ]);
    });

    it.each([
      [
        'a folder the torrent does not hold',
        () => `${ROOT}/Elsewhere`,
        () => null,
      ],
      ['a file path rather than a folder', () => TREE[1].name, () => null],
      ['an album not sharing the torrent', () => II_DIR, () => 999_999],
      ['an album already scanned', () => II_DIR, (ids: { I: number }) => ids.I],
      ['a folder held by a scanned album', () => I_DIR, () => null],
      [
        'a parent folder holding a scanned album folder',
        () => ROOT,
        (ids: { II: number }) => ids.II,
      ],
    ])(
      'refuses %s with torrent_folder_assignment_invalid, changing neither choices nor priorities (AC-17)',
      async (_name, folder, albumId) => {
        const { I, II, torrent, sources } = mages('SCANNED');
        const stored = torrent.folderAlbums;

        expect(
          await rejectionKey(
            h.torrents.setFiles(sources[1].id, SELECTION, OWNER, [
              {
                folder: folder(),
                albumId: albumId({ I: I.id, II: II.id } as never),
              },
            ]),
          ),
        ).toBe(ERROR_KEYS.MUSIC_TORRENT_FOLDER_ASSIGNMENT_INVALID);
        expect(torrent.folderAlbums).toEqual(stored);
        expect(torrent.awaitingFileSelection).toBe(true);
        expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
        expect(h.torrent.start).not.toHaveBeenCalled();
      },
    );

    it('refuses any folder choice on a torrent backing a single album', async () => {
      const source = pendingSource({ awaitingFileSelection: true });
      h.torrent.files.mockResolvedValue([
        file(0, 'Disco/1990 - A/01.flac'),
        file(1, 'Disco/1992 - B/01.flac'),
      ]);

      expect(
        await rejectionKey(
          h.torrents.setFiles(source.id, ['Disco/1990 - A/01.flac'], OWNER, [
            { folder: 'Disco/1992 - B', albumId: null },
          ]),
        ),
      ).toBe(ERROR_KEYS.MUSIC_TORRENT_FOLDER_ASSIGNMENT_INVALID);
      expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
    });

    it('lists the sharing albums by title with their track counts and the scanned flag the server validates against', async () => {
      const { I, II, III, sources } = mages('SCANNED');

      expect(await h.torrents.torrentAlbums(sources[2].id, OWNER)).toEqual([
        { id: I.id, title: 'The Black Mages', trackCount: 2, scanned: true },
        {
          id: II.id,
          title: 'The Black Mages II The Skies Above',
          trackCount: 1,
          scanned: false,
        },
        {
          id: III.id,
          title: 'The Black Mages III Darkness and Starlight',
          trackCount: 1,
          scanned: false,
        },
      ]);
    });

    it('answers not_available for a source the caller cannot see or one that is not a music torrent', async () => {
      const { sources } = mages();
      const youtube = h.prisma.seed('mediaSource', {
        kind: 'YOUTUBE_MUSIC',
        status: 'QUEUED',
        musicAlbumId: h.album.id,
      });

      for (const pending of [
        h.torrents.torrentAlbums(sources[0].id, STRANGER),
        h.torrents.torrentAlbums(youtube.id, OWNER),
        h.torrents.torrentAlbums(999_999, OWNER),
      ])
        expect(await rejectionKey(pending)).toBe(
          ERROR_KEYS.MUSIC_NOT_AVAILABLE,
        );
    });
  });

  // Spec 132, REQ-5 AC-14 T024. This block exists because the automatic selection writes file
  // priorities and starts a shared torrent with nobody looking: a fresh torrent whose qBittorrent
  // default (every file at priority 1) is read as "already selected" downloads the whole
  // discography; a join decided at attach time opens a picker for a layout the folders already
  // answer; and a joined torrent whose file list is momentarily unreadable past the metadata
  // timeout is removed with its files, under the albums already downloading from it.
  describe('automatic selection on a shared torrent', () => {
    const FOLDER = `music-torrent/${1}-auto`;
    const album = (title: string) => {
      const row = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title,
      });
      h.prisma.seed('musicTrack', {
        albumId: row.id,
        discNumber: 1,
        position: 1,
        title: `${title} 1`,
        durationMs: 180_000,
      });
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: row.id });
      return row;
    };
    const torrentWith = (
      members: { albumId: number; status: string }[],
      createdAt = new Date(),
    ) => {
      const torrent = h.prisma.seed('musicTorrent', {
        infoHash: HASH,
        downloadPath: FOLDER,
        createdAt,
        updatedAt: new Date(),
      });
      return members.map(({ albumId, status }) =>
        h.prisma.seed('mediaSource', {
          kind: 'TORRENT_SEARCH',
          status,
          musicAlbumId: albumId,
          musicTorrentId: torrent.id,
          downloadPath: FOLDER,
          updatedAt: new Date(),
        }),
      );
    };
    const TREE = [
      file(0, 'Soda Stereo/1992 - Dynamo/01.flac'),
      file(1, 'Soda Stereo/1992 - Dynamo/cover.jpg'),
      file(2, 'Soda Stereo/1995 - Sueño Stereo/01.flac'),
      file(3, 'Soda Stereo/1995 - Sueño Stereo/album.cue'),
      file(4, 'Soda Stereo/1986 - Signos/01.flac'),
    ];

    it('selects a complete assignment on metadata and releases every pending source, with no picker', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const members = torrentWith([
        { albumId: dynamo.id, status: 'PENDING' },
        { albumId: sueno.id, status: 'PENDING' },
      ]);
      h.torrent.files.mockResolvedValue(TREE);

      await h.torrents.tick();

      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [1, 4], 0);
      expect(h.torrent.start).toHaveBeenCalledWith(HASH);
      expect(
        h.torrent.setFilePriority.mock.invocationCallOrder[0],
      ).toBeLessThan(h.torrent.start.mock.invocationCallOrder[0]);
      expect(members.map((source) => source.status)).toEqual([
        'QUEUED',
        'QUEUED',
      ]);
      expect(torrentOf(members[0]).awaitingFileSelection).toBe(false);
    });

    it('opens the picker on metadata when an album has no folder of its own', async () => {
      const dynamo = album('Dynamo');
      const animal = album('Canción animal');
      const members = torrentWith([
        { albumId: dynamo.id, status: 'PENDING' },
        { albumId: animal.id, status: 'PENDING' },
      ]);
      h.torrent.files.mockResolvedValue(TREE);

      await h.torrents.tick();

      expect(h.torrent.setFilePriority).not.toHaveBeenCalled();
      expect(h.torrent.start).not.toHaveBeenCalled();
      expect(members.map((source) => source.status)).toEqual([
        'PENDING',
        'PENDING',
      ]);
      expect(torrentOf(members[0]).awaitingFileSelection).toBe(true);
    });

    it('widens a running torrent for a joined album on the next tick, keeping what it already selected', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const [running, joined] = torrentWith([
        { albumId: dynamo.id, status: 'DOWNLOADING' },
        { albumId: sueno.id, status: 'PENDING' },
      ]);
      h.torrent.files.mockResolvedValue([
        TREE[0],
        { ...TREE[1], priority: 0 },
        { ...TREE[2], priority: 0 },
        { ...TREE[3], priority: 0 },
        { ...TREE[4], priority: 0 },
      ]);

      await h.torrents.tick();

      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [1, 4], 0);
      expect(h.torrent.setFilePriority).toHaveBeenCalledWith(HASH, [2, 3], 1);
      expect(joined.status).toBe('QUEUED');
      expect(running.status).not.toBe('PENDING');
      expect(torrentOf(joined).awaitingFileSelection).toBe(false);
    });

    it('never times out a joined torrent whose file list is unreadable, since its metadata was seen', async () => {
      const dynamo = album('Dynamo');
      const sueno = album('Sueño Stereo');
      const [, joined] = torrentWith(
        [
          { albumId: dynamo.id, status: 'DOWNLOADING' },
          { albumId: sueno.id, status: 'PENDING' },
        ],
        new Date(Date.now() - METADATA_TIMEOUT_MS - 1_000),
      );
      h.torrent.files.mockRejectedValue(new TorrentClientError('down', 500));

      await h.torrents.tick();

      expect(h.torrent.remove).not.toHaveBeenCalled();
      expect(joined.status).toBe('PENDING');
    });
  });

  describe('search', () => {
    it('prefills the query with artist and album, searches music categories and clears the fallback stamp', async () => {
      h.album.torrentFallbackAt = new Date();
      h.indexer.search.mockResolvedValue([
        {
          id: '1',
          infoHash: null,
          title: 'Soda Stereo - Cancion Animal (1990) [MP3 320]',
          size: 1,
          seeders: 9,
          leechers: 0,
          items: [],
          infoUrl: [],
        },
        {
          id: '2',
          infoHash: null,
          title: 'Soda Stereo - Cancion Animal (1990) [FLAC]',
          size: 1,
          seeders: 2,
          leechers: 0,
          items: [],
          infoUrl: [],
        },
      ]);

      const results = await h.torrents.search(h.album.id, '  ', OWNER);

      expect(h.indexer.search).toHaveBeenCalledWith(
        'Soda Stereo Canción animal',
        [3000],
      );
      expect(results.map((result) => result.id)).toEqual(['2', '1']);
      expect(h.album.torrentFallbackAt).toBeNull();
    });
  });

  // This block exists because the artist search fails silently in three ways (Spec 132, REQ-1
  // REQ-12): a missing follow check lets any user query the indexers for an artist they never
  // added and reach the several-album add from a page they cannot see; a query default that
  // keeps the album half of `131`'s prefill searches for an album title that does not exist on
  // the artist page and returns nothing; and ranking with an album name marks no discography as a
  // candidate, so "Best candidates" is empty with no error anywhere.
  describe('artist search', () => {
    const row = (id: string, title: string, seeders: number) => ({
      id,
      infoHash: null,
      title,
      size: 1,
      seeders,
      leechers: 0,
      items: [],
      infoUrl: [],
    });
    const follow = (userId = OWNER) =>
      h.prisma.seed('userMusicArtist', { userId, artistId: h.artist.id });

    it('defaults the query to the artist name and marks artist-named rows as candidates', async () => {
      follow();
      h.indexer.search.mockResolvedValue([
        row('1', 'Soda Stereo - Discografia (1984-2007) [MP3 320]', 4),
        row('2', 'Soda Stereo - Discografia [FLAC]', 1),
        row('3', 'Various Artists - Rock Nacional [FLAC]', 50),
      ]);

      const results = await h.torrents.searchArtist(h.artist.id, ' ', OWNER);

      expect(h.indexer.search).toHaveBeenCalledWith('Soda Stereo', [3000]);
      expect(results.map((result) => result.id)).toEqual(['3', '2', '1']);
      expect(
        Object.fromEntries(results.map((r) => [r.id, r.candidate])),
      ).toEqual({ '1': true, '2': true, '3': false });
    });

    it('searches the typed query when one is given', async () => {
      follow();
      h.indexer.search.mockResolvedValue([]);

      await h.torrents.searchArtist(h.artist.id, ' Soda 1990 ', OWNER);

      expect(h.indexer.search).toHaveBeenCalledWith('Soda 1990', [3000]);
    });

    it('answers not_available to a caller who does not follow the artist, or for an unknown id', async () => {
      follow(STRANGER);

      expect(
        await rejectionKey(h.torrents.searchArtist(h.artist.id, null, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      follow();
      expect(
        await rejectionKey(
          h.torrents.searchArtist(h.artist.id + 999, null, OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(h.indexer.search).not.toHaveBeenCalled();
    });

    it('refuses the artist search and the plural magnet add while music is disabled', async () => {
      follow();
      h.settings.music_enabled = 'false';

      expect(
        await rejectionKey(h.torrents.searchArtist(h.artist.id, null, OWNER)),
      ).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
      expect(
        await rejectionKey(
          h.torrents.addMagnetToAlbums([h.album.id], MAGNET, false, OWNER),
        ),
      ).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
      expect(h.indexer.search).not.toHaveBeenCalled();
      expect(h.torrent.add).not.toHaveBeenCalled();
    });
  });
});
