"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError, translateGraphQLError } from "@/lib/graphql-error";
import type { Language } from "@/types/languages";
import type {
  ContentKind,
  ExternalSubtitle,
  GrainMode,
  SubtitleEmbed,
  SubtitleEmbedInput,
  SubtitleEmbedResult,
  SubtitleSearch,
  SubtitleSearchResult,
  SubtitleTranslation,
  SubtitleUploadInput,
  TitleRefreshResult,
  TitleRemovalResult,
} from "@/types/media";

export interface Movie {
  id: string;
  tmdbId: number;
  title: string;
  overview?: string;
  posterUrl?: string;
  releaseDate?: string;
  theatricalReleaseDate?: string | null;
  digitalReleaseDate?: string | null;
  physicalReleaseDate?: string | null;
  originalLanguage: string;
  contentKind: ContentKind;
  grainMode: GrainMode;
  // Spec 177, REQ-11
  skipEncode?: boolean;
  isShort: boolean;
  // Spec 109, REQ-15
  autoAcquire?: boolean;
  status: string;
  audioLanguages: Language[];
  subtitleLanguages: Language[];
  audioMandatory: boolean;
  // Spec 137, REQ-5
  allowMissingOriginalAudio: boolean;
  // Spec 108, REQ-6
  fileAudioLanguages?: string[] | null;
  fileSubtitleLanguages?: string[] | null;
  // Only present when fetched via getMovieById — never selected by a listing
  otherOwners?: number;
  // Only present when fetched via getMovieById
  externalSubtitles?: ExternalSubtitle[];
  subtitleEmbed?: SubtitleEmbed | null;
  // Spec 103, REQ-3
  latestSubtitleSearch?: SubtitleSearch | null;
  // Spec 105, REQ-15
  latestSubtitleTranslation?: SubtitleTranslation | null;
}

const GET_MOVIE_QUERY = `
  query GetMovie($id: Int!) {
    movie(id: $id) {
      id
      tmdbId
      title
      overview
      posterUrl
      releaseDate
      theatricalReleaseDate
      digitalReleaseDate
      physicalReleaseDate
      originalLanguage
      contentKind
      grainMode
      skipEncode
      isShort
      autoAcquire
      status
      audioLanguages {
        id
        tag
        iso2
        iso3
        name
      }
      subtitleLanguages {
        id
        tag
        iso2
        iso3
        name
      }
      audioMandatory
      allowMissingOriginalAudio
      fileAudioLanguages
      fileSubtitleLanguages
      otherOwners
      externalSubtitles {
        fileName
        languageIso3
        isForced
        title
      }
      subtitleEmbed {
        id
        status
        errorKey
        warningKey
        createdAt
        finishedAt
      }
      latestSubtitleSearch {
        id
        status
        errorKey
        languages {
          languageIso3
          outcome
          reasonKey
          provider
        }
        createdAt
        finishedAt
      }
      latestSubtitleTranslation {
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
      }
    }
  }
`;

