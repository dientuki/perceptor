import { Resolver, Query, Mutation, Args, Int, Float } from '@nestjs/graphql';
import { MusicLoudnessOutcome } from '@prisma/client';
import { AllowService } from '@/auth/decorators/allow-service.decorator';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicTrackDownloadDetails } from './entities/music-track-download-details.entity';
import { MusicCandidateInput } from './dto/music-candidate.input';
import { MusicFileCoverInput } from './dto/music-file-cover.input';
import { MusicReportsService } from './music-reports.service';
import { MusicConversionService } from './music-conversion.service';
import { MusicConvertDetails } from './entities/music-convert-details.entity';
import { MusicFilingService } from './music-filing.service';
import { MusicFileDetails } from './entities/music-file-details.entity';
import './entities/music-album-gain.entity';
import { MusicDiscVideoService } from './music-disc-video.service';
import { MusicDiscVideoDownloadDetails } from './entities/music-disc-video-download-details.entity';

function assertService(principal: AuthPrincipal): void {
  if (principal.type !== 'service') {
    throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
  }
}

// Spec 126, REQ-12 NFR-3 NFR-4
@Resolver()
export class MusicServiceResolver {
  constructor(
    private readonly reports: MusicReportsService,
    private readonly conversion: MusicConversionService,
    private readonly filing: MusicFilingService,
    private readonly discVideos: MusicDiscVideoService,
  ) {}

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
    description:
      'Service principal only. Returns how many tracks were requeued (NFR-3).',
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
    @Args('candidates', { type: () => [MusicCandidateInput] })
    candidates: MusicCandidateInput[],
    @Args('chosenVideoId', { type: () => String, nullable: true })
    chosenVideoId: string | null,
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
      description:
        'As yt-dlp reports the downloaded format: `ext` (e.g. webm, m4a).',
    })
    container: string,
    @Args('codec', {
      type: () => String,
      description: "yt-dlp's `acodec` (e.g. opus, mp4a.40.2).",
    })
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
    return this.reports.downloaded(
      id,
      relativePath,
      container,
      codec,
      bitrateKbps ?? null,
      durationMs,
    );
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

  // Spec 127, REQ-8 REQ-13 AC-13
  @AllowService()
  @Query(() => MusicConvertDetails, {
    name: 'musicConvertDetails',
    description: 'Service-only.',
  })
  musicConvertDetails(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicConvertDetails> {
    assertService(principal);
    return this.conversion.details(id);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicConvertStarted',
    description:
      'Service-only. The worker took the job; the row reads as running.',
  })
  musicConvertStarted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.conversion.started(id);
  }

  // Spec 127, REQ-9 NFR-3
  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicTrackConverted',
    description:
      'Service-only. The final file is in place and the downloaded one deleted (REQ-9).',
  })
  musicTrackConverted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('relativePath', {
      type: () => String,
      description:
        'Relative to the directory of `inputPath` (normally just the file name).',
    })
    relativePath: string,
    @Args('conversion', {
      type: () => String,
      description: 'CONVERTED, REMUXED or KEPT.',
    })
    conversion: string,
    @Args('container', {
      type: () => String,
      description:
        "ffprobe's format name of the final file, e.g. ogg, flac, mp3, mov.",
    })
    container: string,
    @Args('codec', {
      type: () => String,
      description: "ffprobe's codec_name, e.g. opus, flac, mp3, aac.",
    })
    codec: string,
    @Args('bitrateKbps', { type: () => Int, nullable: true })
    bitrateKbps: number | null,
    @Args('durationMs', { type: () => Int, nullable: true })
    durationMs: number | null,
    @Args('sourceCodec', {
      type: () => String,
      nullable: true,
      description:
        'Codec of the downloaded input, as ffprobe names it (`mp3`, `opus`, `flac`, `aac`, …).',
    })
    sourceCodec: string | null,
    @Args('sourceBitrateKbps', {
      type: () => Int,
      nullable: true,
      description:
        'Average bitrate of the downloaded input, kbit/s. Null for a lossless source.',
    })
    sourceBitrateKbps: number | null,
    @Args('sourceBitrateMode', {
      type: () => String,
      nullable: true,
      description:
        "`CBR` or `VBR` when the input declares it; null when it does not (api applies REQ-3's codec default).",
    })
    sourceBitrateMode: string | null,
    @Args('sourceBitDepth', {
      type: () => Int,
      nullable: true,
      description: 'Bits per sample of a lossless input; null for lossy.',
    })
    sourceBitDepth: number | null,
    @Args('sourceSampleRateHz', {
      type: () => Int,
      nullable: true,
      description: 'Sample rate of the input in Hz.',
    })
    sourceSampleRateHz: number | null,
  ): Promise<boolean> {
    assertService(principal);
    return this.conversion.converted(
      id,
      relativePath,
      conversion,
      container,
      codec,
      bitrateKbps ?? null,
      durationMs ?? null,
      {
        sourceCodec,
        sourceBitrateKbps,
        sourceBitrateMode,
        sourceBitDepth,
        sourceSampleRateHz,
      },
    );
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicConvertFailed',
    description:
      'Service-only. The downloaded file is left untouched (REQ-10).',
  })
  musicConvertFailed(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
    @Args('retryable', { type: () => Boolean }) retryable: boolean,
  ): Promise<boolean> {
    assertService(principal);
    return this.conversion.failed(id, errorKey, retryable);
  }

  // Spec 128, REQ-3 REQ-7 REQ-9 REQ-10 NFR-1
  @AllowService()
  @Query(() => MusicFileDetails, {
    name: 'musicFileDetails',
    description: 'Service-only.',
  })
  musicFileDetails(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicFileDetails> {
    assertService(principal);
    return this.filing.details(id);
  }

  // Spec 128, NFR-4 NFR-5
  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicFileStarted',
    description:
      'Service-only. The worker took the filing job; the row reads as running.',
  })
  musicFileStarted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.filing.started(id);
  }

  // Spec 128, REQ-2 REQ-10 REQ-11 NFR-5
  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicTrackFiled',
    description:
      'Service-only. The file is in the library (or an existing one was kept: `adopted`, REQ-10).\n`api` then deletes the converted input from the downloads root; the worker never does.',
  })
  musicTrackFiled(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('relativePath', {
      type: () => String,
      description: 'Relative to `outputRoot`, extension included.',
    })
    relativePath: string,
    @Args('adopted', { type: () => Boolean }) adopted: boolean,
    // Spec 178, REQ-1 NFR-1
    @Args('loudness', {
      type: () => MusicLoudnessOutcome,
      nullable: true,
      description:
        'Null when `adopted` is true. Null otherwise reads as not measured.',
    })
    loudness: MusicLoudnessOutcome | null | undefined,
    // Spec 182, REQ-3 NFR-3
    @Args('cover', { type: () => MusicFileCoverInput, nullable: true })
    cover: MusicFileCoverInput | null | undefined,
  ): Promise<boolean> {
    assertService(principal);
    return this.filing.filed(
      id,
      relativePath,
      adopted,
      loudness ?? null,
      cover ?? null,
    );
  }

  // Spec 128, REQ-2 NFR-5
  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicFileFailed',
    description:
      'Service-only. Nothing was written to the library; the converted input is untouched.',
  })
  musicFileFailed(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
    @Args('retryable', { type: () => Boolean }) retryable: boolean,
  ): Promise<boolean> {
    assertService(principal);
    return this.filing.failed(id, errorKey, retryable);
  }

  // Spec 162, REQ-8 NFR-4
  @AllowService()
  @Query(() => MusicDiscVideoDownloadDetails, {
    name: 'musicDiscVideoDownloadDetails',
    description: 'Service only.',
  })
  musicDiscVideoDownloadDetails(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicDiscVideoDownloadDetails> {
    assertService(principal);
    return this.discVideos.details(id);
  }

  @AllowService()
  @Mutation(() => Boolean, {
    name: 'musicDiscVideoDownloadStarted',
    description:
      'Service only, all idempotent and answered error.music.download_gone once cancelled or deleted.',
  })
  musicDiscVideoDownloadStarted(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.discVideos.started(id);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicDiscVideoDownloadProgress' })
  musicDiscVideoDownloadProgress(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('progress', { type: () => Float }) progress: number,
  ): Promise<boolean> {
    assertService(principal);
    return this.discVideos.progress(id, progress);
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicDiscVideoDownloaded' })
  musicDiscVideoDownloaded(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('relativePath', { type: () => String }) relativePath: string,
    @Args('container', { type: () => String }) container: string,
    @Args('codec', { type: () => String }) codec: string,
    @Args('bitrateKbps', { type: () => Int, nullable: true })
    bitrateKbps: number | null,
    @Args('durationMs', { type: () => Int, nullable: true })
    durationMs: number | null,
  ): Promise<boolean> {
    assertService(principal);
    return this.discVideos.downloaded(
      id,
      relativePath,
      container,
      codec,
      bitrateKbps ?? null,
      durationMs ?? null,
    );
  }

  @AllowService()
  @Mutation(() => Boolean, { name: 'musicDiscVideoDownloadFailed' })
  musicDiscVideoDownloadFailed(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
    @Args('errorKey', { type: () => String }) errorKey: string,
    @Args('retryable', { type: () => Boolean }) retryable: boolean,
  ): Promise<boolean> {
    assertService(principal);
    return this.discVideos.failed(id, errorKey, retryable);
  }
}
