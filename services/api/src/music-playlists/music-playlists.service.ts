import { Injectable, Logger } from '@nestjs/common';
import {
  MusicPlaylistSource,
  MusicPlaylistSyncState,
  YoutubePlaylistRead,
} from '@prisma/client';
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
  CreditedRow,
  TRACK_ARTISTS_INCLUDE,
  toMusicAlbum,
  toMusicTrack,
} from '@/music/rows';
import {
  CreditDirectory,
  EMPTY_CREDIT_DIRECTORY,
  loadCreditDirectory,
} from '@/music/credit-names';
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
import {
  clearRemovalMark,
  EntryKey,
  entryKeyOf,
  entryKeyString,
  entryWhere,
  spotifyKey,
  youtubeKey,
} from './playlist-entry-key';
import { cleanChannelEntry } from './youtube-entry-cleanup';
import {
  MAX_YOUTUBE_PLAYLIST_ENTRIES,
  YoutubePlaylistReadService,
} from './youtube-playlist-read.service';
import { YoutubePlaylistReadInput } from './entities/youtube-playlist-read.entity';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';

export type MusicPlaylistEntryMatch = 'PENDING' | 'MATCHED' | 'UNMATCHED';

export interface MusicPlaylistEntryView {
  position: number;
  spotifyTrackId: string;
  youtubeVideoId: string | null;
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
  source: MusicPlaylistSource;
  youtubePlaylistId: string | null;
  sourceUrl: string;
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
  source: MusicPlaylistSource;
  spotifyId: string | null;
  youtubePlaylistId: string | null;
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  syncState: MusicPlaylistSyncState;
  possiblyTruncated: boolean;
  lastSyncedAt: Date | null;
  lastErrorKey: string | null;
};

type EntryRow = PlaylistEntryRef & { errorKey: string | null };

export type EntryRef = {
  spotifyTrackId?: string | null;
  youtubeVideoId?: string | null;
};

const MAX_VIDEO_ID = 16;

type MatchRow = {
  trackId: number;
  chosenByUser: boolean;
};

