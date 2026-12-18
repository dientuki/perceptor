export interface EditionLabelSource {
  title: string;
  disambiguation: string | null;
  format: string | null;
  country: string | null;
}

// Spec 148, REQ-11
const MUSICBRAINZ_AREAS: Record<string, string> = {
  XE: 'Europe',
  XW: 'Worldwide',
};

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  } catch {
    return null;
  }
})();

// Spec 148, REQ-11
function countryName(code: string): string {
  const upper = code.trim().toUpperCase();
  const special = MUSICBRAINZ_AREAS[upper];
  if (special !== undefined) return special;
  try {
    const name = regionNames?.of(upper);
    return name !== undefined && name !== 'Unknown Region' ? name : code.trim();
  } catch {
    return code.trim();
  }
}

// Spec 148, REQ-11
function formatName(format: string): string {
  return format.trim().replace(/^Digital Media$/i, 'Digital');
}

// Spec 148, REQ-11
function capitalizeWords(text: string): string {
  return text.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => {
    return `${space}${letter.toUpperCase()}`;
  });
}

function present(value: string | null): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

// Spec 148, REQ-11
export function editionLabel(
  edition: EditionLabelSource,
  albumTitle: string,
): string | null {
  const disambiguation = present(edition.disambiguation);
  const title = present(edition.title);
  const own =
    disambiguation !== null
      ? capitalizeWords(disambiguation)
      : title !== null &&
          title.toLowerCase() !== albumTitle.trim().toLowerCase()
        ? title
        : null;
  const format = present(edition.format);
  const country = present(edition.country);
  const parts = [
    own,
    format === null ? null : formatName(format),
    country === null ? null : countryName(country),
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(' - ');
}
