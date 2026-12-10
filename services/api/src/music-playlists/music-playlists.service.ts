import { Injectable, Logger } from '@nestjs/common';
import { MusicPlaylistSyncState } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { EmbedPlaylist } from '@/clients/spotify-embed/parse';
import { requirePlaylistReference } from '@/clients/spotify-embed/playlist-reference';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { musicLastError } from '@/music-acquisition/music-download.projection';
import {
  ALBUM_GENRE_INCLUDE,
  isUniqueViolation,
  MusicAlbumRow,
  MusicTrackRow,
  toMusicAlbum,
  toMusicTrack,
} from '@/music/rows';
import { ownedAlbumWhere } from '@/music/ownership';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicTrack } from '@/music/entities/music-track.entity';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  errorKeyOf,
  PlaylistEntryRef,
  PlaylistRunService,
} from './playlist-run.service';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';

export type MusicPlaylistEntryMatch = 'PENDING' | 'MATCHED' | 'UNMATCHED';

export interface MusicPlaylistEntryView {
  position: number;
  spotifyTrackId: string;
  title: string;
  artistLine: string;
  durationMs: number | null;
  match: MusicPlaylistEntryMatch;
  track: MusicTrack | null;
  album: MusicAlbum | null;
  lastError: DownloadError | null;
  matchChosenByUser: boolean;
  removedFromLibrary: boolean;
}

export interface MusicPlaylistView {
  id: number;
  spotifyId: string;
  spotifyUrl: string;
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  syncState: MusicPlaylistSyncState;
  possiblyTruncated: boolean;
  entryCount: number;
  matchedCount: number;
  completedCount: number;
  lastSyncedAt: Date | null;
  lastError: DownloadError | null;
  entries: MusicPlaylistEntryView[];
}

type PlaylistRow = {
  id: number;
  userId: string;
  spotifyId: string;
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  syncState: MusicPlaylistSyncState;
  possiblyTruncated: boolean;
  lastSyncedAt: Date | null;
  lastErrorKey: string | null;
};

type EntryRow = PlaylistEntryRef & { errorKey: string | null };

type MatchRow = {
  spotifyTrackId: string;
  trackId: number;
  chosenByUser: boolean;
};

type EntryContext = {
  matches: Map<string, MatchRow>;
  tracks: Map<number, MusicTrackRow>;
  albums: Map<number, MusicAlbumRow>;
  ownedAlbumIds: Set<number>;
  marks: Set<string>;
};

const UNMATCHED_KEYS: string[] = [
  ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH,
  ERROR_KEYS.MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM,
];
const MATCHING_KEYS: string[] = [
  ...UNMATCHED_KEYS,
  ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE,
];

export function spotifyPlaylistUrl(spotifyId: string): string {
  return `https://open.spotify.com/playlist/${spotifyId}`;
}

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

// Spec 129, Contract Freeze
export function projectEntry(
  entry: EntryRow,
  context: EntryContext,
): MusicPlaylistEntryView {
  const match = context.matches.get(entry.spotifyTrackId) ?? null;
  const trackRow = match ? (context.tracks.get(match.trackId) ?? null) : null;
  const albumRow = trackRow
    ? (context.albums.get(trackRow.albumId) ?? null)
    : null;
  const matched = match !== null && trackRow !== null && albumRow !== null;
  const state: MusicPlaylistEntryMatch = matched
    ? 'MATCHED'
    : entry.errorKey !== null && UNMATCHED_KEYS.includes(entry.errorKey)
      ? 'UNMATCHED'
      : 'PENDING';
  const visibleKey =
    matched && entry.errorKey !== null && MATCHING_KEYS.includes(entry.errorKey)
      ? null
      : entry.errorKey;
  return {
    position: entry.position,
    spotifyTrackId: entry.spotifyTrackId,
    title: entry.title,
    artistLine: entry.artistLine,
    durationMs: entry.durationMs,
    match: state,
    track: matched ? toMusicTrack(trackRow) : null,
    album: matched ? toMusicAlbum(albumRow) : null,
    lastError: musicLastError(visibleKey),
    matchChosenByUser: match?.chosenByUser ?? false,
    // Spec 129, REQ-10b
    removedFromLibrary:
      context.marks.has(entry.spotifyTrackId) &&
      !(albumRow !== null && context.ownedAlbumIds.has(albumRow.id)),
  };
}

