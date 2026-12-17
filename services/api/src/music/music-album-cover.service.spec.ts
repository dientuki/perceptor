import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicCoverService } from '@/music-acquisition/music-cover.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { rejectionKey } from '@/music-acquisition/testing/music-harness';
import sharp from 'sharp';
import { MusicAlbumCoverService } from './music-album-cover.service';

const OWNER = 'owner';

async function picture(width: number, height: number): Promise<string> {
  const buffer = await sharp({
    create: { width, height, channels: 3, background: '#336699' },
  })
    .png()
    .toBuffer();
  return buffer.toString('base64');
}

// This suite exists because an uploaded cover is shared by every owner and is written into every
// filed track (Spec 174, REQ-8 REQ-9 REQ-11 AC-8 AC-9): a missing ownership clause lets anyone
// replace another user's cover, a refused picture that still reaches the row stretches every file,
// and a missing owed-retag mark leaves the library on the old picture, all with no error anywhere.
describe('MusicAlbumCoverService', () => {
  let uploads: unknown[];
  let owed: unknown[];
  let drop: jest.Mock;
  let service: MusicAlbumCoverService;

  beforeEach(() => {
    uploads = [];
    owed = [];
    drop = jest.fn();
    const prisma: Record<string, unknown> = {
      musicAlbum: {
        findFirst: jest.fn(
          ({ where }: { where: { users: { some: { userId: string } } } }) =>
            Promise.resolve(
              where.users.some.userId === OWNER ? { id: 10 } : null,
            ),
        ),
        findUniqueOrThrow: jest.fn(() =>
          Promise.resolve({
            id: 10,
            secondaryTypes: [],
            enrichedFrom: [],
            firstReleaseDate: null,
            genres: [],
            genreOverrides: [],
            coverUpload: uploads.length ? { uploadedAt: new Date(5000) } : null,
          }),
        ),
        updateMany: jest.fn(({ data }: { data: unknown }) => {
          owed.push(data);
          return Promise.resolve({ count: 1 });
        }),
      },
      musicTrack: {
        findMany: jest.fn(() => Promise.resolve([{ albumId: 10 }])),
      },
      musicAlbumCoverUpload: {
        upsert: jest.fn(({ create }: { create: { bytes: Buffer } }) => {
          uploads = [create];
          return Promise.resolve();
        }),
        deleteMany: jest.fn(() => {
          uploads = [];
          return Promise.resolve();
        }),
        findUnique: jest.fn(() =>
          Promise.resolve(
            uploads.length
              ? { bytes: (uploads[0] as { bytes: Buffer }).bytes }
              : null,
          ),
        ),
      },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) =>
        Promise.resolve(fn(prisma)),
      ),
    };
    service = new MusicAlbumCoverService(
      prisma as unknown as PrismaService,
      { assertMusicEnabled: jest.fn() } as unknown as MediaCapabilitiesService,
      { drop } as unknown as MusicCoverService,
    );
  });

  it('answers not_available to a non-owner and changes nothing', async () => {
    const png = await picture(300, 300);
    expect(
      await rejectionKey(service.set(10, { contentBase64: png }, 'stranger')),
    ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    expect(await rejectionKey(service.uploaded(10, 500, 'stranger'))).toBe(
      ERROR_KEYS.MUSIC_NOT_AVAILABLE,
    );
    expect(uploads).toHaveLength(0);
    expect(owed).toHaveLength(0);
    expect(drop).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a 600 x 400 picture',
      () => picture(600, 400),
      ERROR_KEYS.MUSIC_COVER_NOT_SQUARE,
    ],
    [
      'a 120 x 120 picture',
      () => picture(120, 120),
      ERROR_KEYS.MUSIC_COVER_TOO_SMALL,
    ],
    [
      'plain text',
      () =>
        Promise.resolve(
          Buffer.from('hello world, not an image').toString('base64'),
        ),
      ERROR_KEYS.MUSIC_COVER_NOT_IMAGE,
    ],
    [
      'invalid base64',
      () => Promise.resolve('%%%not-base64%%%'),
      ERROR_KEYS.MUSIC_COVER_NOT_IMAGE,
    ],
  ])('refuses %s with its key and marks nothing', async (_l, make, key) => {
    expect(
      await rejectionKey(
        service.set(10, { contentBase64: await make() }, OWNER),
      ),
    ).toBe(key);
    expect(uploads).toHaveLength(0);
    expect(owed).toHaveLength(0);
  });

  it("stores a valid picture, owes the retag in the uploader's name and drops staged covers", async () => {
    const album = await service.set(
      10,
      { contentBase64: await picture(300, 300) },
      OWNER,
    );
    expect(uploads).toHaveLength(1);
    expect(owed).toEqual([expect.objectContaining({ retagOwedById: OWNER })]);
    expect(drop).toHaveBeenCalledWith(10);
    expect(album.coverUploaded).toBe(true);
    expect(album.coverUrl).toBe('/music/albums/10/cover?v=5000');
  });

  it('reset deletes the upload and owes the retag', async () => {
    await service.set(10, { contentBase64: await picture(300, 300) }, OWNER);
    owed = [];
    const album = await service.set(10, null, OWNER);
    expect(uploads).toHaveLength(0);
    expect(owed).toHaveLength(1);
    expect(album.coverUploaded).toBe(false);
  });
});
