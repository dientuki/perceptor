import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import { RedisService } from '@/redis/redis.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import {
  deriveMusicAlbumStatus,
  deriveMusicTrackStatus,
} from '@/pipeline-status/music-status';
import { ModuleRef } from '@nestjs/core';
import { MusicAcquisitionService } from '../music-acquisition.service';
import { MusicReportsService } from '../music-reports.service';
import { MusicHoldReleaseService } from '../music-hold-release.service';
import { MusicConversionService } from '../music-conversion.service';
import { MusicDiscVideoService } from '../music-disc-video.service';
import { MusicFilingHoldService } from '../music-filing-hold.service';
import { MusicFilesService } from '../music-files.service';
import { MusicLibraryPathsService } from '../music-library-paths.service';
import { YoutubeCookiesService } from '../youtube-cookies.service';
import { MusicUploadService } from '../music-upload.service';
import { MusicTrackUploadService } from '../music-track-upload.service';
import { UploadTicketsService } from '@/uploads/upload-tickets.service';
import { MusicReplaceService } from '../music-replace.service';
import { MusicTorrentService } from '../music-torrent.service';
import { MusicFallbackService } from '../music-fallback.service';
import { MusicTorrentCleanupService } from '../music-torrent-cleanup.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import { IndexerService } from '@/indexer/indexer.service';
import { MusicPrismaFake } from './music-prisma.fake';

export const OWNER = 'user-owner';
export const STRANGER = 'user-stranger';

export type MusicHarness = Awaited<ReturnType<typeof createMusicHarness>>;

