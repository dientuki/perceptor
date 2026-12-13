import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { isYoutubeNetscapeCookies } from './netscape-cookies';
import { YoutubeCookiesStatus } from './entities/youtube-cookies-status.entity';

export const YOUTUBE_COOKIES_KEY = 'youtube_cookies';
export const YOUTUBE_COOKIES_UPLOADED_AT_KEY = 'youtube_cookies_uploaded_at';

// Spec 126, REQ-14
@Injectable()
export class YoutubeCookiesService {
  constructor(private readonly prisma: PrismaService) {}

  async status(): Promise<YoutubeCookiesStatus> {
    const rows = await this.prisma.setting.findMany({
      where: {
        key: { in: [YOUTUBE_COOKIES_KEY, YOUTUBE_COOKIES_UPLOADED_AT_KEY] },
      },
    });
    const value = (key: string) =>
      rows.find((row) => row.key === key)?.value ?? '';
    const uploadedAt = value(YOUTUBE_COOKIES_UPLOADED_AT_KEY);
    const parsed = uploadedAt === '' ? null : new Date(uploadedAt);
    return {
      configured: value(YOUTUBE_COOKIES_KEY) !== '',
      uploadedAt:
        parsed !== null && !Number.isNaN(parsed.getTime()) ? parsed : null,
    };
  }

  async set(content: string): Promise<YoutubeCookiesStatus> {
    if (!isYoutubeNetscapeCookies(content)) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_COOKIES);
    }
    await this.write(content, new Date().toISOString());
    return this.status();
  }

  async clear(): Promise<YoutubeCookiesStatus> {
    await this.write('', '');
    return this.status();
  }

  async read(): Promise<string | null> {
    const row = await this.prisma.setting.findUnique({
      where: { key: YOUTUBE_COOKIES_KEY },
    });
    return row && row.value !== '' ? row.value : null;
  }

  async isConfigured(): Promise<boolean> {
    return (await this.read()) !== null;
  }

  private async write(content: string, uploadedAt: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.setting.upsert({
        where: { key: YOUTUBE_COOKIES_KEY },
        update: { value: content },
        create: { key: YOUTUBE_COOKIES_KEY, value: content },
      }),
      this.prisma.setting.upsert({
        where: { key: YOUTUBE_COOKIES_UPLOADED_AT_KEY },
        update: { value: uploadedAt },
        create: { key: YOUTUBE_COOKIES_UPLOADED_AT_KEY, value: uploadedAt },
      }),
    ]);
  }
}
