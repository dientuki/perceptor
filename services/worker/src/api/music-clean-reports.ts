import { deliverReport } from './deliver-report';
import { fetchGraphQL } from './graphql-client';

export interface MusicCleanItemDetails {
  id: number;
  outputRoot: string;
  relativePath: string;
  albumFolder: string;
}

export type MusicCleanOutcome = 'DELETED' | 'MISSING' | 'REFUSED' | 'FAILED';

// Spec 146, NFR-1
export function musicCleanItem(id: number): Promise<MusicCleanItemDetails> {
  return deliverReport(`musicCleanItem(${id})`, async () => {
    const data = await fetchGraphQL<{ musicCleanItem: MusicCleanItemDetails }>(
      `query ($id: Int!) {
        musicCleanItem(id: $id) {
          id
          outputRoot
          relativePath
          albumFolder
        }
      }`,
      { id },
    );
    return data.musicCleanItem;
  });
}

// Spec 146, NFR-2
export function musicCleanItemStarted(id: number): Promise<boolean> {
  return deliverReport(`musicCleanItemStarted(${id})`, async () => {
    const data = await fetchGraphQL<{ musicCleanItemStarted: boolean }>(
      `mutation ($id: Int!) { musicCleanItemStarted(id: $id) }`,
      { id },
    );
    return data.musicCleanItemStarted;
  });
}

// Spec 146, REQ-9 NFR-2
export function musicCleanItemFinished(
  id: number,
  outcome: MusicCleanOutcome,
  reasonKey: string | null,
): Promise<boolean> {
  return deliverReport(`musicCleanItemFinished(${id})`, async () => {
    const data = await fetchGraphQL<{ musicCleanItemFinished: boolean }>(
      `mutation ($id: Int!, $outcome: MusicCleanOutcome!, $reasonKey: String) {
        musicCleanItemFinished(id: $id, outcome: $outcome, reasonKey: $reasonKey)
      }`,
      { id, outcome, reasonKey },
    );
    return data.musicCleanItemFinished;
  });
}
