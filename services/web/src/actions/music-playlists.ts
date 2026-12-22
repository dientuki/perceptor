"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError, translateGraphQLError } from "@/lib/graphql-error";
import {
  MUSIC_PLAYLIST_ERROR_KEYS,
  type MusicPlaylist,
  type MusicPlaylistActionError,
  type MusicPlaylistEntryErrorKey,
  type MusicPlaylistEntryMatch,
  type MusicPlaylistEntryResult,
  type MusicPlaylistImportErrorKey,
  type MusicPlaylistImportResult,
  type MusicPlaylistRemoveErrorKey,
  type MusicPlaylistRemoveResult,
  type MusicPlaylistSummary,
  type MusicPlaylistSyncErrorKey,
  type MusicPlaylistSyncResult,
  type MusicPlaylistSyncState,
  type SpotifyLinkImport,
  type SpotifyLinkImportErrorKey,
  type SpotifyLinkImportResult,
  type YoutubeAlbumImport,
  type YoutubeAlbumImportDismissResult,
  type YoutubeLinkImport,
  type YoutubeLinkImportErrorKey,
  type YoutubeLinkImportResult,
} from "@/types/music";

const PLAYLIST_SUMMARY_FIELDS = `
  id
  spotifyId
  spotifyUrl
  source
  youtubePlaylistId
  sourceUrl
  name
  ownerName
  coverUrl
  syncState
  possiblyTruncated
  entryCount
  matchedCount
  completedCount
  lastSyncedAt
  lastError {
    stage
    key
    params
    message
  }
`;

const MUSIC_PLAYLISTS_QUERY = `
  query MusicPlaylists {
    musicPlaylists {
      ${PLAYLIST_SUMMARY_FIELDS}
    }
  }
`;

const MUSIC_PLAYLIST_QUERY = `
  query MusicPlaylist($id: Int!) {
    musicPlaylist(id: $id) {
      ${PLAYLIST_SUMMARY_FIELDS}
      deviceIds
      entries {
        position
        spotifyTrackId
        youtubeVideoId
        title
        artistLine
        durationMs
        match
        matchChosenByUser
        removedFromLibrary
        track {
          id
          title
          status
          discNumber
          position
        }
        album {
          id
          title
          coverUrl
          year
        }
        lastError {
          stage
          key
          params
          message
        }
      }
    }
  }
`;

const IMPORT_MUSIC_PLAYLIST_MUTATION = `
  mutation ImportMusicPlaylist($url: String!) {
    importMusicPlaylist(url: $url) {
      id
    }
  }
`;

const IMPORT_SPOTIFY_LINK_MUTATION = `
  mutation ImportSpotifyLink($url: String!) {
    importSpotifyLink(url: $url) {
      kind
      playlist {
        id
      }
      album {
        id
      }
      track {
        id
      }
    }
  }
`;

const IMPORT_YOUTUBE_LINK_MUTATION = `
  mutation ImportYoutubeLink($url: String!, $asAlbum: Boolean) {
    importYoutubeLink(url: $url, asAlbum: $asAlbum) {
      kind
      playlist {
        id
      }
      albumImport {
        id
      }
    }
  }
`;

const YOUTUBE_ALBUM_IMPORT_FIELDS = `
  id
  youtubePlaylistId
  youtubeUrl
  state
  album {
    id
  }
  lastError {
    stage
    key
    params
    message
  }
  createdAt
`;

const YOUTUBE_ALBUM_IMPORTS_QUERY = `
  query YoutubeAlbumImports {
    youtubeAlbumImports {
      ${YOUTUBE_ALBUM_IMPORT_FIELDS}
    }
  }
`;

const YOUTUBE_ALBUM_IMPORT_QUERY = `
  query YoutubeAlbumImport($id: Int!) {
    youtubeAlbumImport(id: $id) {
      ${YOUTUBE_ALBUM_IMPORT_FIELDS}
    }
  }
`;

