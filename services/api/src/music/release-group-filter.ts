// https://musicbrainz.org/doc/Release_Group/Type
const NON_MUSIC_SECONDARY_TYPES: ReadonlySet<string> = new Set([
  'Spokenword',
  'Interview',
  'Audiobook',
  'Audio drama',
]);

// Spec 125, REQ-6
export function isMusicReleaseGroup(
  secondaryTypes: readonly string[],
): boolean {
  return !secondaryTypes.some((type) => NON_MUSIC_SECONDARY_TYPES.has(type));
}
