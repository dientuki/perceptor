// https://www.discogs.com/developers
export interface DiscogsRawArtistCredit {
  id?: number;
  name: string;
  anv?: string;
  join?: string;
}

export interface DiscogsRawTrack {
  position?: string;
  type_?: string;
  title: string;
  duration?: string;
  artists?: DiscogsRawArtistCredit[];
  sub_tracks?: DiscogsRawTrack[];
}

export interface DiscogsRawImage {
  type?: string;
  uri?: string;
  uri150?: string;
}

export interface DiscogsRawFormat {
  name?: string;
  descriptions?: string[];
}

export interface DiscogsRawArtist {
  id: number;
  name: string;
  uri?: string;
}

export interface DiscogsRawAlbum {
  id: number;
  title: string;
  year?: number;
  main_release?: number;
  released?: string;
  uri?: string;
  artists?: DiscogsRawArtistCredit[];
  genres?: string[];
  styles?: string[];
  formats?: DiscogsRawFormat[];
  identifiers?: { type?: string; value?: string }[];
  images?: DiscogsRawImage[];
  tracklist?: DiscogsRawTrack[];
}

export interface DiscogsRawSearchResult {
  id: number;
  type?: string;
  master_id?: number;
  title: string;
  year?: string;
  uri?: string;
  thumb?: string;
  cover_image?: string;
  format?: string[];
  genre?: string[];
  style?: string[];
  barcode?: string[];
}

export interface DiscogsRawSearch {
  results?: DiscogsRawSearchResult[];
}

export interface DiscogsRawArtistRelease {
  id: number;
  type?: string;
  role?: string;
  artist?: string;
  title: string;
  year?: number;
  thumb?: string;
  format?: string;
}

export interface DiscogsRawArtistReleases {
  pagination?: { pages?: number };
  releases?: DiscogsRawArtistRelease[];
}
