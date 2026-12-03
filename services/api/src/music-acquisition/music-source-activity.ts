import { SourceStatus } from '@prisma/client';

export const UNFINISHED_ROW_STATUSES: SourceStatus[] = [
  'PENDING',
  'QUEUED',
  'DOWNLOADING',
  'PAUSED',
];

// Spec 131, REQ-5
export const ACTIVE_ROW_WHERE = {
  discardedAt: null,
  OR: [
    { status: { in: UNFINISHED_ROW_STATUSES } },
    { status: 'READY' as SourceStatus, filedAt: null },
  ],
};
