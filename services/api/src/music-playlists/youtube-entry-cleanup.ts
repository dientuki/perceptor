export type ChannelEntry = { title: string; artistLine: string };

const NOISE_WORDS =
  'official|music|lyrics?|audio|video|visuali[sz]er|hd|4k|oficial|letra|videoclip|clip';
const NOISE_SUFFIX = new RegExp(
  `\\s*[\\(\\[]\\s*(?:(?:${NOISE_WORDS})\\s*)+[\\)\\]]\\s*$`,
  'i',
);

const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export function cleanChannelName(channel: string): string {
  return channel
    .replace(/\s*-\s*Topic\s*$/i, '')
    .replace(/\s*VEVO\s*$/i, '')
    .trim();
}

// Spec 161, REQ-10
export function cleanChannelEntry(entry: ChannelEntry): ChannelEntry {
  const artistLine = cleanChannelName(entry.artistLine) || entry.artistLine;
  let title = entry.title.trim();
  for (let previous = ''; previous !== title; ) {
    previous = title;
    title = title.replace(NOISE_SUFFIX, '').trim();
  }
  const split = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (split && fold(split[1]) === fold(artistLine) && split[2].trim() !== '') {
    title = split[2].trim();
  }
  return { title, artistLine };
}
