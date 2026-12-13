import { isAllowedArtistImageUrl } from '@/clients/artist-image-host';
import { FanartRawArtist, FanartRawImage } from './types';

function likes(image: FanartRawImage): number {
  const parsed = Number(image.likes);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Spec 130, REQ-3
export function mostLiked(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  let best: { url: string; likes: number } | null = null;
  for (const image of images as FanartRawImage[]) {
    if (
      typeof image !== 'object' ||
      image === null ||
      typeof image.url !== 'string'
    )
      continue;
    const url = image.url.trim();
    if (!isAllowedArtistImageUrl(url)) continue;
    const score = likes(image);
    if (best === null || score > best.likes) best = { url, likes: score };
  }
  return best?.url ?? null;
}

// Spec 130, REQ-3
export function selectArtistImages(artist: FanartRawArtist): {
  logo: string | null;
  thumb: string | null;
} {
  return {
    logo: mostLiked(artist.hdmusiclogo) ?? mostLiked(artist.musiclogo),
    thumb: mostLiked(artist.artistthumb),
  };
}
