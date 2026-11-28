import { Resolver, ResolveField, Parent, Int } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';
import { MusicLibraryService } from './music-library.service';
import { MusicTrack } from './entities/music-track.entity';

// Spec 126, REQ-5 REQ-6
@Resolver(() => MusicTrack)
export class MusicTrackResolver {
  constructor(private readonly library: MusicLibraryService) {}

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
}
