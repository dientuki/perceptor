// https://fanart.tv/api-docs/api-v3/
export type FanartRawImage = {
  id?: string;
  url?: unknown;
  likes?: unknown;
};

export type FanartRawArtist = {
  hdmusiclogo?: FanartRawImage[];
  musiclogo?: FanartRawImage[];
  artistthumb?: FanartRawImage[];
};
