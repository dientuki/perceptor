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
  AcquisitionResult,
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

export interface Episode {
  id: string;
  episodeNumber: number;
  title?: string;
  overview?: string;
  releaseDate?: string;
  status: string;
  fileAudioLanguages: string[] | null;
  fileSubtitleLanguages: string[] | null;
  externalSubtitles: ExternalSubtitle[];
  subtitleEmbed: SubtitleEmbed | null;
  latestSubtitleSearch: SubtitleSearch | null;
  // Spec 105, REQ-15
  latestSubtitleTranslation: SubtitleTranslation | null;
}

export interface Season {
  id: string;
  seasonNumber: number;
  releaseDate?: string;
  episodes: Episode[];
}

export interface Show {
  id: string;
  tmdbId: number;
  title: string;
  overview?: string;
  posterUrl?: string;
  releaseDate?: string;
  originalLanguage: string;
  contentKind: ContentKind;
  grainMode: GrainMode;
  // Spec 177, REQ-11
  skipEncode?: boolean;
  // Spec 109, REQ-15
  autoAcquire?: boolean;
  status: string;
  seasonsSyncedAt?: string;
  // Only present when fetched via getShowById — a listing doesn't request it
  seasons?: Season[];
  // Only present when fetched via getShowById — a listing must not select
  // these field resolvers, or a library listing turns into one query per row
  audioLanguages?: Language[];
  subtitleLanguages?: Language[];
  audioMandatory?: boolean;
  // Spec 137, REQ-5
  allowMissingOriginalAudio?: boolean;
  // Spec 117, REQ-7
  fileAudioLanguages?: string[] | null;
  fileSubtitleLanguages?: string[] | null;
  // Only present when fetched via getShowById — never selected by a listing
  otherOwners?: number;
}

const GET_SHOW_QUERY = `
  query GetShow($id: Int!) {
    show(id: $id) {
      id
      tmdbId
      title
      overview
      posterUrl
      releaseDate
      originalLanguage
      contentKind
      grainMode
      skipEncode
      autoAcquire
      status
      seasonsSyncedAt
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
      otherOwners
      seasons {
        id
        seasonNumber
        releaseDate
        episodes {
          id
          episodeNumber
          title
          overview
          releaseDate
          status
          fileAudioLanguages
          fileSubtitleLanguages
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
    }
  }
`;

