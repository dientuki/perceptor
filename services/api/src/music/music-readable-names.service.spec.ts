import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicReadableNamesService } from './music-readable-names.service';
import * as tokenizer from './japanese-tokenizer';

type Row = Record<string, any>;

// This suite exists because a bad save of readable names raises nothing: a value stored before the
// track or artist was proven to belong to the album writes another album's rows, a half-applied
// save leaves some names changed and the rest not, a rename that marks too few albums leaves old
// tags in filed files for good, one that marks too many retags files for nothing (an adopted file
// is never touched), and a tokenizer that is cached or built for nothing costs seconds and memory
// on every request (Spec 169, REQ-4 REQ-5 REQ-9 REQ-10). It runs over the in-memory Prisma fake
// and the real in-flight guard of the retag service.
describe('MusicReadableNamesService', () => {
  let prisma: MusicPrismaFake;
  let service: MusicReadableNamesService;
  let build: jest.SpyInstance;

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
      primaryType: 'Album',
      genres: [],
      genreOverrides: [],
      ...data,
    });
  const track = (albumId: number, position: number, data: Row = {}): Row =>
    prisma.seed('musicTrack', {
      albumId,
      discNumber: 1,
      position,
      title: `Song ${position}`,
      titleOverride: null,
      ...data,
    });
  const own = (albumId: number, userId = 'owner'): Row =>
    prisma.seed('userMusicAlbum', {
      albumId,
      userId,
      createdAt: new Date('2026-01-01'),
    });
  const credit = (trackId: number, artistId: number): Row =>
    prisma.seed('musicTrackArtist', {
      trackId,
      position: 0,
      name: 'x',
      artistId,
    });
  const owed = () =>
    prisma.rows('musicAlbum', {}).filter((row) => row.retagOwedAt !== null);
  const snapshot = () =>
    JSON.stringify(
      [prisma.tables.musicTrack, prisma.tables.musicArtist],
      (_key, value) => (typeof value === 'bigint' ? String(value) : value),
    );

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    prisma.rollback = true;
    const acquisition = Object.create(MusicAcquisitionService.prototype);
    const retags = Object.create(MusicRetagService.prototype);
    retags.acquisition = acquisition;
    service = new MusicReadableNamesService(
      prisma as unknown as PrismaService,
      {
        assertMusicEnabled: jest.fn().mockResolvedValue(undefined),
      } as unknown as MediaCapabilitiesService,
      acquisition,
      retags,
    );
    build = jest.spyOn(tokenizer, 'buildTokenizer');
  });
  afterEach(() => jest.restoreAllMocks());

  const rejection = (promise: Promise<unknown>) =>
    promise.then(
      () => {
        throw new Error('expected a refusal');
      },
      (error: {
        getResponse(): { extensions?: { i18n?: { key?: string } } };
      }) => error.getResponse() as any,
    );

  it('refuses a track or artist outside the album and writes nothing', async () => {
    const mine = artist({ name: '藤間仁' });
    const other = artist({ name: 'Other' });
    const a = album(mine.id);
    const b = album(other.id);
    own(a.id);
    const inside = track(a.id, 1, { title: 'ソウゲンノカゼ' });
    const foreign = track(b.id, 1);
    const before = snapshot();

    const wrongTrack = await rejection(
      service.save(
        a.id,
        [
          { trackId: inside.id, title: 'Sougen no Kaze' },
          { trackId: foreign.id, title: 'x' },
        ],
        [],
        'owner',
      ),
    );
    const wrongArtist = await rejection(
      service.save(
        a.id,
        [{ trackId: inside.id, title: 'Sougen no Kaze' }],
        [{ artistId: other.id, name: 'x' }],
        'owner',
      ),
    );

    expect(JSON.stringify(wrongTrack)).toContain(
      ERROR_KEYS.MUSIC_TRACK_NOT_IN_ALBUM,
    );
    expect(JSON.stringify(wrongArtist)).toContain(
      ERROR_KEYS.MUSIC_ARTIST_NOT_IN_ALBUM,
    );
    expect(snapshot()).toBe(before);
  });

  it('refuses a too-long value as a whole, leaving the earlier rows unsaved', async () => {
    const mine = artist();
    const a = album(mine.id);
    own(a.id);
    const one = track(a.id, 1);
    const two = track(a.id, 2);
    const before = snapshot();

    const refusal = await rejection(
      service.save(
        a.id,
        [
          { trackId: one.id, title: 'Fine' },
          { trackId: two.id, title: 'あ'.repeat(1025) },
        ],
        [],
        'owner',
      ),
    );

    expect(JSON.stringify(refusal)).toContain(
      ERROR_KEYS.MUSIC_READABLE_NAME_TOO_LONG,
    );
    expect(snapshot()).toBe(before);
  });

  it('refuses a caller who does not own the album', async () => {
    const a = album(artist().id);
    own(a.id, 'someone-else');
    const refusal = await rejection(service.save(a.id, [], [], 'owner'));
    expect(JSON.stringify(refusal)).toContain(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
  });

  it('refuses while the album is busy and changes nothing', async () => {
    const mine = artist({ name: '藤間仁' });
    const a = album(mine.id);
    own(a.id);
    const t = track(a.id, 1, {
      title: 'ソウゲンノカゼ',
      status: 'DOWNLOADING',
    });
    const before = snapshot();

    const refusal = await rejection(
      service.save(
        a.id,
        [{ trackId: t.id, title: 'Sougen no Kaze' }],
        [{ artistId: mine.id, name: 'Fujima Jin' }],
        'owner',
      ),
    );

    expect(JSON.stringify(refusal)).toContain(ERROR_KEYS.MUSIC_RETAG_BUSY);
    expect(snapshot()).toBe(before);
    expect(owed()).toEqual([]);
  });

  it('stores trimmed values and clears one that is empty, null or equal to the catalog', async () => {
    const mine = artist({ name: '藤間仁', nameOverride: 'Fujima Jin' });
    const a = album(mine.id);
    own(a.id);
    const stored = track(a.id, 1, {
      title: 'ソウゲンノカゼ',
      titleOverride: 'Sougen no Kaze',
    });
    const equal = track(a.id, 2, {
      title: 'ワラベウタ',
      titleOverride: 'Warabe Uta',
    });
    const empty = track(a.id, 3, { title: 'Three', titleOverride: 'Old' });
    const fresh = track(a.id, 4, { title: 'ヨン' });

    await service.save(
      a.id,
      [
        { trackId: stored.id, title: null },
        { trackId: equal.id, title: '  ワラベウタ ' },
        { trackId: empty.id, title: '   ' },
        { trackId: fresh.id, title: '  Yon  ' },
      ],
      [{ artistId: mine.id, name: '藤間仁' }],
      'owner',
    );

    expect(prisma.rows('musicTrack').map((row) => row.titleOverride)).toEqual([
      null,
      null,
      null,
      'Yon',
    ]);
    expect(prisma.rows('musicArtist')[0].nameOverride).toBeNull();
  });

  it('marks exactly the albums with a filed track crediting the renamed artist', async () => {
    const renamed = artist({ name: '藤間仁' });
    const other = artist({ name: 'Ceui' });
    const here = album(renamed.id);
    own(here.id);
    track(here.id, 1, { filePath: 'Music/a/1.flac' });

    const ownAlbumFiled = album(renamed.id);
    own(ownAlbumFiled.id);
    track(ownAlbumFiled.id, 1, { filePath: 'Music/b/1.flac' });

    const creditedFiled = album(other.id);
    own(creditedFiled.id);
    credit(
      track(creditedFiled.id, 1, { filePath: 'Music/c/1.flac' }).id,
      renamed.id,
    );

    const creditedUnfiled = album(other.id);
    own(creditedUnfiled.id);
    credit(track(creditedUnfiled.id, 1).id, renamed.id);

    const unrelatedFiled = album(other.id);
    own(unrelatedFiled.id);
    track(unrelatedFiled.id, 1, { filePath: 'Music/e/1.flac' });

    await service.save(
      here.id,
      [],
      [{ artistId: renamed.id, name: 'Fujima Jin' }],
      'owner',
    );

    expect(
      owed()
        .map((row) => row.id)
        .sort(),
    ).toEqual([here.id, ownAlbumFiled.id, creditedFiled.id].sort());
  });

  it('does not mark an album whose only filed tracks were adopted', async () => {
    const renamed = artist({ name: '藤間仁' });
    const a = album(renamed.id);
    own(a.id);
    const t = track(a.id, 1, {
      title: 'ソウゲンノカゼ',
      filePath: 'Music/a/1.flac',
      fileAdopted: true,
    });

    await service.save(
      a.id,
      [{ trackId: t.id, title: 'Sougen no Kaze' }],
      [{ artistId: renamed.id, name: 'Fujima Jin' }],
      'owner',
    );

    expect(owed()).toEqual([]);
    expect(prisma.rows('musicTrack')[0].titleOverride).toBe('Sougen no Kaze');
  });

  it('marks the album for a changed title of a filed track, and not for an unchanged one', async () => {
    const mine = artist();
    const a = album(mine.id);
    own(a.id);
    const t = track(a.id, 1, {
      title: 'ソウゲンノカゼ',
      titleOverride: 'Sougen no Kaze',
      filePath: 'Music/a/1.flac',
    });

    await service.save(
      a.id,
      [{ trackId: t.id, title: 'Sougen no Kaze' }],
      [],
      'owner',
    );
    expect(owed()).toEqual([]);

    await service.save(
      a.id,
      [{ trackId: t.id, title: 'Sougen No Kaze' }],
      [],
      'owner',
    );
    expect(owed().map((row) => row.id)).toEqual([a.id]);
  });

  // Spec 180, REQ-8
  it('marks an album with no link rows whose credit changes, and no other', async () => {
    const renamed = artist({ name: '藤間仁', mbid: 'mb-jin' });
    const other = artist({ name: 'Ceui' });
    const credited = (name: string, mbid: string) => ({
      creditedArtists: [
        { name, mbid, source: 'MUSICBRAINZ', sourceId: mbid },
      ],
    });
    const guestAlbum = (data: Row) => {
      const row = album(other.id);
      own(row.id);
      track(row.id, 1, { filePath: `Music/${row.id}/1.flac`, ...data });
      return row;
    };
    const here = album(renamed.id);
    own(here.id);
    const changes = guestAlbum(credited('藤間仁', 'mb-jin'));
    guestAlbum(credited('Jin', 'mb-jin'));
    guestAlbum({ ...credited('藤間仁', 'mb-jin'), fileAdopted: true });
    const handAlbum = guestAlbum(credited('藤間仁', 'mb-jin'));
    prisma.seed('musicTrackArtistOverride', {
      trackId: prisma.rows('musicTrack', { albumId: handAlbum.id })[0].id,
      position: 0,
      name: 'Mine',
      artistId: null,
    });

    await service.save(
      here.id,
      [],
      [{ artistId: renamed.id, name: 'Fujima Jin' }],
      'owner',
    );
    expect(owed().map((row) => row.id)).toEqual([changes.id]);

    changes.retagOwedAt = null;
    await service.save(
      here.id,
      [],
      [{ artistId: renamed.id, name: null }],
      'owner',
    );
    expect(owed().map((row) => row.id)).toEqual([changes.id]);
  });

  it('builds the tokenizer on each proposal and never when nothing is Japanese', async () => {
    const latin = artist({ name: 'Ceui' });
    const plain = album(latin.id);
    own(plain.id);
    track(plain.id, 1);

    const jp = artist({ name: '藤間仁' });
    const japanese = album(jp.id);
    own(japanese.id);
    track(japanese.id, 1, { title: 'ソウゲンノカゼ' });
    track(japanese.id, 2, { title: 'Latin Title' });

    expect(await service.propose(plain.id, 'owner')).toEqual({
      tracks: [],
      artists: [],
    });
    expect(build).not.toHaveBeenCalled();

    const first = await service.propose(japanese.id, 'owner');
    await service.propose(japanese.id, 'owner');

    expect(build).toHaveBeenCalledTimes(2);
    expect(first.tracks.map((t) => [t.position, t.proposedTitle])).toEqual([
      [1, 'Sougen no Kaze'],
    ]);
    expect(first.artists.map((a) => [a.catalogName, a.proposedName])).toEqual([
      ['藤間仁', 'Touma Hitoshi'],
    ]);
  }, 60_000);
});
