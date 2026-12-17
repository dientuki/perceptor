import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { oweRetag } from '@/music-acquisition/owed-retag';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicLibraryService } from './music-library.service';
import { ownedAlbumWhere } from './ownership';
import { GENRE_INCLUDE, toMusicArtist } from './rows';
import { MAX_TITLE, effectiveArtistName, normalized } from './readable-names';
import { MusicArtist } from './entities/music-artist.entity';
import { MusicTrack } from './entities/music-track.entity';
import { MusicTrackArtistInput } from './dto/music-track-details.input';

const MAX_ARTISTS = 10;
const MAX_ARTIST_NAME = 512;
const MIN_QUERY = 2;
const MAX_CHOICES = 20;
const CANDIDATE_POOL = 200;

interface HandEntry {
  artistId: number | null;
  name: string | null;
}

const sameEntries = (a: HandEntry[], b: HandEntry[]) =>
  a.length === b.length &&
  a.every(
    (entry, index) =>
      entry.artistId === b[index].artistId && entry.name === b[index].name,
  );

const sameIds = (a: number[], b: number[]) => {
  const left = [...new Set(a)].sort((x, y) => x - y);
  const right = [...new Set(b)].sort((x, y) => x - y);
  return left.length === right.length && left.every((id, i) => id === right[i]);
};

// Spec 173, REQ-3 REQ-4 REQ-5 REQ-6 REQ-11 REQ-12
@Injectable()
export class MusicTrackDetailsService {
  private readonly logger = new Logger(MusicTrackDetailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly retags: MusicRetagService,
    private readonly library: MusicLibraryService,
  ) {}

  // Spec 173, REQ-3 NFR-3
  async artistChoices(query: string): Promise<MusicArtist[]> {
    await this.capabilities.assertMusicEnabled();
    const text = (query ?? '').trim();
    if ([...text].length < MIN_QUERY) return [];
    const rows = await this.prisma.musicArtist.findMany({
      where: {
        OR: [
          { name: { contains: text } },
          { nameOverride: { contains: text } },
          { sortName: { contains: text } },
        ],
      },
      include: GENRE_INCLUDE,
      take: CANDIDATE_POOL,
    });
    const wanted = text.toLocaleLowerCase();
    const exact = (row: (typeof rows)[number]) =>
      row.name.toLocaleLowerCase() === wanted ||
      (row.nameOverride ?? '').toLocaleLowerCase() === wanted;
    return rows
      .sort(
        (a, b) =>
          Number(exact(b)) - Number(exact(a)) ||
          effectiveArtistName(a).localeCompare(effectiveArtistName(b)) ||
          a.id - b.id,
      )
      .slice(0, MAX_CHOICES)
      .map(toMusicArtist);
  }

