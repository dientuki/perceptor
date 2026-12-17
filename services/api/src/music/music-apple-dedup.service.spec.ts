import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { AlbumRow, MusicAlbumFoldService } from './music-album-fold.service';
import {
  APPLE_DEDUP_DONE_KEY,
  MusicAppleDedupService,
} from './music-apple-dedup.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { MusicRegistrationService } from './music-registration.service';
import { planAlbumDedup } from './album-dedup-plan';

type Row = Record<string, any>;

// This suite exists because the one-time Apple normalization fails silently
// in every way that matters: a pass that writes its done marker while an
// artist was skipped never comes back for it, a pass that folds two rows that
// both hold downloaded files loses one set of files, and a second boot that
// repeats the work rewrites editions nobody asked it to touch (Spec 150,
// REQ-17 AC-18). It runs over the in-memory Prisma fake.
describe('MusicAppleDedupService', () => {
  let prisma: MusicPrismaFake;
  let claimed: boolean;
  let adopt: jest.Mock;
  let adoptSaw: number[][];
  let service: MusicAppleDedupService;

  const album = (data: Row = {}): Row =>
    prisma.seed('musicAlbum', {
      artistId: 1,
      source: 'ITUNES',
      sourceId: String(100 + prisma.tables.musicAlbum.length),
      mbid: null,
      title: 'Tank! the! Best!',
      primaryType: 'Album',
      secondaryTypes: [],
      firstReleaseDate: '2002-03-04',
      barcode: null,
      createdAt: new Date('2026-01-01'),
      ...data,
    });
  const tracks = (albumId: number, status = 'MISSING'): void => {
    ['A', 'B'].forEach((title, index) =>
      prisma.seed('musicTrack', {
        albumId,
        discNumber: 1,
        position: index + 1,
        title,
        status,
        filePath: status === 'MISSING' ? null : `f${albumId}${index}`,
        youtubeChosenByUser: false,
        durationMs: 180_000 + index * 1000,
      }),
    );
  };
  const albumIds = () =>
    prisma
      .rows('musicAlbum')
      .map((row: Row) => row.id)
      .sort((a: number, b: number) => a - b);

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    claimed = true;
    adoptSaw = [];
    adopt = jest.fn(async () => {
      adoptSaw.push(albumIds());
      return true;
    });
    prisma.seed('musicArtist', { id: 1, name: 'Seatbelts', country: 'JP' });
    const redis = { expire: jest.fn(), del: jest.fn() };
    service = new MusicAppleDedupService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      {
        claimDiscography: async () => claimed,
      } as unknown as MusicRegistrationService,
      { adoptMusicBrainz: adopt } as unknown as MusicEnrichmentService,
      new MusicAlbumFoldService(),
    );
  });

  const marker = () => prisma.rows('setting', { key: APPLE_DEDUP_DONE_KEY });

  it('folds two collections of one record into editions of one row and keeps the folded MusicBrainz match as an alias', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2', mbid: 'mb-folded' });
    tracks(survivor.id);
    tracks(folded.id);

    await service.normalize();

    expect(albumIds()).toEqual([survivor.id]);
    expect(
      prisma
        .rows('musicAlbumEdition', { albumId: survivor.id })
        .map((row: Row) => row.sourceId),
    ).toEqual(['2']);
    expect(
      prisma.rows('musicAlbumAlias', { source: 'MUSICBRAINZ' })[0],
    ).toMatchObject({ sourceId: 'mb-folded', albumId: survivor.id });
    expect(marker()).toHaveLength(1);
  });

  it('asks for the MusicBrainz match only after the fold committed', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2', mbid: 'mb-folded' });
    tracks(survivor.id);
    tracks(folded.id);

    await service.normalize();

    expect(adopt).toHaveBeenCalledWith(survivor.id);
    expect(adoptSaw).toEqual([[survivor.id]]);
  });

  it('leaves nothing for a later discography read to create: the folded collection is held as an edition and the plan is empty', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2' });
    tracks(survivor.id);
    tracks(folded.id);

    await service.normalize();

    const held = prisma.rows('musicAlbumEdition', { sourceId: '2' });
    expect(held).toHaveLength(1);
    const rows = (await prisma.$transaction((tx: any) =>
      new MusicAlbumFoldService().loadRows(tx, 1, { busy: true }),
    )) as AlbumRow[];
    expect(
      planAlbumDedup(rows, { mode: 'apple', country: 'JP' }).folds,
    ).toEqual([]);
  });

  it('writes no marker and folds nothing while another read holds the artist claim', async () => {
    const a = album({ sourceId: '1' });
    const b = album({ sourceId: '2' });
    tracks(a.id);
    tracks(b.id);
    claimed = false;

    await service.normalize();

    expect(albumIds()).toEqual([a.id, b.id]);
    expect(marker()).toHaveLength(0);
  });

  it('does nothing on a second run once the marker exists', async () => {
    const a = album({ sourceId: '1' });
    const b = album({ sourceId: '2' });
    tracks(a.id);
    tracks(b.id);
    await service.normalize();
    const before = JSON.stringify(prisma.tables);
    const c = album({ sourceId: '3' });
    tracks(c.id);
    const withThird = JSON.stringify(prisma.tables);

    await service.normalize();

    expect(JSON.stringify(prisma.tables)).toBe(withThird);
    expect(before).not.toBe(withThird);
    expect(albumIds()).toEqual([a.id, c.id]);
  });

  it('leaves two rows that each hold a downloaded track, and still writes the marker', async () => {
    const a = album({ sourceId: '1' });
    const b = album({ sourceId: '2' });
    tracks(a.id, 'DOWNLOADED');
    tracks(b.id, 'DOWNLOADED');

    await service.normalize();

    expect(albumIds()).toEqual([a.id, b.id]);
    expect(prisma.rows('musicAlbumEdition')).toHaveLength(0);
    expect(marker()).toHaveLength(1);
  });

  it('writes no marker while a download of one of the rows is in flight', async () => {
    const a = album({ sourceId: '1' });
    const b = album({ sourceId: '2' });
    tracks(a.id);
    tracks(b.id);
    const track = prisma.rows('musicTrack', { albumId: b.id })[0];
    prisma.seed('musicTrackDownload', {
      trackId: track.id,
      mediaSourceId: 1,
      status: 'DOWNLOADING',
      discardedAt: null,
      filedAt: null,
    });

    await service.normalize();

    expect(albumIds()).toEqual([a.id, b.id]);
    expect(marker()).toHaveLength(0);
  });

  it('never groups a row of another catalog', async () => {
    const a = album({ sourceId: '1' });
    const b = album({ sourceId: 'mb', source: 'MUSICBRAINZ' });
    tracks(a.id);
    tracks(b.id);
    const other = album({ sourceId: '3', title: 'Other' });
    ['C', 'D'].forEach((title, index) =>
      prisma.seed('musicTrack', {
        albumId: other.id,
        discNumber: 1,
        position: index + 1,
        title,
        status: 'MISSING',
        filePath: null,
        youtubeChosenByUser: false,
        durationMs: 99_000 + index * 5000,
      }),
    );

    await service.normalize();

    expect(albumIds()).toEqual([a.id, b.id, other.id]);
  });
});
