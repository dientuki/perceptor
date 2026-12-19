import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { MusicArtistMergeService } from './music-artist-merge.service';

type Row = Record<string, any>;

// This suite exists because a bad artist merge raises nothing: a merge that
// moves too little leaves an album, a follow or a catalog link attached to a
// row that is then deleted (the database cascades it away silently), one that
// refuses nothing joins two different artists for good, one that is not atomic
// strands half an artist, and one that rewrites a library path orphans filed
// music (Spec 168, REQ-3 REQ-4 REQ-6 REQ-7 NFR-1). The service runs over the
// in-memory Prisma fake, which rolls a failed transaction back, enforces the
// unique keys the merge has to respect and recomputes the device rule's
// generated target key, and over the real in-flight guard of the retag service.
describe('MusicArtistMergeService', () => {
  let prisma: MusicPrismaFake;
  let redis: { exists: jest.Mock };
  let service: MusicArtistMergeService;

  const artist = (data: Row = {}): Row =>
    prisma.seed('musicArtist', {
      name: 'Metallica',
      sortName: 'Metallica',
      mbid: null,
      source: 'MUSICBRAINZ',
      createdAt: new Date('2026-01-01'),
      ...data,
    });
  const link = (artistId: number, source: string, sourceId: string): Row =>
    prisma.seed('musicArtistCatalogLink', {
      artistId,
      source,
      sourceId,
      linkedBy: 'REGISTRATION',
    });
  const album = (artistId: number, data: Row = {}): Row =>
    prisma.seed('musicAlbum', {
      artistId,
      source: 'MUSICBRAINZ',
      sourceId: `album-${prisma.tables.musicAlbum.length + 1}`,
      mbid: null,
      title: `Album ${prisma.tables.musicAlbum.length + 1}`,
      primaryType: 'Album',
      firstReleaseDate: '1991',
      barcode: null,
      createdAt: new Date('2026-01-01'),
      ...data,
    });
  const track = (albumId: number, position: number, data: Row = {}): Row =>
    prisma.seed('musicTrack', {
      albumId,
      discNumber: 1,
      position,
      title: `Song ${position}`,
      ...data,
    });
  const owner = (albumId: number, userId: string, day: number): Row =>
    prisma.seed('userMusicAlbum', {
      albumId,
      userId,
      createdAt: new Date(2026, 0, day),
    });

  const rowsOf = (model: string) =>
    prisma.tables[model].map((row: Row) => ({ ...row }));
  const everything = () =>
    JSON.stringify(
      Object.fromEntries(
        Object.keys(prisma.tables).map((model) => [model, rowsOf(model)]),
      ),
      (_key, value) => (typeof value === 'bigint' ? String(value) : value),
    );

  // Row 108 is the MusicBrainz Metallica, row 109 the Spotify one.
  let mb: Row;
  let spotify: Row;
  const metallica = () => {
    mb = artist({ mbid: 'mb-1' });
    link(mb.id, 'MUSICBRAINZ', 'mb-1');
    link(mb.id, 'DISCOGS', '18839');
    spotify = artist({ source: 'SPOTIFY' });
    link(spotify.id, 'SPOTIFY', 'sp-1');
  };

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    prisma.rollback = true;
    redis = { exists: jest.fn().mockResolvedValue(0) };
    const retags = Object.create(MusicRetagService.prototype);
    retags.acquisition = Object.create(MusicAcquisitionService.prototype);
    service = new MusicArtistMergeService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      retags,
    );
  });

  it('leaves one row holding both albums and all three catalog links', async () => {
    metallica();
    const garage = album(mb.id, { title: 'Garage Inc.' });
    const sm = album(spotify.id, {
      title: 'S&M',
      source: 'SPOTIFY',
      sourceId: 'sp-album',
    });

    const result = await service.merge(spotify.id, mb.id, 'test');

    expect(result).toEqual({ merged: true, survivorId: mb.id });
    expect(prisma.rows('musicArtist').map((row) => row.id)).toEqual([mb.id]);
    expect(
      prisma
        .rows('musicAlbum')
        .map((row) => [row.id, row.artistId])
        .sort(),
    ).toEqual([
      [garage.id, mb.id],
      [sm.id, mb.id],
    ]);
    expect(
      prisma
        .rows('musicArtistCatalogLink', { artistId: mb.id })
        .map((row) => row.source)
        .sort(),
    ).toEqual(['DISCOGS', 'MUSICBRAINZ', 'SPOTIFY']);
    expect(prisma.locks.length).toBeGreaterThan(0);
  });

  // This block exists because the merge only moves genre links, so an
  // Argentine rock artist whose albums the other row held would never gain
  // Rock Nacional.
  // Spec 175, REQ-6
  describe('Rock Nacional', () => {
    const rockNacionalLinks = () =>
      prisma
        .rows('musicGenre', { name: 'Rock Nacional' })
        .flatMap((genre) =>
          prisma.rows('musicAlbumGenre', { genreId: genre.id }),
        );

    it('applies the rule to the albums of an Argentine rock survivor', async () => {
      metallica();
      mb.country = 'AR';
      const rock = prisma.seed('musicGenre', { name: 'Rock' });
      prisma.seed('musicArtistGenre', {
        artistId: spotify.id,
        genreId: rock.id,
        votes: 1,
      });
      const sm = album(spotify.id, { source: 'SPOTIFY' });

      await expect(service.merge(spotify.id, mb.id, 'test')).resolves.toEqual({
        merged: true,
        survivorId: mb.id,
      });

      expect(rockNacionalLinks()).toEqual([
        expect.objectContaining({ albumId: sm.id, votes: 0 }),
      ]);
    });

    it('applies nothing when the merge is refused', async () => {
      metallica();
      mb.country = 'AR';
      spotify.mbid = 'mb-other';
      const rock = prisma.seed('musicGenre', { name: 'Rock' });
      prisma.seed('musicArtistGenre', {
        artistId: mb.id,
        genreId: rock.id,
        votes: 1,
      });
      album(mb.id);

      const result = await service.merge(mb.id, spotify.id, 'test');

      expect(result).toEqual({ merged: false, reason: 'mbid_conflict' });
      expect(prisma.rows('musicGenre', { name: 'Rock Nacional' })).toEqual([]);
    });
  });

  it('never changes a library folder or a track file path', async () => {
    metallica();
    const sm = album(spotify.id, {
      source: 'SPOTIFY',
      libraryFolder: 'Music/Metallica/S&M',
    });
    const filed = track(sm.id, 1, {
      status: 'COMPLETED',
      filePath: 'Music/Metallica/S&M/01 Song.flac',
    });
    owner(sm.id, 'u1', 1);

    await service.merge(mb.id, spotify.id, 'test');

    expect(prisma.rows('musicAlbum', { id: sm.id })[0].libraryFolder).toBe(
      'Music/Metallica/S&M',
    );
    expect(prisma.rows('musicTrack', { id: filed.id })[0].filePath).toBe(
      'Music/Metallica/S&M/01 Song.flac',
    );
  });

  it('moves follows as a union and drops the one both rows hold', async () => {
    metallica();
    for (const [userId, artistId] of [
      ['u1', mb.id],
      ['u1', spotify.id],
      ['u2', spotify.id],
    ] as const) {
      prisma.seed('userMusicArtist', { userId, artistId });
    }

    await service.merge(mb.id, spotify.id, 'test');

    expect(
      prisma
        .rows('userMusicArtist')
        .map((row) => `${row.userId}:${row.artistId}`)
        .sort(),
    ).toEqual([`u1:${mb.id}`, `u2:${mb.id}`]);
  });

  it('merges two different artists never: differing MBIDs leave both rows untouched', async () => {
    metallica();
    spotify.mbid = 'mb-other';
    album(spotify.id, { source: 'SPOTIFY' });
    const before = everything();

    const result = await service.merge(mb.id, spotify.id, 'test');

    expect(result).toEqual({ merged: false, reason: 'mbid_conflict' });
    expect(everything()).toBe(before);
  });

  it('refuses two links of one source with different ids', async () => {
    metallica();
    link(spotify.id, 'DISCOGS', '99999');
    const before = everything();

    const result = await service.merge(mb.id, spotify.id, 'test');

    expect(result).toEqual({ merged: false, reason: 'link_conflict' });
    expect(everything()).toBe(before);
  });

  it('refuses with busy while an album has an active download and moves nothing', async () => {
    metallica();
    const sm = album(spotify.id, { source: 'SPOTIFY' });
    const downloading = track(sm.id, 1);
    const source = prisma.seed('mediaSource', {
      musicAlbumId: sm.id,
      status: 'DOWNLOADING',
    });
    prisma.seed('musicTrackDownload', {
      mediaSourceId: source.id,
      trackId: downloading.id,
      status: 'DOWNLOADING',
    });
    const before = everything();

    const result = await service.merge(mb.id, spotify.id, 'test');

    expect(result).toEqual({ merged: false, reason: 'busy' });
    expect(everything()).toBe(before);
  });

  it('refuses while a discography fetch holds either row, before opening a transaction', async () => {
    metallica();
    redis.exists.mockResolvedValue(1);
    const before = everything();

    const result = await service.merge(mb.id, spotify.id, 'test');

    expect(result).toEqual({ merged: false, reason: 'discography_running' });
    expect(redis.exists).toHaveBeenCalledWith(
      `music:discography:${mb.id}`,
      `music:discography:${spotify.id}`,
    );
    expect(prisma.locks).toHaveLength(0);
    expect(everything()).toBe(before);
  });

  describe('atomicity', () => {
    const seedEverything = () => {
      metallica();
      const sm = album(spotify.id, {
        source: 'SPOTIFY',
        libraryFolder: 'Music/Metallica/S&M',
      });
      track(sm.id, 1, { status: 'COMPLETED', filePath: 'Music/x/01.flac' });
      owner(sm.id, 'u1', 1);
      album(mb.id);
      prisma.seed('userMusicArtist', { userId: 'u2', artistId: spotify.id });
      const device = prisma.seed('musicDevice', { userId: 'u1' });
      prisma.seed('musicDeviceRule', {
        deviceId: device.id,
        kind: 'ARTIST',
        artistId: spotify.id,
      });
    };

    it('rolls everything back when a step after the album move fails', async () => {
      seedEverything();
      const before = everything();
      jest
        .spyOn(prisma.musicDeviceRule, 'updateMany')
        .mockRejectedValue(new Error('injected'));

      await expect(service.merge(mb.id, spotify.id, 'test')).rejects.toThrow(
        'injected',
      );

      expect(everything()).toBe(before);
      expect(
        prisma.rows('musicAlbum').every((row) => row.retagOwedAt === null),
      ).toBe(true);
    });

    it('leaves no retag mark when the final delete fails', async () => {
      seedEverything();
      const before = everything();
      jest
        .spyOn(prisma.musicArtist, 'delete')
        .mockRejectedValue(new Error('injected'));

      await expect(service.merge(mb.id, spotify.id, 'test')).rejects.toThrow(
        'injected',
      );

      expect(everything()).toBe(before);
    });
  });

  describe('owed retag', () => {
    it('marks an album with a filed track in the earliest owner name, and one without none', async () => {
      metallica();
      const filedAlbum = album(spotify.id, { source: 'SPOTIFY' });
      track(filedAlbum.id, 1, {
        filePath: 'Music/a/01.flac',
        status: 'COMPLETED',
      });
      owner(filedAlbum.id, 'late', 9);
      owner(filedAlbum.id, 'early', 2);
      const bare = album(spotify.id, { source: 'SPOTIFY' });
      track(bare.id, 1);
      owner(bare.id, 'early', 2);

      await service.merge(mb.id, spotify.id, 'test');

      const marked = prisma.rows('musicAlbum', { id: filedAlbum.id })[0];
      expect(marked.retagOwedAt).toBeInstanceOf(Date);
      expect(marked.retagOwedById).toBe('early');
      expect(prisma.rows('musicAlbum', { id: bare.id })[0].retagOwedAt).toBe(
        null,
      );
    });

    it('keeps a mark that was already owed', async () => {
      metallica();
      const filedAlbum = album(spotify.id, { source: 'SPOTIFY' });
      track(filedAlbum.id, 1, {
        filePath: 'Music/a/01.flac',
        status: 'COMPLETED',
      });
      owner(filedAlbum.id, 'early', 2);
      const earlier = new Date('2026-02-02');
      Object.assign(filedAlbum, {
        retagOwedAt: earlier,
        retagOwedById: 'someone',
      });

      await service.merge(mb.id, spotify.id, 'test');

      const row = prisma.rows('musicAlbum', { id: filedAlbum.id })[0];
      expect(row.retagOwedAt).toBe(earlier);
      expect(row.retagOwedById).toBe('someone');
    });
  });

  it('moves compilation track-artist links to the survivor', async () => {
    metallica();
    const compilation = album(spotify.id, { source: 'SPOTIFY' });
    const song = track(compilation.id, 1);
    const credit = prisma.seed('musicTrackArtist', {
      trackId: song.id,
      position: 0,
      name: 'Metallica',
      artistId: spotify.id,
    });

    await service.merge(mb.id, spotify.id, 'test');

    expect(prisma.rows('musicTrackArtist', { id: credit.id })[0].artistId).toBe(
      mb.id,
    );
  });

  // Spec 173, REQ-8
  it('rewrites hand track-artist entries naming the merged row to the survivor', async () => {
    metallica();
    const other = artist({ name: 'Other' });
    const song = track(album(spotify.id).id, 1);
    const kept = prisma.seed('musicTrackArtistOverride', {
      trackId: song.id,
      position: 0,
      artistId: other.id,
      name: null,
    });
    const moving = prisma.seed('musicTrackArtistOverride', {
      trackId: song.id,
      position: 1,
      artistId: spotify.id,
      name: null,
    });

    await service.merge(mb.id, spotify.id, 'test');

    expect(
      prisma.rows('musicTrackArtistOverride', { id: kept.id })[0],
    ).toMatchObject({ artistId: other.id, position: 0 });
    expect(
      prisma.rows('musicTrackArtistOverride', { id: moving.id })[0],
    ).toMatchObject({ artistId: mb.id, position: 1 });
  });

  // Spec 173, REQ-8
  it('keeps an entry the merge repeats once and renumbers the positions', async () => {
    metallica();
    const other = artist({ name: 'Other' });
    const song = track(album(spotify.id).id, 1);
    const at = (position: number, artistId: number) =>
      prisma.seed('musicTrackArtistOverride', {
        trackId: song.id,
        position,
        artistId,
        name: null,
      });
    at(0, mb.id);
    at(1, other.id);
    at(2, spotify.id);

    await service.merge(mb.id, spotify.id, 'test');

    const rows = rowsOf('musicTrackArtistOverride').sort(
      (a: Row, b: Row) => a.position - b.position,
    );
    expect(rows.map((r: Row) => [r.position, r.artistId])).toEqual([
      [0, mb.id],
      [1, other.id],
    ]);
  });

  it('fills empty descriptive fields of the survivor and never overwrites its own', async () => {
    metallica();
    Object.assign(mb, { country: 'US', logoUrl: null });
    Object.assign(spotify, {
      country: 'XX',
      logoUrl: 'https://logo',
      thumbUrl: 'https://thumb',
    });

    await service.merge(mb.id, spotify.id, 'test');

    expect(prisma.rows('musicArtist', { id: mb.id })[0]).toMatchObject({
      country: 'US',
      logoUrl: 'https://logo',
      thumbUrl: 'https://thumb',
    });
  });

  // Spec 169, REQ-8
  it('carries a hand name to the survivor only when it has none', async () => {
    metallica();
    Object.assign(mb, { nameOverride: null });
    Object.assign(spotify, { nameOverride: 'Hand Name' });

    await service.merge(mb.id, spotify.id, 'test');

    expect(prisma.rows('musicArtist', { id: mb.id })[0].nameOverride).toBe(
      'Hand Name',
    );
  });

  // Spec 169, REQ-8
  it('keeps the survivor hand name over the merged row one', async () => {
    metallica();
    Object.assign(mb, { nameOverride: 'Mine' });
    Object.assign(spotify, { nameOverride: 'Other' });

    await service.merge(mb.id, spotify.id, 'test');

    expect(prisma.rows('musicArtist', { id: mb.id })[0].nameOverride).toBe(
      'Mine',
    );
  });

  it('merges two Various Artists rows by name alone', async () => {
    const first = artist({ name: 'Various Artists' });
    const second = artist({ name: 'Various Artists', source: 'SPOTIFY' });
    const compilation = album(second.id, {
      source: 'SPOTIFY',
      compilation: true,
      libraryFolder: 'Music/Recopilaciones/X',
    });

    const result = await service.merge(first.id, second.id, 'various');

    expect(result).toEqual({ merged: true, survivorId: first.id });
    const kept = prisma.rows('musicAlbum', { id: compilation.id })[0];
    expect(kept.artistId).toBe(first.id);
    expect(kept.compilation).toBe(true);
    expect(kept.libraryFolder).toBe('Music/Recopilaciones/X');
  });

  describe('device rules', () => {
    it('moves a rule with its generated target key and drops one the device already has', async () => {
      metallica();
      const phone = prisma.seed('musicDevice', { userId: 'u1' });
      const tablet = prisma.seed('musicDevice', { userId: 'u1' });
      const moving = prisma.seed('musicDeviceRule', {
        deviceId: phone.id,
        kind: 'ARTIST',
        artistId: spotify.id,
      });
      prisma.seed('musicDeviceRule', {
        deviceId: tablet.id,
        kind: 'ARTIST',
        artistId: mb.id,
      });
      prisma.seed('musicDeviceRule', {
        deviceId: tablet.id,
        kind: 'ARTIST',
        artistId: spotify.id,
      });

      await service.merge(mb.id, spotify.id, 'test');

      const rules = prisma.rows('musicDeviceRule');
      expect(rules).toHaveLength(2);
      expect(rules.every((rule) => rule.artistId === mb.id)).toBe(true);
      expect(rules.every((rule) => rule.targetKey === mb.id)).toBe(true);
      expect(rules.map((rule) => rule.deviceId).sort()).toEqual(
        [phone.id, tablet.id].sort(),
      );
      expect(prisma.rows('musicDeviceRule', { id: moving.id })).toHaveLength(1);
      for (const device of [phone, tablet]) {
        expect(
          prisma.rows('musicDevice', { id: device.id })[0].rebuildOwedAt,
        ).toBeInstanceOf(Date);
      }
    });
  });

  describe('same album under both rows', () => {
    const sameAlbum = (artistId: number, source: string, sourceId: string) => {
      const row = album(artistId, {
        source,
        sourceId,
        title: 'Garage Inc.',
        firstReleaseDate: '1998',
      });
      track(row.id, 1, { title: 'Free Speech for the Dumb' });
      track(row.id, 2, { title: "It's Electric" });
      return row;
    };

    it('folds the pair into the surviving album and records the alias and owners', async () => {
      metallica();
      const kept = sameAlbum(mb.id, 'MUSICBRAINZ', 'mb-album');
      const folded = sameAlbum(spotify.id, 'SPOTIFY', 'sp-album');
      owner(folded.id, 'u1', 1);

      await service.merge(mb.id, spotify.id, 'test');

      expect(prisma.rows('musicAlbum').map((row) => row.id)).toEqual([kept.id]);
      expect(prisma.rows('musicAlbumAlias')).toEqual([
        expect.objectContaining({
          source: 'SPOTIFY',
          sourceId: 'sp-album',
          albumId: kept.id,
        }),
      ]);
      expect(
        prisma.rows('userMusicAlbum').map((row) => [row.userId, row.albumId]),
      ).toEqual([['u1', kept.id]]);
    });

    // Spec 174, REQ-9
    it('moves the folded album upload to the survivor, which keeps its own when it has one', async () => {
      metallica();
      const kept = sameAlbum(mb.id, 'MUSICBRAINZ', 'mb-album');
      const folded = sameAlbum(spotify.id, 'SPOTIFY', 'sp-album');
      prisma.seed('musicAlbumCoverUpload', {
        albumId: folded.id,
        uploadedAt: new Date('2026-02-01'),
      });

      await service.merge(mb.id, spotify.id, 'test');

      expect(
        prisma.rows('musicAlbumCoverUpload').map((row) => row.albumId),
      ).toEqual([kept.id]);
    });

    it('keeps the survivor own upload and drops the folded one', async () => {
      metallica();
      const kept = sameAlbum(mb.id, 'MUSICBRAINZ', 'mb-album');
      const folded = sameAlbum(spotify.id, 'SPOTIFY', 'sp-album');
      prisma.seed('musicAlbumCoverUpload', { albumId: kept.id, tag: 'own' });
      prisma.seed('musicAlbumCoverUpload', { albumId: folded.id, tag: 'gone' });

      await service.merge(mb.id, spotify.id, 'test');

      expect(
        prisma
          .rows('musicAlbumCoverUpload')
          .map((row) => [row.albumId, row.tag]),
      ).toEqual([[kept.id, 'own']]);
    });

    it('leaves a pair that already shared the surviving artist for the album fold of 150', async () => {
      metallica();
      const first = sameAlbum(mb.id, 'MUSICBRAINZ', 'mb-album');
      const second = sameAlbum(mb.id, 'SPOTIFY', 'sp-album');
      album(spotify.id, { source: 'SPOTIFY', title: 'S&M' });

      await service.merge(mb.id, spotify.id, 'test');

      expect(prisma.rows('musicAlbum').map((row) => row.id)).toEqual(
        expect.arrayContaining([first.id, second.id]),
      );
      expect(prisma.rows('musicAlbumAlias')).toHaveLength(0);
    });

    it('still merges the artists when the fold is refused, leaving both albums', async () => {
      metallica();
      const kept = sameAlbum(mb.id, 'MUSICBRAINZ', 'mb-album');
      const other = sameAlbum(spotify.id, 'SPOTIFY', 'sp-album');
      for (const row of [kept, other]) {
        track(row.id, 3, {
          status: 'COMPLETED',
          filePath: `Music/${row.id}.flac`,
        });
      }

      const result = await service.merge(mb.id, spotify.id, 'test');

      expect(result).toEqual({ merged: true, survivorId: mb.id });
      expect(
        prisma.rows('musicAlbum').map((row) => [row.id, row.artistId]),
      ).toEqual([
        [kept.id, mb.id],
        [other.id, mb.id],
      ]);
      expect(prisma.rows('musicAlbumAlias')).toHaveLength(0);
    });
  });

  describe('boot repair', () => {
    const sameName = (id: number) => {
      const name = prisma.rows('musicArtist', { id })[0].name;
      return prisma
        .rows('musicArtist')
        .find((row) => row.name === name && row.id !== id);
    };
    const linker = (failing: string[] = []) => ({
      link: jest.fn(async (id: number) => {
        const row = prisma.rows('musicArtist', { id })[0];
        if (failing.includes(row.name)) throw new Error('catalog unreachable');
        await service.merge(id, sameName(id)!.id, 'test link');
        return true;
      }),
    });

    it('reduces a group of three same-name rows to one', async () => {
      const first = artist({ mbid: 'mb-1' });
      artist({ source: 'SPOTIFY' });
      artist({ source: 'ITUNES' });
      service.useLinker(linker());

      await service.repair();

      expect(prisma.rows('musicArtist').map((row) => row.id)).toEqual([
        first.id,
      ]);
    });

    it('leaves a group whose link throws untouched and still repairs the others', async () => {
      artist({ name: 'Slayer', mbid: 'mb-s' });
      artist({ name: 'Slayer', source: 'SPOTIFY' });
      artist({ mbid: 'mb-m' });
      artist({ source: 'SPOTIFY' });
      service.useLinker(linker(['Slayer']));

      await service.repair();

      expect(prisma.rows('musicArtist', { name: 'Slayer' })).toHaveLength(2);
      expect(prisma.rows('musicArtist', { name: 'Metallica' })).toHaveLength(1);
    });

    it('merges two Various Artists rows without asking the linker', async () => {
      const first = artist({ name: 'Various Artists', mbid: 'mb-va' });
      artist({ name: 'Various Artists', source: 'SPOTIFY' });
      const fake = linker();
      service.useLinker(fake);

      await service.repair();

      expect(fake.link).not.toHaveBeenCalled();
      expect(prisma.rows('musicArtist').map((row) => row.id)).toEqual([
        first.id,
      ]);
    });

    it('never merges on name alone when no linker is available', async () => {
      artist({ mbid: 'mb-1' });
      artist({ source: 'SPOTIFY' });

      await service.repair();

      expect(prisma.rows('musicArtist')).toHaveLength(2);
    });
  });
});
