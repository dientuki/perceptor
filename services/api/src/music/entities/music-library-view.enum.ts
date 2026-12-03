import { registerEnumType } from '@nestjs/graphql';

export enum MusicLibraryView {
  ARTISTS = 'ARTISTS',
  ALBUMS = 'ALBUMS',
  GENRES = 'GENRES',
}

registerEnumType(MusicLibraryView, { name: 'MusicLibraryView' });
