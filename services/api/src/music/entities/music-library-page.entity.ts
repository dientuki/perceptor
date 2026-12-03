import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicLibraryView } from './music-library-view.enum';
import { MusicArtist } from './music-artist.entity';
import { MusicAlbum } from './music-album.entity';
import { MusicGenreCount } from './music-genre-count.entity';

// Spec 125, REQ-12
@ObjectType()
export class MusicLibraryPage {
  @Field(() => MusicLibraryView)
  view: MusicLibraryView;

  @Field(() => [MusicArtist], { description: 'Filled for view ARTISTS.' })
  artists: MusicArtist[];

  @Field(() => [MusicAlbum], { description: 'Filled for view ALBUMS.' })
  albums: MusicAlbum[];

  @Field(() => [MusicGenreCount], { description: 'Filled for view GENRES.' })
  genres: MusicGenreCount[];

  @Field(() => Int)
  totalCount: number;

  @Field(() => Int)
  page: number;

  @Field(() => Int)
  pageSize: number;

  @Field(() => Int)
  totalPages: number;
}
