// https://performance-partners.apple.com/search-api
export interface ItunesRawResult {
  wrapperType?: string;
  collectionType?: string;
  kind?: string;
  artistId?: number;
  artistName?: string;
  artistType?: string;
  artistViewUrl?: string;
  artistLinkUrl?: string;
  collectionId?: number;
  collectionName?: string;
  collectionArtistName?: string;
  collectionViewUrl?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  trackId?: number;
  trackCount?: number;
  trackName?: string;
  trackNumber?: number;
  discNumber?: number;
  trackTimeMillis?: number;
}

export interface ItunesRawResponse {
  resultCount: number;
  results: ItunesRawResult[];
}
