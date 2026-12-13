/**
 * This test exists because otherwise every rule of the "download automatically" check fails as a
 * successful response: a tick outside the window arms a back-catalogue download, a tick on a
 * removed album that does not re-own it is never seen by the sweep, an untick by a non-owner puts
 * the album in their library, a repeated tick moves the user behind a later one so the download is
 * made in someone else's name, and a list that loses its ownership clause shows strangers' albums.
 */
// Spec 155, REQ-1 REQ-2 REQ-3 AC-1 AC-4 AC-6 AC-7
import { PrismaService } from '@/prisma/prisma.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { MusicNewReleasesService } from './music-new-releases.service';
import { MusicRegistrationService } from './music-registration.service';

const USER = 'user-a';
const OTHER = 'user-b';

describe('MusicNewReleasesService', () => {
  let fake: MusicPrismaFake;
  let service: MusicNewReleasesService;

  const artist = (...followers: string[]): number => {
    const id = fake.seed('musicArtist', {}).id as number;
    for (const userId of followers)
      fake.seed('userMusicArtist', { userId, artistId: id });
    return id;
  };
  const album = (
    artistId: number,
    firstReleaseDate: string | null,
    title = 'x',
  ): number =>
    fake.seed('musicAlbum', {
      artistId,
      title,
      firstReleaseDate,
      secondaryTypes: [],
      enrichedFrom: [],
      genres: [],
    }).id as number;
  const own = (
    userId: string,
    albumId: number,
    autoAcquireAt: Date | null = null,
  ) =>
    fake.seed('userMusicAlbum', {
      userId,
      albumId,
      autoAcquire: autoAcquireAt !== null,
      autoAcquireAt,
    });
  const ownership = () => fake.rows('userMusicAlbum');

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2027-01-10T12:00:00Z') });
    fake = new MusicPrismaFake();
    const registration = {
      linkOwners: async (albumId: number, userIds: string[]) => {
        for (const userId of userIds) {
          if (fake.rows('userMusicAlbum', { userId, albumId }).length === 0)
            own(userId, albumId);
        }
      },
    };
    service = new MusicNewReleasesService(
      fake as unknown as PrismaService,
      registration as unknown as MusicRegistrationService,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('refuses a tick outside the window and writes nothing', async () => {
    const old = album(artist(USER), '2019-05-01');

    await expect(service.setAutoAcquire(old, USER, true)).rejects.toMatchObject(
      {
        status: 409,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_NEW_RELEASE } },
      },
    );
    expect(ownership()).toEqual([]);
  });

  it('re-owns a removed album of a followed artist when ticked', async () => {
    const id = album(artist(USER), '2027-03-14');

    await service.setAutoAcquire(id, USER, true);

    expect(ownership()).toEqual([
      expect.objectContaining({ userId: USER, albumId: id, autoAcquire: true }),
    ]);
    await expect(service.autoAcquireOf(id, USER)).resolves.toBe(true);
  });

  it('writes nothing when a non-owner unticks', async () => {
    const id = album(artist(USER), '2027-03-14');
    own(OTHER, id, new Date('2027-01-01'));
    const before = ownership().map((row) => ({ ...row }));

    await expect(
      service.setAutoAcquire(id, USER, false),
    ).resolves.toMatchObject({ id });

    expect(ownership()).toEqual(before);
    await expect(service.autoAcquireOf(id, USER)).resolves.toBe(false);
  });

  it('clears the check and its time on untick, keeping the ownership', async () => {
    const id = album(artist(), '2027-03-14');
    own(USER, id, new Date('2027-01-01'));

    await service.setAutoAcquire(id, USER, false);

    expect(ownership()).toEqual([
      expect.objectContaining({
        userId: USER,
        autoAcquire: false,
        autoAcquireAt: null,
      }),
    ]);
  });

  it('keeps the first tick time when ticked again', async () => {
    const id = album(artist(USER), '2027-03-14');
    const first = new Date('2027-01-01');
    own(USER, id, first);

    await service.setAutoAcquire(id, USER, true);

    expect(ownership()[0].autoAcquireAt).toEqual(first);
  });

  it('is not available to a user who neither follows the artist nor owns an album of it', async () => {
    const id = album(artist(OTHER), '2027-03-14');

    for (const target of [id, 9999]) {
      await expect(
        service.setAutoAcquire(target, USER, true),
      ).rejects.toMatchObject({
        status: 404,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_AVAILABLE } },
      });
    }
    expect(ownership()).toEqual([]);
  });

  it('is no new release for a user who only owns another album of the artist', async () => {
    const artistId = artist(OTHER);
    own(USER, album(artistId, '2019'));
    const id = album(artistId, '2027-03-14');

    await expect(service.setAutoAcquire(id, USER, true)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      service.isNewReleaseFor({ id, firstReleaseDate: '2027-03-14' }, USER),
    ).resolves.toBe(false);
    expect(ownership()).toHaveLength(1);
  });

  it('lists the followed and owned new releases, a partial date after its full days', async () => {
    const followed = artist(USER);
    const unfollowed = artist();
    const year = album(followed, '2027', 'year');
    const month = album(followed, '2027-03', 'month');
    const day = album(followed, '2027-03-31', 'day');
    const lastYear = album(followed, '2026-12-20', 'last year');
    album(followed, '2019-01-01', 'old');
    album(followed, null, 'undated');
    const owned = album(unfollowed, '2027-02-01', 'owned');
    own(USER, owned);
    own(OTHER, album(unfollowed, '2027-02-02', 'strangers'));

    const listed = await service.list(USER);

    expect(listed.map((row) => row.id)).toEqual([
      lastYear,
      owned,
      day,
      month,
      year,
    ]);
  });
});
