import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicLibraryService } from './music-library.service';
import { MusicTrackDetailsService } from './music-track-details.service';

jest.mock('@/music-devices/owe-rebuild', () => ({
  oweDeviceRebuilds: jest.fn().mockResolvedValue(undefined),
}));

type Row = Record<string, any>;

// This suite exists because a bad save of a track's hand title and artists raises nothing: a
// refusal that still wrote the title leaves a half-applied edit, an artist list that is not
// replaced whole leaves a stale credit in every filed tag, a retag marked for an adopted or
// unfiled track retags files for nothing (an adopted file is never touched) while one not marked
// leaves old tags in the library for good, and a device rebuild owed on every save rebuilds every
// phone for a title change (Spec 173, REQ-4 REQ-5 REQ-6 REQ-11 REQ-12 REQ-3). The search must also never
// miss an exact name behind partial matches nor return more than 20 rows. It runs over the
// in-memory Prisma fake and the real in-flight guard of the retag service.
describe('MusicTrackDetailsService', () => {
  let prisma: MusicPrismaFake;
  let service: MusicTrackDetailsService;
  const rebuilds = oweDeviceRebuilds as jest.Mock;

  const artist = (data: Row = {}): Row =>
    prisma.seed('musicArtist', {
      name: 'Artist',
      sortName: 'Artist',
      nameOverride: null,
      mbid: null,
      source: 'MUSICBRAINZ',
      ...data,
    });
  const album = (artistId: number, data: Row = {}): Row =>
    prisma.seed('musicAlbum', {
      artistId,
      source: 'MUSICBRAINZ',
      sourceId: `album-${prisma.tables.musicAlbum.length + 1}`,
      title: 'Album',
      ...data,
    });
  const track = (albumId: number, data: Row = {}): Row =>
    prisma.seed('musicTrack', {
      albumId,
      discNumber: 1,
      position: prisma.tables.musicTrack.length + 1,
      title: 'Song',
      titleOverride: null,
      ...data,
    });
  const own = (albumId: number): Row =>
    prisma.seed('userMusicAlbum', {
      albumId,
      userId: 'owner',
      createdAt: new Date('2026-01-01'),
    });
  const owed = () =>
    prisma.rows('musicAlbum', {}).filter((row) => row.retagOwedAt !== null);
  const snapshot = () =>
    JSON.stringify(
      [
        prisma.tables.musicTrack,
        prisma.tables.musicTrackArtistOverride,
        prisma.tables.musicAlbum,
      ],
      (_key, value) => (typeof value === 'bigint' ? String(value) : value),
    );
  const rejection = (promise: Promise<unknown>) =>
    promise.then(
      () => {
        throw new Error('expected a refusal');
      },
      (error: { getResponse(): unknown }) =>
        JSON.stringify(error.getResponse()),
    );

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    prisma.rollback = true;
    rebuilds.mockClear();
    const acquisition = Object.create(MusicAcquisitionService.prototype);
    const retags = Object.create(MusicRetagService.prototype);
    retags.acquisition = acquisition;
    service = new MusicTrackDetailsService(
      prisma as unknown as PrismaService,
      {
        assertMusicEnabled: jest.fn().mockResolvedValue(undefined),
      } as unknown as MediaCapabilitiesService,
      acquisition,
      retags,
      {
        listedTrack: jest.fn().mockResolvedValue({ id: 0 }),
      } as unknown as MusicLibraryService,
    );
  });

  const setup = (trackData: Row = {}) => {
    const albumArtist = artist({ name: 'Album Artist' });
    const a = album(albumArtist.id);
    own(a.id);
    return { a, t: track(a.id, trackData), albumArtist };
  };

  describe('save refusals', () => {
    it.each([
      ['an empty list', () => [], ERROR_KEYS.MUSIC_TRACK_ARTISTS_COUNT],
      [
        'more than ten entries',
        () => Array.from({ length: 11 }, (_v, i) => ({ name: `N${i}` })),
        ERROR_KEYS.MUSIC_TRACK_ARTISTS_COUNT,
      ],
      [
        'an entry with both fields',
        (id: number) => [{ artistId: id, name: 'x' }],
        ERROR_KEYS.MUSIC_TRACK_ARTIST_INVALID,
      ],
      [
        'an entry with neither field',
        () => [{}],
        ERROR_KEYS.MUSIC_TRACK_ARTIST_INVALID,
      ],
      [
        'a blank name',
        () => [{ name: '   ' }],
        ERROR_KEYS.MUSIC_TRACK_ARTIST_INVALID,
      ],
      [
        'a name over 512 characters',
        () => [{ name: 'x'.repeat(513) }],
        ERROR_KEYS.MUSIC_TRACK_ARTIST_INVALID,
      ],
      [
        'the same artist twice',
        (id: number) => [{ artistId: id }, { artistId: id }],
        ERROR_KEYS.MUSIC_TRACK_ARTIST_DUPLICATE,
      ],
      [
        'an artist that does not exist',
        () => [{ artistId: 99999 }],
        ERROR_KEYS.MUSIC_ARTIST_NOT_FOUND,
      ],
    ])(
      'refuses %s and writes nothing, title included',
      async (_n, list, key) => {
        const { t } = setup({ filePath: 'a.flac' });
        const other = artist({ name: 'Other' });
        const before = snapshot();
        const refusal = await rejection(
          service.save(t.id, 'A new title', list(other.id) as never, 'owner'),
        );
        expect(refusal).toContain(key);
        expect(snapshot()).toBe(before);
        expect(rebuilds).not.toHaveBeenCalled();
      },
    );

    it('refuses a title over 1024 characters and writes nothing', async () => {
      const { t } = setup();
      const before = snapshot();
      const refusal = await rejection(
        service.save(t.id, 'x'.repeat(1025), null, 'owner'),
      );
      expect(refusal).toContain(ERROR_KEYS.MUSIC_READABLE_NAME_TOO_LONG);
      expect(snapshot()).toBe(before);
    });

    it('refuses a caller who does not own the album and a missing track', async () => {
      const { t } = setup();
      const before = snapshot();
      expect(
        await rejection(service.save(t.id, 'x', null, 'stranger')),
      ).toContain(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(await rejection(service.save(9999, 'x', null, 'owner'))).toContain(
        ERROR_KEYS.MUSIC_NOT_FOUND,
      );
      expect(snapshot()).toBe(before);
    });

    it('refuses while the album has a retag running and writes nothing', async () => {
      const { a, t } = setup({ filePath: 'a.flac' });
      const other = artist({ name: 'Other' });
      prisma.seed('musicAlbumRetag', {
        albumId: a.id,
        userId: 'owner',
        state: 'RUNNING',
      });
      const before = snapshot();
      const refusal = await rejection(
        service.save(t.id, 'Changed', [{ artistId: other.id }], 'owner'),
      );
      expect(refusal).toContain(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      expect(snapshot()).toBe(before);
      expect(owed()).toHaveLength(0);
    });
  });

  describe('save writes', () => {
    it('stores entries in order, replacing the earlier list whole', async () => {
      const { t } = setup();
      const one = artist({ name: 'One' });
      const two = artist({ name: 'Two' });
      await service.save(t.id, null, [{ artistId: one.id }], 'owner');
      await service.save(
        t.id,
        null,
        [{ name: ' Plain ' }, { artistId: two.id }],
        'owner',
      );
      expect(
        prisma
          .rows('musicTrackArtistOverride', {})
          .map((row) => [row.position, row.artistId, row.name]),
      ).toEqual([
        [0, null, 'Plain'],
        [1, two.id, null],
      ]);
    });

    it('deletes the rows when artists is null', async () => {
      const { t } = setup();
      const one = artist({ name: 'One' });
      await service.save(t.id, null, [{ artistId: one.id }], 'owner');
      await service.save(t.id, null, null, 'owner');
      expect(prisma.rows('musicTrackArtistOverride', {})).toHaveLength(0);
    });

    it('writes the title and removes it when empty or equal to the catalog title', async () => {
      const { t } = setup();
      await service.save(t.id, 'Idea (TV Size)', null, 'owner');
      expect(prisma.rows('musicTrack', { id: t.id })[0].titleOverride).toBe(
        'Idea (TV Size)',
      );
      await service.save(t.id, 'Song', null, 'owner');
      expect(
        prisma.rows('musicTrack', { id: t.id })[0].titleOverride,
      ).toBeNull();
    });
  });

  describe('owed retag', () => {
    it('is owed for a filed, non-adopted track that changed', async () => {
      const { t } = setup({ filePath: 'a.flac' });
      await service.save(t.id, 'Changed', null, 'owner');
      expect(owed()).toHaveLength(1);
    });

    it('is owed when only the artists changed', async () => {
      const { t } = setup({ filePath: 'a.flac' });
      const one = artist({ name: 'One' });
      await service.save(t.id, null, [{ artistId: one.id }], 'owner');
      expect(owed()).toHaveLength(1);
    });

    it('is not owed for an adopted file, an unfiled track or an unchanged save', async () => {
      const adopted = setup({ filePath: 'a.flac', fileAdopted: true });
      await service.save(adopted.t.id, 'Changed', null, 'owner');
      const unfiled = setup();
      await service.save(unfiled.t.id, 'Changed', null, 'owner');
      const same = setup({ filePath: 'b.flac', titleOverride: 'Hand' });
      await service.save(same.t.id, 'Hand', null, 'owner');
      expect(owed()).toHaveLength(0);
    });
  });

  // Spec 173, REQ-11
  describe('file rename owed', () => {
    it('is owed for a filed, non-adopted track whose effective title changed', async () => {
      const { t } = setup({ filePath: 'a.flac' });
      await service.save(t.id, 'Changed', null, 'owner');
      expect(t.fileRenameOwed).toBe(true);
    });

    it('is owed on a reset that returns the catalog title', async () => {
      const { t } = setup({ filePath: 'a.flac', titleOverride: 'Hand' });
      await service.save(t.id, '', null, 'owner');
      expect(t.fileRenameOwed).toBe(true);
    });

    it('is not owed for an artists-only change, an adopted file or an unfiled track', async () => {
      const one = artist({ name: 'One' });
      const filed = setup({ filePath: 'a.flac' });
      await service.save(filed.t.id, null, [{ artistId: one.id }], 'owner');
      const adopted = setup({ filePath: 'b.flac', fileAdopted: true });
      await service.save(adopted.t.id, 'Changed', null, 'owner');
      const unfiled = setup();
      await service.save(unfiled.t.id, 'Changed', null, 'owner');
      expect(
        [filed.t, adopted.t, unfiled.t].map((row) => row.fileRenameOwed),
      ).toEqual([undefined, undefined, undefined]);
    });
  });

  describe('device rebuild', () => {
    it('is owed only when the artist ids changed', async () => {
      const { a, t } = setup();
      const one = artist({ name: 'One' });
      await service.save(t.id, 'Title only', null, 'owner');
      expect(rebuilds).not.toHaveBeenCalled();

      await service.save(t.id, null, [{ artistId: one.id }], 'owner');
      expect(rebuilds).toHaveBeenCalledTimes(1);
      expect(rebuilds.mock.calls[0][1]).toEqual({ albumIds: [a.id] });

      await service.save(t.id, 'Other title', [{ artistId: one.id }], 'owner');
      expect(rebuilds).toHaveBeenCalledTimes(1);

      await service.save(t.id, null, [{ name: 'Plain' }], 'owner');
      expect(rebuilds).toHaveBeenCalledTimes(2);
    });

    it('is owed on a reset that drops a hand artist the catalog does not credit', async () => {
      const { t } = setup();
      const one = artist({ name: 'One' });
      await service.save(t.id, null, [{ artistId: one.id }], 'owner');
      rebuilds.mockClear();
      await service.save(t.id, null, null, 'owner');
      expect(rebuilds).toHaveBeenCalledTimes(1);
    });
  });

  describe('artistChoices', () => {
    const rowOf = (
      id: number,
      name: string,
      nameOverride: string | null = null,
    ) => ({
      id,
      name,
      nameOverride,
      sortName: name,
      mbid: null,
      source: 'MUSICBRAINZ',
      disambiguation: null,
      artistType: null,
      country: null,
      genres: [],
      logoUrl: null,
      thumbUrl: null,
      discographySyncedAt: null,
    });
    const withRows = (rows: Row[]) => {
      const findMany = jest.fn().mockResolvedValue(rows);
      (prisma as any).musicArtist = { findMany };
      return findMany;
    };

    it('returns nothing and asks nothing under two characters', async () => {
      const findMany = withRows([]);
      expect(await service.artistChoices(' a ')).toEqual([]);
      expect(findMany).not.toHaveBeenCalled();
    });

    it('puts the exact match first and caps the list at 20', async () => {
      const rows = [
        ...Array.from({ length: 24 }, (_v, i) =>
          rowOf(i + 1, `Nana Group ${String(i).padStart(2, '0')}`),
        ),
        rowOf(100, 'Nana'),
      ];
      const findMany = withRows(rows);
      const result = await service.artistChoices('nana');
      expect(result).toHaveLength(20);
      expect(result[0].id).toBe(100);
      expect(findMany).toHaveBeenCalledTimes(1);
    });

    it('matches an exact hand name too and shows the effective name', async () => {
      withRows([rowOf(1, 'Nanase Group'), rowOf(2, '七瀬光', 'Hikaru Nanase')]);
      const result = await service.artistChoices('Hikaru Nanase');
      expect(result.map((r) => r.id)).toEqual([2, 1]);
      expect(result[0].name).toBe('Hikaru Nanase');
      expect(result[0].catalogName).toBe('七瀬光');
    });
  });
});
