"use server";

import { unstable_rethrow } from "next/navigation";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { DOWNLOAD_FIELDS } from "@/lib/download-fields";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError } from "@/lib/graphql-error";
import type { Download } from "@/types/downloads";

const MOVIE_DOWNLOADS_QUERY = `
  query MovieDownloads($movieId: Int!) {
    movieDownloads(movieId: $movieId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const SHOW_DOWNLOADS_QUERY = `
  query ShowDownloads($showId: Int!) {
    showDownloads(showId: $showId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const DOWNLOADS_QUERY = `
  query Downloads {
    downloads {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const ACTIVE_DOWNLOAD_COUNT_QUERY = `
  query ActiveDownloadCount {
    activeDownloadCount
  }
`;

const DOWNLOAD_START_MUTATION = `
  mutation DownloadStart($mediaSourceId: Int!) {
    downloadStart(mediaSourceId: $mediaSourceId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const DOWNLOAD_STOP_MUTATION = `
  mutation DownloadStop($mediaSourceId: Int!) {
    downloadStop(mediaSourceId: $mediaSourceId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const ENCODE_JOB_START_MUTATION = `
  mutation EncodeJobStart($processJobId: Int!) {
    encodeJobStart(processJobId: $processJobId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 097, REQ-14
const ENCODE_JOB_STOP_MUTATION = `
  mutation EncodeJobStop($processJobId: Int!) {
    encodeJobStop(processJobId: $processJobId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const ENCODE_JOB_DISCARD_MUTATION = `
  mutation EncodeJobDiscard($processJobId: Int!) {
    encodeJobDiscard(processJobId: $processJobId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 126, REQ-8
const MUSIC_TRACK_DOWNLOAD_RETRY_MUTATION = `
  mutation MusicTrackDownloadRetry($id: Int!) {
    musicTrackDownloadRetry(id: $id) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 126, REQ-8
const MUSIC_TRACK_DOWNLOAD_DISCARD_MUTATION = `
  mutation MusicTrackDownloadDiscard($id: Int!) {
    musicTrackDownloadDiscard(id: $id) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

const DOWNLOAD_DELETE_MUTATION = `
  mutation DownloadDelete($mediaSourceId: Int!) {
    downloadDelete(mediaSourceId: $mediaSourceId)
  }
`;

// Called from a Server Component render pass (the movie/show detail pages),
// so it uses redirectToClearSession — cookie mutation is illegal there.
//
// Unlike getMovieById, movieDownloads throws MOVIE_NOT_FOUND for a missing
// or unowned title rather than answering with an empty/null result (see the
// GraphQL Contract Delta's error table). The page already renders notFound()
// off getMovieById's null, called in the same Promise.all — swallowing a
// non-auth error here and falling back to [] (as the library listing already does)
// avoids that same condition surfacing a second time as an uncaught 500
// racing the real notFound() check.
export async function getMovieDownloads(movieId: number): Promise<Download[]> {
  const { data, errors } = await fetchGraphQL<{ movieDownloads: Download[] }>(
    MOVIE_DOWNLOADS_QUERY,
    { movieId },
  );

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    console.error("Failed to fetch movie downloads:", errors[0]?.message);
    return [];
  }

  return data?.movieDownloads ?? [];
}

export async function getShowDownloads(showId: number): Promise<Download[]> {
  const { data, errors } = await fetchGraphQL<{ showDownloads: Download[] }>(
    SHOW_DOWNLOADS_QUERY,
    { showId },
  );

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    console.error("Failed to fetch show downloads:", errors[0]?.message);
    return [];
  }

  return data?.showDownloads ?? [];
}

export async function getDownloads(): Promise<Download[]> {
  const { data, errors } = await fetchGraphQL<{ downloads: Download[] }>(
    DOWNLOADS_QUERY,
  );

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    console.error("Failed to fetch downloads:", errors[0]?.message);
    return [];
  }

  return data?.downloads ?? [];
}

export async function getActiveDownloadCount(): Promise<number> {
  try {
    const { data, errors } = await fetchGraphQL<{
      activeDownloadCount: number;
    }>(ACTIVE_DOWNLOAD_COUNT_QUERY);

    if (errors && errors.length > 0) {
      redirectToClearSession(errors);
      console.error(
        "Failed to fetch active download count:",
        errors[0]?.message,
      );
      return 0;
    }

    return data?.activeDownloadCount ?? 0;
  } catch (error) {
    unstable_rethrow(error);
    console.error("Failed to fetch active download count:", error);
    return 0;
  }
}

export type DownloadActionResult =
  | { success: true; download: Download }
  | { error: string; errorKey?: string };

// Called from the panel, a client component, so it uses
// redirectIfUnauthenticated, like every other form action.
export async function startDownloadAction(
  mediaSourceId: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{ downloadStart: Download }>(
    DOWNLOAD_START_MUTATION,
    { mediaSourceId },
  );

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, download: data!.downloadStart };
}

export async function stopDownloadAction(
  mediaSourceId: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{ downloadStop: Download }>(
    DOWNLOAD_STOP_MUTATION,
    { mediaSourceId },
  );

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, download: data!.downloadStop };
}

export async function startEncodeJobAction(
  processJobId: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{ encodeJobStart: Download }>(
    ENCODE_JOB_START_MUTATION,
    { processJobId },
  );

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, download: data!.encodeJobStart };
}

// Spec 097, REQ-14
export async function stopEncodeJobAction(
  processJobId: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{ encodeJobStop: Download }>(
    ENCODE_JOB_STOP_MUTATION,
    { processJobId },
  );

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, download: data!.encodeJobStop };
}

export async function discardEncodeJobAction(
  processJobId: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{ encodeJobDiscard: Download }>(
    ENCODE_JOB_DISCARD_MUTATION,
    { processJobId },
  );

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  return { success: true, download: data!.encodeJobDiscard };
}

// Spec 126, REQ-8
export async function retryMusicTrackDownloadAction(
  id: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{
    musicTrackDownloadRetry: Download;
  }>(MUSIC_TRACK_DOWNLOAD_RETRY_MUTATION, { id });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.musicTrackDownloadRetry) {
    return { error: "No se pudo reintentar el tema." };
  }

  return { success: true, download: data.musicTrackDownloadRetry };
}

// Spec 126, REQ-8
export async function discardMusicTrackDownloadAction(
  id: number,
): Promise<DownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{
    musicTrackDownloadDiscard: Download;
  }>(MUSIC_TRACK_DOWNLOAD_DISCARD_MUTATION, { id });

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.musicTrackDownloadDiscard) {
    return { error: "No se pudo descartar el tema." };
  }

  return { success: true, download: data.musicTrackDownloadDiscard };
}

export type DeleteDownloadActionResult =
  | { success: true }
  | { error: string; errorKey?: string };

export async function deleteDownloadAction(
  mediaSourceId: number,
): Promise<DeleteDownloadActionResult> {
  const { data, errors } = await fetchGraphQL<{ downloadDelete: boolean }>(
    DOWNLOAD_DELETE_MUTATION,
    { mediaSourceId },
  );

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return await toActionError(errors[0]);
  }

  if (!data?.downloadDelete) {
    return { error: "No se pudo borrar la descarga." };
  }

  return { success: true };
}
