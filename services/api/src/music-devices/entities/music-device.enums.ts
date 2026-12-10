import { registerEnumType } from '@nestjs/graphql';
import { MusicDeviceRebuildState, MusicDeviceRuleKind } from '@prisma/client';

registerEnumType(MusicDeviceRuleKind, { name: 'MusicDeviceRuleKind' });
registerEnumType(MusicDeviceRebuildState, { name: 'MusicDeviceRebuildState' });

export { MusicDeviceRebuildState, MusicDeviceRuleKind };
