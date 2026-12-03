import { registerEnumType } from '@nestjs/graphql';

export enum MusicAlbumSort {
  ARTIST = 'ARTIST',
  TITLE = 'TITLE',
  YEAR = 'YEAR',
}

registerEnumType(MusicAlbumSort, { name: 'MusicAlbumSort' });
