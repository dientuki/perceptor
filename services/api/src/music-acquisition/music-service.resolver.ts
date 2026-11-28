import { Resolver, Query, Mutation, Args, Int, Float } from '@nestjs/graphql';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicTrackDownloadDetails } from './entities/music-track-download-details.entity';
import { MusicCandidateInput } from './dto/music-candidate.input';
import { MusicReportsService } from './music-reports.service';

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

// Spec 126, REQ-12 NFR-3 NFR-4
@Resolver()
export class MusicServiceResolver {
  constructor(private readonly reports: MusicReportsService) {}

  @AllowService()
  @Query(() => MusicTrackDownloadDetails, { name: 'musicTrackDownloadDetails' })
  musicTrackDownloadDetails(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicTrackDownloadDetails> {
    assertService(principal);
    return this.reports.details(id);
  }

  @AllowService()
  @Mutation(() => Int, {
    name: 'musicServiceStarted',
    description: 'Service principal only. Returns how many tracks were requeued (NFR-3).',
  })
  musicServiceStarted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('ytDlpVersion', { type: () => String }) ytDlpVersion: string,
  ): Promise<number> {
    assertService(principal);
    return this.reports.serviceStarted(ytDlpVersion);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTrackMatched' })
  musicTrackMatched(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('candidates', { type: () => [MusicCandidateInput] }) candidates: MusicCandidateInput[],
    @Args('chosenVideoId', { type: () => String, nullable: true }) chosenVideoId: string | null,
  ): Promise<boolean> {
    assertService(principal);
    return this.reports.matched(id, candidates, chosenVideoId ?? null);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTrackDownloadStarted' })
  musicTrackDownloadStarted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.reports.started(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTrackDownloadProgress' })
  musicTrackDownloadProgress(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('progress', { type: () => Float }) progress: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.reports.progress(id, progress);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTrackDownloaded' })
  musicTrackDownloaded(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('relativePath', {
      type: () => String,
      description:
        'Relative to `outputDir` from the job details (normally just the file name); api stores it relative to the downloads root.',
    })
    relativePath: string,
    @Args('container', {
      type: () => String,
      description: 'As yt-dlp reports the downloaded format: `ext` (e.g. webm, m4a).',
    })
    container: string,
    @Args('codec', { type: () => String, description: "yt-dlp's `acodec` (e.g. opus, mp4a.40.2)." })
    codec: string,
    @Args('bitrateKbps', {
      type: () => Int,
      nullable: true,
      description: "yt-dlp's `abr`, rounded.",
    })
    bitrateKbps: number | null,
    @Args('durationMs', { type: () => Int }) durationMs: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.reports.downloaded(id, relativePath, container, codec, bitrateKbps ?? null, durationMs);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicTrackDownloadFailed' })
  musicTrackDownloadFailed(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
    @Args('retryable', { type: () => Boolean }) retryable: boolean,
  ): Promise<boolean> {
    assertService(principal);
    return this.reports.failed(id, errorKey, retryable);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicServiceBlocked',
    description: 'Holds the whole queue (REQ-13).',
  })
  musicServiceBlocked(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
  ): Promise<boolean> {
    assertService(principal);
    return this.reports.blocked(id, errorKey);
  }
}
