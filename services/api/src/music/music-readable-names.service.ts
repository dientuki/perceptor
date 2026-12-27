import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicRetagService } from '@/music-acquisition/music-retag.service';
import { oweRetag } from '@/music-acquisition/owed-retag';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ownedAlbumWhere } from './ownership';
import {
  CreditDirectory,
  creditDirectory,
  creditName,
  loadCreditDirectory,
} from './credit-names';
import { parseCreditedArtists } from './track-artists';
import { findTrackArtistLink } from './track-credits';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from './rows';
import {
  effectiveArtistName,
  effectiveTrackTitle,
  isJapanese,
  MAX_TITLE,
  normalized,
} from './readable-names';
import { toRomaji } from './romaji';
import { buildTokenizer } from './japanese-tokenizer';
import { MusicAlbum } from './entities/music-album.entity';
import { MusicReadableNames } from './entities/music-readable-names.entity';
import {
  MusicReadableArtistInput,
  MusicReadableTrackInput,
} from './dto/music-readable-names.input';

const MAX_NAME = 512;

// Spec 169, REQ-3 REQ-4 REQ-5 REQ-9 REQ-10
@Injectable()
export class MusicReadableNamesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly retags: MusicRetagService,
  ) {}

  async propose(albumId: number, userId: string): Promise<MusicReadableNames> {
    await this.capabilities.assertMusicEnabled();
    const album = await this.owned(albumId, userId);
    const { tracks, artists } = await this.loadAlbum(album);

    const japaneseTracks = tracks.filter((track) =>
      isJapanese(effectiveTrackTitle(track)),
    );
    const japaneseArtists = artists.filter((artist) =>
      isJapanese(effectiveArtistName(artist)),
    );
    if (japaneseTracks.length === 0 && japaneseArtists.length === 0) {
      return { tracks: [], artists: [] };
    }

    const tokenize = await buildTokenizer();
    return {
      tracks: japaneseTracks.map((track) => ({
        trackId: track.id,
        discNumber: track.discNumber,
        position: track.position,
        catalogTitle: track.title,
        proposedTitle: toRomaji(effectiveTrackTitle(track), 'title', tokenize),
      })),
      artists: japaneseArtists.map((artist) => ({
        artistId: artist.id,
        catalogName: artist.name,
        proposedName: toRomaji(effectiveArtistName(artist), 'artist', tokenize),
      })),
    };
  }

  async save(
    albumId: number,
    trackInputs: MusicReadableTrackInput[],
    artistInputs: MusicReadableArtistInput[],
    userId: string,
  ): Promise<MusicAlbum> {
    await this.capabilities.assertMusicEnabled();
    const album = await this.owned(albumId, userId);
    const { tracks, artists } = await this.loadAlbum(album);
    const trackById = new Map(tracks.map((track) => [track.id, track]));
    const artistById = new Map(artists.map((artist) => [artist.id, artist]));

    for (const input of trackInputs) {
      if (!trackById.has(input.trackId)) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_TRACK_NOT_IN_ALBUM, {
          trackId: input.trackId,
        });
      }
    }
    for (const input of artistInputs) {
      if (!artistById.has(input.artistId)) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_ARTIST_NOT_IN_ALBUM, {
          artistId: input.artistId,
        });
      }
    }

    const trackWrites = new Map<number, string | null>();
    for (const input of trackInputs) {
      const track = trackById.get(input.trackId)!;
      trackWrites.set(
        track.id,
        normalized(input.title, track.title, MAX_TITLE),
      );
    }
    const artistWrites = new Map<number, string | null>();
    for (const input of artistInputs) {
      const artist = artistById.get(input.artistId)!;
      artistWrites.set(
        artist.id,
        normalized(input.name, artist.name, MAX_NAME),
      );
    }

    const changedTracks = [...trackWrites].filter(
      ([id, value]) => trackById.get(id)!.titleOverride !== value,
    );
    const renamedArtists = [...artistWrites].filter(
      ([id, value]) => artistById.get(id)!.nameOverride !== value,
    );

    // Spec 180, REQ-8
    const recredited = await this.albumsWithChangedCredits(renamedArtists);

    await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      const busy = await this.retags.busyReason(tx, albumId);
      if (busy !== null) throw i18nError.conflict(busy);

      for (const [id, titleOverride] of changedTracks) {
        await tx.musicTrack.update({ where: { id }, data: { titleOverride } });
      }
      for (const [id, nameOverride] of renamedArtists) {
        await tx.musicArtist.update({ where: { id }, data: { nameOverride } });
      }

      const owed = new Set<number>(recredited);
      const changedIds = changedTracks.map(([id]) => id);
      if (changedIds.length > 0) {
        const filed = await tx.musicTrack.count({
          where: {
            albumId,
            id: { in: changedIds },
            filePath: { not: null },
            fileAdopted: false,
          },
        });
        if (filed > 0) owed.add(albumId);
      }
      const renamedIds = renamedArtists.map(([id]) => id);
      if (renamedIds.length > 0) {
        for (const id of await this.albumsHoldingFiledWork(tx, renamedIds)) {
          owed.add(id);
        }
      }
      await oweRetag(tx, [...owed]);
    });

    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }

  // Spec 180, REQ-8
  private async albumsWithChangedCredits(
    renames: [number, string | null][],
  ): Promise<number[]> {
    if (renames.length === 0) return [];
    const before = await loadCreditDirectory(this.prisma);
    const names = new Map(renames);
    const after: CreditDirectory = creditDirectory(
      [...before.byId.values()].map((artist) =>
        names.has(artist.id)
          ? { ...artist, nameOverride: names.get(artist.id) }
          : artist,
      ),
    );

    const tracks = await this.prisma.musicTrack.findMany({
      where: { filePath: { not: null }, fileAdopted: false },
      select: { id: true, albumId: true, creditedArtists: true },
    });
    if (tracks.length === 0) return [];
    const trackIds = tracks.map((track) => track.id);
    const links = await this.prisma.musicTrackArtist.findMany({
      where: { trackId: { in: trackIds } },
      select: { trackId: true, position: true, name: true, artistId: true },
    });
    const linksByTrack = new Map<number, typeof links>();
    for (const link of links) {
      const held = linksByTrack.get(link.trackId);
      if (held) held.push(link);
      else linksByTrack.set(link.trackId, [link]);
    }
    // Spec 180, REQ-6
    const hand = new Set(
      (
        await this.prisma.musicTrackArtistOverride.findMany({
          where: { trackId: { in: trackIds } },
          select: { trackId: true },
        })
      ).map((row) => row.trackId),
    );

    const albumIds = new Set<number>();
    for (const track of tracks) {
      if (albumIds.has(track.albumId) || hand.has(track.id)) continue;
      const changed = parseCreditedArtists(track.creditedArtists).some(
        (entry, position) => {
          const artistId = findTrackArtistLink(
            linksByTrack.get(track.id) ?? [],
            position,
            entry.name,
          )?.artistId;
          const link = artistId == null ? null : { id: artistId };
          return (
            creditName(entry, link, before) !== creditName(entry, link, after)
          );
        },
      );
      if (changed) albumIds.add(track.albumId);
    }
    return [...albumIds];
  }

  // Spec 169, REQ-9
  private async albumsHoldingFiledWork(
    tx: Pick<PrismaService, 'musicAlbum' | 'musicTrack' | 'musicTrackArtist'>,
    artistIds: number[],
  ): Promise<number[]> {
    const albumIds = new Set(
      (
        await tx.musicAlbum.findMany({
          where: { artistId: { in: artistIds } },
          select: { id: true },
        })
      ).map((album) => album.id),
    );
    const credited = await tx.musicTrackArtist.findMany({
      where: { artistId: { in: artistIds } },
      select: { trackId: true },
    });
    if (credited.length > 0) {
      const creditedTracks = await tx.musicTrack.findMany({
        where: { id: { in: credited.map((row) => row.trackId) } },
        select: { albumId: true },
      });
      for (const track of creditedTracks) albumIds.add(track.albumId);
    }
    if (albumIds.size === 0) return [];
    const filed = await tx.musicTrack.findMany({
      where: {
        albumId: { in: [...albumIds] },
        filePath: { not: null },
        fileAdopted: false,
      },
      select: { albumId: true },
    });
    return [...new Set(filed.map((track) => track.albumId))];
  }

  private async owned(albumId: number, userId: string) {
    const album = Number.isInteger(albumId)
      ? await this.prisma.musicAlbum.findFirst({
          where: { id: albumId, ...ownedAlbumWhere(userId) },
          select: { id: true, artistId: true },
        })
      : null;
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    return album;
  }

  // Spec 169, REQ-2 REQ-3
  private async loadAlbum(album: { id: number; artistId: number }) {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId: album.id },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
      select: {
        id: true,
        discNumber: true,
        position: true,
        title: true,
        titleOverride: true,
      },
    });
    const credits =
      tracks.length === 0
        ? []
        : await this.prisma.musicTrackArtist.findMany({
            where: { trackId: { in: tracks.map((track) => track.id) } },
            select: { artistId: true },
          });
    // Spec 173, REQ-10
    const hand =
      tracks.length === 0
        ? []
        : await this.prisma.musicTrackArtistOverride.findMany({
            where: { trackId: { in: tracks.map((track) => track.id) } },
            select: { artistId: true },
          });
    const artistIds = new Set<number>([album.artistId]);
    for (const row of hand) {
      if (row.artistId !== null) artistIds.add(row.artistId);
    }
    for (const credit of credits) {
      if (credit.artistId !== null) artistIds.add(credit.artistId);
    }
    const artists = await this.prisma.musicArtist.findMany({
      where: { id: { in: [...artistIds] } },
      orderBy: { id: 'asc' },
      select: { id: true, name: true, nameOverride: true },
    });
    return { tracks, artists };
  }
}
