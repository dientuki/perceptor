import { HttpException } from '@nestjs/common';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';

// Spec 125, NFR-5
export function musicBrainzError(status: number): HttpException {
  if (status === 404) return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_FOUND);
  return i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE);
}
