import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ownedAlbumWhere } from './ownership';
import { ALBUM_GENRE_INCLUDE, ensureGenres, toMusicAlbum } from './rows';
import { MusicAlbum } from './entities/music-album.entity';

const MAX_GENRES = 10;
const MAX_NAME_LENGTH = 191;

// Spec 144, REQ-1
function handList(genres: string[]): string[] {
  const invalid = () => i18nError.badRequest(ERROR_KEYS.MUSIC_GENRES_INVALID);
  const names = new Map<string, string>();
  for (const raw of genres) {
    const name = raw.trim();
    const length = [...name].length;
    if (length === 0 || length > MAX_NAME_LENGTH) throw invalid();
    const key = name.toLowerCase();
    if (!names.has(key)) names.set(key, name);
  }
  if (names.size === 0 || names.size > MAX_GENRES) throw invalid();
  return [...names.values()];
}

// Spec 144, REQ-1 REQ-3 REQ-4
@Injectable()
export class MusicAlbumGenresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
  ) {}

  async set(
    albumId: number,
    genres: string[] | null,
    userId: string,
  ): Promise<MusicAlbum> {
    await this.capabilities.assertMusicEnabled();
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    const names = genres === null ? [] : handList(genres);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM music_albums WHERE id = ${albumId} FOR UPDATE`;
      await tx.musicAlbumGenreOverride.deleteMany({ where: { albumId } });
      if (names.length === 0) return;

      await ensureGenres(
        tx,
        names.map((name) => ({ name, votes: 0 })),
      );
      const genreIds = new Set<number>();
      for (const name of names) {
        const genre = await tx.musicGenre.findFirst({
          where: { name },
          select: { id: true },
        });
        if (genre) genreIds.add(genre.id);
      }
      await tx.musicAlbumGenreOverride.createMany({
        data: [...genreIds].map((genreId, position) => ({
          albumId,
          genreId,
          position,
        })),
      });
    });

    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }
}
