import { hasVersionMarker } from './recording-match';

const SEPARATOR = /\s+[-–—]\s+/gu;

function lastSegment(title: string): { base: string; tail: string } | null {
  const matches = [...title.matchAll(SEPARATOR)];
  const last = matches.at(-1);
  if (last?.index === undefined) return null;
  const base = title.slice(0, last.index).trim();
  const tail = title.slice(last.index + last[0].length).trim();
  if (base === '' || tail === '') return null;
  return { base, tail };
}

function wordsOf(text: string): string[] {
  return text.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
}

function commonWordSuffix(lists: string[][]): number {
  const shortest = Math.min(...lists.map((list) => list.length));
  let length = 0;
  while (length < shortest) {
    const word = lists[0][lists[0].length - 1 - length];
    if (!lists.every((list) => list[list.length - 1 - length] === word)) break;
    length += 1;
  }
  return length;
}

export function stripSharedTitleSuffix(titles: string[]): string[] {
  if (titles.length < 2) return titles;
  const segments = titles.map(lastSegment);
  if (segments.some((segment) => segment === null)) return titles;
  const parts = segments as { base: string; tail: string }[];
  if (parts.some((part) => hasVersionMarker(part.tail))) return titles;
  if (commonWordSuffix(parts.map((part) => wordsOf(part.tail))) === 0) {
    return titles;
  }
  return parts.map((part) => part.base);
}
