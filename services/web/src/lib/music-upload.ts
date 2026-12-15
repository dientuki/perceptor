// Spec 147, REQ-4; Spec 170, REQ-5
export const MUSIC_AUDIO_EXTENSIONS = [
  ".flac",
  ".mp3",
  ".m4a",
  ".ogg",
  ".opus",
  ".wav",
  ".ape",
  ".wv",
  ".aiff",
  ".alac",
];

export const MUSIC_AUDIO_ACCEPT = MUSIC_AUDIO_EXTENSIONS.join(",");

export function isMusicAudioFile(name: string): boolean {
  const lower = name.toLowerCase();
  return MUSIC_AUDIO_EXTENSIONS.some((extension) => lower.endsWith(extension));
}