type EntryContext = {
  matches: Map<string, MatchRow>;
  tracks: Map<number, CreditedRow>;
  albums: Map<number, MusicAlbumRow>;
  ownedAlbumIds: Set<number>;
  marks: Set<string>;
  directory: CreditDirectory;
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

export function youtubePlaylistUrl(youtubePlaylistId: string): string {
  return `https://www.youtube.com/playlist?list=${youtubePlaylistId}`;
}

type EntryDraft = {
  key: EntryKey | null;
  title: string;
  artistLine: string;
  durationMs: number | null;
};

type HeaderDraft = {
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  possiblyTruncated: boolean;
};

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

// Spec 129, Contract Freeze
export function projectEntry(
  entry: EntryRow,
  context: EntryContext,
): MusicPlaylistEntryView {
  const key = entryKeyOf(entry);
  const keyString = key ? entryKeyString(key) : null;
  const match = keyString ? (context.matches.get(keyString) ?? null) : null;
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
    spotifyTrackId: entry.spotifyTrackId ?? '',
    youtubeVideoId: entry.youtubeVideoId,
    title: entry.title,
    artistLine: entry.artistLine,
    durationMs: entry.durationMs,
    match: state,
    track: matched ? toMusicTrack(trackRow, context.directory) : null,
    album: matched ? toMusicAlbum(albumRow) : null,
    lastError: musicLastError(visibleKey),
    matchChosenByUser: match?.chosenByUser ?? false,
    // Spec 129, REQ-10b
    removedFromLibrary:
      keyString !== null &&
      context.marks.has(keyString) &&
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
    private readonly reads: YoutubePlaylistReadService,
  ) {
    this.reads.registerHandler('PLAYLIST', {
      apply: (read, report) => this.applyEntries(read, report),
      failed: (read, errorKey) => this.markReadFailed(read, errorKey),
    });
  }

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
          data: this.rowsOf(
            row.id,
            page.entries.map((entry) => ({
              key: spotifyKey(entry.spotifyTrackId),
              title: entry.title,
              artistLine: entry.artistLine,
              durationMs: entry.durationMs,
            })),
            new Map(),
          ),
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

  // Spec 161, REQ-8 REQ-12
  async importYoutube(
    reference: string,
    userId: string,
  ): Promise<MusicPlaylistView> {
    await this.capabilities.assertMusicEnabled();
    const existing = await this.findPlaylist({
      userId,
      youtubePlaylistId: reference,
    });
    if (existing) return this.syncOwned(existing);

    let created: PlaylistRow;
    try {
      created = await this.prisma.userMusicPlaylist.create({
        data: {
          userId,
          source: 'YOUTUBE',
          youtubePlaylistId: reference,
          name: reference,
          syncState: 'SYNCING',
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.findPlaylist({
        userId,
        youtubePlaylistId: reference,
      });
      if (!raced) throw error;
      return this.view(raced, false);
    }
    await this.reads.create(userId, reference, 'PLAYLIST', {
      playlistId: created.id,
    });
    return this.view(created, false);
  }

  // Spec 129, REQ-9 NFR-4 AC-7 AC-12
  async sync(id: number, userId: string): Promise<MusicPlaylistView> {
    await this.capabilities.assertMusicEnabled();
    const playlist = await this.findPlaylist({ id, userId });
    if (!playlist) throw notAvailable();
    return this.syncOwned(playlist);
  }

  // Spec 129, REQ-18 AC-27 AC-28
  async download(id: number, userId: string): Promise<MusicPlaylistView> {
    await this.capabilities.assertMusicEnabled();
    const playlist = await this.findPlaylist({ id, userId });
    if (!playlist) throw notAvailable();
    const entries = await this.prisma.userMusicPlaylistEntry.findMany({
      where: { playlistId: id },
      orderBy: { position: 'asc' },
    });
    const context = await this.context(userId, entries);
    const byTrack = new Map<number, EntryKey[]>();
    for (const entry of entries) {
      const key = entryKeyOf(entry);
      const match = key && context.matches.get(entryKeyString(key));
      const track = match && context.tracks.get(match.trackId);
      if (!key || !track || !context.ownedAlbumIds.has(track.albumId)) continue;
      byTrack.set(track.id, [...(byTrack.get(track.id) ?? []), key]);
    }
    for (const [trackId, keys] of byTrack) {
      let errorKey: string | null = null;
      try {
        await this.acquisition.acquireTrack(trackId, userId);
      } catch (error) {
        errorKey = errorKeyOf(error);
        if (errorKey === null || errorKey === ERROR_KEYS.MEDIA_TYPE_DISABLED)
          throw error;
      }
      for (const key of keys)
        await this.prisma.userMusicPlaylistEntry.updateMany({
          where: { playlistId: id, ...entryWhere(key) },
          data: { errorKey },
        });
    }
    return this.view(playlist, true);
  }

  // Spec 129, REQ-10 AC-11
  async remove(id: number, userId: string): Promise<boolean> {
    const open = await this.prisma.youtubePlaylistRead.findMany({
      where: { playlistId: id, userId, state: 'READING' },
      select: { id: true },
    });
    await this.prisma.$transaction(async (tx) => {
      // Spec 156, REQ-9
      await oweDeviceRebuilds(tx, { playlistIds: [id] });
      const { count } = await tx.userMusicPlaylist.deleteMany({
        where: { id, userId },
      });
      if (count === 0) throw notAvailable();
    });
    // Spec 161, REQ-15
    for (const read of open) await this.reads.cancel(read.id);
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
      !(await this.runner.isRunning(id)) &&
      !(await this.hasOpenRead(id))
    ) {
      void this.runner
        .run(id)
        .catch((error: unknown) =>
          this.logger.error(`Could not resume playlist ${id}`, error as Error),
        );
    }
    return this.view(playlist, true);
  }

  // Spec 129, REQ-8b AC-4b AC-4c; Spec 161, REQ-9
  async setEntryTrack(
    playlistId: number,
    position: number,
    ref: EntryRef,
    trackId: number,
    userId: string,
  ): Promise<MusicPlaylistEntryView> {
    await this.capabilities.assertMusicEnabled();
    const { entry, key } = await this.ownedEntry(
      playlistId,
      position,
      ref,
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
      if (key.kind === 'spotify')
        await tx.spotifyTrackMatch.upsert({
          where: { spotifyTrackId: key.id },
          update: { trackId, chosenByUser: true, matchedAt: new Date() },
          create: { spotifyTrackId: key.id, trackId, chosenByUser: true },
        });
      else
        await tx.youtubeVideoMatch.upsert({
          where: { youtubeVideoId: key.id },
          update: { trackId, chosenByUser: true, matchedAt: new Date() },
          create: { youtubeVideoId: key.id, trackId, chosenByUser: true },
        });
      await clearRemovalMark(tx as unknown as PrismaService, userId, key);
      await tx.userMusicPlaylistEntry.updateMany({
        where: { playlistId, position, ...entryWhere(key) },
        data: { errorKey: null },
      });
      // Spec 156, REQ-7
      const using = await tx.userMusicPlaylistEntry.findMany({
        where: entryWhere(key),
        select: { playlistId: true },
      });
      await oweDeviceRebuilds(tx, {
        playlistIds: [...new Set(using.map((row) => row.playlistId))],
      });
    });

    // Spec 161, REQ-11
    if (key.kind === 'youtube')
      await this.acquisition.pinPlaylistVideo(
        trackId,
        key.id,
        entry.durationMs,
        'playlist',
      );
    return this.entryView(entry, userId);
  }

  // Spec 129, REQ-10b AC-10b
  async restoreEntry(
    playlistId: number,
    position: number,
    ref: EntryRef,
    userId: string,
  ): Promise<MusicPlaylistEntryView> {
    await this.capabilities.assertMusicEnabled();
    const { entry, key } = await this.ownedEntry(
      playlistId,
      position,
      ref,
      userId,
    );
    await clearRemovalMark(this.prisma, userId, key);
    await this.runner.matchEntry(userId, entry);
    return this.entryView(entry, userId);
  }

  private async syncOwned(playlist: PlaylistRow): Promise<MusicPlaylistView> {
    if (playlist.source === 'YOUTUBE') return this.syncYoutube(playlist);
    if (!(await this.runner.claim(playlist.id)))
      return this.view(playlist, false);

    let page: EmbedPlaylist;
    try {
      if (playlist.spotifyId === null) throw notAvailable();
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
      await this.replaceEntries(
        playlist.id,
        this.headerOf(page),
        page.entries.map((entry) => ({
          key: spotifyKey(entry.spotifyTrackId),
          title: entry.title,
          artistLine: entry.artistLine,
          durationMs: entry.durationMs,
        })),
      );
    } catch (error) {
      await this.runner.release(playlist.id);
      throw error;
    }

    this.detach(playlist.id);
    const fresh = await this.findPlaylist({ id: playlist.id });
    return this.view(fresh ?? playlist, false);
  }

  // Spec 161, REQ-12
  private async syncYoutube(playlist: PlaylistRow): Promise<MusicPlaylistView> {
    if (
      (await this.runner.isRunning(playlist.id)) ||
      (await this.hasOpenRead(playlist.id)) ||
      playlist.youtubePlaylistId === null
    )
      return this.view(playlist, false);
    await this.prisma.youtubePlaylistRead.deleteMany({
      where: { playlistId: playlist.id, state: { not: 'READING' } },
    });
    await this.prisma.userMusicPlaylist.updateMany({
      where: { id: playlist.id },
      data: { syncState: 'SYNCING', lastErrorKey: null },
    });
    await this.reads.create(
      playlist.userId,
      playlist.youtubePlaylistId,
      'PLAYLIST',
      { playlistId: playlist.id },
    );
    const fresh = await this.findPlaylist({ id: playlist.id });
    return this.view(fresh ?? playlist, false);
  }

  private async hasOpenRead(playlistId: number): Promise<boolean> {
    const open = await this.prisma.youtubePlaylistRead.findFirst({
      where: { playlistId, state: 'READING' },
      select: { id: true },
    });
    return open !== null;
  }

  // Spec 161, REQ-3 REQ-5 REQ-8 REQ-10 REQ-12
  private async applyEntries(
    read: YoutubePlaylistRead,
    report: YoutubePlaylistReadInput,
  ): Promise<void> {
    const playlist =
      read.playlistId === null
        ? null
        : await this.findPlaylist({ id: read.playlistId });
    if (!playlist) {
      await this.reads.cancel(read.id);
      return;
    }
    if (!(await this.runner.claim(playlist.id)))
      throw i18nError.conflict(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);

    const drafts: EntryDraft[] = [...report.entries]
      .sort((a, b) => a.position - b.position)
      .slice(0, MAX_YOUTUBE_PLAYLIST_ENTRIES)
      .map((entry) => {
        const cleaned = entry.artistIsMusicArtist
          ? { title: entry.title, artistLine: entry.artistLine }
          : cleanChannelEntry({
              title: entry.title,
              artistLine: entry.artistLine,
            });
        const usable =
          entry.videoId.length > 0 && entry.videoId.length <= MAX_VIDEO_ID;
        return {
          key: usable ? youtubeKey(entry.videoId) : null,
          ...cleaned,
          durationMs: entry.durationMs ?? null,
        };
      });
    try {
      await this.replaceEntries(
        playlist.id,
        {
          name: report.title.slice(0, 512),
          ownerName: report.ownerName ?? null,
          coverUrl: report.coverUrl ?? null,
          possiblyTruncated: report.truncated,
        },
        drafts,
      );
    } catch (error) {
      await this.runner.release(playlist.id);
      throw error;
    }
    await this.reads.complete(read.id);
    this.detach(playlist.id);
  }

  // Spec 161, REQ-14
  private async markReadFailed(
    read: YoutubePlaylistRead,
    errorKey: string,
  ): Promise<void> {
    if (read.playlistId === null) return;
    await this.prisma.userMusicPlaylist.updateMany({
      where: { id: read.playlistId },
      data: { syncState: 'FAILED', lastErrorKey: errorKey },
    });
  }

  // Spec 129, REQ-9; Spec 161, REQ-8 REQ-12
  private async replaceEntries(
    playlistId: number,
    header: HeaderDraft,
    drafts: EntryDraft[],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const previous = await tx.userMusicPlaylistEntry.findMany({
        where: { playlistId },
      });
      const carried = new Map(
        previous.flatMap((entry) => {
          const key = entryKeyOf(entry);
          return key ? [[entryKeyString(key), entry.errorKey] as const] : [];
        }),
      );
      await tx.userMusicPlaylist.update({
        where: { id: playlistId },
        data: { ...header, syncState: 'SYNCING', lastErrorKey: null },
      });
      await tx.userMusicPlaylistEntry.deleteMany({ where: { playlistId } });
      await tx.userMusicPlaylistEntry.createMany({
        data: this.rowsOf(playlistId, drafts, carried),
      });
    });
  }

  private rowsOf(
    playlistId: number,
    drafts: EntryDraft[],
    carried: Map<string, string | null>,
  ) {
    return drafts.map((draft, index) => ({
      playlistId,
      position: index + 1,
      spotifyTrackId: draft.key?.kind === 'spotify' ? draft.key.id : null,
      youtubeVideoId: draft.key?.kind === 'youtube' ? draft.key.id : null,
      title: draft.title,
      artistLine: draft.artistLine,
      durationMs: draft.durationMs,
      errorKey: draft.key
        ? (carried.get(entryKeyString(draft.key)) ?? null)
        : ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH,
    }));
  }

  private detach(playlistId: number): void {
    void this.runner.runClaimed(playlistId);
  }

  private headerOf(page: EmbedPlaylist): HeaderDraft {
    return {
      name: page.name,
      ownerName: page.ownerName,
      coverUrl: page.coverUrl,
      possiblyTruncated: page.possiblyTruncated,
    };
  }

  private async findPlaylist(where: {
    id?: number;
    userId?: string;
    spotifyId?: string;
    youtubePlaylistId?: string;
  }): Promise<PlaylistRow | null> {
    return this.prisma.userMusicPlaylist.findFirst({ where });
  }

  // Spec 129, REQ-8b; Spec 161, REQ-9
  private async ownedEntry(
    playlistId: number,
    position: number,
    ref: EntryRef,
    userId: string,
  ): Promise<{ entry: EntryRow; key: EntryKey }> {
    const playlist = await this.findPlaylist({ id: playlistId, userId });
    if (!playlist) throw notAvailable();
    const notFound = () =>
      i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_ENTRY_NOT_FOUND);
    const spotifyId = ref.spotifyTrackId || null;
    const youtubeId = ref.youtubeVideoId || null;
    if ((spotifyId === null) === (youtubeId === null)) throw notFound();
    const key = spotifyId ? spotifyKey(spotifyId) : youtubeKey(youtubeId!);
    if ((key.kind === 'youtube') !== (playlist.source === 'YOUTUBE'))
      throw notFound();
    const entry = await this.prisma.userMusicPlaylistEntry.findFirst({
      where: { playlistId, position, ...entryWhere(key) },
    });
    if (!entry) throw notFound();
    return { entry, key };
  }

  private async entryView(
    entry: EntryRow,
    userId: string,
  ): Promise<MusicPlaylistEntryView> {
    const key = entryKeyOf(entry);
    const fresh =
      (key &&
        (await this.prisma.userMusicPlaylistEntry.findFirst({
          where: {
            playlistId: entry.playlistId,
            position: entry.position,
            ...entryWhere(key),
          },
        }))) ||
      entry;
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
      spotifyId: playlist.spotifyId ?? '',
      spotifyUrl: playlist.spotifyId
        ? spotifyPlaylistUrl(playlist.spotifyId)
        : '',
      source: playlist.source,
      youtubePlaylistId: playlist.youtubePlaylistId,
      sourceUrl: playlist.youtubePlaylistId
        ? youtubePlaylistUrl(playlist.youtubePlaylistId)
        : playlist.spotifyId
          ? spotifyPlaylistUrl(playlist.spotifyId)
          : '',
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
    entries: {
      spotifyTrackId: string | null;
      youtubeVideoId?: string | null;
    }[],
  ): Promise<EntryContext> {
    const keys = entries.flatMap((entry) => entryKeyOf(entry) ?? []);
    const spotifyTrackIds = [
      ...new Set(
        keys.flatMap((key) => (key.kind === 'spotify' ? [key.id] : [])),
      ),
    ];
    const youtubeVideoIds = [
      ...new Set(
        keys.flatMap((key) => (key.kind === 'youtube' ? [key.id] : [])),
      ),
    ];
    if (keys.length === 0) {
      return {
        matches: new Map(),
        tracks: new Map(),
        albums: new Map(),
        ownedAlbumIds: new Set(),
        marks: new Set(),
        directory: EMPTY_CREDIT_DIRECTORY,
      };
    }
    const spotifyMatches = spotifyTrackIds.length
      ? await this.prisma.spotifyTrackMatch.findMany({
          where: { spotifyTrackId: { in: spotifyTrackIds } },
        })
      : [];
    const youtubeMatches = youtubeVideoIds.length
      ? await this.prisma.youtubeVideoMatch.findMany({
          where: { youtubeVideoId: { in: youtubeVideoIds } },
        })
      : [];
    const keyed: [string, MatchRow][] = [
      ...spotifyMatches.map((match): [string, MatchRow] => [
        entryKeyString(spotifyKey(match.spotifyTrackId)),
        match,
      ]),
      ...youtubeMatches.map((match): [string, MatchRow] => [
        entryKeyString(youtubeKey(match.youtubeVideoId)),
        match,
      ]),
    ];
    const matches = keyed.map(([, match]) => match);
    const tracks: CreditedRow[] = matches.length
      ? await this.prisma.musicTrack.findMany({
          where: { id: { in: matches.map((match) => match.trackId) } },
          include: TRACK_ARTISTS_INCLUDE,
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
    const spotifyMarks = spotifyTrackIds.length
      ? await this.prisma.userMusicPlaylistRemoval.findMany({
          where: { userId, spotifyTrackId: { in: spotifyTrackIds } },
        })
      : [];
    const youtubeMarks = youtubeVideoIds.length
      ? await this.prisma.userMusicPlaylistYoutubeRemoval.findMany({
          where: { userId, youtubeVideoId: { in: youtubeVideoIds } },
        })
      : [];
    return {
      // Spec 180, REQ-5
      directory: tracks.length
        ? await loadCreditDirectory(this.prisma)
        : EMPTY_CREDIT_DIRECTORY,
      matches: new Map(keyed),
      tracks: new Map(tracks.map((track) => [track.id, track])),
      albums: new Map(albums.map((album) => [album.id, album])),
      ownedAlbumIds: new Set(owned.map((row) => row.albumId)),
      marks: new Set([
        ...spotifyMarks.map((mark) =>
          entryKeyString(spotifyKey(mark.spotifyTrackId)),
        ),
        ...youtubeMarks.map((mark) =>
          entryKeyString(youtubeKey(mark.youtubeVideoId)),
        ),
      ]),
    };
  }
}
