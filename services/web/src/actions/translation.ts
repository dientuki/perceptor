"use server";

import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError, translateGraphQLError } from "@/lib/graphql-error";
import type {
  SubtitleTranslation,
  SubtitleTranslationSource,
  SubtitleTranslationTarget,
} from "@/types/media";
import type {
  LlmActionResult,
  LlmModelInput,
  LlmModelTestOutcome,
  LlmModelTestResult,
  LlmProvider,
  LlmProviderInput,
  TranslationRules,
  TranslationRulesInput,
} from "@/types/translation";

const LLM_PROVIDERS_QUERY = `
  query LlmProviders {
    llmProviders {
      id
      kind
      name
      baseUrl
      enabled
      models {
        id
        providerId
        model
        label
        inUse
      }
    }
  }
`;

const CREATE_LLM_PROVIDER_MUTATION = `
  mutation CreateLlmProvider($input: LlmProviderInput!) {
    createLlmProvider(input: $input) {
      id
    }
  }
`;

const UPDATE_LLM_PROVIDER_MUTATION = `
  mutation UpdateLlmProvider($id: Int!, $input: LlmProviderInput!) {
    updateLlmProvider(id: $id, input: $input) {
      id
    }
  }
`;

const DELETE_LLM_PROVIDER_MUTATION = `
  mutation DeleteLlmProvider($id: Int!) {
    deleteLlmProvider(id: $id)
  }
`;

const CREATE_LLM_MODEL_MUTATION = `
  mutation CreateLlmModel($providerId: Int!, $input: LlmModelInput!) {
    createLlmModel(providerId: $providerId, input: $input) {
      id
    }
  }
`;

const UPDATE_LLM_MODEL_MUTATION = `
  mutation UpdateLlmModel($id: Int!, $input: LlmModelInput!) {
    updateLlmModel(id: $id, input: $input) {
      id
    }
  }
`;

const DELETE_LLM_MODEL_MUTATION = `
  mutation DeleteLlmModel($id: Int!) {
    deleteLlmModel(id: $id)
  }
`;

const USE_LLM_MODEL_MUTATION = `
  mutation UseLlmModel($id: Int!) {
    useLlmModel(id: $id) {
      id
    }
  }
`;

const TEST_LLM_MODEL_MUTATION = `
  mutation TestLlmModel($id: Int!) {
    testLlmModel(id: $id) {
      ok
      elapsedMs
      errorKey
    }
  }
`;

const TRANSLATION_RULES_SELECTION = `
  vocabulary
  grammar
  baseVocabulary
  baseGrammar
`;

const TRANSLATION_RULES_QUERY = `
  query TranslationRules {
    translationRules {
      ${TRANSLATION_RULES_SELECTION}
    }
  }
`;

const SAVE_TRANSLATION_RULES_MUTATION = `
  mutation SaveTranslationRules($input: TranslationRulesInput!) {
    saveTranslationRules(input: $input) {
      ${TRANSLATION_RULES_SELECTION}
    }
  }
`;

const MOVIE_TRANSLATION_SOURCES_QUERY = `
  query MovieTranslationSources($movieId: Int!) {
    movieTranslationSources(movieId: $movieId) {
      id
      languageIso3
      title
      codec
    }
  }
`;

const EPISODE_TRANSLATION_SOURCES_QUERY = `
  query EpisodeTranslationSources($episodeId: Int!) {
    episodeTranslationSources(episodeId: $episodeId) {
      id
      languageIso3
      title
      codec
    }
  }
`;

const TRANSLATION_SELECTION = `
  id
  status
  sourceLanguageIso3
  sourceTitle
  targetTag
  cuesDone
  cuesTotal
  errorKey
  createdAt
  finishedAt
`;

const REQUEST_SUBTITLE_TRANSLATION_MUTATION = `
  mutation RequestSubtitleTranslation($input: RequestSubtitleTranslationInput!) {
    requestSubtitleTranslation(input: $input) {
      ${TRANSLATION_SELECTION}
    }
  }
`;

const SUBTITLE_TRANSLATION_QUERY = `
  query SubtitleTranslation($id: Int!) {
    subtitleTranslation(id: $id) {
      ${TRANSLATION_SELECTION}
    }
  }
`;

// Spec 105, REQ-3
export async function getLlmProviders(): Promise<LlmProvider[]> {
  const { data, errors } = await fetchGraphQL<{ llmProviders: LlmProvider[] }>(
    LLM_PROVIDERS_QUERY,
  );

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.llmProviders ?? [];
}

