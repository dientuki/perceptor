import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { applyRockNacionalSafely } from './rock-nacional';
import { MusicCatalogLinkReason, MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { CatalogUrlRef } from '@/clients/musicbrainz/mappers';
import {
  normalizeAlbumTitle,
  normalizeArtistName,
  sameAlbum,
  MatchableAlbum,
} from './catalog/album-match';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicArtistMergeService } from './music-artist-merge.service';
import { isVariousArtistsArtist } from './various-artists-artist';
import { isMusicReleaseGroup } from './release-group-filter';
import { isUniqueViolation, jsonStrings, yearOf } from './rows';
import { rememberArtistCountry } from './artist-country';

const MAX_CANDIDATES = 5;
const MIN_MATCHING_ALBUMS = 2;

// https://www.discogs.com , https://music.apple.com
const ARTIST_PAGES = {
  DISCOGS: 'https://www.discogs.com/artist/',
  ITUNES: 'https://music.apple.com/us/artist/',
} as const;

interface LinkableArtist {
  id: number;
  name: string;
  mbid: string | null;
  source: MusicCatalogSource;
  country: string | null;
}

export function isCatalogNotFound(error: unknown): boolean {
  return (
    error instanceof NotFoundException ||
    (error instanceof CatalogSourceError && error.reason === 'not_found')
  );
}

// Spec 140, REQ-9 REQ-11 NFR-5
@Injectable()
export class MusicCatalogLinkService implements OnModuleInit {
  private readonly logger = new Logger(MusicCatalogLinkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogSourcesService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly merges: MusicArtistMergeService,
  ) {}

  // Spec 168, REQ-8
  onModuleInit(): void {
    this.merges.useLinker(this);
  }

