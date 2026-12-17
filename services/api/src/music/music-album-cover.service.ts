import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicCoverService } from '@/music-acquisition/music-cover.service';
import { oweRetag } from '@/music-acquisition/owed-retag';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ownedAlbumWhere } from './ownership';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from './rows';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicAlbumCoverInput } from './dto/music-album-cover.input';
import { COVER_MAX_BYTES, thumbnail, validateUpload } from './cover-image';

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// Spec 174, REQ-8
function decode(contentBase64: string): Buffer {
  const text = contentBase64.replace(/\s+/g, '');
  // A base64 string decoding past the cap is refused before it is decoded.
  if (Math.floor((text.length * 3) / 4) > COVER_MAX_BYTES + 3) {
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_COVER_TOO_LARGE);
  }
  if (text.length === 0 || text.length % 4 !== 0 || !BASE64.test(text)) {
    throw i18nError.badRequest(ERROR_KEYS.MUSIC_COVER_NOT_IMAGE);
  }
  return Buffer.from(text, 'base64');
}

// Spec 174, REQ-8 REQ-9 REQ-10 REQ-11 REQ-12
@Injectable()
export class MusicAlbumCoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly covers: MusicCoverService,
  ) {}

  private async assertOwned(albumId: number, userId: string): Promise<void> {
    await this.capabilities.assertMusicEnabled();
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
  }

  async set(
    albumId: number,
    cover: MusicAlbumCoverInput | null,
    userId: string,
  ): Promise<MusicAlbum> {
    await this.assertOwned(albumId, userId);

    let stored: { bytes: Buffer; side: number } | null = null;
    if (cover) {
      const result = await validateUpload(decode(cover.contentBase64));
      if (!result.ok) {
        switch (result.reason) {
          case 'too_large':
            throw i18nError.badRequest(ERROR_KEYS.MUSIC_COVER_TOO_LARGE);
          case 'not_square':
            throw i18nError.badRequest(ERROR_KEYS.MUSIC_COVER_NOT_SQUARE, {
              width: result.width,
              height: result.height,
            });
          case 'too_small':
            throw i18nError.badRequest(ERROR_KEYS.MUSIC_COVER_TOO_SMALL, {
              side: result.side,
            });
          default:
            throw i18nError.badRequest(ERROR_KEYS.MUSIC_COVER_NOT_IMAGE);
        }
      }
      stored = { bytes: result.bytes, side: result.side };
    }

    await this.prisma.$transaction(async (tx) => {
      if (stored) {
        const data = {
          bytes: new Uint8Array(stored.bytes),
          width: stored.side,
          height: stored.side,
          uploadedById: userId,
          uploadedAt: new Date(),
        };
        await tx.musicAlbumCoverUpload.upsert({
          where: { albumId },
          create: { albumId, ...data },
          update: data,
        });
      } else {
        await tx.musicAlbumCoverUpload.deleteMany({ where: { albumId } });
      }
      await oweRetag(tx, [albumId], userId);
    });
    await this.covers.drop(albumId);

    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }

  async uploaded(
    albumId: number,
    size: number,
    userId: string,
  ): Promise<string | null> {
    await this.assertOwned(albumId, userId);
    const row = await this.prisma.musicAlbumCoverUpload.findUnique({
      where: { albumId },
      select: { bytes: true },
    });
    if (!row) return null;
    const side = Math.min(3000, Math.max(100, Math.trunc(size) || 100));
    return (await thumbnail(Buffer.from(row.bytes), side)).toString('base64');
  }
}