const DISMISS_YOUTUBE_ALBUM_IMPORT_MUTATION = `
  mutation DismissYoutubeAlbumImport($id: Int!) {
    dismissYoutubeAlbumImport(id: $id)
  }
`;

const SYNC_MUSIC_PLAYLIST_MUTATION = `
  mutation SyncMusicPlaylist($id: Int!) {
    syncMusicPlaylist(id: $id) {
      id
      syncState
    }
  }
`;

const DOWNLOAD_MUSIC_PLAYLIST_MUTATION = `
  mutation DownloadMusicPlaylist($id: Int!) {
    downloadMusicPlaylist(id: $id) {
      id
    }
  }
`;

const REMOVE_MUSIC_PLAYLIST_MUTATION = `
  mutation RemoveMusicPlaylist($id: Int!) {
    removeMusicPlaylist(id: $id)
  }
`;

const SET_MUSIC_PLAYLIST_ENTRY_TRACK_MUTATION = `
  mutation SetMusicPlaylistEntryTrack($playlistId: Int!, $position: Int!, $spotifyTrackId: String, $youtubeVideoId: String, $trackId: Int!) {
    setMusicPlaylistEntryTrack(playlistId: $playlistId, position: $position, spotifyTrackId: $spotifyTrackId, youtubeVideoId: $youtubeVideoId, trackId: $trackId) {
      position
      match
    }
  }
`;

const RESTORE_MUSIC_PLAYLIST_ENTRY_MUTATION = `
  mutation RestoreMusicPlaylistEntry($playlistId: Int!, $position: Int!, $spotifyTrackId: String, $youtubeVideoId: String) {
    restoreMusicPlaylistEntry(playlistId: $playlistId, position: $position, spotifyTrackId: $spotifyTrackId, youtubeVideoId: $youtubeVideoId) {
      position
      match
    }
  }
`;

const IMPORT_ERROR_KEYS: readonly MusicPlaylistImportErrorKey[] = [
  MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled,
  MUSIC_PLAYLIST_ERROR_KEYS.urlInvalid,
  MUSIC_PLAYLIST_ERROR_KEYS.notFound,
  MUSIC_PLAYLIST_ERROR_KEYS.unavailable,
];

const LINK_ERROR_KEYS: readonly SpotifyLinkImportErrorKey[] = [
  MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled,
  MUSIC_PLAYLIST_ERROR_KEYS.urlInvalid,
  MUSIC_PLAYLIST_ERROR_KEYS.notFound,
  MUSIC_PLAYLIST_ERROR_KEYS.unavailable,
  MUSIC_PLAYLIST_ERROR_KEYS.catalogUnavailable,
  MUSIC_PLAYLIST_ERROR_KEYS.spotifyAlbumNoMatch,
  MUSIC_PLAYLIST_ERROR_KEYS.noMatch,
  MUSIC_PLAYLIST_ERROR_KEYS.trackNotInAlbum,
];

const YOUTUBE_LINK_ERROR_KEYS: readonly YoutubeLinkImportErrorKey[] = [
  MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled,
  MUSIC_PLAYLIST_ERROR_KEYS.urlInvalid,
  MUSIC_PLAYLIST_ERROR_KEYS.notFound,
  MUSIC_PLAYLIST_ERROR_KEYS.unavailable,
];

const SYNC_ERROR_KEYS: readonly MusicPlaylistSyncErrorKey[] = [
  MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled,
  MUSIC_PLAYLIST_ERROR_KEYS.notFound,
  MUSIC_PLAYLIST_ERROR_KEYS.unavailable,
  MUSIC_PLAYLIST_ERROR_KEYS.notAvailable,
];

const REMOVE_ERROR_KEYS: readonly MusicPlaylistRemoveErrorKey[] = [
  MUSIC_PLAYLIST_ERROR_KEYS.notAvailable,
];