// Spec 129, REQ-2 REQ-3 REQ-8b REQ-9 REQ-10 REQ-10b REQ-11 REQ-12 REQ-13 NFR-1 NFR-4
@Injectable()
export class MusicPlaylistsService {
  private readonly logger = new Logger(MusicPlaylistsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly embed: SpotifyEmbedClient,
    private readonly runner: PlaylistRunService,
    private readonly acquisition: MusicAcquisitionService,
  ) {}

  // Spec 129, REQ-1 REQ-2 REQ-12 NFR-1 AC-5 AC-6 AC-7
  async import(url: string, userId: string): Promise<MusicPlaylistView> {
    await this.capabilities.assertMusicEnabled();
    const spotifyId = requirePlaylistReference(url);
    const existing = await this.findPlaylist({ userId, spotifyId });
    if (existing) return this.syncOwned(existing);

    const page = await this.embed.playlist(spotifyId);
    let created: PlaylistRow;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.userMusicPlaylist.create({
          data: {
            userId,
            spotifyId,
            ...this.headerOf(page),
            syncState: 'SYNCING',
          },
        });
        await tx.userMusicPlaylistEntry.createMany({
          data: this.entriesOf(row.id, page, new Map()),
        });
        return row;
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.findPlaylist({ userId, spotifyId });
      if (!raced) throw error;
      return this.view(raced, false);
    }
    if (await this.runner.claim(created.id)) this.detach(created.id);
    return this.view(created, false);
  }

  // Spec 129, REQ-9 NFR-4 AC-7 AC-12
  async sync(id: number, userId: string): Promise<MusicPlaylistView> {
    await this.capabilities.assertMusicEnabled();
    const playlist = await this.findPlaylist({ id, userId });
    if (!playlist) throw notAvailable();
    return this.syncOwned(playlist);
  }

  // Spec 129, REQ-10 AC-11
  async remove(id: number, userId: string): Promise<boolean> {
    await this.prisma.$transaction(async (tx) => {
      // Spec 156, REQ-9
      await oweDeviceRebuilds(tx, { playlistIds: [id] });
      const { count } = await tx.userMusicPlaylist.deleteMany({
        where: { id, userId },
      });
      if (count === 0) throw notAvailable();
    });
    return true;
  }

  // Spec 129, REQ-11 REQ-12
  async list(userId: string): Promise<MusicPlaylistView[]> {
    await this.capabilities.assertMusicEnabled();
    const playlists: PlaylistRow[] =
      await this.prisma.userMusicPlaylist.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    if (playlists.length === 0) return [];
    const entries = await this.prisma.userMusicPlaylistEntry.findMany({
      where: { playlistId: { in: playlists.map((playlist) => playlist.id) } },
    });
    const context = await this.context(userId, entries);
    return playlists.map((playlist) =>
      this.toView(
        playlist,
        entries.filter((entry) => entry.playlistId === playlist.id),
        context,
        false,
      ),
    );
  }

  // Spec 129, REQ-11 REQ-12 NFR-4 AC-13 AC-14
  async get(id: number, userId: string): Promise<MusicPlaylistView | null> {
    await this.capabilities.assertMusicEnabled();
    const playlist = await this.findPlaylist({ id, userId });
    if (!playlist) return null;
    if (
      playlist.syncState === 'SYNCING' &&
      !(await this.runner.isRunning(id))
    ) {
      void this.runner
        .run(id)
        .catch((error: unknown) =>
          this.logger.error(`Could not resume playlist ${id}`, error as Error),
        );
    }
    return this.view(playlist, true);
  }

  // Spec 129, REQ-8b AC-4b AC-4c
  async setEntryTrack(
    playlistId: number,
    position: number,
    spotifyTrackId: string,
    trackId: number,
    userId: string,
  ): Promise<MusicPlaylistEntryView> {
    await this.capabilities.assertMusicEnabled();
    const entry = await this.ownedEntry(
      playlistId,
      position,
      spotifyTrackId,
      userId,
    );
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: { albumId: true },
    });
    if (!track) throw notAvailable();
    const owned = await this.prisma.musicAlbum.findFirst({
      where: { id: track.albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!owned) throw notAvailable();

    await this.prisma.$transaction(async (tx) => {
      await tx.spotifyTrackMatch.upsert({
        where: { spotifyTrackId },
        update: { trackId, chosenByUser: true, matchedAt: new Date() },
        create: { spotifyTrackId, trackId, chosenByUser: true },
      });
      await tx.userMusicPlaylistRemoval.deleteMany({
        where: { userId, spotifyTrackId },
      });
      await tx.userMusicPlaylistEntry.updateMany({
        where: { playlistId, position, spotifyTrackId },
        data: { errorKey: null },
      });
      // Spec 156, REQ-7
      const using = await tx.userMusicPlaylistEntry.findMany({
        where: { spotifyTrackId },
        select: { playlistId: true },
      });
      await oweDeviceRebuilds(tx, {
        playlistIds: [...new Set(using.map((row) => row.playlistId))],
      });
    });

    try {
      await this.acquisition.acquireTrack(trackId, userId);
    } catch (error) {
      const key = errorKeyOf(error);
      if (key === null) throw error;
      await this.prisma.userMusicPlaylistEntry.updateMany({
        where: { playlistId, position, spotifyTrackId },
        data: { errorKey: key },
      });
    }
    return this.entryView(entry, userId);
  }

  // Spec 129, REQ-10b AC-10b
  async restoreEntry(
    playlistId: number,
    position: number,
    spotifyTrackId: string,
    userId: string,
  ): Promise<MusicPlaylistEntryView> {
    await this.capabilities.assertMusicEnabled();
    const entry = await this.ownedEntry(
      playlistId,
      position,
      spotifyTrackId,
      userId,
    );
    await this.prisma.userMusicPlaylistRemoval.deleteMany({
      where: { userId, spotifyTrackId },
    });
    await this.runner.matchEntry(userId, entry);
    return this.entryView(entry, userId);
  }

  private async syncOwned(playlist: PlaylistRow): Promise<MusicPlaylistView> {
    if (!(await this.runner.claim(playlist.id)))
      return this.view(playlist, false);

    let page: EmbedPlaylist;
    try {
      page = await this.embed.playlist(playlist.spotifyId);
    } catch (error) {
      await this.runner.release(playlist.id);
      await this.prisma.userMusicPlaylist.updateMany({
        where: { id: playlist.id },
        data: {
          syncState: 'FAILED',
          lastErrorKey:
            errorKeyOf(error) ?? ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE,
        },
      });
      throw error;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const previous = await tx.userMusicPlaylistEntry.findMany({
          where: { playlistId: playlist.id },
        });
        const carried = new Map(
          previous.map((entry) => [entry.spotifyTrackId, entry.errorKey]),
        );
        await tx.userMusicPlaylist.update({
          where: { id: playlist.id },
          data: {
            ...this.headerOf(page),
            syncState: 'SYNCING',
            lastErrorKey: null,
          },
        });
        await tx.userMusicPlaylistEntry.deleteMany({
          where: { playlistId: playlist.id },
        });
        await tx.userMusicPlaylistEntry.createMany({
          data: this.entriesOf(playlist.id, page, carried),
        });
      });
    } catch (error) {
      await this.runner.release(playlist.id);
      throw error;
    }

    this.detach(playlist.id);
    const fresh = await this.findPlaylist({ id: playlist.id });
    return this.view(fresh ?? playlist, false);
  }

  private detach(playlistId: number): void {
    void this.runner.runClaimed(playlistId);
  }

  private headerOf(page: EmbedPlaylist) {
    return {
      name: page.name,
      ownerName: page.ownerName,
      coverUrl: page.coverUrl,
      possiblyTruncated: page.possiblyTruncated,
    };
  }

  private entriesOf(
    playlistId: number,
    page: EmbedPlaylist,
    carried: Map<string, string | null>,
  ) {
    return page.entries.map((entry, index) => ({
      playlistId,
      position: index + 1,
      spotifyTrackId: entry.spotifyTrackId,
      title: entry.title,
      artistLine: entry.artistLine,
      durationMs: entry.durationMs,
      errorKey: carried.get(entry.spotifyTrackId) ?? null,
    }));
  }

  private async findPlaylist(where: {
    id?: number;
    userId?: string;
    spotifyId?: string;
  }): Promise<PlaylistRow | null> {
    return this.prisma.userMusicPlaylist.findFirst({ where });
  }

  // Spec 129, Contract Freeze
  private async ownedEntry(
    playlistId: number,
    position: number,
    spotifyTrackId: string,
    userId: string,
  ): Promise<EntryRow> {
    const playlist = await this.findPlaylist({ id: playlistId, userId });
    if (!playlist) throw notAvailable();
    const entry = await this.prisma.userMusicPlaylistEntry.findFirst({
      where: { playlistId, position },
    });
    if (!entry || entry.spotifyTrackId !== spotifyTrackId) {
      throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_ENTRY_NOT_FOUND);
    }
    return entry;
  }

  private async entryView(
    entry: EntryRow,
    userId: string,
  ): Promise<MusicPlaylistEntryView> {
    const fresh =
      (await this.prisma.userMusicPlaylistEntry.findFirst({
        where: {
          playlistId: entry.playlistId,
          position: entry.position,
          spotifyTrackId: entry.spotifyTrackId,
        },
      })) ?? entry;
    return projectEntry(fresh, await this.context(userId, [fresh]));
  }

  private async view(
    playlist: PlaylistRow,
    withEntries: boolean,
  ): Promise<MusicPlaylistView> {
    const entries = await this.prisma.userMusicPlaylistEntry.findMany({
      where: { playlistId: playlist.id },
      orderBy: { position: 'asc' },
    });
    return this.toView(
      playlist,
      entries,
      await this.context(playlist.userId, entries),
      withEntries,
    );
  }

  private toView(
    playlist: PlaylistRow,
    entries: EntryRow[],
    context: EntryContext,
    withEntries: boolean,
  ): MusicPlaylistView {
    const projected = [...entries]
      .sort((a, b) => a.position - b.position)
      .map((entry) => projectEntry(entry, context));
    const matched = projected.filter((entry) => entry.match === 'MATCHED');
    return {
      id: playlist.id,
      spotifyId: playlist.spotifyId,
      spotifyUrl: spotifyPlaylistUrl(playlist.spotifyId),
      name: playlist.name,
      ownerName: playlist.ownerName,
      coverUrl: playlist.coverUrl,
      syncState: playlist.syncState,
      possiblyTruncated: playlist.possiblyTruncated,
      entryCount: projected.length,
      matchedCount: matched.length,
      completedCount: matched.filter(
        (entry) => entry.track?.status === 'COMPLETED',
      ).length,
      lastSyncedAt: playlist.lastSyncedAt,
      lastError: musicLastError(playlist.lastErrorKey),
      entries: withEntries ? projected : [],
    };
  }

  private async context(
    userId: string,
    entries: { spotifyTrackId: string }[],
  ): Promise<EntryContext> {
    const spotifyTrackIds = [
      ...new Set(entries.map((entry) => entry.spotifyTrackId)),
    ];
    if (spotifyTrackIds.length === 0) {
      return {
        matches: new Map(),
        tracks: new Map(),
        albums: new Map(),
        ownedAlbumIds: new Set(),
        marks: new Set(),
      };
    }
    const matches: MatchRow[] = await this.prisma.spotifyTrackMatch.findMany({
      where: { spotifyTrackId: { in: spotifyTrackIds } },
    });
    const tracks: MusicTrackRow[] = matches.length
      ? await this.prisma.musicTrack.findMany({
          where: { id: { in: matches.map((match) => match.trackId) } },
        })
      : [];
    const albumIds = [...new Set(tracks.map((track) => track.albumId))];
    const albums: MusicAlbumRow[] = albumIds.length
      ? await this.prisma.musicAlbum.findMany({
          where: { id: { in: albumIds } },
          include: ALBUM_GENRE_INCLUDE,
        })
      : [];
    const owned = albumIds.length
      ? await this.prisma.userMusicAlbum.findMany({
          where: { userId, albumId: { in: albumIds } },
        })
      : [];
    const marks = await this.prisma.userMusicPlaylistRemoval.findMany({
      where: { userId, spotifyTrackId: { in: spotifyTrackIds } },
    });
    return {
      matches: new Map(matches.map((match) => [match.spotifyTrackId, match])),
      tracks: new Map(tracks.map((track) => [track.id, track])),
      albums: new Map(albums.map((album) => [album.id, album])),
      ownedAlbumIds: new Set(owned.map((row) => row.albumId)),
      marks: new Set(marks.map((mark) => mark.spotifyTrackId)),
    };
  }
}
