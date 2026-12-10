import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@/redis/redis.service';
import { EXHAUSTED, HoldState, isActive, nextHold } from './music-youtube-hold';

export const MUSIC_YOUTUBE_HOLD_KEY = 'music:youtube:hold';

// Spec 149, REQ-4 REQ-6 NFR-1
@Injectable()
export class MusicYoutubeHoldService {
  private readonly logger = new Logger(MusicYoutubeHoldService.name);

  constructor(private readonly redis: RedisService) {}

  async record(now: Date): Promise<HoldState | typeof EXHAUSTED> {
    const next = nextHold((await this.read())?.count ?? 0, now);
    if (next !== EXHAUSTED) {
      await this.redis.set(MUSIC_YOUTUBE_HOLD_KEY, JSON.stringify(next));
    }
    return next;
  }

  async active(now: Date): Promise<boolean> {
    try {
      return isActive(await this.read(), now);
    } catch (err) {
      this.warn('read', err);
      return false;
    }
  }

  async succeeded(): Promise<void> {
    try {
      if (((await this.read())?.count ?? 0) > 0) await this.reset();
    } catch (err) {
      this.warn('read', err);
    }
  }

  async reset(): Promise<void> {
    try {
      await this.redis.del(MUSIC_YOUTUBE_HOLD_KEY);
    } catch (err) {
      this.warn('reset', err);
    }
  }

  private async read(): Promise<HoldState | null> {
    const stored = await this.redis.get(MUSIC_YOUTUBE_HOLD_KEY);
    return stored === null ? null : (JSON.parse(stored) as HoldState);
  }

  private warn(action: string, err: unknown): void {
    this.logger.warn(
      `music YouTube hold ${action} failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}
