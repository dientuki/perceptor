import { Injectable, Logger } from '@nestjs/common';

export type EmbedSettledListener = (embedId: number) => Promise<void>;

// Spec 105, REQ-13 REQ-19
@Injectable()
export class EmbedSettled {
  private readonly logger = new Logger(EmbedSettled.name);
  private readonly listeners: EmbedSettledListener[] = [];

  on(listener: EmbedSettledListener): void {
    this.listeners.push(listener);
  }

  async emit(embedId: number): Promise<void> {
    for (const listener of this.listeners) {
      try {
        await listener(embedId);
      } catch (error) {
        this.logger.warn(
          `A listener of the settled embed ${embedId} failed: ${String(error)}`,
        );
      }
    }
  }
}
