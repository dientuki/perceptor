import { UseGuards } from '@nestjs/common';
import { Resolver, Query, Mutation, Args } from '@nestjs/graphql';
import { AdminGuard } from '@/auth/guards/admin.guard';
import { YoutubeCookiesStatus } from './entities/youtube-cookies-status.entity';
import { YoutubeCookiesService } from './youtube-cookies.service';

// Spec 126, REQ-14
@Resolver()
export class YoutubeCookiesResolver {
  constructor(private readonly cookies: YoutubeCookiesService) {}

  @UseGuards(AdminGuard)
  @Query(() => YoutubeCookiesStatus, {
    name: 'youtubeCookiesStatus',
    description: 'Admin only.',
  })
  youtubeCookiesStatus(): Promise<YoutubeCookiesStatus> {
    return this.cookies.status();
  }

  @UseGuards(AdminGuard)
  @Mutation(() => YoutubeCookiesStatus, {
    name: 'setYoutubeCookies',
    description: 'Admin only. `content` is the whole cookies.txt.',
  })
  setYoutubeCookies(
    @Args('content', { type: () => String }) content: string,
  ): Promise<YoutubeCookiesStatus> {
    return this.cookies.set(content);
  }

  @UseGuards(AdminGuard)
  @Mutation(() => YoutubeCookiesStatus, {
    name: 'clearYoutubeCookies',
    description: 'Admin only. Idempotent.',
  })
  clearYoutubeCookies(): Promise<YoutubeCookiesStatus> {
    return this.cookies.clear();
  }
}
