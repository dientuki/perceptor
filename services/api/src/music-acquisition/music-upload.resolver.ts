import {
  Args,
  Int,
  Mutation,
  Parent,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicAlbumUploadSession } from './entities/music-album-upload-session.entity';
import { MusicUploadService } from './music-upload.service';
import { MusicReplaceService } from './music-replace.service';

function callerId(principal: AuthPrincipal): string {
  return principal.type === 'user' ? principal.id : '';
}

// Spec 147, REQ-4 REQ-7 REQ-12
@Resolver(() => MusicAlbum)
export class MusicUploadResolver {
  constructor(
    private readonly uploads: MusicUploadService,
    private readonly replacer: MusicReplaceService,
  ) {}

  @Mutation(() => MusicAlbumUploadSession, {
    name: 'startMusicAlbumUpload',
    description:
      'Opens an upload session for the album (REQ-4). Same force rule as the torrent and magnet mutations.',
  })
  startMusicAlbumUpload(
    @Args('albumId', { type: () => Int }) albumId: number,
    @Args('force', { type: () => Boolean, nullable: true, defaultValue: false })
    force: boolean,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbumUploadSession> {
    return this.uploads.start(albumId, force ?? false, callerId(principal));
  }

  @Mutation(() => MusicAlbum, {
    name: 'finishMusicAlbumUpload',
    description:
      'Closes it, replaces the album (REQ-6, REQ-12) and starts the scan (REQ-5). Refused when no file was uploaded, and under REQ-10 conditions, with the session left open.',
  })
  finishMusicAlbumUpload(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicAlbum> {
    return this.uploads.finish(mediaSourceId, callerId(principal));
  }

  @ResolveField(() => Int, {
    description:
      'Tracks holding a library file, filed or adopted: what a replace would delete (REQ-7).',
  })
  async libraryFileCount(@Parent() album: MusicAlbum): Promise<number> {
    return (await this.replacer.counts(album.id)).files;
  }

  @ResolveField(() => Boolean, {
    description:
      'True while the album has an acquisition in flight that a replace would cancel (REQ-7).',
  })
  async acquisitionInFlight(@Parent() album: MusicAlbum): Promise<boolean> {
    return (await this.replacer.counts(album.id)).inFlight;
  }
}
