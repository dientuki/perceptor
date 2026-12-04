// https://www.theaudiodb.com/free_music_api
export type TadbRawArtist = {
  strArtistLogo?: unknown;
  strArtistThumb?: unknown;
};

export type TadbRawArtistLookup = {
  artists?: TadbRawArtist[] | null;
};