export function createMusicServices(
  prisma: MusicPrismaFake,
  roots: MediaRootsService,
) {
  const settings: Record<string, string> = { music_enabled: 'true' };
  const settingsService = {
    getMap: async () => ({ ...settings }),
  } as unknown as SettingsService;
  const capabilities = new MediaCapabilitiesService(settingsService, {
    llmModel: { findFirst: () => Promise.resolve(null) },
  } as never);
  const queue = {
    enqueue: jest.fn().mockResolvedValue(true),
    withdraw: jest.fn().mockResolvedValue(true),
    publishCancel: jest.fn().mockResolvedValue(undefined),
    // Spec 149, T003
    hasJob: jest.fn().mockResolvedValue(false),
    // Spec 161, T003
    enqueueRead: jest.fn().mockResolvedValue(true),
    hasReadJob: jest.fn().mockResolvedValue(false),
    withdrawRead: jest.fn().mockResolvedValue(true),
    // Spec 162, T006
    enqueueDiscVideo: jest.fn().mockResolvedValue(true),
    hasDiscVideoJob: jest.fn().mockResolvedValue(false),
    withdrawDiscVideo: jest.fn().mockResolvedValue(true),
  };
  // Spec 149, T002
  const stored = new Map<string, string>();
  const redis = {
    get: async (key: string) => stored.get(key) ?? null,
    set: async (key: string, value: string) => {
      stored.set(key, value);
      return 'OK';
    },
    del: async (key: string) => Number(stored.delete(key)),
  };
  const hold = new MusicYoutubeHoldService(redis as unknown as RedisService);
  const release = { arm: jest.fn() };
  const convertQueue = {
    enqueue: jest.fn().mockResolvedValue(true),
    withdraw: jest.fn().mockResolvedValue(true),
    enqueueFiling: jest.fn().mockResolvedValue(true),
    withdrawFiling: jest.fn().mockResolvedValue(true),
    publishCancel: jest.fn().mockResolvedValue(undefined),
    // Spec 131, T008
    enqueueScan: jest.fn().mockResolvedValue(true),
    withdrawScan: jest.fn().mockResolvedValue(true),
    // Spec 144, T008
    enqueueRetag: jest.fn().mockResolvedValue(true),
    withdrawRetag: jest.fn().mockResolvedValue(true),
    // Spec 144, REQ-19
    enqueueAlbumRename: jest.fn().mockResolvedValue(true),
    withdrawAlbumRename: jest.fn().mockResolvedValue(true),
    // Spec 146, T004
    enqueueClean: jest.fn().mockResolvedValue(true),
    // Spec 178, T006
    enqueueAlbumGain: jest.fn().mockResolvedValue(true),
    withdrawAlbumGain: jest.fn().mockResolvedValue(true),
  };

  const recomputeTrack = async (trackId: number) => {
    const track = prisma.rows('musicTrack', { id: trackId })[0];
    if (!track) return;
    track.status = deriveMusicTrackStatus({
      filePath: track.filePath,
      downloads: prisma.rows('musicTrackDownload', { trackId }) as never,
    });
    const album = prisma.rows('musicAlbum', { id: track.albumId })[0];
    album.status = deriveMusicAlbumStatus(
      prisma.rows('musicTrack', { albumId: album.id }).map((row) => row.status),
    );
  };
  const titleStatus = {
    recomputeMusicTrack: jest.fn(recomputeTrack),
    recomputeMusicAlbum: jest.fn(async (albumId: number) => {
      for (const track of prisma.rows('musicTrack', { albumId }))
        await recomputeTrack(track.id);
    }),
  };

  // Spec 131, T007
  const torrent = {
    info: jest.fn().mockResolvedValue([]),
    files: jest.fn().mockResolvedValue([]),
    add: jest.fn().mockResolvedValue('/downloads/x'),
    start: jest.fn().mockResolvedValue(undefined),
    stop: jest.fn().mockResolvedValue(undefined),
    remove: jest.fn().mockResolvedValue(undefined),
    setFilePriority: jest.fn().mockResolvedValue(undefined),
  };
  const indexer = { search: jest.fn().mockResolvedValue([]) };
  const fallback = {
    fallBackToYoutube: jest.fn().mockResolvedValue(undefined),
    // Spec 131, T010
    onMatchResolved: jest.fn().mockResolvedValue(undefined),
    sweep: jest.fn().mockResolvedValue(undefined),
  };

  const asPrisma = prisma as unknown as PrismaService;
  const files = new MusicFilesService(roots);
  const libraryPaths = new MusicLibraryPathsService(
    asPrisma,
    settingsService,
    roots,
  );
  const cookies = new YoutubeCookiesService(asPrisma);
  const torrentCleanup = new MusicTorrentCleanupService(
    asPrisma,
    torrent as unknown as QbittorrentClient,
    files,
  );
  const filingHold = new MusicFilingHoldService(
    asPrisma,
    convertQueue as unknown as MusicConvertQueueService,
  );
  // Spec 162, T006
  const discVideos = new MusicDiscVideoService(
    asPrisma,
    files,
    cookies,
    queue as unknown as MusicQueueService,
    convertQueue as unknown as MusicConvertQueueService,
    titleStatus as unknown as TitleStatusService,
    hold,
    release as unknown as MusicHoldReleaseService,
  );
  // Spec 157, T007
  const priority = { prioritize: jest.fn() };
  const moduleRef = { get: jest.fn(() => priority) };
  const acquisition = new MusicAcquisitionService(
    asPrisma,
    capabilities,
    settingsService,
    queue as unknown as MusicQueueService,
    titleStatus as unknown as TitleStatusService,
    files,
    convertQueue as unknown as MusicConvertQueueService,
    libraryPaths,
    torrent as unknown as QbittorrentClient,
    torrentCleanup,
    hold,
    filingHold,
    moduleRef as unknown as ModuleRef,
    discVideos,
  );
  const reports = new MusicReportsService(
    asPrisma,
    capabilities,
    queue as unknown as MusicQueueService,
    titleStatus as unknown as TitleStatusService,
    files,
    cookies,
    convertQueue as unknown as MusicConvertQueueService,
    fallback as unknown as MusicFallbackService,
    hold,
    release as unknown as MusicHoldReleaseService,
  );
  const conversion = new MusicConversionService(
    asPrisma,
    settingsService,
    titleStatus as unknown as TitleStatusService,
    files,
    convertQueue as unknown as MusicConvertQueueService,
    torrentCleanup,
    filingHold,
    discVideos,
  );
  const replacer = new MusicReplaceService(
    asPrisma,
    acquisition,
    titleStatus as unknown as TitleStatusService,
    convertQueue as unknown as MusicConvertQueueService,
  );
  const uploads = new MusicUploadService(
    asPrisma,
    capabilities,
    settingsService,
    acquisition,
    files,
    replacer,
    convertQueue as unknown as MusicConvertQueueService,
  );
  // Spec 170, T005
  const tickets = {
    mint: jest.fn(async (_user: string, _target: unknown, force = false) => ({
      token: `ticket-force-${force}`,
      expiresAt: new Date('2026-12-15T12:00:00Z'),
    })),
    isReplaceAuthorised: jest.fn().mockResolvedValue(false),
  };
  const trackUploads = new MusicTrackUploadService(
    asPrisma,
    capabilities,
    settingsService,
    acquisition,
    files,
    titleStatus as unknown as TitleStatusService,
    convertQueue as unknown as MusicConvertQueueService,
    tickets as unknown as UploadTicketsService,
  );
  const torrents = new MusicTorrentService(
    asPrisma,
    capabilities,
    settingsService,
    titleStatus as unknown as TitleStatusService,
    indexer as unknown as IndexerService,
    torrent as unknown as QbittorrentClient,
    acquisition,
    fallback as unknown as MusicFallbackService,
    convertQueue as unknown as MusicConvertQueueService,
    files,
    torrentCleanup,
    replacer,
  );
  return {
    settings,
    capabilities,
    queue,
    hold,
    release,
    redis,
    convertQueue,
    titleStatus,
    files,
    libraryPaths,
    cookies,
    discVideos,
    acquisition,
    priority,
    moduleRef,
    filingHold,
    reports,
    conversion,
    torrent,
    indexer,
    fallback,
    torrents,
    torrentCleanup,
    replacer,
    uploads,
    tickets,
    trackUploads,
  };
}

