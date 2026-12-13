import { normalize, sep } from 'node:path';

export const DEVICES_PATH_KEY = 'path_devices';
export const DEFAULT_DEVICES_PATH = 'Devices';
export const LIBRARY_PATH_DEFAULTS: Record<string, string> = {
  path_music: 'Music',
  path_movies: 'Movies',
  path_shows: 'Shows',
  path_shorts: 'Shorts',
};

const segmentsOf = (path: string): string[] =>
  normalize(path)
    .split(sep)
    .filter((segment) => segment !== '' && segment !== '.');

const containsOrEquals = (outer: string[], inner: string[]): boolean =>
  outer.every((segment, index) => inner[index] === segment);

export function pathSettingSegments(
  settings: Record<string, string>,
  key: string,
): string {
  const fallback = LIBRARY_PATH_DEFAULTS[key] ?? DEFAULT_DEVICES_PATH;
  return segmentsOf(settings[key] || fallback).join(sep);
}

// Spec 156, NFR-2
export function overlappingLibraryKeys(
  settings: Record<string, string>,
): string[] {
  const devices = segmentsOf(
    settings[DEVICES_PATH_KEY] || DEFAULT_DEVICES_PATH,
  );
  return Object.entries(LIBRARY_PATH_DEFAULTS)
    .filter(([key, fallback]) => {
      const library = segmentsOf(settings[key] || fallback);
      return (
        containsOrEquals(devices, library) || containsOrEquals(library, devices)
      );
    })
    .map(([key]) => key);
}
