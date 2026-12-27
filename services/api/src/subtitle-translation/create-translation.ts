import { Prisma, SubtitleTranslation } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import type { TargetRef } from '@/subtitle-embed/subtitle-embed.service';
import { NON_TERMINAL_TRANSLATION_STATUSES } from './constants';

export function targetColumn(ref: TargetRef) {
  return ref.kind === 'movie' ? { movieId: ref.id } : { episodeId: ref.id };
}

function busy() {
  return i18nError.conflict(ERROR_KEYS.SUBTITLE_TRANSLATION_BUSY);
}

export async function assertNotTranslating(
  prisma: Pick<PrismaService, 'subtitleTranslation'>,
  ref: TargetRef,
): Promise<void> {
  const inFlight = await prisma.subtitleTranslation.count({
    where: {
      ...targetColumn(ref),
      status: { in: [...NON_TERMINAL_TRANSLATION_STATUSES] },
    },
  });
  if (inFlight > 0) throw busy();
}

// Spec 105, REQ-10
export async function createTranslation(
  prisma: PrismaService,
  ref: TargetRef,
  data: Omit<
    Prisma.SubtitleTranslationUncheckedCreateInput,
    'movieId' | 'episodeId'
  >,
): Promise<SubtitleTranslation> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await assertNotTranslating(tx, ref);
        return tx.subtitleTranslation.create({
          data: { ...data, ...targetColumn(ref) },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2034'
    ) {
      throw busy();
    }
    throw error;
  }
}