export function seedMusicAlbum(prisma: MusicPrismaFake) {
  const artist = prisma.seed('musicArtist', { name: 'Soda Stereo' });
  const album = prisma.seed('musicAlbum', {
    artistId: artist.id,
    title: 'Canción animal',
    genres: [],
    genreOverrides: [],
  });
  const tracks = [1, 2, 3].map((position) =>
    prisma.seed('musicTrack', {
      albumId: album.id,
      discNumber: 1,
      position,
      title: `Track ${position}`,
      titleOverride: null,
      durationMs: 200_000,
    }),
  );
  prisma.seed('userMusicAlbum', { userId: OWNER, albumId: album.id });
  return { artist, album, tracks };
}

export async function createMusicHarness() {
  const base = await mkdtemp(join(tmpdir(), 'music-acquisition-spec-'));
  const downloadsRoot = join(base, 'downloads');
  const libraryRoot = join(base, 'library');
  await mkdir(downloadsRoot, { recursive: true });
  await mkdir(libraryRoot, { recursive: true });

  const prisma = new MusicPrismaFake();
  const roots = new MediaRootsService([
    {
      id: 'downloads',
      label: 'Descargas',
      hostPath: '/host/downloads',
      containerPath: downloadsRoot,
    },
    {
      id: 'library',
      label: 'Biblioteca',
      hostPath: '/host/library',
      containerPath: libraryRoot,
    },
  ]);
  const services = createMusicServices(prisma, roots);

  return {
    base,
    downloadsRoot,
    libraryRoot,
    prisma,
    ...services,
    ...seedMusicAlbum(prisma),
    downloadsOf: (trackId: number) =>
      prisma.rows('musicTrackDownload', { trackId }),
    liveOf: (trackId: number) =>
      prisma.rows('musicTrackDownload', { trackId, discardedAt: null })[0],
    track: (trackId: number) => prisma.rows('musicTrack', { id: trackId })[0],
    writeDownloaded: async (rootRelative: string, content = 'audio') => {
      const path = join(downloadsRoot, rootRelative);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      return path;
    },
    writeLibrary: async (rootRelative: string, content = 'held') => {
      const path = join(libraryRoot, rootRelative);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
      return path;
    },
    cleanup: () => rm(base, { recursive: true, force: true }),
  };
}

export function errorKeyOf(error: unknown): string | undefined {
  return (error as { response?: { i18n?: { key?: string } } }).response?.i18n
    ?.key;
}

export async function rejectionKey(
  promise: Promise<unknown>,
): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return errorKeyOf(error);
  }
  throw new Error('expected a rejection');
}
