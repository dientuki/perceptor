import { registerEnumType } from '@nestjs/graphql';
import { MusicPlaylistSource } from '@prisma/client';

// Spec 161, GraphQL Contract Delta
registerEnumType(MusicPlaylistSource, { name: 'MusicPlaylistSource' });

export { MusicPlaylistSource };
