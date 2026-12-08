import { Injectable } from '@nestjs/common';
import { normalize } from 'node:path';
import { CronTime } from 'cron';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { LanguagesService } from '@/languages/languages.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { SettingInput } from './dto/setting.input';
import {
  getSettingCatalogEntry,
  MASKED_SETTING_KEYS,
  STORED_SETTING_MASK,
} from './settings.catalog';
import { isFolderName } from './folder-name';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaRootsService: MediaRootsService,
    private readonly languagesService: LanguagesService,
  ) {}

  async findAll() {
    return this.prisma.setting.findMany({ orderBy: { key: 'asc' } });
  }

  async getMap(): Promise<Record<string, string>> {
    const settings = await this.findAll();
    return settings.reduce<Record<string, string>>((map, setting) => {
      map[setting.key] = setting.value;
      return map;
    }, {});
  }

  async updateMany(entries: SettingInput[]) {
    const normalizedEntries: SettingInput[] = [];

    for (const entry of entries) {
      const catalogEntry = getSettingCatalogEntry(entry.key);
      if (!catalogEntry) {
        throw i18nError.badRequest(ERROR_KEYS.SETTING_NOT_EDITABLE, { key: entry.key });
      }

      // Spec 140, NFR-6
      if (MASKED_SETTING_KEYS.has(entry.key) && entry.value === STORED_SETTING_MASK) {
        continue;
      }

      // `SettingInput.value` only guarantees a string now (029: relaxed from
      // @IsNotEmpty() so `default_languages` can be cleared) — the emptiness
      // rule moves here, per kind. `languages` is the one kind where "" is a
      // legitimate value (the empty list), so it is excluded from this check.
      if (
        (catalogEntry.kind === 'path' || catalogEntry.kind === 'enum' || catalogEntry.kind === 'int') &&
        entry.value === ''
      ) {
        throw i18nError.badRequest(ERROR_KEYS.VALIDATION_SETTING_VALUE_REQUIRED);
      }

      if (catalogEntry.kind === 'path') {
        await this.mediaRootsService.resolveFromRoot(catalogEntry.rootId!, entry.value);
        normalizedEntries.push({ key: entry.key, value: normalize(entry.value) });
        continue;
      }

      if (catalogEntry.kind === 'boolean' && entry.value !== 'true' && entry.value !== 'false') {
        throw i18nError.badRequest(ERROR_KEYS.SETTING_EXPECTED_BOOLEAN, { key: entry.key });
      }

      if (catalogEntry.kind === 'int' && !/^\d+$/.test(entry.value)) {
        throw i18nError.badRequest(ERROR_KEYS.SETTING_EXPECTED_INT, { key: entry.key });
      }

      // Spec 138, NFR-2
      if (catalogEntry.kind === 'int' && (catalogEntry.min !== undefined || catalogEntry.max !== undefined)) {
        const value = Number(entry.value);
        if (
          (catalogEntry.min !== undefined && value < catalogEntry.min) ||
          (catalogEntry.max !== undefined && value > catalogEntry.max)
        ) {
          throw i18nError.badRequest(ERROR_KEYS.SETTING_OUT_OF_RANGE, {
            key: entry.key,
            min: catalogEntry.min ?? '',
            max: catalogEntry.max ?? '',
          });
        }
      }

      if (catalogEntry.kind === 'enum' && !catalogEntry.options!.includes(entry.value)) {
        throw i18nError.badRequest(ERROR_KEYS.SETTING_EXPECTED_ENUM, {
          key: entry.key,
          options: catalogEntry.options!.join(', '),
        });
      }

      if (catalogEntry.kind === 'enum_list') {
        const options = catalogEntry.options!;
        const ids = [
          ...new Set(
            entry.value
              .split(',')
              .map((id) => id.trim())
              .filter((id) => id.length > 0),
          ),
        ];

        if (ids.some((id) => !options.includes(id))) {
          throw i18nError.badRequest(ERROR_KEYS.SETTING_EXPECTED_ENUM_LIST, {
            key: entry.key,
            options: options.join(', '),
          });
        }

        normalizedEntries.push({
          key: entry.key,
          value: options.filter((option) => ids.includes(option)).join(','),
        });
        continue;
      }

      if (catalogEntry.kind === 'folder_name' && !isFolderName(entry.value)) {
        throw i18nError.badRequest(ERROR_KEYS.SETTING_EXPECTED_FOLDER_NAME, { key: entry.key });
      }

      if (catalogEntry.kind === 'cron') {
        try {
          new CronTime(entry.value);
        } catch {
          throw i18nError.badRequest(ERROR_KEYS.SETTING_EXPECTED_CRON, { key: entry.key });
        }
      }

      if (catalogEntry.kind === 'languages') {
        // Split, trim, and drop empty segments *before* validating — "es,,en"
        // or a trailing comma must never reach resolveLanguageIds as an
        // empty-string code, which would either throw a confusing
        // "unavailable ''" or, worse, silently normalize into a value the
        // encode merge later reads as a language that doesn't exist.
        const codes = entry.value
          .split(',')
          .map((code) => code.trim())
          .filter((code) => code.length > 0);

        await this.languagesService.validateAndResolveLanguageIds(codes);
        normalizedEntries.push({ key: entry.key, value: codes.join(',') });
        continue;
      }

      normalizedEntries.push(entry);
    }

    for (const entry of normalizedEntries) {
      await this.prisma.setting.upsert({
        where: { key: entry.key },
        update: { value: entry.value },
        create: { key: entry.key, value: entry.value },
      });
    }

    return this.findAll();
  }
}
