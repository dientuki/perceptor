import { registerEnumType } from '@nestjs/graphql';
import { MusicCandidateKind } from '@prisma/client';

// Spec 126, REQ-3
registerEnumType(MusicCandidateKind, { name: 'MusicCandidateKind' });

export { MusicCandidateKind };