const ENTRY_ERROR_KEYS: readonly MusicPlaylistEntryErrorKey[] = [
  MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled,
  MUSIC_PLAYLIST_ERROR_KEYS.notAvailable,
  MUSIC_PLAYLIST_ERROR_KEYS.entryNotFound,
];

export type MusicPlaylistEntryKey =
  | { spotifyTrackId: string }
  | { youtubeVideoId: string };

type RawActionError = { error: string; errorKey?: string };

function narrow<K extends string>(
  failure: RawActionError,
  allowed: readonly K[],
): MusicPlaylistActionError<K> {
  const key = allowed.find((candidate) => candidate === failure.errorKey);
  return { error: failure.error, errorKey: key ?? null };
}

async function connectionFailed(): Promise<RawActionError> {
  const t = await getTranslations("errors");
  return { error: t("network.connectionFailed") };
}

async function runMutation<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<{ data: T } | RawActionError> {
  let result: Awaited<ReturnType<typeof fetchGraphQL<T>>>;
  try {
    result = await fetchGraphQL<T>(query, variables);
  } catch (_err) {
    return connectionFailed();
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return toActionError(errors[0]);
  }

  if (!data) return connectionFailed();

  return { data };
}

// Spec 129, REQ-11 REQ-13
export async function getMusicPlaylists(): Promise<
  MusicPlaylistSummary[] | null
> {
  const { data, errors } = await fetchGraphQL<{
    musicPlaylists: MusicPlaylistSummary[];
  }>(MUSIC_PLAYLISTS_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    if (
      errors[0]?.extensions?.i18n?.key ===
      MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled
    ) {
      return null;
    }
    throw new Error(
      (await translateGraphQLError(errors[0])) ||
        "Error al obtener las playlists",
    );
  }

  return data?.musicPlaylists ?? [];
}

// Spec 129, REQ-11 REQ-12 REQ-13
export async function getMusicPlaylist(
  id: number,
): Promise<MusicPlaylist | null> {
  const { data, errors } = await fetchGraphQL<{
    musicPlaylist: MusicPlaylist | null;
  }>(MUSIC_PLAYLIST_QUERY, { id });

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    const key = errors[0]?.extensions?.i18n?.key;
    if (
      key === MUSIC_PLAYLIST_ERROR_KEYS.notAvailable ||
      key === MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled
    ) {
      return null;
    }
    throw new Error(
      (await translateGraphQLError(errors[0])) ||
        "Error al obtener la playlist",
    );
  }

  return data?.musicPlaylist ?? null;
}

// Spec 129, REQ-1 REQ-2 REQ-12 REQ-13
export async function importMusicPlaylistAction(
  url: string,
): Promise<MusicPlaylistImportResult> {
  const result = await runMutation<{
    importMusicPlaylist: { id: number } | null;
  }>(IMPORT_MUSIC_PLAYLIST_MUTATION, { url });
  if ("error" in result) return narrow(result, IMPORT_ERROR_KEYS);
  const id = result.data.importMusicPlaylist?.id;
  if (id === undefined || id === null) {
    return narrow(await connectionFailed(), IMPORT_ERROR_KEYS);
  }
  revalidatePath("/music", "layout");
  return { success: true, id: String(id) };
}

