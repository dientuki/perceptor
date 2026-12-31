import { Resolver, Query, ResolveField } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { EnvironmentService } from './environment.service';
import { EnvironmentInfo } from './entities/environment-info.entity';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { perceptorVersion } from '@/clients/musicbrainz/user-agent';
import { SettingsService } from '@/settings/settings.service';
import { YT_DLP_VERSION_KEY } from '@/music-acquisition/music-reports.service';

// @UseGuards(AdminGuard) per method, not at class level — the
// ffprobe-logs.resolver.ts split (055-environment-panel api/plan.md § Files).
// There is only one method here, so the distinction looks academic; it stays
// consistent with the house convention rather than reintroducing the
// class-level habit `settings.resolver.ts` already warns against.
@Resolver(() => EnvironmentInfo)
export class EnvironmentResolver {
  constructor(
    private readonly environmentService: EnvironmentService,
    private readonly settings: SettingsService,
  ) {}

  @UseGuards(AdminGuard)
  @Query(() => EnvironmentInfo, {
    name: 'environmentInfo',
    description:
      'How this installation is reachable as this container has it loaded: routing mode, domain, the four published-service ports/URLs, and the upload endpoint this container expects — never process.env wholesale, never a fabricated host.',
  })
  environmentInfo(): EnvironmentInfo {
    return this.environmentService.getInfo();
  }

  @ResolveField(() => String, {
    description:
      "The release this api image was built from; 'dev' on a source build.",
  })
  perceptorVersion(): string {
    return perceptorVersion();
  }

  // Spec 126, NFR-5
  @ResolveField(() => String, { nullable: true })
  async ytDlpVersion(): Promise<string | null> {
    const value = (await this.settings.getMap())[YT_DLP_VERSION_KEY];
    return value ? value : null;
  }
}
