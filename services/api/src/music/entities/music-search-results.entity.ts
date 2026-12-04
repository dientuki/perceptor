import { ObjectType, Field } from '@nestjs/graphql';
import { MusicArtistSearchResult } from './music-artist-search-result.entity';
import { MusicAlbumSearchResult } from './music-album-search-result.entity';

// Spec 125, REQ-4
@ObjectType()
export class MusicSearchResults {
  @Field(() => [MusicArtistSearchResult])
  artists: MusicArtistSearchResult[];

  @Field(() => [MusicAlbumSearchResult])
  albums: MusicAlbumSearchResult[];
}