  async link(artistId: number): Promise<boolean> {
    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: artistId },
      select: {
        id: true,
        name: true,
        mbid: true,
        source: true,
        country: true,
        catalogLinks: { select: { source: true, sourceId: true } },
        albums: {
          select: {
            source: true,
            title: true,
            firstReleaseDate: true,
            barcode: true,
            secondaryTypes: true,
          },
        },
      },
    });
    // Spec 140, Amendments 0.5.0
    if (isVariousArtistsArtist(artist)) {
      await this.prisma.musicArtist.update({
        where: { id: artist.id },
        data: { catalogLinksCheckedAt: new Date() },
      });
      return true;
    }
    const linked = new Set(artist.catalogLinks.map((link) => link.source));
    let pending = (await this.catalog.enabledSources()).filter(
      (source) => !linked.has(source),
    );
    let mbid =
      artist.mbid ??
      artist.catalogLinks.find(
        (link) => link.source === MusicCatalogSource.MUSICBRAINZ,
      )?.sourceId ??
      null;
    let complete = true;

    // Spec 142, REQ-3
    const appleId = artist.catalogLinks.find(
      (link) => link.source === MusicCatalogSource.ITUNES,
    )?.sourceId;
    if (
      mbid === null &&
      artist.source === MusicCatalogSource.ITUNES &&
      appleId !== undefined &&
      pending.includes(MusicCatalogSource.MUSICBRAINZ)
    ) {
      try {
        mbid = await this.linkByAppleUrl(artist, appleId);
        if (mbid !== null) {
          pending = pending.filter(
            (source) => source !== MusicCatalogSource.MUSICBRAINZ,
          );
        }
      } catch (error) {
        this.logger.warn(
          `Artist ${artist.id} (${artist.name}): MusicBrainz unreadable: ${(error as Error).message}`,
        );
        return false;
      }
    }

    // Spec 140, REQ-11
    if (mbid !== null && pending.length > 0) {
      let refs: CatalogUrlRef[] = [];
      try {
        refs = await this.musicBrainz.artistUrlRelations(mbid);
      } catch (error) {
        if (!isCatalogNotFound(error)) {
          this.logger.warn(
            `Artist ${artist.id} (${artist.name}): URL relationships unreadable: ${(error as Error).message}`,
          );
          return false;
        }
      }
      const unresolved: MusicCatalogSource[] = [];
      for (const source of pending) {
        if (!(await this.linkByUrl(artist, source, refs)))
          unresolved.push(source);
      }
      pending = unresolved;
    }

    if (pending.length > 0) {
      try {
        const known = await this.knownAlbums(artist, mbid);
        for (const source of pending) {
          try {
            if ((await this.linkByOverlap(artist, source, known)) === 'merged')
              return true;
          } catch (error) {
            complete = false;
            this.logger.warn(
              `Artist ${artist.id} (${artist.name}): ${source} not linked, it failed: ${(error as Error).message}`,
            );
          }
        }
      } catch (error) {
        complete = false;
        this.logger.warn(
          `Artist ${artist.id} (${artist.name}): discography unreadable: ${(error as Error).message}`,
        );
      }
    }

    if (complete) {
      await this.prisma.musicArtist.update({
        where: { id: artist.id },
        data: { catalogLinksCheckedAt: new Date() },
      });
    }
    return complete;
  }

  // Spec 142, REQ-20
  async linkMatchedRelease(artistId: number, mbid: string): Promise<void> {
    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: artistId },
      select: {
        id: true,
        name: true,
        mbid: true,
        source: true,
        country: true,
      },
    });
    if ((await this.isTaken(MusicCatalogSource.MUSICBRAINZ, mbid)) !== null)
      return;
    await this.write(
      artist,
      MusicCatalogSource.MUSICBRAINZ,
      mbid,
      // https://musicbrainz.org
      `https://musicbrainz.org/artist/${mbid}`,
      MusicCatalogLinkReason.DISCOGRAPHY_OVERLAP,
    );
  }

  // Spec 142, REQ-3 NFR-4
  private async linkByAppleUrl(
    artist: LinkableArtist,
    appleId: string,
  ): Promise<string | null> {
    const name = normalizeArtistName(artist.name);
    const namesake = (candidate: { name: string }) =>
      Number(normalizeArtistName(candidate.name) === name);
    const candidates = (
      await this.catalog.searchArtists(
        MusicCatalogSource.MUSICBRAINZ,
        artist.name,
        'background',
      )
    )
      .sort((a, b) => namesake(b) - namesake(a))
      .slice(0, MAX_CANDIDATES);

    const pointing: { sourceId: string; sourceUrl: string | null }[] = [];
    for (const candidate of candidates) {
      let refs: CatalogUrlRef[];
      try {
        refs = await this.musicBrainz.artistUrlRelations(candidate.sourceId);
      } catch (error) {
        if (isCatalogNotFound(error)) continue;
        throw error;
      }
      if (
        refs.some(
          (ref) =>
            ref.source === MusicCatalogSource.ITUNES && ref.id === appleId,
        )
      ) {
        pointing.push(candidate);
      }
    }

    if (pointing.length !== 1) return null;
    const [{ sourceId, sourceUrl }] = pointing;
    if ((await this.isTaken(MusicCatalogSource.MUSICBRAINZ, sourceId)) !== null)
      return null;
    await this.write(
      artist,
      MusicCatalogSource.MUSICBRAINZ,
      sourceId,
      sourceUrl,
      MusicCatalogLinkReason.URL_RELATION,
    );
    return sourceId;
  }

  private async linkByUrl(
    artist: LinkableArtist,
    source: MusicCatalogSource,
    refs: CatalogUrlRef[],
  ): Promise<boolean> {
    for (const ref of refs.filter((candidate) => candidate.source === source)) {
      if ((await this.isTaken(source, ref.id)) !== null) {
        this.logger.log(
          `Artist ${artist.id} (${artist.name}): ${source} ${ref.id} already belongs to another artist`,
        );
        continue;
      }
      await this.write(
        artist,
        source,
        ref.id,
        `${ARTIST_PAGES[ref.source]}${ref.id}`,
        MusicCatalogLinkReason.URL_RELATION,
      );
      return true;
    }
    return false;
  }

  private async knownAlbums(
    artist: LinkableArtist & {
      albums: {
        source: MusicCatalogSource;
        title: string;
        firstReleaseDate: string | null;
        barcode: string | null;
        secondaryTypes: unknown;
      }[];
      catalogLinks: { source: MusicCatalogSource; sourceId: string }[];
    },
    mbid: string | null,
  ): Promise<MatchableAlbum[]> {
    const registered = artist.albums
      .filter((album) =>
        isMusicReleaseGroup(jsonStrings(album.secondaryTypes as string[])),
      )
      .map((album) => ({
        source: album.source,
        title: album.title,
        artistName: artist.name,
        year: yearOf(album.firstReleaseDate),
        barcode: album.barcode,
      }));
    // Spec 140, REQ-11
    const enabled = await this.catalog.enabledSources();
    const discographies =
      mbid !== null
        ? [{ source: MusicCatalogSource.MUSICBRAINZ, sourceId: mbid }]
        : artist.catalogLinks.filter((link) => enabled.includes(link.source));
    const listed: MatchableAlbum[] = [];
    for (const { source, sourceId } of discographies) {
      try {
        const albums = await this.catalog.albumsOfArtist(
          source,
          sourceId,
          'background',
        );
        listed.push(
          ...albums.filter((album) =>
            isMusicReleaseGroup(album.secondaryTypes),
          ),
        );
      } catch (error) {
        if (!isCatalogNotFound(error)) throw error;
      }
    }
    return [...registered, ...listed];
  }

  private async linkByOverlap(
    artist: LinkableArtist,
    source: MusicCatalogSource,
    known: MatchableAlbum[],
  ): Promise<'merged' | void> {
    const label = `Artist ${artist.id} (${artist.name}): ${source}`;
    // Spec 142, REQ-22
    const required =
      artist.source === MusicCatalogSource.SPOTIFY ? 1 : MIN_MATCHING_ALBUMS;
    if (
      new Set(known.map((album) => normalizeAlbumTitle(album.title))).size <
      required
    ) {
      this.logger.log(`${label} not linked, too few albums to compare`);
      return;
    }
    const name = normalizeArtistName(artist.name);
    const namesakes = (
      await this.catalog.searchArtists(source, artist.name, 'background')
    )
      .filter((candidate) => normalizeArtistName(candidate.name) === name)
      .slice(0, MAX_CANDIDATES);

    const passing: { sourceId: string; sourceUrl: string | null }[] = [];
    const heldPassing: { sourceId: string; holderId: number }[] = [];
    for (const candidate of namesakes) {
      const holderId = await this.isTaken(source, candidate.sourceId);
      if (holderId !== null) {
        if (
          holderId !== artist.id &&
          (await this.overlap(source, candidate.sourceId, known)) >= required
        ) {
          heldPassing.push({ sourceId: candidate.sourceId, holderId });
        }
        continue;
      }
      if ((await this.overlap(source, candidate.sourceId, known)) >= required) {
        passing.push(candidate);
      }
    }

    // Spec 168, REQ-1
    if (passing.length === 0 && heldPassing.length === 1) {
      const [{ sourceId, holderId }] = heldPassing;
      const holder = await this.prisma.musicArtist.findUnique({
        where: { id: holderId },
        select: { name: true },
      });
      if (holder !== null && normalizeArtistName(holder.name) === name) {
        const result = await this.merges.merge(
          artist.id,
          holderId,
          `${source} ${sourceId} overlap`,
        );
        if (result.merged) return 'merged';
      } else {
        this.logger.log(
          `${label} ${sourceId} already belongs to artist ${holderId} under another name, not merged`,
        );
      }
    }

    if (passing.length === 1) {
      const [{ sourceId, sourceUrl }] = passing;
      await this.write(
        artist,
        source,
        sourceId,
        sourceUrl,
        MusicCatalogLinkReason.DISCOGRAPHY_OVERLAP,
      );
    } else if (passing.length > 1) {
      this.logger.log(
        `${label} not linked, ambiguous: ${passing.map((candidate) => candidate.sourceId).join(', ')}`,
      );
    } else {
      this.logger.log(
        `${label} not linked, no candidate shares ${required} albums`,
      );
    }
  }

  private async overlap(
    source: MusicCatalogSource,
    sourceId: string,
    known: MatchableAlbum[],
  ): Promise<number> {
    let albums: MatchableAlbum[];
    try {
      albums = await this.catalog.albumsOfArtist(
        source,
        sourceId,
        'background',
      );
    } catch (error) {
      if (isCatalogNotFound(error)) return 0;
      throw error;
    }
    const matched = known.filter((mine) =>
      albums.some((theirs) => sameAlbum(mine, theirs, { withinArtist: true })),
    );
    return new Set(matched.map((album) => normalizeAlbumTitle(album.title)))
      .size;
  }

  // Spec 140, NFR-5
  private async isTaken(
    source: MusicCatalogSource,
    sourceId: string,
  ): Promise<number | null> {
    const link = await this.prisma.musicArtistCatalogLink.findUnique({
      where: { source_sourceId: { source, sourceId } },
      select: { artistId: true },
    });
    return link?.artistId ?? null;
  }

  private async write(
    artist: LinkableArtist,
    source: MusicCatalogSource,
    sourceId: string,
    sourceUrl: string | null,
    linkedBy: MusicCatalogLinkReason,
  ): Promise<void> {
    try {
      await this.prisma.musicArtistCatalogLink.create({
        data: { artistId: artist.id, source, sourceId, sourceUrl, linkedBy },
      });
      this.logger.log(
        `Artist ${artist.id} (${artist.name}): linked to ${source} ${sourceId} by ${linkedBy}`,
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      this.logger.log(
        `Artist ${artist.id} (${artist.name}): ${source} ${sourceId} was linked concurrently`,
      );
      return;
    }
    // Spec 142, REQ-3
    if (
      source === MusicCatalogSource.MUSICBRAINZ &&
      (artist.source === MusicCatalogSource.ITUNES ||
        artist.source === MusicCatalogSource.SPOTIFY) &&
      artist.mbid === null
    ) {
      try {
        await this.prisma.musicArtist.update({
          where: { id: artist.id },
          data: { mbid: sourceId },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        this.logger.log(
          `Artist ${artist.id} (${artist.name}): MBID ${sourceId} belongs to another artist`,
        );
      }
      if (!artist.country) await this.copyCountry(artist, sourceId);
    }
  }

  // Spec 142, REQ-3 REQ-16
  private async copyCountry(
    artist: LinkableArtist,
    mbid: string,
  ): Promise<void> {
    try {
      const { country } = await this.musicBrainz.artist(mbid);
      if (await rememberArtistCountry(this.prisma, artist.id, country)) {
        this.logger.log(
          `Artist ${artist.id} (${artist.name}): country ${country} from MusicBrainz ${mbid}`,
        );
        // Spec 175, REQ-7
        if (country === 'AR') {
          await applyRockNacionalSafely(
            this.prisma,
            this.logger,
            artist.id,
            'all',
          );
        }
      }
    } catch (error) {
      this.logger.warn(
        `Artist ${artist.id} (${artist.name}): country unreadable from MusicBrainz ${mbid}: ${(error as Error).message}`,
      );
    }
  }
}
