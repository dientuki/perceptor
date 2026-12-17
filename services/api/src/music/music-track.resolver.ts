import { Resolver, ResolveField, Parent, Int, Context } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicLibraryPathsService } from '@/music-acquisition/music-library-paths.service';
import { MusicLibraryService } from './music-library.service';
import { MusicTrack } from './entities/music-track.entity';
import { MusicTrackArtist } from './entities/music-track-artist.entity';

const ADMIN_MEMO_KEY = 'musicTrackAdminMemo';

// Spec 126, REQ-5 REQ-6
@Resolver(() => MusicTrack)
export class MusicTrackResolver {
  constructor(
    private readonly library: MusicLibraryService,
    private readonly libraryPaths: MusicLibraryPathsService,
  ) {}

  @ResolveField(() => String, { nullable: true })
  async audioContainer(@Parent() track: MusicTrack) {
    if (track.audioContainer !== undefined) return track.audioContainer;
    return (await this.library.trackFileFacts(track.id)).audioContainer;
  }

  @ResolveField(() => String, { nullable: true })
  async audioCodec(@Parent() track: MusicTrack) {
    if (track.audioCodec !== undefined) return track.audioCodec;
    return (await this.library.trackFileFacts(track.id)).audioCodec;
  }

  @ResolveField(() => Int, { nullable: true })
  async audioBitrateKbps(@Parent() track: MusicTrack) {
    if (track.audioBitrateKbps !== undefined) return track.audioBitrateKbps;
    return (await this.library.trackFileFacts(track.id)).audioBitrateKbps;
  }

  @ResolveField(() => DownloadError, { nullable: true })
  async lastError(@Parent() track: MusicTrack) {
    if (track.lastError !== undefined) return track.lastError;
    return (await this.library.trackFileFacts(track.id)).lastError;
  }

  @ResolveField(() => String, {
    nullable: true,
    description:
      'Where the file the track holds was downloaded from: YOUTUBE, TORRENT or, since 147, UPLOAD. Null while no file exists\nor for a track adopted from the library.',
  })
  async source(@Parent() track: MusicTrack): Promise<string | null> {
    if (track.source !== undefined) return track.source;
    return (await this.library.trackFileFacts(track.id)).source;
  }

  // Spec 127, REQ-3 REQ-9
  @ResolveField(() => String, {
    nullable: true,
    description:
      'How the current file reached its final format: CONVERTED, REMUXED or KEPT. Null while no final\nfile exists. Admin-only; null for other callers.',
  })
  async audioConversion(
    @Parent() track: MusicTrack,
    @CurrentUser() principal: AuthPrincipal,
    @Context() context: Record<string, unknown>,
  ): Promise<string | null> {
    if (!(await this.callerIsAdmin(principal, context))) return null;
    if (track.conversion !== undefined) return track.conversion;
    return (await this.library.trackFileFacts(track.id)).conversion;
  }

  // Spec 154, REQ-10
  @ResolveField(() => [MusicTrackArtist], {
    description:
      'Separated artists of the track, credit order (REQ-10). The hand list while one is stored (173 REQ-5).',
  })
  async artists(@Parent() track: MusicTrack) {
    if (track.artists !== undefined) return track.artists;
    return this.library.trackArtistsOf(track.id);
  }

  // Spec 173, REQ-5
  @ResolveField(() => Boolean, {
    description: 'True while the track has a hand artist list (REQ-5).',
  })
  async artistsEdited(@Parent() track: MusicTrack) {
    if (track.artistsEdited !== undefined) return track.artistsEdited;
    return this.library.trackArtistsEdited(track.id);
  }

  // Spec 173, REQ-2 REQ-6
  @ResolveField(() => [MusicTrackArtist], {
    description:
      "The catalog's separated credits, whatever the hand list says (REQ-2, REQ-6). On a compilation, `154`'s links. On any other album, each separated credit, linked to the album artist's row when its name equals that row's catalog name (case-insensitive), a plain name otherwise. A track with no separated credit yields the album artist alone.",
  })
  async catalogArtists(@Parent() track: MusicTrack) {
    if (track.catalogArtists !== undefined) return track.catalogArtists;
    return this.library.catalogArtistsOf(track.id);
  }

  // Spec 128, REQ-13
  @ResolveField(() => String, {
    nullable: true,
    description:
      'Host path of the filed or adopted file. Admin-only; null for other callers and while the track\nhas no file in the library.',
  })
  async libraryPath(
    @Parent() track: MusicTrack,
    @CurrentUser() principal: AuthPrincipal,
    @Context() context: Record<string, unknown>,
  ): Promise<string | null> {
    if (!(await this.callerIsAdmin(principal, context))) return null;
    const filePath =
      track.filePath !== undefined
        ? track.filePath
        : await this.library.trackFilePath(track.id);
    return this.libraryPaths.hostPath(filePath);
  }

  private callerIsAdmin(
    principal: AuthPrincipal,
    context: Record<string, unknown>,
  ): Promise<boolean> {
    if (principal?.type !== 'user') return Promise.resolve(false);
    let memo = context[ADMIN_MEMO_KEY] as
      Map<string, Promise<boolean>> | undefined;
    if (!memo) {
      memo = new Map();
      context[ADMIN_MEMO_KEY] = memo;
    }
    let cached = memo.get(principal.id);
    if (!cached) {
      cached = this.library.isAdmin(principal.id);
      memo.set(principal.id, cached);
    }
    return cached;
  }
}