export async function getShowById(id: number): Promise<Show | null> {
  const { data, errors } = await fetchGraphQL<{ show: Show | null }>(
    GET_SHOW_QUERY,
    { id },
  );

  if (errors && errors.length > 0) {
    // Called directly from ShowDetailsPage's Server Component render (and
    // its generateMetadata) — cookie mutation is illegal there, so hand off
    // to the Route Handler instead of mutating the cookie in-process.
    redirectToClearSession(errors);
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.show ?? null;
}

const SET_SHOW_CONTENT_KIND_MUTATION = `
  mutation SetShowContentKind($showId: Int!, $contentKind: ContentKind!) {
    setShowContentKind(showId: $showId, contentKind: $contentKind) {
      id
    }
  }
`;

// Same shape as setMovieContentKindAction: the enum argument is sent as a
// plain variable typed `ContentKind!`, never a quoted string.
export async function setShowContentKindAction(
  showId: number,
  contentKind: ContentKind,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_SHOW_CONTENT_KIND_MUTATION, {
      showId,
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

const SET_SHOW_GRAIN_MODE_MUTATION = `
  mutation SetShowGrainMode($showId: Int!, $grainMode: GrainMode!) {
    setShowGrainMode(showId: $showId, grainMode: $grainMode) {
      id
    }
  }
`;

// Same shape as setShowContentKindAction: the enum argument is sent as a
// plain variable typed `GrainMode!`, never a quoted string.
export async function setShowGrainModeAction(
  showId: number,
  grainMode: GrainMode,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_SHOW_GRAIN_MODE_MUTATION, {
      showId,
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

const SET_SHOW_SKIP_ENCODE_MUTATION = `
  mutation SetShowSkipEncode($showId: Int!, $skipEncode: Boolean!) {
    setShowSkipEncode(showId: $showId, skipEncode: $skipEncode) {
      id
    }
  }
`;

// Spec 177, REQ-11
export async function setShowSkipEncodeAction(
  showId: number,
  skipEncode: boolean,
): Promise<{ error: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_SHOW_SKIP_ENCODE_MUTATION, {
      showId,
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

const ADD_TORRENT_TO_EPISODE_MUTATION = `
  mutation AddTorrentToEpisode($episodeId: Int!, $infoHash: String, $urls: [String!]!, $releaseTitle: String, $force: Boolean) {
    addTorrentToEpisode(episodeId: $episodeId, infoHash: $infoHash, urls: $urls, releaseTitle: $releaseTitle, force: $force) {
      id
      status
    }
  }
`;

export async function addTorrentToEpisodeAction(
  episodeId: number,
  infoHash: string | null,
  urls: string[],
  releaseTitle: string | null,
  force = false,
): Promise<AcquisitionResult> {
  const { data, errors } = await fetchGraphQL<{
    addTorrentToEpisode: { id: number; status: string };
  }>(ADD_TORRENT_TO_EPISODE_MUTATION, {
    episodeId,
    infoHash,
    urls,
    releaseTitle,
    force,
  });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, ...data!.addTorrentToEpisode };
}

const ADD_MAGNET_TO_EPISODE_MUTATION = `
  mutation AddMagnetToEpisode($episodeId: Int!, $magnet: String!, $force: Boolean) {
    addMagnetToEpisode(episodeId: $episodeId, magnet: $magnet, force: $force) {
      id
      status
    }
  }
`;

export async function addMagnetToEpisodeAction(
  episodeId: number,
  magnet: string,
  force = false,
): Promise<AcquisitionResult> {
  const { data, errors } = await fetchGraphQL<{
    addMagnetToEpisode: { id: number; status: string };
  }>(ADD_MAGNET_TO_EPISODE_MUTATION, { episodeId, magnet, force });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, ...data!.addMagnetToEpisode };
}

const ADD_TORRENT_TO_SEASON_MUTATION = `
  mutation AddTorrentToSeason($seasonId: Int!, $infoHash: String, $urls: [String!]!, $releaseTitle: String, $force: Boolean) {
    addTorrentToSeason(seasonId: $seasonId, infoHash: $infoHash, urls: $urls, releaseTitle: $releaseTitle, force: $force) {
      id
    }
  }
`;

export async function addTorrentToSeasonAction(
  seasonId: number,
  infoHash: string | null,
  urls: string[],
  releaseTitle: string | null,
  force = false,
): Promise<AcquisitionResult> {
  const { data, errors } = await fetchGraphQL<{
    addTorrentToSeason: { id: number };
  }>(ADD_TORRENT_TO_SEASON_MUTATION, {
    seasonId,
    infoHash,
    urls,
    releaseTitle,
    force,
  });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, ...data!.addTorrentToSeason };
}

const ADD_MAGNET_TO_SEASON_MUTATION = `
  mutation AddMagnetToSeason($seasonId: Int!, $magnet: String!, $force: Boolean) {
    addMagnetToSeason(seasonId: $seasonId, magnet: $magnet, force: $force) {
      id
    }
  }
`;

export async function addMagnetToSeasonAction(
  seasonId: number,
  magnet: string,
  force = false,
): Promise<AcquisitionResult> {
  const { data, errors } = await fetchGraphQL<{
    addMagnetToSeason: { id: number };
  }>(ADD_MAGNET_TO_SEASON_MUTATION, { seasonId, magnet, force });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, ...data!.addMagnetToSeason };
}

const REFRESH_SHOW_MUTATION = `
  mutation RefreshShow($id: Int!) {
    refreshShow(id: $id) {
      catalog
      mediaServer
      promoted
      demoted
    }
  }
`;

export async function refreshShowAction(
  id: string,
): Promise<TitleRefreshResult> {
  type Payload = {
    refreshShow: {
      catalog: "DONE" | "FAILED";
      mediaServer: "DONE" | "SKIPPED" | "FAILED";
      promoted: number;
      demoted: number;
    };
  };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(REFRESH_SHOW_MUTATION, {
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

  if (!data?.refreshShow) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  revalidatePath("/shows");

  return { success: true, ...data.refreshShow };
}

const REMOVE_SHOW_MUTATION = `
  mutation RemoveShow($id: Int!) {
    removeShow(id: $id) {
      deleted
      remainingOwners
    }
  }
`;

export async function removeShowAction(
  id: string,
): Promise<TitleRemovalResult> {
  type Payload = { removeShow: { deleted: boolean; remainingOwners: number } };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(REMOVE_SHOW_MUTATION, {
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

  if (!data?.removeShow) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  revalidatePath("/shows");

  return {
    success: true,
    deleted: data.removeShow.deleted,
    remainingOwners: data.removeShow.remainingOwners,
  };
}

const EMBED_EPISODE_SUBTITLES_MUTATION = `
  mutation EmbedEpisodeSubtitles($episodeId: Int!, $subtitles: [SubtitleEmbedInput!]!) {
    embedEpisodeSubtitles(episodeId: $episodeId, subtitles: $subtitles) {
      id
      status
    }
  }
`;

// Spec 101, REQ-4
export async function embedEpisodeSubtitlesAction(
  episodeId: string,
  subtitles: SubtitleEmbedInput[],
): Promise<SubtitleEmbedResult> {
  type Payload = { embedEpisodeSubtitles: { id: number } | null };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(EMBED_EPISODE_SUBTITLES_MUTATION, {
      episodeId: Number(episodeId),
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

  if (!data?.embedEpisodeSubtitles) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { success: true };
}

const UPLOAD_EPISODE_SUBTITLES_MUTATION = `
  mutation UploadEpisodeSubtitles($episodeId: Int!, $subtitles: [SubtitleUploadInput!]!) {
    uploadEpisodeSubtitles(episodeId: $episodeId, subtitles: $subtitles) {
      id
      status
    }
  }
`;

// Spec 124, REQ-2
export async function uploadEpisodeSubtitlesAction(
  episodeId: string,
  subtitles: SubtitleUploadInput[],
): Promise<SubtitleEmbedResult> {
  type Payload = { uploadEpisodeSubtitles: { id: number } | null };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(UPLOAD_EPISODE_SUBTITLES_MUTATION, {
      episodeId: Number(episodeId),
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

  if (!data?.uploadEpisodeSubtitles) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { success: true };
}

const SEARCH_EPISODE_SUBTITLES_MUTATION = `
  mutation SearchEpisodeSubtitles($episodeId: Int!, $replaceLanguages: [String!]) {
    searchEpisodeSubtitles(episodeId: $episodeId, replaceLanguages: $replaceLanguages) {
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
export async function searchEpisodeSubtitlesAction(
  episodeId: string,
  replaceLanguages: string[] = [],
): Promise<SubtitleSearchResult> {
  type Payload = { searchEpisodeSubtitles: SubtitleSearch | null };
  let result: Awaited<ReturnType<typeof fetchGraphQL<Payload>>>;
  try {
    result = await fetchGraphQL<Payload>(SEARCH_EPISODE_SUBTITLES_MUTATION, {
      episodeId: Number(episodeId),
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

  if (!data?.searchEpisodeSubtitles) {
    const t = await getTranslations("errors");
    return { error: t("network.connectionFailed") };
  }

  return { search: data.searchEpisodeSubtitles };
}

const SET_SHOW_AUTO_ACQUIRE_MUTATION = `
  mutation SetShowAutoAcquire($showId: Int!, $autoAcquire: Boolean!) {
    setShowAutoAcquire(showId: $showId, autoAcquire: $autoAcquire)
  }
`;

// Spec 109, REQ-15
export async function setShowAutoAcquireAction(
  showId: string,
  autoAcquire: boolean,
): Promise<{ error: string; errorKey?: string } | { success: true }> {
  let result: Awaited<ReturnType<typeof fetchGraphQL>>;
  try {
    result = await fetchGraphQL(SET_SHOW_AUTO_ACQUIRE_MUTATION, {
      showId: Number(showId),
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