// Spec 105, REQ-20
export async function getTranslationRules(): Promise<TranslationRules> {
  const { data, errors } = await fetchGraphQL<{
    translationRules: TranslationRules;
  }>(TRANSLATION_RULES_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  if (!data) {
    throw new Error("The API did not return the translation rules");
  }

  return data.translationRules;
}

async function connectionError(): Promise<{ error: string }> {
  const t = await getTranslations("errors");
  return { error: t("network.connectionFailed") };
}

async function execute<T>(
  document: string,
  variables: Record<string, unknown>,
): Promise<{ data: T } | { error: string; errorKey?: string }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL<T>>>;

  try {
    result = await fetchGraphQL<T>(document, variables);
  } catch (_err) {
    return await connectionError();
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data) {
    return await connectionError();
  }

  return { data };
}

async function runLlmMutation(
  document: string,
  variables: Record<string, unknown>,
): Promise<LlmActionResult> {
  const result = await execute<Record<string, unknown>>(document, variables);
  return "error" in result ? result : { ok: true };
}

export async function createLlmProviderAction(
  input: LlmProviderInput,
): Promise<LlmActionResult> {
  return runLlmMutation(CREATE_LLM_PROVIDER_MUTATION, { input });
}

export async function updateLlmProviderAction(
  id: number,
  input: LlmProviderInput,
): Promise<LlmActionResult> {
  return runLlmMutation(UPDATE_LLM_PROVIDER_MUTATION, { id, input });
}

export async function deleteLlmProviderAction(
  id: number,
): Promise<LlmActionResult> {
  return runLlmMutation(DELETE_LLM_PROVIDER_MUTATION, { id });
}

export async function createLlmModelAction(
  providerId: number,
  input: LlmModelInput,
): Promise<LlmActionResult> {
  return runLlmMutation(CREATE_LLM_MODEL_MUTATION, { providerId, input });
}

export async function updateLlmModelAction(
  id: number,
  input: LlmModelInput,
): Promise<LlmActionResult> {
  return runLlmMutation(UPDATE_LLM_MODEL_MUTATION, { id, input });
}

export async function deleteLlmModelAction(
  id: number,
): Promise<LlmActionResult> {
  return runLlmMutation(DELETE_LLM_MODEL_MUTATION, { id });
}

export async function useLlmModelAction(id: number): Promise<LlmActionResult> {
  return runLlmMutation(USE_LLM_MODEL_MUTATION, { id });
}

// Spec 105, REQ-4
export async function testLlmModelAction(
  id: number,
): Promise<LlmModelTestOutcome> {
  const result = await execute<{ testLlmModel: LlmModelTestResult }>(
    TEST_LLM_MODEL_MUTATION,
    { id },
  );

  return "error" in result ? result : { result: result.data.testLlmModel };
}

// Spec 105, REQ-20
export async function saveTranslationRulesAction(
  input: TranslationRulesInput,
): Promise<{ rules: TranslationRules } | { error: string; errorKey?: string }> {
  const result = await execute<{ saveTranslationRules: TranslationRules }>(
    SAVE_TRANSLATION_RULES_MUTATION,
    { input },
  );

  return "error" in result
    ? result
    : { rules: result.data.saveTranslationRules };
}

// Spec 105, REQ-7
export async function getTranslationSourcesAction(
  target: SubtitleTranslationTarget,
): Promise<
  | { sources: SubtitleTranslationSource[] | null }
  | { error: string; errorKey?: string }
> {
  if ("movieId" in target) {
    const result = await execute<{
      movieTranslationSources: SubtitleTranslationSource[] | null;
    }>(MOVIE_TRANSLATION_SOURCES_QUERY, { movieId: Number(target.movieId) });

    return "error" in result
      ? result
      : { sources: result.data.movieTranslationSources };
  }

  const result = await execute<{
    episodeTranslationSources: SubtitleTranslationSource[] | null;
  }>(EPISODE_TRANSLATION_SOURCES_QUERY, {
    episodeId: Number(target.episodeId),
  });

  return "error" in result
    ? result
    : { sources: result.data.episodeTranslationSources };
}

// Spec 105, REQ-7
export async function requestSubtitleTranslationAction(
  target: SubtitleTranslationTarget,
  sourceId: string,
  targetTag: string,
): Promise<
  { translation: SubtitleTranslation } | { error: string; errorKey?: string }
> {
  const ids =
    "movieId" in target
      ? { movieId: Number(target.movieId) }
      : { episodeId: Number(target.episodeId) };
  const result = await execute<{
    requestSubtitleTranslation: SubtitleTranslation;
  }>(REQUEST_SUBTITLE_TRANSLATION_MUTATION, {
    input: { ...ids, sourceId, targetTag },
  });

  return "error" in result
    ? result
    : { translation: result.data.requestSubtitleTranslation };
}

// Spec 105, REQ-16
export async function getSubtitleTranslationAction(
  id: number,
): Promise<SubtitleTranslation | null> {
  const { data, errors } = await fetchGraphQL<{
    subtitleTranslation: SubtitleTranslation | null;
  }>(SUBTITLE_TRANSLATION_QUERY, { id });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  if (!data) {
    throw new Error("The API did not return the translation");
  }

  return data.subtitleTranslation;
}
