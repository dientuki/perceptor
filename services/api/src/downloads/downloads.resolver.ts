import { Resolver, Query, Mutation, Args, Int } from '@nestjs/graphql';
import { DownloadsService } from '@/downloads/downloads.service';
import { Download } from '@/downloads/entities/download.entity';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

@Resolver()
export class DownloadsResolver {
  constructor(private readonly downloadsService: DownloadsService) {}

  // Called with the machine credential from the qBittorrent AutoRun hook,
  // not the worker — same SERVICE_TOKEN, different caller.
  @AllowService()
  @Mutation(() => String, {
    name: 'torrentCompleted',
    description: 'Aviso del cliente de torrents de que una descarga terminó',
  })
  torrentCompleted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('infoHash') infoHash: string,
  ): Promise<string> {
    // Spec 135, REQ-1
    assertService(principal);
    return this.downloadsService.handleHookCompletion(infoHash);
  }

  // Spec 022, REQ-17
  @Query(() => [Download], { name: 'movieDownloads' })
  async movieDownloads(
    @Args('movieId', { type: () => Int }) movieId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download[]> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.movieDownloads(movieId, userId);
  }

  @Query(() => [Download], { name: 'showDownloads' })
  async showDownloads(
    @Args('showId', { type: () => Int }) showId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download[]> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.showDownloads(showId, userId);
  }

  @Query(() => [Download], { name: 'downloads' })
  async downloads(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download[]> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.downloads(userId);
  }

  @Query(() => Int, { name: 'activeDownloadCount' })
  async activeDownloadCount(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<number> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.activeDownloadCount(userId);
  }

  @Mutation(() => Download, {
    name: 'downloadStart',
    description:
      'Reanuda un torrent en el cliente de torrents (resume, no force start)',
  })
  async downloadStart(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.downloadStart(mediaSourceId, userId);
  }

  @Mutation(() => Download, {
    name: 'downloadStop',
    description: 'Detiene un torrent en el cliente de torrents',
  })
  async downloadStop(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.downloadStop(mediaSourceId, userId);
  }

  // Not downloadRemove: this is the user-facing sibling — ownership-scoped,
  // no deleteFiles argument, always deletes files, returns a boolean. See
  // ../../../docs/spec/features/022-download-status-tags/spec.md § GraphQL
  // Contract Delta notes for why the two must never be implemented in terms
  // of each other's arguments.
  @Mutation(() => Boolean, {
    name: 'downloadDelete',
    description:
      'Borra un torrent del cliente de torrents junto con sus archivos, y su fila',
  })
  async downloadDelete(
    @Args('mediaSourceId', { type: () => Int }) mediaSourceId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<boolean> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.downloadDelete(mediaSourceId, userId);
  }

  // Spec 095, REQ-11
  @Mutation(() => Download, {
    name: 'encodeJobStart',
    description: 'Reintenta la codificación de un solo archivo con error',
  })
  async encodeJobStart(
    @Args('processJobId', { type: () => Int }) processJobId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.encodeJobStart(processJobId, userId);
  }

  // Spec 097, REQ-11
  @Mutation(() => Download, {
    name: 'encodeJobStop',
    description:
      'Pausa un archivo de una fuente: cancela su codificación y lo deja detenido',
  })
  async encodeJobStop(
    @Args('processJobId', { type: () => Int }) processJobId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.encodeJobStop(processJobId, userId);
  }

  // Spec 095, REQ-12
  @Mutation(() => Download, {
    name: 'encodeJobDiscard',
    description:
      'Descarta un archivo de una fuente: cancela su codificación y borra su entrada',
  })
  async encodeJobDiscard(
    @Args('processJobId', { type: () => Int }) processJobId: number,
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<Download> {
    const userId = principal.type === 'user' ? principal.id : '';
    return this.downloadsService.encodeJobDiscard(processJobId, userId);
  }
}
