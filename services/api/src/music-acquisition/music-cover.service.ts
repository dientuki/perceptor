import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MusicCatalogSource } from '@prisma/client';
import { artworkAtSide } from '@/clients/itunes/mappers';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { measure } from '@/music/cover-image';
import { PrismaService } from '@/prisma/prisma.service';
import {
  STAGING_DIR,
  isUploadStagedName,
  largestSide,
  ownsStagedName,
  pickCover,
  sideOfStagedName,
  smallestSideAtLeast,
  stagedSideName,
  uploadStagedName,
} from './cover-pick';
import { MusicFilesService } from './music-files.service';

// https://wiki.musicbrainz.org/Cover_Art_Archive/API
const COVER_ART_ARCHIVE = 'https://coverartarchive.org';
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;

// Spec 174, REQ-2
export const APPLE_COVER_RESOLVER = Symbol('APPLE_COVER_RESOLVER');

export interface AppleCoverResolver {
  resolve(albumId: number): Promise<string | null>;
}

export type CoverAlbum = {
  id: number;
  mbid: string | null;
  editionMbid: string | null;
  coverOriginalUrl: string | null;
  source?: MusicCatalogSource;
};

// Spec 138, REQ-4
export const COVER_TIERS = ['250', '500', '1200', 'original'] as const;
export type CoverTier = (typeof COVER_TIERS)[number];

// Spec 138, REQ-4
export function neededTier(n: number): CoverTier {
  for (const tier of COVER_TIERS) {
    if (tier !== 'original' && Number(tier) >= n) return tier;
  }
  return 'original';
}

function caaImage(tier: CoverTier): string {
  return tier === 'original' ? 'front' : `front-${tier}`;
}

// Spec 128, REQ-9 NFR-3
@Injectable()
export class MusicCoverService {
  private readonly logger = new Logger(MusicCoverService.name);
  // Spec 174, REQ-5
  private readonly missedAt = new Map<number, number>();