// Spec 129, REQ-1 REQ-15 REQ-16 REQ-17
export async function importSpotifyLinkAction(
  url: string,
): Promise<SpotifyLinkImportResult> {
  const noParams = { artist: null, name: null };
  let result: Awaited<
    ReturnType<typeof fetchGraphQL<{ importSpotifyLink: SpotifyLinkImport }>>
  >;
  try {
    result = await fetchGraphQL<{ importSpotifyLink: SpotifyLinkImport }>(
      IMPORT_SPOTIFY_LINK_MUTATION,
      { url },
    );
  } catch (_err) {
    return {
      ...narrow(await connectionFailed(), LINK_ERROR_KEYS),
      ...noParams,
    };
  }

  const { data, errors } = result;
  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    const failure = await toActionError(errors[0]);
    const params = errors[0]?.extensions?.i18n?.params;
    const text = (value: unknown) =>
      typeof value === "string" && value.trim() ? value : null;
    return {
      ...narrow(failure, LINK_ERROR_KEYS),
      artist: text(params?.artist),
      name: text(params?.name),
    };
  }

  const link = data?.importSpotifyLink;
  let href: string | null = null;
  if (link?.kind === "PLAYLIST" && link.playlist) {
    href = `/music/playlists/${link.playlist.id}`;
  } else if ((link?.kind === "ALBUM" || link?.kind === "TRACK") && link.album) {
    href = `/music/albums/${link.album.id}`;
  }
  if (!href) {
    return {
      ...narrow(await connectionFailed(), LINK_ERROR_KEYS),
      ...noParams,
    };
  }
  revalidatePath("/music", "layout");
  return { success: true, href };
}

// Spec 161, REQ-1 REQ-2 REQ-3 REQ-20
export async function importYoutubeLinkAction(
  url: string,
  asAlbum: boolean,
): Promise<YoutubeLinkImportResult> {
  const result = await runMutation<{ importYoutubeLink: YoutubeLinkImport }>(
    IMPORT_YOUTUBE_LINK_MUTATION,
    { url, asAlbum },
  );
  if ("error" in result) return narrow(result, YOUTUBE_LINK_ERROR_KEYS);
  const link = result.data.importYoutubeLink;
  revalidatePath("/music", "layout");
  if (link.kind === "PLAYLIST" && link.playlist) {
    return {
      success: true,
      kind: "PLAYLIST",
      href: `/music/playlists/${link.playlist.id}`,
    };
  }
  if (link.kind === "ALBUM" && link.albumImport) {
    return { success: true, kind: "ALBUM" };
  }
  return narrow(await connectionFailed(), YOUTUBE_LINK_ERROR_KEYS);
}

// Spec 161, REQ-7
export async function getYoutubeAlbumImports(): Promise<YoutubeAlbumImport[]> {
  const { data, errors } = await fetchGraphQL<{
    youtubeAlbumImports: YoutubeAlbumImport[];
  }>(YOUTUBE_ALBUM_IMPORTS_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    const key = errors[0]?.extensions?.i18n?.key;
    if (key === MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled) return [];
    throw new Error(
      (await translateGraphQLError(errors[0])) ||
        "Error al obtener las importaciones de YouTube",
    );
  }

  return data?.youtubeAlbumImports ?? [];
}

// Spec 161, REQ-7
export async function getYoutubeAlbumImport(
  id: string,
): Promise<YoutubeAlbumImport | null> {
  const { data, errors } = await fetchGraphQL<{
    youtubeAlbumImport: YoutubeAlbumImport | null;
  }>(YOUTUBE_ALBUM_IMPORT_QUERY, { id: Number(id) });

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    const key = errors[0]?.extensions?.i18n?.key;
    if (
      key === MUSIC_PLAYLIST_ERROR_KEYS.notAvailable ||
      key === MUSIC_PLAYLIST_ERROR_KEYS.typeDisabled
    ) {
      return null;
    }
    throw new Error(
      (await translateGraphQLError(errors[0])) ||
        "Error al obtener la importación de YouTube",
    );
  }

  return data?.youtubeAlbumImport ?? null;
}

