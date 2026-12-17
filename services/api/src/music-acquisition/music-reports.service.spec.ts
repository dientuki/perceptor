import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicServiceResolver } from './music-service.resolver';
import { MusicReportsService } from './music-reports.service';
import { MusicCandidateKind } from './entities/music-candidate-kind.enum';
import {
  createMusicHarness,
  errorKeyOf,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';
import { MUSIC_YOUTUBE_HOLD_KEY } from '@/queue/music-youtube-hold.service';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'oHg5SJYRHA0';
const COOKIES = '.youtube.com\tTRUE\t/\tTRUE\t0\tSAPISID\tsecret-value\n';

const candidate = (videoId: string, score: number, passed = true) => ({
  videoId,
  title: `title ${videoId}`,
  channel: 'channel',
  durationMs: 200_000,
  kind: MusicCandidateKind.SONG,
  score,
  passed,
  thumbnailUrl: null,
});

// This suite exists because every report from the music service lands on live state with no user
// watching (Spec 126, REQ-4 REQ-6 REQ-11 REQ-13 REQ-14 NFR-3 NFR-4 NFR-6 AC-8 AC-9 AC-10 AC-16):
// a late `musicTrackDownloaded` about a row a correction superseded records the old video over the
// user's choice; a boot announcement that requeues an orphan forever loops on a track that crashes
// the service every time; a bot check that pauses only the reporting track lets the next twenty
// fail one by one; a `relativePath` that climbs out of the album folder is recorded and later
// deleted by Discard; and a user calling these operations would requeue a live download. Every one
// of those answers `true`, so nothing surfaces. A music torrent's rows (Spec 131, T003) sit in the
// same table with the same statuses: a boot requeue or a bot-check hold that is not scoped to
// YouTube sources hands torrent rows to the music service, which searches them on YouTube. Rows live in an in-memory Prisma fake and files in
// a real mkdtemp downloads root. The automatic wait after a block (Spec 149, REQ-3 REQ-4 REQ-5
// REQ-6) is silent the same way: a count that a retried report advances twice, or that a success
// never resets, sends the queue to the manual hold early; one that never runs out keeps hitting
// YouTube for ever; and a block blamed on the cookies makes the user replace working ones.
describe('MusicReportsService', () => {
  let h: MusicHarness;
  let folder: string;

  beforeEach(async () => {
    h = await createMusicHarness();
    folder = join('music', String(h.album.id));
    await h.acquisition.acquireAlbum(h.album.id, OWNER);
    h.queue.enqueue.mockClear();
  });

  afterEach(() => h.cleanup());

  const row = (index = 0) => h.liveOf(h.tracks[index].id);
  const torrentAlbum = (status: string) => {
    const album = h.prisma.seed('musicAlbum', {
      artistId: h.artist.id,
      title: 'Signos',
    });
    const track = h.prisma.seed('musicTrack', {
      albumId: album.id,
      discNumber: 1,
      position: 1,
      title: 'Signos',
    });
    h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: album.id });
    return seedMusicTorrentSource(h.prisma, album.id, [track.id], status)
      .rows[0];
  };
  const startAndMatch = async (index = 0, video = VIDEO) => {
    await h.reports.started(row(index).id);
    await h.reports.matched(row(index).id, [candidate(video, 0.9)], video);
  };
  const finish = async (id: number, name: string) => {
    await h.writeDownloaded(join(folder, name));
    return h.reports.downloaded(id, name, 'webm', 'opus', 160, 200_000);
  };

  describe('details', () => {
    it('serves the catalog facts, a container folder inside the downloads root and the cookies', async () => {
      await h.cookies.set(COOKIES);

      const details = await h.reports.details(row().id);

      expect(details).toMatchObject({
        artistName: 'Soda Stereo',
        albumTitle: 'Canción animal',
        trackTitle: 'Track 1',
        youtubeVideoId: null,
        outputDir: join(h.downloadsRoot, folder),
        youtubeCookies: COOKIES,
      });
    });

    // This block exists because of the YouTube match (Spec 144, REQ-17 NFR-9): it scores
    // candidates on the album title, so a hand title sent to `music` would make every candidate
    // score low and the track read no_match with no error anywhere.
    describe('hand album title', () => {
      it('sends the catalog album title even while the album has a hand title', async () => {
        Object.assign(h.album, { titleOverride: 'Mi nombre' });

        const details = await h.reports.details(row().id);

        expect(details.albumTitle).toBe('Canción animal');
      });
    });

    // This test exists because of the YouTube match and the filing (Spec 169, REQ-7): `music`
    // scores candidates on the catalog title and artist, so a romaji override sent here makes
    // every candidate score low and the track read no_match with no error anywhere.
    describe('readable names', () => {
      it('sends the catalog track title and artist names while overrides are set', async () => {
        Object.assign(h.artist, { nameOverride: 'Toma Jin' });
        Object.assign(h.tracks[0], {
          titleOverride: 'Sougen no Kaze',
          creditedArtists: [
            { name: 'Seal', mbid: null, source: 'SPOTIFY', sourceId: null },
          ],
          artistCredit: 'Seal',
        });
        h.album.compilation = true;

        const details = await h.reports.details(row().id);

        expect(details.trackTitle).toBe('Track 1');
        expect(details.artistName).toBe('Seal');

        h.album.compilation = false;
        expect((await h.reports.details(row().id)).artistName).toBe(
          'Soda Stereo',
        );
      });
    });

    // Spec 154, REQ-10
    it.each<[string, unknown, string | null, string]>([
      [
        'the first credited artist',
        [
          { name: 'Seal', mbid: null, source: 'SPOTIFY', sourceId: null },
          {
            name: 'Mikey Dread',
            mbid: null,
            source: 'SPOTIFY',
            sourceId: null,
          },
        ],
        'Seal, Mikey Dread',
        'Seal',
      ],
      [
        'the credit when none is separated',
        [],
        'Seal, Mikey Dread',
        'Seal, Mikey Dread',
      ],
      ['the album artist when there is no credit', [], null, 'Soda Stereo'],
    ])(
      'searches a compilation track under %s',
      async (_label, creditedArtists, artistCredit, expected) => {
        h.album.compilation = true;
        Object.assign(h.tracks[0], { creditedArtists, artistCredit });

        const details = await h.reports.details(row().id);

        expect(details.artistName).toBe(expected);
        expect(details.compilation).toBe(true);
      },
    );

    // Spec 154, REQ-3
    it('keeps the album artist for any other album, whatever the track credit says', async () => {
      Object.assign(h.tracks[0], {
        creditedArtists: [
          { name: 'Seal', mbid: null, source: 'SPOTIFY', sourceId: null },
        ],
        artistCredit: 'Seal',
      });

      expect((await h.reports.details(row().id)).artistName).toBe(
        'Soda Stereo',
      );
    });

    // Spec 139, REQ-5
    it('serves the recording disambiguation so a live recording can match its live candidates', async () => {
      const live =
        'live, 1995-01-31: Ronnie Scott’s Jazz Club, London, England, UK';
      h.track(h.tracks[0].id).recordingDisambiguation = live;
      h.track(h.tracks[1].id).recordingDisambiguation = null;

      expect((await h.reports.details(row(0).id)).recordingDisambiguation).toBe(
        live,
      );
      expect(
        (await h.reports.details(row(1).id)).recordingDisambiguation,
      ).toBeNull();
    });

    // Spec 139, REQ-16
    it.each<[string, string, unknown, string | null, string | null]>([
      [
        'a differing credited artist',
        'Starship',
        [
          {
            name: 'Jefferson Starship',
            mbid: null,
            source: 'SPOTIFY',
            sourceId: null,
          },
        ],
        null,
        'Jefferson Starship',
      ],
      [
        'the album artist as first credit',
        'UB40',
        [{ name: 'UB40', mbid: null, source: 'SPOTIFY', sourceId: null }],
        null,
        null,
      ],
      ['a case-only difference', 'UB40', [], 'ub40', null],
      [
        'a differing credit with no separated artists',
        'Starship',
        [],
        'Jefferson Starship',
        'Jefferson Starship',
      ],
      ['a placeholder', 'Starship', [], '[no artist]', null],
    ])(
      'sends the track artist for %s',
      async (_label, albumArtist, creditedArtists, artistCredit, expected) => {
        h.artist.name = albumArtist;
        Object.assign(h.tracks[0], { creditedArtists, artistCredit });

        const details = await h.reports.details(row().id);

        expect(details.artistName).toBe(albumArtist);
        expect(details.trackArtistName).toBe(expected);
      },
    );

    // Spec 139, REQ-16
    it('sends no track artist for a compilation track and keeps its artistName', async () => {
      h.album.compilation = true;
      Object.assign(h.tracks[0], { creditedArtists: [], artistCredit: 'Seal' });

      const details = await h.reports.details(row().id);

      expect(details.artistName).toBe('Seal');
      expect(details.trackArtistName).toBeNull();
    });

    // This test exists because of the YouTube match (Spec 173, REQ-9): the scorer needs the first
    // hand artist's catalog name, and sending the readable name or ignoring the hand list makes
    // every candidate score low or match the wrong artist with no error anywhere.
    describe('hand artists', () => {
      const seedHand = () => {
        const hand = h.prisma.seed('musicArtist', {
          name: 'Hikaru Nanase',
          nameOverride: 'Nanase Hikaru',
        });
        const second = h.prisma.seed('musicArtist', { name: 'Seal' });
        h.prisma.seed('musicTrackArtistOverride', {
          trackId: h.tracks[0].id,
          position: 1,
          artistId: second.id,
          name: null,
        });
        h.prisma.seed('musicTrackArtistOverride', {
          trackId: h.tracks[0].id,
          position: 0,
          artistId: hand.id,
          name: null,
        });
      };

      it('sends the first hand entry catalog name as trackArtistName on a non-compilation', async () => {
        seedHand();

        const details = await h.reports.details(row().id);

        expect(details.trackArtistName).toBe('Hikaru Nanase');
        expect(details.artistName).toBe('Soda Stereo');
      });

      it('sends the first hand entry catalog name as artistName on a compilation', async () => {
        seedHand();
        h.album.compilation = true;

        const details = await h.reports.details(row().id);

        expect(details.artistName).toBe('Hikaru Nanase');
        expect(details.trackArtistName).toBeNull();
      });

      it('sends a plain-name first entry, and null when it equals the album artist', async () => {
        h.prisma.seed('musicTrackArtistOverride', {
          trackId: h.tracks[0].id,
          position: 0,
          artistId: null,
          name: 'Plain Name',
        });
        expect((await h.reports.details(row().id)).trackArtistName).toBe(
          'Plain Name',
        );

        h.prisma.rows('musicTrackArtistOverride')[0].name = 'soda stereo';
        expect((await h.reports.details(row().id)).trackArtistName).toBeNull();
      });
    });

    it('pauses a queued row and answers download_gone while music is off', async () => {
      h.settings.music_enabled = 'false';

      expect(await rejectionKey(h.reports.details(row().id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(row().status).toBe('PAUSED');
      expect(h.track(h.tracks[0].id).status).toBe('PAUSED');
    });

    // Spec 131, T003
    it('answers download_gone for a row of a music torrent, and pauses nothing while music is off', async () => {
      const queued = torrentAlbum('QUEUED');

      expect(await rejectionKey(h.reports.details(queued.id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      h.settings.music_enabled = 'false';
      expect(await rejectionKey(h.reports.details(queued.id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(queued.status).toBe('QUEUED');
    });

    it('answers download_gone for a paused or deleted row', async () => {
      row(0).status = 'PAUSED';
      const id = row(1).id;
      h.prisma.tables.musicTrackDownload =
        h.prisma.tables.musicTrackDownload.filter((r) => r.id !== id);

      expect(await rejectionKey(h.reports.details(row(0).id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await rejectionKey(h.reports.details(id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
    });
  });

  describe('match and download', () => {
    it('records a no-match as a non-retryable error, keeps at most five candidates, and accepts the repeat', async () => {
      await h.reports.started(row().id);
      const many = [
        'aaaaaaaaaaa',
        'bbbbbbbbbbb',
        'ccccccccccc',
        'ddddddddddd',
        'eeeeeeeeeee',
        'fffffffffff',
      ];

      await h.reports.matched(
        row().id,
        many.map((id, i) => candidate(id, i / 10, false)),
        null,
      );
      await expect(h.reports.matched(row().id, [], null)).resolves.toBe(true);

      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NO_MATCH,
        retryable: false,
      });
      expect(
        h.prisma.rows('musicTrackCandidate', { trackId: h.tracks[0].id }),
      ).toHaveLength(5);
      expect(h.track(h.tracks[0].id).status).toBe('ERROR');
    });

    it('records the file relative to the downloads root and is idempotent', async () => {
      await startAndMatch();

      await finish(row().id, '1-1.webm');
      await expect(
        h.reports.downloaded(
          row().id,
          '1-1.webm',
          'webm',
          'opus',
          160,
          200_000,
        ),
      ).resolves.toBe(true);

      expect(row()).toMatchObject({
        status: 'READY',
        relativePath: join(folder, '1-1.webm'),
        audioCodec: 'opus',
        videoId: VIDEO,
      });
      expect(h.track(h.tracks[0].id)).toMatchObject({
        status: 'ENCODING',
        youtubeVideoId: VIDEO,
      });
    });

    // Spec 136, REQ-1a REQ-2
    it('stamps downloadedAt and fills a null videoId from the track, leaving a set one alone', async () => {
      await h.reports.started(row().id);
      h.prisma.rows('musicTrackDownload', { id: row().id })[0].videoId = null;
      h.prisma.rows('musicTrack', { id: h.tracks[0].id })[0].youtubeVideoId =
        VIDEO;
      await finish(row().id, '1-1.webm');

      expect(row().videoId).toBe(VIDEO);
      expect(row().downloadedAt).toBeInstanceOf(Date);

      await h.reports.started(row(1).id);
      h.prisma.rows('musicTrackDownload', { id: row(1).id })[0].videoId =
        'oHg5SJYRHA0';
      h.prisma.rows('musicTrack', { id: h.tracks[1].id })[0].youtubeVideoId =
        VIDEO;
      await finish(row(1).id, '1-2.webm');
      expect(row(1).videoId).toBe('oHg5SJYRHA0');
    });

    it.each([
      ['a sibling album folder', `../${9999}/1-1.webm`],
      ['the downloads root itself', '../../escape.webm'],
      ['an absolute path', '/etc/passwd'],
      ['the folder itself', '.'],
    ])(
      'refuses a relativePath resolving to %s and fails the row instead of recording it',
      async (_label, path) => {
        await startAndMatch();

        await expect(
          h.reports.downloaded(row().id, path, 'webm', 'opus', 160, 1),
        ).rejects.toBeDefined();

        expect(row()).toMatchObject({
          status: 'ERROR',
          relativePath: null,
          errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        });
      },
    );
  });

  describe('after a correction', () => {
    it('answers download_gone to every late report about the superseded row and keeps the new file', async () => {
      await startAndMatch(0, OTHER_VIDEO);
      const old = row();
      h.track(h.tracks[0].id).status = 'DOWNLOADING';
      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);
      const fresh = row();

      for (const late of [
        h.reports.downloaded(old.id, '1-1.webm', 'webm', 'opus', 160, 1),
        h.reports.progress(old.id, 0.5),
        h.reports.failed(old.id, ERROR_KEYS.MUSIC_DOWNLOAD_FAILED, true),
        h.reports.started(old.id),
        h.reports.details(old.id),
      ]) {
        expect(await rejectionKey(late)).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
      }
      expect(old.relativePath).toBeNull();
      expect(fresh.status).toBe('QUEUED');
    });

    it('leaves the replaced file in place when the replacement is downloaded and enqueues its conversion', async () => {
      await startAndMatch(0, OTHER_VIDEO);
      await finish(row().id, '1-1.m4a');
      const old = row();
      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);
      const fresh = row();
      await h.reports.started(fresh.id);
      h.convertQueue.enqueue.mockClear();

      await finish(fresh.id, '1-1.webm');

      expect(existsSync(join(h.downloadsRoot, folder, '1-1.m4a'))).toBe(true);
      expect(old.relativePath).toBe(join(folder, '1-1.m4a'));
      expect(h.convertQueue.enqueue).toHaveBeenCalledWith(fresh.id);
      expect(h.track(h.tracks[0].id).status).toBe('ENCODING');
    });
  });

  describe('blocked', () => {
    const storedHold = async () => {
      const value = await h.redis.get(MUSIC_YOUTUBE_HOLD_KEY);
      return value === null
        ? null
        : (JSON.parse(value) as { until: number; count: number });
    };
    const block = async (
      errorKey: string = ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
    ) => {
      await h.reports.started(row(0).id);
      return h.reports.blocked(row(0).id, errorKey);
    };
    const exhaust = async (errorKey?: string) => {
      for (let attempt = 0; attempt < 4; attempt += 1) await block(errorKey);
    };
    const states = () =>
      [row(0), row(1), row(2)].map((r) => [r.status, r.errorKey]);
    const allThree = (status: string, errorKey: string | null) =>
      [0, 1, 2].map(() => [status, errorKey]);

    // Spec 149, REQ-4 REQ-5
    it('keeps every held row of every album queued with no key, withdraws their jobs and arms a one minute wait', async () => {
      const other = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Signos',
      });
      const otherTrack = h.prisma.seed('musicTrack', {
        albumId: other.id,
        discNumber: 1,
        position: 1,
        title: 'Signos',
      });
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: other.id });
      await h.acquisition.acquireAlbum(other.id, OWNER);
      h.prisma.rows('mediaSource')[0].errorKey = 'stale';
      const before = Date.now();

      await block();

      const held = [row(0), row(1), row(2), h.liveOf(otherTrack.id)];
      expect(held.map((r) => [r.status, r.errorKey])).toEqual(
        held.map(() => ['QUEUED', null]),
      );
      expect(h.queue.withdraw).toHaveBeenCalledWith(row(1).id);
      expect(h.queue.withdraw).toHaveBeenCalledWith(h.liveOf(otherTrack.id).id);
      expect(
        h.prisma.rows('mediaSource').map((source) => source.errorKey),
      ).toEqual([null, null]);
      expect(h.album.status).toBe('QUEUED');
      const hold = await storedHold();
      expect(hold?.count).toBe(1);
      expect(hold!.until - before).toBeGreaterThanOrEqual(60_000);
      expect(hold!.until - Date.now()).toBeLessThanOrEqual(60_000);
      expect(h.release.arm).toHaveBeenCalledWith(hold!.until);
    });

    // Spec 149, REQ-4 REQ-6
    it('pauses every held row with the key on the fourth consecutive block and forgets the count', async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) await block();
      expect(states()).toEqual(allThree('QUEUED', null));

      await expect(block()).resolves.toBe(true);

      expect(states()).toEqual(
        allThree('PAUSED', ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED),
      );
      expect(h.prisma.rows('mediaSource')[0].errorKey).toBe(
        ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
      );
      expect(h.album.status).toBe('PAUSED');
      expect(await storedHold()).toBeNull();
      expect(h.release.arm).toHaveBeenCalledTimes(3);
    });

    // Spec 149, REQ-4
    it('does not count a repeated report of the same block twice, during a wait or after it', async () => {
      await block();
      const first = await storedHold();

      await expect(
        h.reports.blocked(row(0).id, ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED),
      ).resolves.toBe(true);

      expect(await storedHold()).toEqual(first);
      expect(h.release.arm).toHaveBeenCalledTimes(1);
      expect(states()).toEqual(allThree('QUEUED', null));

      for (let attempt = 0; attempt < 3; attempt += 1) await block();
      await expect(
        h.reports.blocked(row(0).id, ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED),
      ).resolves.toBe(true);

      expect(await storedHold()).toBeNull();
      expect(states()).toEqual(
        allThree('PAUSED', ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED),
      );
    });

    // Spec 149, REQ-4 AC-8
    it('starts again at one minute after a download succeeds', async () => {
      await block();
      await block();
      expect((await storedHold())?.count).toBe(2);

      await startAndMatch(1);
      await h.redis.set(
        MUSIC_YOUTUBE_HOLD_KEY,
        JSON.stringify({ until: 0, count: 2 }),
      );
      await finish(row(1).id, '1-2.webm');
      expect(await storedHold()).toBeNull();

      const before = Date.now();
      await block();
      const hold = await storedHold();
      expect(hold?.count).toBe(1);
      expect(hold!.until - before).toBeLessThan(61_000);
    });

    // Spec 149, REQ-4
    it('forgets the count after a successful search, with or without a match', async () => {
      await block();
      await startAndMatch(1);
      expect(await storedHold()).toBeNull();

      await block();
      await h.reports.started(row(2).id);
      await h.reports.matched(row(2).id, [], null);
      expect(await storedHold()).toBeNull();
    });

    // Spec 131, T003
    it('holds no row of a music torrent, and releasing the hold queues none', async () => {
      const queued = torrentAlbum('QUEUED');

      await exhaust();
      expect(queued).toMatchObject({ status: 'QUEUED', errorKey: null });
      expect(h.queue.withdraw).not.toHaveBeenCalledWith(queued.id);

      Object.assign(queued, {
        status: 'PAUSED',
        errorKey: ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
      });
      await h.acquisition.releaseHold();
      expect(queued.status).toBe('PAUSED');
      expect(h.queue.enqueue).not.toHaveBeenCalledWith(queued.id);
    });

    // Spec 149, REQ-3 AC-5
    it('keeps the plain key for an anonymous block even with cookies configured', async () => {
      await h.cookies.set(COOKIES);

      await exhaust(ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED);

      expect(states()).toEqual(
        allThree('PAUSED', ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED),
      );
    });

    // Spec 149, REQ-3
    it('stores the cookies key when the music service sends it', async () => {
      await exhaust(ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES);

      expect(states()).toEqual(
        allThree('PAUSED', ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES),
      );
    });
  });

  // Spec 139, REQ-7
  describe('age restriction', () => {
    it('stores the plain key, retryable, when no cookies are configured', async () => {
      await startAndMatch();

      await expect(
        h.reports.failed(row().id, ERROR_KEYS.MUSIC_AGE_RESTRICTED, true),
      ).resolves.toBe(true);

      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_AGE_RESTRICTED,
        retryable: true,
      });
    });

    it('names the cookies when cookies are configured', async () => {
      await h.cookies.set(COOKIES);
      await startAndMatch();

      await h.reports.failed(row().id, ERROR_KEYS.MUSIC_AGE_RESTRICTED, true);

      expect(row()).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_AGE_RESTRICTED_WITH_COOKIES,
        retryable: true,
      });
    });

    it('acknowledges a repeated report after substituting the cookies key, instead of download_gone', async () => {
      await h.cookies.set(COOKIES);
      await startAndMatch();
      await h.reports.failed(row().id, ERROR_KEYS.MUSIC_AGE_RESTRICTED, true);

      await expect(
        h.reports.failed(row().id, ERROR_KEYS.MUSIC_AGE_RESTRICTED, true),
      ).resolves.toBe(true);
      expect(row().errorKey).toBe(ERROR_KEYS.MUSIC_AGE_RESTRICTED_WITH_COOKIES);
    });
  });

  describe('musicServiceStarted', () => {
    it('requeues an orphan once, clearing scratch but not finished files, then fails it as interrupted', async () => {
      await startAndMatch(0);
      await finish(row(0).id, '1-1.webm');
      await startAndMatch(1);
      const orphan = row(1);
      await h.writeDownloaded(join(folder, '1-2.webm.part'));
      await h.writeDownloaded(join(folder, '1-2.webm.ytdl'));

      await expect(h.reports.serviceStarted('2025.11.12')).resolves.toBe(1);

      expect(orphan).toMatchObject({ status: 'QUEUED', orphanCount: 1 });
      expect(existsSync(join(h.downloadsRoot, folder, '1-2.webm.part'))).toBe(
        false,
      );
      expect(existsSync(join(h.downloadsRoot, folder, '1-2.webm.ytdl'))).toBe(
        false,
      );
      expect(existsSync(join(h.downloadsRoot, folder, '1-1.webm'))).toBe(true);
      expect(h.queue.enqueue).toHaveBeenCalledWith(orphan.id);
      expect(h.queue.enqueue).toHaveBeenCalledWith(row(2).id);
      expect(h.prisma.rows('setting', { key: 'yt_dlp_version' })[0].value).toBe(
        '2025.11.12',
      );

      await h.reports.started(orphan.id);
      await expect(h.reports.serviceStarted('2025.11.12')).resolves.toBe(0);

      expect(orphan).toMatchObject({
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_INTERRUPTED,
        retryable: true,
      });
      expect(h.track(h.tracks[1].id).status).toBe('ERROR');
    });

    // Spec 131, T003
    it('leaves the rows of a music torrent alone: no requeue, no orphan count, no hold', async () => {
      const downloading = torrentAlbum('DOWNLOADING');
      const queued = torrentAlbum('QUEUED');

      await expect(h.reports.serviceStarted('2025.11.12')).resolves.toBe(0);
      expect(downloading).toMatchObject({
        status: 'DOWNLOADING',
        orphanCount: 0,
      });
      expect(h.queue.enqueue).not.toHaveBeenCalledWith(downloading.id);
      expect(h.queue.enqueue).not.toHaveBeenCalledWith(queued.id);

      h.settings.music_enabled = 'false';
      await h.reports.serviceStarted('2025.11.12');
      expect(queued.status).toBe('QUEUED');
    });

    it('holds queued rows as paused instead of enqueueing them while music is off', async () => {
      h.settings.music_enabled = 'false';

      await h.reports.serviceStarted('2025.11.12');

      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect([row(0), row(1), row(2)].map((r) => r.status)).toEqual([
        'PAUSED',
        'PAUSED',
        'PAUSED',
      ]);
    });
  });

  describe('youtube cookies', () => {
    it('refuses a file with no youtube.com cookie and leaves the stored cookies as they were', async () => {
      await h.cookies.set(COOKIES);
      const before = h.prisma
        .rows('setting')
        .map((setting) => ({ ...setting }));

      expect(
        await rejectionKey(
          h.cookies.set('.google.com\tTRUE\t/\tTRUE\t0\tSID\tx\n'),
        ),
      ).toBe(ERROR_KEYS.MUSIC_INVALID_COOKIES);

      expect(h.prisma.rows('setting')).toEqual(before);
      await expect(h.cookies.status()).resolves.toMatchObject({
        configured: true,
      });
      await expect(h.cookies.clear()).resolves.toEqual({
        configured: false,
        uploadedAt: null,
      });
      await expect(h.cookies.read()).resolves.toBeNull();
    });
  });

  describe('MusicServiceResolver', () => {
    const user: AuthPrincipal = {
      type: 'user',
      id: OWNER,
      username: 'owner',
      jti: 'j',
    };

    it('rejects a signed-in user on all eight service-only operations before touching anything', async () => {
      const reports = new Proxy(
        {},
        {
          get: () => () => {
            throw new Error('reached the service');
          },
        },
      ) as MusicReportsService;
      const resolver = new MusicServiceResolver(
        reports,
        reports as never,
        reports as never,
        reports as never,
      );

      const calls: (() => Promise<unknown>)[] = [
        () => resolver.musicTrackDownloadDetails(user, 1),
        () => resolver.musicServiceStarted(user, 'v'),
        () => resolver.musicTrackMatched(user, 1, [], null),
        () => resolver.musicTrackDownloadStarted(user, 1),
        () => resolver.musicTrackDownloadProgress(user, 1, 0.5),
        () =>
          resolver.musicTrackDownloaded(
            user,
            1,
            'a.webm',
            'webm',
            'opus',
            160,
            1,
          ),
        () =>
          resolver.musicTrackDownloadFailed(
            user,
            1,
            ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
            true,
          ),
        () =>
          resolver.musicServiceBlocked(
            user,
            1,
            ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
          ),
      ];
      for (const call of calls) {
        let key: string | undefined;
        try {
          await call();
        } catch (error) {
          key = errorKeyOf(error);
        }
        expect(key).toBe(ERROR_KEYS.AUTH_UNAUTHENTICATED);
      }
    });
  });
});
