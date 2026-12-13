import { Injectable } from '@nestjs/common';

import { ScheduledTaskHandler } from '../scheduler.registry';
import { ArtistImagesService } from '@/music/artist-images.service';

// Spec 130, REQ-10 REQ-13 NFR-3
@Injectable()
export class RefreshArtistImagesTask implements ScheduledTaskHandler {
  constructor(private readonly images: ArtistImagesService) {}

  async run(): Promise<{ itemsProcessed: number }> {
    const { candidates, checked, failed } = await this.images.recheckDue();

    if (candidates > 0 && failed === candidates) {
      throw new Error(
        `refresh_artist_images: every lookup failed (${failed} artist(s))`,
      );
    }

    return { itemsProcessed: checked };
  }
}
