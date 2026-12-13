import { Injectable, Logger } from '@nestjs/common';
import { Prisma, YoutubePlaylistRead } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { ALBUM_GENRE_INCLUDE, toMusicAlbum } from '@/music/rows';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MESSAGES_EN } from '@/i18n/messages.en';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { errorKeyOf } from './playlist-run.service';
import { MusicPlaylistsService } from './music-playlists.service';
import { requireYoutubePlaylistReference } from './youtube-playlist-reference';
import { YoutubePlaylistReadService } from './youtube-playlist-read.service';
import { YoutubeAlbumRegistrar } from './youtube-album-registrar';
import {
  YoutubeAlbumImport,
  YoutubeLinkImport,
  YoutubeLinkKind,
} from './entities/youtube-link-import.entity';
import { YoutubePlaylistReadInput } from './entities/youtube-playlist-read.entity';

const OPEN_STATES = ['READING', 'FAILED'] as const;

function youtubeUrlOf(reference: string): string {
  return reference.startsWith('MPREb_')
    ? `https://music.youtube.com/browse/${reference}`
    : `https://www.youtube.com/playlist?list=${reference}`;
}

function failureOf(row: YoutubePlaylistRead): DownloadError | null {
  if (row.state !== 'FAILED' || row.errorKey === null) return null;
  const params = (row.errorParams ?? {}) as Record<string, string>;
  const template = MESSAGES_EN[row.errorKey] ?? row.errorKey;
  return {
    stage: 'DOWNLOAD',
    key: row.errorKey,
    params: row.errorParams === null ? null : JSON.stringify(row.errorParams),
    message: template.replace(
      /\{(\w+)\}/gu,
      (whole, name: string) => params[name] ?? whole,
    ),
  };
}

// Spec 161, REQ-1 REQ-2 REQ-6 REQ-7 REQ-8
@Injectable()
export class YoutubeLinkService {
  private readonly logger = new Logger(YoutubeLinkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly playlists: MusicPlaylistsService,
    private readonly reads: YoutubePlaylistReadService,
    private readonly albums: YoutubeAlbumRegistrar,
  ) {
    this.reads.registerHandler('ALBUM', {
      apply: (read, report) => this.applyAlbum(read, report),
    });
  }

  async import(url: string, userId: string): Promise<YoutubeLinkImport> {
    await this.capabilities.assertMusicEnabled();
    const parsed = requireYoutubePlaylistReference(url);
    if (parsed.kind === 'ALBUM') {
      return {
        kind: YoutubeLinkKind.ALBUM,
        playlist: null,
        albumImport: await this.importAlbum(parsed.reference, userId),
      };
    }
    return {
      kind: YoutubeLinkKind.PLAYLIST,
      playlist: await this.playlists.importYoutube(parsed.reference, userId),
      albumImport: null,
    };
  }

  async list(userId: string): Promise<YoutubeAlbumImport[]> {
    const rows = await this.prisma.youtubePlaylistRead.findMany({
      where: { userId, kind: 'ALBUM', state: { in: [...OPEN_STATES] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return Promise.all(rows.map((row) => this.view(row)));
  }

  async get(id: number, userId: string): Promise<YoutubeAlbumImport | null> {
    const row = await this.prisma.youtubePlaylistRead.findFirst({
      where: { id, userId, kind: 'ALBUM' },
    });
    return row ? this.view(row) : null;
  }

  async dismiss(id: number, userId: string): Promise<boolean> {
    const row = await this.prisma.youtubePlaylistRead.findFirst({
      where: { id, userId, kind: 'ALBUM', state: { in: [...OPEN_STATES] } },
      select: { id: true },
    });
    if (!row) return false;
    await this.reads.cancel(id);
    return true;
  }

  // Spec 161, REQ-7
  private async importAlbum(
    reference: string,
    userId: string,
  ): Promise<YoutubeAlbumImport> {
    const reading = await this.prisma.youtubePlaylistRead.findFirst({
      where: {
        userId,
        kind: 'ALBUM',
        state: 'READING',
        youtubeReference: reference,
      },
      orderBy: { id: 'desc' },
    });
    const row =
      reading ?? (await this.reads.create(userId, reference, 'ALBUM'));
    return this.view(row);
  }

  // Spec 161, REQ-6
  private async applyAlbum(
    read: YoutubePlaylistRead,
    report: YoutubePlaylistReadInput,
  ): Promise<void> {
    const albumTitle = report.albumTitle?.trim() ?? '';
    const albumArtist = report.albumArtist?.trim() ?? '';
    try {
      const albumId = await this.albums.register(
        { albumTitle, albumArtist, entries: report.entries },
        read.userId,
      );
      if (albumId === null) {
        await this.reads.fail(
          read.id,
          ERROR_KEYS.MUSIC_YOUTUBE_ALBUM_NO_MATCH,
          {
            artist: albumArtist,
            name: albumTitle,
          } satisfies Prisma.InputJsonValue,
        );
        return;
      }
      await this.reads.complete(read.id, { albumId });
    } catch (error) {
      this.logger.warn(`album read ${read.id} failed: ${String(error)}`);
      await this.reads.fail(
        read.id,
        errorKeyOf(error) ?? ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
      );
    }
  }

  private async view(row: YoutubePlaylistRead): Promise<YoutubeAlbumImport> {
    const album =
      row.state === 'DONE' && row.albumId !== null
        ? await this.prisma.musicAlbum.findUnique({
            where: { id: row.albumId },
            include: ALBUM_GENRE_INCLUDE,
          })
        : null;
    return {
      id: row.id,
      youtubePlaylistId: row.youtubeReference,
      youtubeUrl: youtubeUrlOf(row.youtubeReference),
      state: row.state,
      album: album ? toMusicAlbum(album) : null,
      lastError: failureOf(row),
      createdAt: row.createdAt,
    };
  }
}