export async function getMovieById(id: number): Promise<Movie | null> {
  const { data, errors } = await fetchGraphQL<{ movie: Movie | null }>(
    GET_MOVIE_QUERY,
    { id },
  );

  if (errors && errors.length > 0) {
    // Called directly from MovieDetailsPage's Server Component render (and
    // its generateMetadata) — cookie mutation is illegal there, so hand off
    // to the Route Handler instead of mutating the cookie in-process.
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.movie ?? null;
}

const SET_MOVIE_SHORT_MUTATION = `
  mutation SetMovieShort($movieId: Int!, $isShort: Boolean!) {
    setMovieShort(movieId: $movieId, isShort: $isShort) {
      id
    }
  }
`;

// Same shape as setMovieAudioMandatoryAction in src/actions/languages.ts: a
// boolean flip cannot be invalid input, so the only failure paths are the
// unauthenticated redirect and the refusals of the GraphQL Contract Delta
// (shorts disabled, movies disabled, not owned) — a plain server function,
// not a useActionState form action.
const SET_MOVIE_CONTENT_KIND_MUTATION = `
  mutation SetMovieContentKind($movieId: Int!, $contentKind: ContentKind!) {
    setMovieContentKind(movieId: $movieId, contentKind: $contentKind) {
      id
    }
  }
`;

// Same shape as setMovieShortAction: the enum argument must reach fetchGraphQL
// as a plain variable typed `ContentKind!`, never a quoted string — the
// server's own argument validation rejects a quoted enum value.
export async function setMovieContentKindAction(
  movieId: number,
  contentKind: ContentKind,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_MOVIE_CONTENT_KIND_MUTATION, {
      movieId,
      contentKind,
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return { error: await translateGraphQLError(errors[0]) };
  }

  return { success: true };
}

const SET_MOVIE_GRAIN_MODE_MUTATION = `
  mutation SetMovieGrainMode($movieId: Int!, $grainMode: GrainMode!) {
    setMovieGrainMode(movieId: $movieId, grainMode: $grainMode) {
      id
    }
  }
`;

// Same shape as setMovieContentKindAction: the enum argument is sent as a
// plain variable typed `GrainMode!`, never a quoted string.
export async function setMovieGrainModeAction(
  movieId: number,
  grainMode: GrainMode,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_MOVIE_GRAIN_MODE_MUTATION, {
      movieId,
      grainMode,
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return { error: await translateGraphQLError(errors[0]) };
  }

  return { success: true };
}

const SET_MOVIE_SKIP_ENCODE_MUTATION = `
  mutation SetMovieSkipEncode($movieId: Int!, $skipEncode: Boolean!) {
    setMovieSkipEncode(movieId: $movieId, skipEncode: $skipEncode) {
      id
    }
  }
`;

// Spec 177, REQ-11
export async function setMovieSkipEncodeAction(
  movieId: number,
  skipEncode: boolean,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_MOVIE_SKIP_ENCODE_MUTATION, {
      movieId,
      skipEncode,
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return { error: await translateGraphQLError(errors[0]) };
  }

  return { success: true };
}

export async function setMovieShortAction(
  movieId: string,
  isShort: boolean,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_MOVIE_SHORT_MUTATION, {
      movieId: Number(movieId),
      isShort,
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return { error: await translateGraphQLError(errors[0]) };
  }

  return { success: true };
}

const REFRESH_MOVIE_MUTATION = `
  mutation RefreshMovie($id: Int!) {
    refreshMovie(id: $id) {
      catalog
      mediaServer
      promoted
      demoted
    }
  }
`;

export async function refreshMovieAction(
  id: string,
): Promise<TitleRefreshResult> {
  type Payload = {
    refreshMovie: {
      catalog: "DONE" | "FAILED";
      mediaServer: "DONE" | "SKIPPED" | "FAILED";
      promoted: number;
      demoted: number;
    };
  };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(REFRESH_MOVIE_MUTATION, {
      id: Number(id),
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return { error: await translateGraphQLError(errors[0]) };
  }

  if (!data?.refreshMovie) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  revalidatePath("/movies");
  revalidatePath("/shorts");

  return { success: true, ...data.refreshMovie };
}

const REMOVE_MOVIE_MUTATION = `
  mutation RemoveMovie($id: Int!) {
    removeMovie(id: $id) {
      deleted
      remainingOwners
    }
  }
`;

export async function removeMovieAction(
  id: string,
): Promise<TitleRemovalResult> {
  type Payload = { removeMovie: { deleted: boolean; remainingOwners: number } };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(REMOVE_MOVIE_MUTATION, {
      id: Number(id),
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return { error: await translateGraphQLError(errors[0]) };
  }

  if (!data?.removeMovie) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  revalidatePath("/movies");
  revalidatePath("/shorts");

  return {
    success: true,
    deleted: data.removeMovie.deleted,
    remainingOwners: data.removeMovie.remainingOwners,
  };
}

const EMBED_MOVIE_SUBTITLES_MUTATION = `
  mutation EmbedMovieSubtitles($movieId: Int!, $subtitles: [SubtitleEmbedInput!]!) {
    embedMovieSubtitles(movieId: $movieId, subtitles: $subtitles) {
      id
      status
    }
  }
`;

// Spec 101, REQ-4
export async function embedMovieSubtitlesAction(
  movieId: string,
  subtitles: SubtitleEmbedInput[],
): Promise<SubtitleEmbedResult> {
  let result: Awaited<
    ReturnType<
      typeof fetchGraphQL<{ embedMovieSubtitles: { id: number } | null }>
    >
  >;
  try {
    result = await fetchGraphQL<{ embedMovieSubtitles: { id: number } | null }>(
      EMBED_MOVIE_SUBTITLES_MUTATION,
      { movieId: Number(movieId), subtitles },
    );
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.embedMovieSubtitles) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { success: true };
}

const UPLOAD_MOVIE_SUBTITLES_MUTATION = `
  mutation UploadMovieSubtitles($movieId: Int!, $subtitles: [SubtitleUploadInput!]!) {
    uploadMovieSubtitles(movieId: $movieId, subtitles: $subtitles) {
      id
      status
    }
  }
`;

// Spec 124, REQ-2
export async function uploadMovieSubtitlesAction(
  movieId: string,
  subtitles: SubtitleUploadInput[],
): Promise<SubtitleEmbedResult> {
  type Payload = { uploadMovieSubtitles: { id: number } | null };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(UPLOAD_MOVIE_SUBTITLES_MUTATION, {
      movieId: Number(movieId),
      subtitles,
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.uploadMovieSubtitles) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { success: true };
}

const SEARCH_MOVIE_SUBTITLES_MUTATION = `
  mutation SearchMovieSubtitles($movieId: Int!, $replaceLanguages: [String!]) {
    searchMovieSubtitles(movieId: $movieId, replaceLanguages: $replaceLanguages) {
      id
      status
      errorKey
      languages {
        languageIso3
        outcome
        reasonKey
        provider
      }
      createdAt
      finishedAt
    }
  }
`;

// Spec 106, REQ-9
export async function searchMovieSubtitlesAction(
  movieId: string,
  replaceLanguages: string[] = [],
): Promise<SubtitleSearchResult> {
  type Payload = { searchMovieSubtitles: SubtitleSearch | null };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(SEARCH_MOVIE_SUBTITLES_MUTATION, {
      movieId: Number(movieId),
      // Spec 119, T007
      ...(replaceLanguages.length > 0 ? { replaceLanguages } : {}),
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.searchMovieSubtitles) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { search: data.searchMovieSubtitles };
}

const SET_MOVIE_AUTO_ACQUIRE_MUTATION = `
  mutation SetMovieAutoAcquire($movieId: Int!, $autoAcquire: Boolean!) {
    setMovieAutoAcquire(movieId: $movieId, autoAcquire: $autoAcquire)
  }
`;

// Spec 109, REQ-15
export async function setMovieAutoAcquireAction(
  movieId: string,
  autoAcquire: boolean,
): Promise<{ error: string; errorKey?: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_MOVIE_AUTO_ACQUIRE_MUTATION, {
      movieId: Number(movieId),
      autoAcquire,
    });
  } catch (_err) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  const { errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true };
}
