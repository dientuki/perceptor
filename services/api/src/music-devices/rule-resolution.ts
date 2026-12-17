import type { MusicDeviceRuleKind } from '@prisma/client';
import { devicePathFor, playlistFileNames } from './device-paths';

export interface DeviceRuleRow {
  kind: MusicDeviceRuleKind;
  artistId: number | null;
  albumId: number | null;
  playlistId: number | null;
}

export interface DeviceTrackRow {
  id: number;
  filePath: string | null;
  album: { id: number; artistId: number; users: { userId: string }[] };
  trackArtists: { artistId: number | null }[];
  artistOverrides?: { artistId: number | null }[];
}

export interface DevicePlaylistRow {
  id: number;
  userId: string;
  name: string;
  entries: { position: number; spotifyTrackId: string | null }[];
}

export interface DeviceResolutionInput {
  userId: string;
  pathMusic: string;
  rules: DeviceRuleRow[];
  tracks: DeviceTrackRow[];
  playlists: DevicePlaylistRow[];
  matches: { spotifyTrackId: string; trackId: number }[];
}

export interface DeviceTargetFile {
  libraryPath: string;
  devicePath: string;
}

export interface DeviceTargetPlaylist {
  fileName: string;
  entries: string[];
}

export interface DeviceTargets {
  files: DeviceTargetFile[];
  playlists: DeviceTargetPlaylist[];
  fileCount: number;
  totalBytes: number;
}

// Spec 173, REQ-5
function effectiveArtistIds(track: DeviceTrackRow): (number | null)[] {
  const hand = track.artistOverrides ?? [];
  return (hand.length > 0 ? hand : track.trackArtists).map(
    (credit) => credit.artistId,
  );
}

// Spec 156, REQ-4
function coveredByLibraryRule(
  rule: DeviceRuleRow,
  track: DeviceTrackRow,
  userId: string,
): boolean {
  if (!track.album.users.some((owner) => owner.userId === userId)) return false;
  switch (rule.kind) {
    case 'ALL':
      return true;
    case 'ALBUM':
      return track.album.id === rule.albumId;
    case 'ARTIST':
      return (
        track.album.artistId === rule.artistId ||
        effectiveArtistIds(track).some((id) => id === rule.artistId)
      );
    case 'PLAYLIST':
      return false;
  }
}

// Spec 156, REQ-4 REQ-6 REQ-8
export async function resolveDeviceTargets(
  input: DeviceResolutionInput,
  sizeOf: (libraryPath: string) => Promise<number | null>,
): Promise<DeviceTargets> {
  const { userId, pathMusic, rules, tracks } = input;

  const playlistIds = new Set(
    rules
      .filter((rule) => rule.kind === 'PLAYLIST')
      .map((rule) => rule.playlistId),
  );
  const playlists = input.playlists
    .filter(
      (playlist) => playlist.userId === userId && playlistIds.has(playlist.id),
    )
    .sort((a, b) => a.id - b.id);

  const matched = new Map(
    input.matches.map((match) => [match.spotifyTrackId, match.trackId]),
  );
  const listed = new Set(
    playlists.flatMap((playlist) =>
      playlist.entries.map((entry) =>
        entry.spotifyTrackId === null
          ? undefined
          : matched.get(entry.spotifyTrackId),
      ),
    ),
  );

  const covered = tracks
    .filter(
      (track) =>
        listed.has(track.id) ||
        rules.some((rule) => coveredByLibraryRule(rule, track, userId)),
    )
    .sort((a, b) => a.id - b.id);

  const files = new Map<string, DeviceTargetFile>();
  const pathByTrack = new Map<number, string>();
  let totalBytes = 0;
  for (const track of covered) {
    if (!track.filePath) continue;
    const devicePath = devicePathFor(track.filePath, pathMusic);
    if (devicePath === null) continue;

    const present = files.get(devicePath);
    if (present) {
      if (present.libraryPath === track.filePath)
        pathByTrack.set(track.id, devicePath);
      continue;
    }

    const size = await sizeOf(track.filePath);
    if (size === null) continue;
    files.set(devicePath, { libraryPath: track.filePath, devicePath });
    pathByTrack.set(track.id, devicePath);
    totalBytes += size;
  }

  const fileNames = playlistFileNames(
    playlists.map((playlist) => playlist.name),
  );

  return {
    files: [...files.values()],
    playlists: playlists.map((playlist, index) => ({
      fileName: fileNames[index],
      entries: [...playlist.entries]
        .sort((a, b) => a.position - b.position)
        .flatMap((entry) => {
          const trackId =
            entry.spotifyTrackId === null
              ? undefined
              : matched.get(entry.spotifyTrackId);
          const path =
            trackId === undefined ? undefined : pathByTrack.get(trackId);
          return path === undefined ? [] : [path];
        }),
    })),
    fileCount: files.size,
    totalBytes,
  };
}
