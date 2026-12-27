import { fetchGraphQL } from './graphql-client';

export interface SubtitleTranslationDetails {
  id: number;
  filePath: string;
  sourceOrdinal: number;
  sourceLanguageIso3: string;
  stagedSourcePath: string;
}

// Spec 105, REQ-11
export async function subtitleTranslationDetails(id: number): Promise<SubtitleTranslationDetails> {
  const data = await fetchGraphQL<{ subtitleTranslationDetails: SubtitleTranslationDetails }>(
    `query ($id: Int!) {
      subtitleTranslationDetails(id: $id) {
        id
        filePath
        sourceOrdinal
        sourceLanguageIso3
        stagedSourcePath
      }
    }`,
    { id },
  );
  return data.subtitleTranslationDetails;
}

// Spec 105, REQ-10
export async function subtitleTranslationSourceStaged(id: number): Promise<boolean> {
  const data = await fetchGraphQL<{ subtitleTranslationSourceStaged: boolean }>(
    `mutation ($id: Int!) { subtitleTranslationSourceStaged(id: $id) }`,
    { id },
  );
  return data.subtitleTranslationSourceStaged;
}

// Spec 105, REQ-11
export async function subtitleTranslationWorkerFailed(
  id: number,
  errorKey: string,
): Promise<boolean> {
  const data = await fetchGraphQL<{ subtitleTranslationWorkerFailed: boolean }>(
    `mutation ($id: Int!, $errorKey: String!) {
      subtitleTranslationWorkerFailed(id: $id, errorKey: $errorKey)
    }`,
    { id, errorKey },
  );
  return data.subtitleTranslationWorkerFailed;
}
