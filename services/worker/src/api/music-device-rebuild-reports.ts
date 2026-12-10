import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicDeviceRebuildDetails {
  rebuildId: number;
  outputRoot: string;
  deviceFolder: string;
  deleteFolder: boolean;
  files: { libraryPath: string; devicePath: string }[];
  playlists: { fileName: string; entries: string[] }[];
}

// Spec 156, REQ-7
export function musicDeviceRebuild(rebuildId: number): Promise<MusicDeviceRebuildDetails> {
  return deliverReport(`musicDeviceRebuild(${rebuildId})`, async () => {
    const data = await fetchGraphQL<{ musicDeviceRebuild: MusicDeviceRebuildDetails }>(
      `query ($rebuildId: Int!) {
        musicDeviceRebuild(rebuildId: $rebuildId) {
          rebuildId
          outputRoot
          deviceFolder
          deleteFolder
          files { libraryPath devicePath }
          playlists { fileName entries }
        }
      }`,
      { rebuildId },
    );
    return data.musicDeviceRebuild;
  });
}

// Spec 156, NFR-8
export function musicDeviceRebuildStarted(rebuildId: number): Promise<boolean> {
  return deliverReport(`musicDeviceRebuildStarted(${rebuildId})`, async () => {
    const data = await fetchGraphQL<{ musicDeviceRebuildStarted: boolean }>(
      `mutation ($rebuildId: Int!) { musicDeviceRebuildStarted(rebuildId: $rebuildId) }`,
      { rebuildId },
    );
    return data.musicDeviceRebuildStarted;
  });
}

// Spec 156, REQ-7 NFR-3
export function musicDeviceRebuildFinished(
  rebuildId: number,
  linked: number,
  removed: number,
  errorKey: string | null,
): Promise<boolean> {
  return deliverReport(`musicDeviceRebuildFinished(${rebuildId})`, async () => {
    const data = await fetchGraphQL<{ musicDeviceRebuildFinished: boolean }>(
      `mutation ($rebuildId: Int!, $linked: Int!, $removed: Int!, $errorKey: String) {
        musicDeviceRebuildFinished(
          rebuildId: $rebuildId
          linked: $linked
          removed: $removed
          errorKey: $errorKey
        )
      }`,
      { rebuildId, linked, removed, errorKey },
    );
    return data.musicDeviceRebuildFinished;
  });
}
