import { PrismaService } from '@/prisma/prisma.service';

// Spec 105, REQ-6
export const MODEL_IN_USE_WHERE = {
  inUse: true,
  provider: { enabled: true },
} as const;

export function findModelInUse(prisma: Pick<PrismaService, 'llmModel'>) {
  return prisma.llmModel.findFirst({
    where: MODEL_IN_USE_WHERE,
    select: { id: true, model: true, label: true },
  });
}