  constructor(
    private readonly roots: MediaRootsService,
    private readonly files: MusicFilesService,
    private readonly prisma: PrismaService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  // Spec 174, REQ-1 REQ-5
  async stage(album: CoverAlbum, n: number): Promise<string | null> {
    let dir: string;
    try {
      dir = await this.roots.resolveFromRoot('downloads', STAGING_DIR);
    } catch (err) {
      this.logger.warn(`album ${album.id}: cover not staged: ${reason(err)}`);
      return null;
    }
    const names = await this.list(dir);

    const uploaded = await this.stageUpload(album.id, dir, names);
    if (uploaded !== null) return uploaded;

    const sides = this.stagedSides(album.id, names);
    const reusable = smallestSideAtLeast(sides, n);
    if (reusable !== null) {
      return join(dir, stagedSideName(album.id, reusable));
    }
    const staged = largestSide(sides);
    const stagedPath = () =>
      staged === null ? null : join(dir, stagedSideName(album.id, staged));

    const missed = this.missedAt.get(album.id);
    if (missed !== undefined && n <= missed) return stagedPath();

    const candidates = await this.candidates(album, n);
    const misses: string[] = [];
    const picked = await pickCover<string, Buffer>(
      candidates,
      n,
      async (url) => {
        try {
          const bytes = await this.fetchImage(url);
          const m = await measure(bytes);
          if (m === null) throw new Error('not an image');
          return { side: Math.min(m.width, m.height), value: bytes };
        } catch (err) {
          misses.push(`${url}: ${reason(err)}`);
          return null;
        }
      },
    );

    if (picked === null || picked.side < n) this.missedAt.set(album.id, n);
    if (picked !== null && (staged === null || picked.side >= staged)) {
      const target = join(dir, stagedSideName(album.id, picked.side));
      await mkdir(dir, { recursive: true });
      const part = `${target}.part`;
      await writeFile(part, picked.value);
      await rename(part, target);
      return target;
    }
    const fallback = stagedPath();
    if (fallback !== null) {
      this.logger.log(
        `album ${album.id}: needed cover not fetched, using a smaller staged one (${misses.join('; ')})`,
      );
      return fallback;
    }
    this.logger.log(
      `album ${album.id}: no cover, filing without one (${misses.join('; ')})`,
    );
    return null;
  }

  // Spec 174, REQ-1
  private async candidates(album: CoverAlbum, n: number): Promise<string[]> {
    const urls: string[] = [];
    try {
      const apple = this.moduleRef?.get<AppleCoverResolver>(
        APPLE_COVER_RESOLVER,
        { strict: false },
      );
      const url = apple ? await apple.resolve(album.id) : null;
      if (url) urls.push(artworkAtSide(url, n));
    } catch (err) {
      this.logger.warn(
        `album ${album.id}: Apple cover lookup failed: ${reason(err)}`,
      );
    }
    const downward = COVER_TIERS.slice(
      0,
      COVER_TIERS.indexOf(neededTier(n)) + 1,
    ).reverse();
    // Spec 140, REQ-17
    const archived = [
      album.editionMbid === null ? null : `release/${album.editionMbid}`,
      album.mbid === null ? null : `release-group/${album.mbid}`,
    ].filter((path): path is string => path !== null);
    for (const path of archived) {
      for (const tier of downward) {
        urls.push(`${COVER_ART_ARCHIVE}/${path}/${caaImage(tier)}`);
      }
    }
    if (
      album.coverOriginalUrl !== null &&
      (album.source === MusicCatalogSource.SPOTIFY ||
        album.source === MusicCatalogSource.DISCOGS)
    ) {
      urls.push(album.coverOriginalUrl);
    }
    return urls;
  }

  // Spec 174, REQ-1
  private async stageUpload(
    albumId: number,
    dir: string,
    names: string[],
  ): Promise<string | null> {
    const upload = await this.prisma.musicAlbumCoverUpload.findUnique({
      where: { albumId },
      select: { uploadedAt: true },
    });
    if (upload === null) return null;
    const stamp = upload.uploadedAt.getTime();
    const current = names.find((name) =>
      name.startsWith(`${albumId}-upload-${stamp}.`),
    );
    for (const name of names) {
      if (name !== current && isUploadStagedName(albumId, name)) {
        await this.files.deleteFile(`${STAGING_DIR}/${name}`);
      }
    }
    if (current !== undefined && !current.endsWith('.part')) {
      return join(dir, current);
    }
    const row = await this.prisma.musicAlbumCoverUpload.findUnique({
      where: { albumId },
      select: { bytes: true },
    });
    if (row === null) return null;
    const bytes = Buffer.from(row.bytes);
    const m = await measure(bytes);
    const target = join(
      dir,
      uploadStagedName(
        albumId,
        stamp,
        m?.format === 'jpeg' ? 'jpg' : (m?.format ?? 'jpg'),
      ),
    );
    await mkdir(dir, { recursive: true });
    const part = `${target}.part`;
    await writeFile(part, bytes);
    await rename(part, target);
    return target;
  }

  private stagedSides(albumId: number, names: string[]): number[] {
    return names
      .map((name) => sideOfStagedName(albumId, name))
      .filter((side): side is number => side !== null);
  }

  private async list(dir: string): Promise<string[]> {
    try {
      return await readdir(dir);
    } catch {
      return [];
    }
  }

  // Spec 128, NFR-3; Spec 174, REQ-5
  async drop(albumId: number): Promise<void> {
    this.missedAt.delete(albumId);
    let dir: string;
    try {
      dir = await this.roots.resolveFromRoot('downloads', STAGING_DIR);
    } catch (err) {
      this.logger.error(
        `could not locate the staged covers of album ${albumId}: ${reason(err)}`,
      );
      return;
    }
    for (const name of (await this.list(dir)).filter((entry) =>
      ownsStagedName(albumId, entry),
    )) {
      try {
        await this.files.deleteFile(`${STAGING_DIR}/${name}`);
      } catch (err) {
        this.logger.error(
          `could not delete the staged cover ${name} of album ${albumId}: ${reason(err)}`,
        );
      }
    }
  }

  private async fetchImage(url: string): Promise<Buffer> {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${response.status}`);
    }
    const type = response.headers.get('content-type') ?? '';
    if (!type.toLowerCase().startsWith('image/')) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`content type ${type || 'missing'}`);
    }
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared >= MAX_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`${declared} bytes`);
    }
    if (!response.body) throw new Error('empty body');

    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total >= MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`over ${MAX_BYTES} bytes`);
      }
      chunks.push(value);
    }
    if (total === 0) throw new Error('empty body');
    return Buffer.concat(chunks);
  }
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
