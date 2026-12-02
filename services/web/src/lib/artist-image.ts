const ALLOWED_HOSTS = ["assets.fanart.tv", "r2.theaudiodb.com"];

export type ImageFit = "cover" | "contain";

export type ImageCandidate = { src: string; fit: ImageFit };

type ArtistImages = {
  logoUrl?: string | null;
  thumbUrl?: string | null;
};

// Spec 130, NFR-5
export function allowedArtistImage(
  url: string | null | undefined,
): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" &&
      ALLOWED_HOSTS.includes(parsed.hostname)
      ? url
      : null;
  } catch {
    return null;
  }
}

function candidate(
  url: string | null | undefined,
  fit: ImageFit,
): ImageCandidate[] {
  const src = allowedArtistImage(url);
  return src === null ? [] : [{ src, fit }];
}

// Spec 130, REQ-6
export function artistCardCandidates(artist: ArtistImages): ImageCandidate[] {
  return [
    ...candidate(artist.thumbUrl, "cover"),
    ...candidate(artist.logoUrl, "contain"),
  ];
}

// Spec 130, REQ-7
export function artistHeaderCandidates(artist: ArtistImages): {
  logo: ImageCandidate | null;
  thumb: ImageCandidate | null;
} {
  return {
    logo: candidate(artist.logoUrl, "contain")[0] ?? null,
    thumb: candidate(artist.thumbUrl, "cover")[0] ?? null,
  };
}
