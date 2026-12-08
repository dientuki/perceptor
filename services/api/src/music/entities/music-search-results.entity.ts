import { ObjectType, Field } from '@nestjs/graphql';
import { MusicArtistSearchResult } from './music-artist-search-result.entity';
import { MusicAlbumSearchResult } from './music-album-search-result.entity';
import { MusicCatalogSource } from './music-catalog.enum';

// Spec 125, REQ-4
@ObjectType()
export class MusicSearchResults {
  @Field(() => [MusicArtistSearchResult])
  artists: MusicArtistSearchResult[];

  @Field(() => [MusicAlbumSearchResult])
  albums: MusicAlbumSearchResult[];

  // Spec 140, REQ-6 NFR-2
  @Field(() => [MusicCatalogSource], {
    description: 'Enabled sources that failed or timed out for this search.',
  })
  unavailableSources: MusicCatalogSource[];
}