// Spec 161, REQ-7 REQ-15
export async function dismissYoutubeAlbumImportAction(
  id: string,
): Promise<YoutubeAlbumImportDismissResult> {
  const result = await runMutation<{ dismissYoutubeAlbumImport: boolean }>(
    DISMISS_YOUTUBE_ALBUM_IMPORT_MUTATION,
    { id: Number(id) },
  );
  if ("error" in result) return narrow(result, REMOVE_ERROR_KEYS);
  if (result.data.dismissYoutubeAlbumImport !== true) {
    return narrow(await connectionFailed(), REMOVE_ERROR_KEYS);
  }
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 129, REQ-9 REQ-12 REQ-13
export async function syncMusicPlaylistAction(
  id: string,
): Promise<MusicPlaylistSyncResult> {
  const result = await runMutation<{
    syncMusicPlaylist: { id: number; syncState: MusicPlaylistSyncState } | null;
  }>(SYNC_MUSIC_PLAYLIST_MUTATION, { id: Number(id) });
  if ("error" in result) return narrow(result, SYNC_ERROR_KEYS);
  const playlist = result.data.syncMusicPlaylist;
  if (!playlist) return narrow(await connectionFailed(), SYNC_ERROR_KEYS);
  revalidatePath("/music", "layout");
  return { success: true, syncState: playlist.syncState };
}

// Spec 129, REQ-18
export async function downloadMusicPlaylistAction(
  id: string,
): Promise<{ success: true } | { error: string }> {
  const result = await runMutation<{
    downloadMusicPlaylist: { id: number } | null;
  }>(DOWNLOAD_MUSIC_PLAYLIST_MUTATION, { id: Number(id) });
  if ("error" in result) return narrow(result, SYNC_ERROR_KEYS);
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 129, REQ-10
export async function removeMusicPlaylistAction(
  id: string,
): Promise<MusicPlaylistRemoveResult> {
  const result = await runMutation<{ removeMusicPlaylist: boolean | null }>(
    REMOVE_MUSIC_PLAYLIST_MUTATION,
    { id: Number(id) },
  );
  if ("error" in result) return narrow(result, REMOVE_ERROR_KEYS);
  if (result.data.removeMusicPlaylist !== true) {
    return narrow(await connectionFailed(), REMOVE_ERROR_KEYS);
  }
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 129, REQ-8b
export async function setMusicPlaylistEntryTrackAction(
  playlistId: string,
  position: number,
  key: MusicPlaylistEntryKey,
  trackId: string,
): Promise<MusicPlaylistEntryResult> {
  const result = await runMutation<{
    setMusicPlaylistEntryTrack: {
      position: number;
      match: MusicPlaylistEntryMatch;
    } | null;
  }>(SET_MUSIC_PLAYLIST_ENTRY_TRACK_MUTATION, {
    playlistId: Number(playlistId),
    position,
    spotifyTrackId: "spotifyTrackId" in key ? key.spotifyTrackId : null,
    youtubeVideoId: "youtubeVideoId" in key ? key.youtubeVideoId : null,
    trackId: Number(trackId),
  });
  if ("error" in result) return narrow(result, ENTRY_ERROR_KEYS);
  const entry = result.data.setMusicPlaylistEntryTrack;
  if (!entry) return narrow(await connectionFailed(), ENTRY_ERROR_KEYS);
  revalidatePath("/music", "layout");
  return { success: true, match: entry.match };
}

// Spec 129, REQ-10b
export async function restoreMusicPlaylistEntryAction(
  playlistId: string,
  position: number,
  key: MusicPlaylistEntryKey,
): Promise<MusicPlaylistEntryResult> {
  const result = await runMutation<{
    restoreMusicPlaylistEntry: {
      position: number;
      match: MusicPlaylistEntryMatch;
    } | null;
  }>(RESTORE_MUSIC_PLAYLIST_ENTRY_MUTATION, {
    playlistId: Number(playlistId),
    position,
    spotifyTrackId: "spotifyTrackId" in key ? key.spotifyTrackId : null,
    youtubeVideoId: "youtubeVideoId" in key ? key.youtubeVideoId : null,
  });
  if ("error" in result) return narrow(result, ENTRY_ERROR_KEYS);
  const entry = result.data.restoreMusicPlaylistEntry;
  if (!entry) return narrow(await connectionFailed(), ENTRY_ERROR_KEYS);
  revalidatePath("/music", "layout");
  return { success: true, match: entry.match };
}
