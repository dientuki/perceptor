import { Injectable, Logger } from '@nestjs/common';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbReleaseDetail } from '@/clients/musicbrainz/types';
import { oweRetag } from '@/music-acquisition/owed-retag';
import { PrismaService } from '@/prisma/prisma.service';
import { needsCreditRepair, planCreditRepair } from './credit-repair-plan';
import { creditedArtistData, jsonStrings } from './rows';
import { parseCreditedArtists } from './track-artists';
import { TrackArtistLinksService } from './track-artist-links.service';

export const CREDIT_REPAIR_DONE_KEY = 'music_credited_artists_repair_done_at';

// Spec 154, REQ-17 NFR-1
@Injectable()
export class MusicCreditRepairService {
  private readonly logger = new Logger(MusicCreditRepairService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly links: TrackArtistLinksService,
  ) {}

  async run(): Promise<void> {
    const done = await this.prisma.setting.findUnique({
      where: { key: CREDIT_REPAIR_DONE_KEY },
    });
    if (done) return;

    const rows = await this.prisma.musicTrack.findMany({
      select: {
        id: true,
        albumId: true,
        discNumber: true,
        position: true,
        recordingMbid: true,
        artistMbids: true,
        creditedArtists: true,
      },
    });
    const byAlbum = new Map<number, typeof rows>();
    for (const row of rows) {
      const credited = parseCreditedArtists(row.creditedArtists);
      if (!needsCreditRepair(jsonStrings(row.artistMbids), credited)) continue;
      byAlbum.set(row.albumId, [...(byAlbum.get(row.albumId) ?? []), row]);
    }

    const albums = await this.prisma.musicAlbum.findMany({
      where: { id: { in: [...byAlbum.keys()] }, editionMbid: { not: null } },
      select: { id: true, editionMbid: true, compilation: true },
      orderBy: { id: 'asc' },
    });
    let failed = 0;
    let repaired = 0;
    const changed: number[] = [];
    for (const album of albums) {
      let release: MbReleaseDetail;
      try {
        release = await this.musicBrainz.release(album.editionMbid!);
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `Album ${album.id}: credit repair could not read release ${album.editionMbid}: ${(error as Error).message}`,
        );
        continue;
      }
      const plan = planCreditRepair(
        byAlbum.get(album.id)!.map((row) => ({
          id: row.id,
          discNumber: row.discNumber,
          position: row.position,
          recordingMbid: row.recordingMbid,
          artistMbids: jsonStrings(row.artistMbids),
          credited: parseCreditedArtists(row.creditedArtists),
        })),
        release.tracks,
      );
      if (plan.length === 0) continue;
      await this.prisma.$transaction(async (tx) => {
        for (const repair of plan) {
          await tx.musicTrack.updateMany({
            where: { id: repair.trackId },
            data: { creditedArtists: creditedArtistData(repair.artists) },
          });
        }
        await oweRetag(tx, [album.id]);
      });
      repaired += plan.length;
      changed.push(album.id);
      if (album.compilation) await this.links.link(album.id);
    }
    this.logger.log(
      `Credit repair: ${repaired} tracks on ${changed.length} albums, ${failed} releases unreadable`,
    );
    if (failed > 0) return;
    await this.prisma.setting.upsert({
      where: { key: CREDIT_REPAIR_DONE_KEY },
      create: { key: CREDIT_REPAIR_DONE_KEY, value: new Date().toISOString() },
      update: {},
    });
  }
}