  // Spec 173, REQ-4 REQ-5 REQ-6 REQ-11 REQ-12
  async save(
    trackId: number,
    title: string | null | undefined,
    artists: MusicTrackArtistInput[] | null | undefined,
    userId: string,
  ): Promise<MusicTrack> {
    await this.capabilities.assertMusicEnabled();
    const track = Number.isInteger(trackId)
      ? await this.prisma.musicTrack.findUnique({
          where: { id: trackId },
          select: { id: true, albumId: true, title: true },
        })
      : null;
    if (!track) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
    const owned = await this.prisma.musicAlbum.findFirst({
      where: { id: track.albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!owned) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);

    const titleOverride = normalized(title, track.title, MAX_TITLE);
    const entries =
      artists === null || artists === undefined
        ? null
        : await this.validated(artists);

    const artistIdsChanged = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, track.albumId);
      const busy = await this.retags.busyReason(tx, track.albumId);
      if (busy !== null) throw i18nError.conflict(busy);

      const current = await tx.musicTrack.findUniqueOrThrow({
        where: { id: track.id },
        select: {
          titleOverride: true,
          title: true,
          filePath: true,
          fileAdopted: true,
        },
      });
      const handRows = await tx.musicTrackArtistOverride.findMany({
        where: { trackId: track.id },
        orderBy: { position: 'asc' },
        select: { artistId: true, name: true },
      });
      const catalogLinks = await tx.musicTrackArtist.findMany({
        where: { trackId: track.id },
        select: { artistId: true },
      });
      const idsBefore =
        handRows.length > 0
          ? handRows.flatMap((row) =>
              row.artistId === null ? [] : [row.artistId],
            )
          : catalogLinks.flatMap((row) =>
              row.artistId === null ? [] : [row.artistId],
            );

      const titleChanged = current.titleOverride !== titleOverride;
      const artistsChanged = !sameEntries(handRows, entries ?? []);
      if (titleChanged) {
        // Spec 173, REQ-11
        const effectiveChanged =
          (current.titleOverride ?? current.title) !==
          (titleOverride ?? current.title);
        await tx.musicTrack.update({
          where: { id: track.id },
          data: {
            titleOverride,
            ...(effectiveChanged &&
            current.filePath !== null &&
            !current.fileAdopted
              ? { fileRenameOwed: true }
              : {}),
          },
        });
      }
      if (artistsChanged) {
        await tx.musicTrackArtistOverride.deleteMany({
          where: { trackId: track.id },
        });
        if (entries !== null) {
          await tx.musicTrackArtistOverride.createMany({
            data: entries.map((entry, position) => ({
              trackId: track.id,
              position,
              artistId: entry.artistId,
              name: entry.name,
            })),
          });
        }
      }
      if (
        (titleChanged || artistsChanged) &&
        current.filePath !== null &&
        !current.fileAdopted
      ) {
        await oweRetag(tx, [track.albumId]);
      }

      const idsAfter =
        entries !== null
          ? entries.flatMap((entry) =>
              entry.artistId === null ? [] : [entry.artistId],
            )
          : catalogLinks.flatMap((row) =>
              row.artistId === null ? [] : [row.artistId],
            );
      return !sameIds(idsBefore, idsAfter);
    });

    if (artistIdsChanged) {
      try {
        await oweDeviceRebuilds(this.prisma, { albumIds: [track.albumId] });
      } catch (error) {
        this.logger.warn(
          `Device rebuilds not owed after editing track ${track.id}: ${String(error)}`,
        );
      }
    }
    return this.library.listedTrack(track.id);
  }

  // Spec 173, REQ-5
  private async validated(
    artists: MusicTrackArtistInput[],
  ): Promise<HandEntry[]> {
    if (artists.length < 1 || artists.length > MAX_ARTISTS) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_TRACK_ARTISTS_COUNT);
    }
    const entries = artists.map((input): HandEntry => {
      const hasId = input.artistId !== null && input.artistId !== undefined;
      const name = input.name?.trim() ?? '';
      const hasName = input.name !== null && input.name !== undefined;
      if (
        hasId === hasName ||
        (hasId && !Number.isInteger(input.artistId)) ||
        (hasName && (name === '' || [...name].length > MAX_ARTIST_NAME))
      ) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_TRACK_ARTIST_INVALID);
      }
      return hasId
        ? { artistId: input.artistId as number, name: null }
        : { artistId: null, name };
    });
    const ids = entries.flatMap((entry) =>
      entry.artistId === null ? [] : [entry.artistId],
    );
    if (new Set(ids).size !== ids.length) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_TRACK_ARTIST_DUPLICATE);
    }
    if (ids.length > 0) {
      const found = new Set(
        (
          await this.prisma.musicArtist.findMany({
            where: { id: { in: ids } },
            select: { id: true },
          })
        ).map((row) => row.id),
      );
      const missing = ids.find((id) => !found.has(id));
      if (missing !== undefined) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_ARTIST_NOT_FOUND, {
          artistId: missing,
        });
      }
    }
    return entries;
  }
}
