import { Injectable, Logger } from '@nestjs/common';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { MusicCatalogSource } from '@prisma/client';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MusicFilesService } from './music-files.service';

// https://wiki.musicbrainz.org/Cover_Art_Archive/API
const COVER_ART_ARCHIVE = 'https://coverartarchive.org';
const STAGING_DIR = '.perceptor/music-cover';
const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;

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

// Spec 138, REQ-5
export function stagedCoverPath(albumId: number, tier: CoverTier): string {
  return `${STAGING_DIR}/${albumId}-${tier}.jpg`;
}

function legacyStagedCoverPath(albumId: number): string {
  return `${STAGING_DIR}/${albumId}.jpg`;
}

function caaImage(tier: CoverTier): string {
  return tier === 'original' ? 'front' : `front-${tier}`;
}

// Spec 128, REQ-9 NFR-3
@Injectable()
export class MusicCoverService {
  private readonly logger = new Logger(MusicCoverService.name);
  // Spec 138, REQ-5
  private readonly missedTiers = new Map<number, CoverTier>();

  constructor(
    private readonly roots: MediaRootsService,
    private readonly files: MusicFilesService,
  ) {}

  // Spec 128, REQ-9 NFR-3; Spec 138, REQ-4 REQ-5
  async stage(album: CoverAlbum, n: number): Promise<string | null> {
    const needed = COVER_TIERS.indexOf(neededTier(n));
    const targets = new Map<CoverTier, string>();
    try {
      for (const tier of COVER_TIERS) {
        targets.set(
          tier,
          await this.roots.resolveFromRoot(
            'downloads',
            stagedCoverPath(album.id, tier),
          ),
        );
      }
    } catch (err) {
      this.logger.warn(`album ${album.id}: cover not staged: ${reason(err)}`);
      return null;
    }

    for (const tier of COVER_TIERS.slice(needed)) {
      const staged = targets.get(tier)!;
      if (await this.exists(staged)) return staged;
    }

    const missed = this.missedTiers.get(album.id);
    if (missed !== undefined && COVER_TIERS.indexOf(missed) >= needed) {
      return this.largestStagedBelow(targets, needed);
    }

    const downward = COVER_TIERS.slice(0, needed + 1).reverse();
    // Spec 140, REQ-17
    const archived = [
      album.editionMbid === null ? null : `release/${album.editionMbid}`,
      album.mbid === null ? null : `release-group/${album.mbid}`,
    ].filter((path): path is string => path !== null);
    const candidates: { tier: CoverTier; url: string }[] = archived.flatMap(
      (path) =>
        downward.map((tier) => ({
          tier,
          url: `${COVER_ART_ARCHIVE}/${path}/${caaImage(tier)}`,
        })),
    );
    if (album.coverOriginalUrl !== null) {
      const own = { tier: 'original' as const, url: album.coverOriginalUrl };
      // Spec 142, REQ-10
      const ownFirst =
        album.source === MusicCatalogSource.ITUNES ||
        album.source === MusicCatalogSource.SPOTIFY;
      if (ownFirst) candidates.unshift(own);
      else candidates.push(own);
    }
    const misses: string[] = [];
    for (const { tier, url } of candidates) {
      try {
        const bytes = await this.fetchImage(url);
        const target = targets.get(tier)!;
        await mkdir(dirname(target), { recursive: true });
        const part = `${target}.part`;
        await writeFile(part, bytes);
        await rename(part, target);
        if (COVER_TIERS.indexOf(tier) < needed)
          this.rememberMiss(album.id, COVER_TIERS[needed]);
        return target;
      } catch (err) {
        misses.push(`${url}: ${reason(err)}`);
      }
    }
    this.rememberMiss(album.id, COVER_TIERS[needed]);
    // Spec 138, REQ-4
    const fallback = await this.largestStagedBelow(targets, needed);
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

  private async largestStagedBelow(
    targets: Map<CoverTier, string>,
    needed: number,
  ): Promise<string | null> {
    for (const tier of COVER_TIERS.slice(0, needed).reverse()) {
      const staged = targets.get(tier)!;
      if (await this.exists(staged)) return staged;
    }
    return null;
  }

  private rememberMiss(albumId: number, tier: CoverTier): void {
    const previous = this.missedTiers.get(albumId);
    if (
      previous === undefined ||
      COVER_TIERS.indexOf(tier) > COVER_TIERS.indexOf(previous)
    ) {
      this.missedTiers.set(albumId, tier);
    }
  }

  // Spec 128, NFR-3; Spec 138, REQ-5
  async drop(albumId: number): Promise<void> {
    this.missedTiers.delete(albumId);
    const names = [
      ...COVER_TIERS.map((tier) => stagedCoverPath(albumId, tier)),
      legacyStagedCoverPath(albumId),
    ];
    for (const name of names) {
      try {
        await this.files.deleteFile(name);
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

  private async exists(path: string): Promise<boolean> {
    try {
      return (await stat(path)).size > 0;
    } catch {
      return false;
    }
  }
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
