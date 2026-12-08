import { ParseArrayPipe } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicTorrentScanDetails } from './entities/music-torrent-scan-details.entity';
import { MusicScannedFileInput } from './dto/music-scanned-file.input';
import { MusicTorrentService } from './music-torrent.service';

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

// Spec 131, REQ-7 REQ-8 REQ-9 NFR-3 NFR-4
@Resolver()
export class MusicTorrentServiceResolver {
  constructor(private readonly torrents: MusicTorrentService) {}

  @AllowService()
  @Query(() => MusicTorrentScanDetails, { name: 'musicTorrentScanDetails' })
  musicTorrentScanDetails(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
  ): Promise<MusicTorrentScanDetails> {
    assertService(principal);
    return this.torrents.scanDetails(mediaSourceId);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicTorrentScanStarted',
    description: 'Service principal only.',
  })
  musicTorrentScanStarted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.torrents.scanStarted(mediaSourceId);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTorrentScanned' })
  musicTorrentScanned(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @Args(
      'files',
      { type: () => [MusicScannedFileInput] },
      new ParseArrayPipe({ items: MusicScannedFileInput, whitelist: true }),
    )
    files: MusicScannedFileInput[],
  ): Promise<boolean> {
    assertService(principal);
    return this.torrents.scanned(mediaSourceId, files);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTorrentScanFailed' })
  musicTorrentScanFailed(
    @CurrentUser() principal: AuthPrincipal,
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
  ): Promise<boolean> {
    assertService(principal);
    return this.torrents.scanFailed(mediaSourceId, errorKey);
  }
}
