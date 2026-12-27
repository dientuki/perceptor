import { MusicPrismaFake } from './testing/music-prisma.fake';
import { oweAlbumGain } from './owed-gain';

// This suite exists because the eligibility rule fails with no error anywhere (Spec 178, REQ-6
// REQ-7 REQ-8 REQ-12): too strict and an album never gets its gain while every track reads
// COMPLETED; too loose and a gain is measured over part of an album, or written into a file the
// user brought, and every player turns those songs up or down by the wrong amount.
describe('oweAlbumGain', () => {
  let prisma: MusicPrismaFake;

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    prisma.seed('musicAlbum', { id: 1 });
  });

  const track = (data: Record<string, unknown> = {}, discNumber = 1) =>
    prisma.seed('musicTrack', {
      albumId: 1,
      discNumber,
      filePath: 'Music/A/01.opus',
      loudness: 'WRITTEN',
      ...data,
    });
  const marked = async () => {
    await oweAlbumGain(prisma as never, 1);
    return prisma.rows('musicAlbum', { id: 1 })[0].gainOwedAt !== null;
  };

  it.each([
    ['a missing track', { filePath: null }],
    ['an adopted track', { fileAdopted: true }],
    ['an unmeasured track', { loudness: null }],
    ['a failed measurement', { loudness: 'FAILED' }],
  ])('leaves an album with %s unmarked', async (_label, data) => {
    track();
    track(data);

    expect(await marked()).toBe(false);
  });

  it('leaves an album of only silent tracks unmarked', async () => {
    track({ loudness: 'SILENT' });
    track({ loudness: 'SILENT' });

    expect(await marked()).toBe(false);
  });

  it('leaves an album with no track unmarked', async () => {
    expect(await marked()).toBe(false);
  });

  it('marks a complete album of two discs with a silent track', async () => {
    track();
    track({ loudness: 'SILENT' });
    track({}, 2);

    expect(await marked()).toBe(true);
  });

  it('counts both discs as one album', async () => {
    track();
    track({ filePath: null, loudness: null }, 2);

    expect(await marked()).toBe(false);
  });
});
