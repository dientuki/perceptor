"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { redirectIfUnauthenticated } from "@/lib/auth-session";
import { DOWNLOAD_FIELDS } from "@/lib/download-fields";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError } from "@/lib/graphql-error";
import type {
  Download,
  MusicTorrentAlbum,
  MusicTorrentFile,
  MusicTorrentFolderAlbum,
} from "@/types/downloads";
import type { MusicTorrentResult } from "@/types/indexer";
import type {
  MusicAcquireAlbumsResult,
  MusicAcquireResult,
  MusicActionError,
  MusicAlbumChecklistItem,
  MusicAlbumChecklistResult,
  MusicTorrentAlbumsResult,
  MusicTorrentFilesResult,
  MusicTorrentSearchResult,
} from "@/types/music";

const ALBUMS_SOURCE_BUSY_KEY = "error.music.albums_source_busy";

type RequestError = MusicActionError & { params?: Record<string, unknown> };

// Spec 131, REQ-2 REQ-3
const SEARCH_MUSIC_TORRENTS_QUERY = `
  query SearchMusicTorrents($albumId: Int!, $query: String) {
    searchMusicTorrents(albumId: $albumId, query: $query) {
      id
      infoHash
      title
      size
      seeders
      leechers
      items { downloadUrl }
      infoUrl { downloadUrl }
      format
      pack
      candidate
      candidateRank
    }
  }
`;

// Spec 131, REQ-6
const MUSIC_TORRENT_FILES_QUERY = `
  query MusicTorrentFiles($mediaSourceId: Int!) {
    musicTorrentFiles(mediaSourceId: $mediaSourceId) {
      path
      sizeBytes
      audio
      selected
      albumId
      albumTitle
    }
  }
`;

// Spec 131, REQ-4 REQ-5
const ADD_TORRENT_TO_MUSIC_ALBUM_MUTATION = `
  mutation AddTorrentToMusicAlbum($albumId: Int!, $infoHash: String, $urls: [String!]!, $releaseTitle: String, $force: Boolean) {
    addTorrentToMusicAlbum(albumId: $albumId, infoHash: $infoHash, urls: $urls, releaseTitle: $releaseTitle, force: $force) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 131, REQ-4 REQ-5
const ADD_MAGNET_TO_MUSIC_ALBUM_MUTATION = `
  mutation AddMagnetToMusicAlbum($albumId: Int!, $magnet: String!, $force: Boolean) {
    addMagnetToMusicAlbum(albumId: $albumId, magnet: $magnet, force: $force) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 131, REQ-6; Spec 132, REQ-5 REQ-6
const SET_MUSIC_TORRENT_FILES_MUTATION = `
  mutation SetMusicTorrentFiles($mediaSourceId: Int!, $paths: [String!]!, $folderAlbums: [MusicTorrentFolderAlbumInput!]) {
    setMusicTorrentFiles(mediaSourceId: $mediaSourceId, paths: $paths, folderAlbums: $folderAlbums) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 165, REQ-4
const ASSIGN_MUSIC_TORRENT_FILES_MUTATION = `
  mutation AssignMusicTorrentFiles($mediaSourceId: Int!, $assignments: [MusicTorrentFileAssignmentInput!]!) {
    assignMusicTorrentFiles(mediaSourceId: $mediaSourceId, assignments: $assignments) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 132, REQ-5
const MUSIC_TORRENT_ALBUMS_QUERY = `
  query MusicTorrentAlbums($mediaSourceId: Int!) {
    musicTorrentAlbums(mediaSourceId: $mediaSourceId) {
      id
      title
      trackCount
      scanned
    }
  }
`;

// Spec 132, REQ-1
const SEARCH_MUSIC_ARTIST_TORRENTS_QUERY = `
  query SearchMusicArtistTorrents($artistId: Int!, $query: String) {
    searchMusicArtistTorrents(artistId: $artistId, query: $query) {
      id
      infoHash
      title
      size
      seeders
      leechers
      items { downloadUrl }
      infoUrl { downloadUrl }
      format
      pack
      candidate
      candidateRank
    }
  }
`;

// Spec 132, REQ-2
const ARTIST_ALBUM_CHECKLIST_QUERY = `
  query ArtistAlbumChecklist($id: Int!) {
    musicArtist(id: $id) {
      albums {
        id
        title
        year
        status
        inLibrary
        tracks { id }
      }
    }
  }
`;

// Spec 132, REQ-2 REQ-4
const ADD_TORRENT_TO_MUSIC_ALBUMS_MUTATION = `
  mutation AddTorrentToMusicAlbums($albumIds: [Int!]!, $infoHash: String, $urls: [String!]!, $releaseTitle: String, $force: Boolean) {
    addTorrentToMusicAlbums(albumIds: $albumIds, infoHash: $infoHash, urls: $urls, releaseTitle: $releaseTitle, force: $force) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 132, REQ-2 REQ-4
const ADD_MAGNET_TO_MUSIC_ALBUMS_MUTATION = `
  mutation AddMagnetToMusicAlbums($albumIds: [Int!]!, $magnet: String!, $force: Boolean) {
    addMagnetToMusicAlbums(albumIds: $albumIds, magnet: $magnet, force: $force) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

async function connectionFailed(): Promise<MusicActionError> {
  const t = await getTranslations("errors");
  return { error: t("network.connectionFailed") };
}

async function runRequest<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<{ data: T } | RequestError> {
  let result: Awaited<ReturnType<typeof fetchGraphQL<T>>>;
  try {
    result = await fetchGraphQL<T>(query, variables);
  } catch (_err) {
    return connectionFailed();
  }

  const { data, errors } = result;

  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    return {
      ...(await toActionError(errors[0])),
      params: errors[0].extensions?.i18n?.params,
    };
  }

  if (!data) return connectionFailed();

  return { data };
}

function toPlainError(error: RequestError): MusicActionError {
  return { error: error.error, errorKey: error.errorKey };
}

// Spec 132, GraphQL Contract Delta
function toAlbumsError(error: RequestError): MusicAcquireAlbumsResult {
  const albums = error.params?.albums;
  if (error.errorKey === ALBUMS_SOURCE_BUSY_KEY && typeof albums === "string") {
    return { ...toPlainError(error), busyAlbums: albums };
  }
  return toPlainError(error);
}

function revalidateAlbums(downloads: Download[]): void {
  revalidatePath("/downloads");
  for (const download of downloads) {
    if (download.musicAlbumId !== null) {
      revalidatePath(`/music/albums/${download.musicAlbumId}`);
    }
  }
}

// Spec 131, REQ-2 REQ-3
export async function searchMusicTorrentsAction(
  albumId: string,
  query: string,
): Promise<MusicTorrentSearchResult> {
  const trimmed = query.trim();
  const result = await runRequest<{
    searchMusicTorrents: MusicTorrentResult[] | null;
  }>(SEARCH_MUSIC_TORRENTS_QUERY, {
    albumId: Number(albumId),
    query: trimmed === "" ? null : trimmed,
  });
  if ("error" in result) return toPlainError(result);
  return { results: result.data.searchMusicTorrents ?? [] };
}

// Spec 131, REQ-4 REQ-5
export async function addTorrentToMusicAlbumAction(
  albumId: string,
  infoHash: string | null,
  urls: string[],
  releaseTitle: string | null,
  force: boolean,
): Promise<MusicAcquireResult> {
  const result = await runRequest<{ addTorrentToMusicAlbum: Download | null }>(
    ADD_TORRENT_TO_MUSIC_ALBUM_MUTATION,
    { albumId: Number(albumId), infoHash, urls, releaseTitle, force },
  );
  if ("error" in result) return toPlainError(result);
  const download = result.data.addTorrentToMusicAlbum;
  if (!download) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true, download };
}

// Spec 131, REQ-4 REQ-5
export async function addMagnetToMusicAlbumAction(
  albumId: string,
  magnet: string,
  force: boolean,
): Promise<MusicAcquireResult> {
  const result = await runRequest<{ addMagnetToMusicAlbum: Download | null }>(
    ADD_MAGNET_TO_MUSIC_ALBUM_MUTATION,
    { albumId: Number(albumId), magnet: magnet.trim(), force },
  );
  if ("error" in result) return toPlainError(result);
  const download = result.data.addMagnetToMusicAlbum;
  if (!download) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true, download };
}

// Spec 131, REQ-6
export async function getMusicTorrentFilesAction(
  mediaSourceId: number,
): Promise<MusicTorrentFilesResult> {
  const result = await runRequest<{
    musicTorrentFiles: MusicTorrentFile[] | null;
  }>(MUSIC_TORRENT_FILES_QUERY, { mediaSourceId });
  if ("error" in result) return toPlainError(result);
  return { files: result.data.musicTorrentFiles ?? [] };
}

// Spec 132, REQ-5
export async function getMusicTorrentAlbumsAction(
  mediaSourceId: number,
): Promise<MusicTorrentAlbumsResult> {
  const result = await runRequest<{
    musicTorrentAlbums: MusicTorrentAlbum[] | null;
  }>(MUSIC_TORRENT_ALBUMS_QUERY, { mediaSourceId });
  if ("error" in result) return toPlainError(result);
  return { albums: result.data.musicTorrentAlbums ?? [] };
}

// Spec 131, REQ-6; Spec 132, REQ-5 REQ-6
export async function setMusicTorrentFilesAction(
  mediaSourceId: number,
  paths: string[],
  folderAlbums: MusicTorrentFolderAlbum[] = [],
): Promise<MusicAcquireResult> {
  const variables: Record<string, unknown> = { mediaSourceId, paths };
  if (folderAlbums.length > 0) variables.folderAlbums = folderAlbums;
  const result = await runRequest<{ setMusicTorrentFiles: Download | null }>(
    SET_MUSIC_TORRENT_FILES_MUTATION,
    variables,
  );
  if ("error" in result) return toPlainError(result);
  const download = result.data.setMusicTorrentFiles;
  if (!download) return connectionFailed();
  revalidatePath("/downloads");
  if (download.musicAlbumId !== null) {
    revalidatePath(`/music/albums/${download.musicAlbumId}`);
  }
  return { success: true, download };
}

// Spec 165, REQ-4
export async function assignMusicTorrentFilesAction(
  mediaSourceId: number,
  assignments: { path: string; trackId: number }[],
): Promise<MusicAcquireResult> {
  const result = await runRequest<{
    assignMusicTorrentFiles: Download | null;
  }>(ASSIGN_MUSIC_TORRENT_FILES_MUTATION, { mediaSourceId, assignments });
  if ("error" in result) return toPlainError(result);
  const download = result.data.assignMusicTorrentFiles;
  if (!download) return connectionFailed();
  revalidateAlbums([download]);
  return { success: true, download };
}

// Spec 132, REQ-1
export async function searchMusicArtistTorrentsAction(
  artistId: string,
  query: string,
): Promise<MusicTorrentSearchResult> {
  const trimmed = query.trim();
  const result = await runRequest<{
    searchMusicArtistTorrents: MusicTorrentResult[] | null;
  }>(SEARCH_MUSIC_ARTIST_TORRENTS_QUERY, {
    artistId: Number(artistId),
    query: trimmed === "" ? null : trimmed,
  });
  if ("error" in result) return toPlainError(result);
  return { results: result.data.searchMusicArtistTorrents ?? [] };
}

// Spec 132, REQ-2
export async function getArtistAlbumChecklistAction(
  artistId: string,
): Promise<MusicAlbumChecklistResult> {
  const result = await runRequest<{
    musicArtist: {
      albums: {
        id: string;
        title: string;
        year: number | null;
        status: string;
        inLibrary: boolean;
        tracks: { id: string }[];
      }[];
    } | null;
  }>(ARTIST_ALBUM_CHECKLIST_QUERY, { id: Number(artistId) });
  if ("error" in result) return toPlainError(result);
  const artist = result.data.musicArtist;
  if (!artist) return connectionFailed();
  const albums: MusicAlbumChecklistItem[] = artist.albums
    .filter((album) => album.inLibrary && album.status !== "COMPLETED")
    .map((album) => ({
      id: String(album.id),
      title: album.title,
      year: album.year,
      trackCount: album.tracks.length,
      busy: album.status !== "MISSING" && album.status !== "ERROR",
    }));
  return { albums };
}

// Spec 132, REQ-2 REQ-4
export async function addTorrentToMusicAlbumsAction(
  albumIds: string[],
  infoHash: string | null,
  urls: string[],
  releaseTitle: string | null,
  force: boolean,
): Promise<MusicAcquireAlbumsResult> {
  const result = await runRequest<{
    addTorrentToMusicAlbums: Download[] | null;
  }>(ADD_TORRENT_TO_MUSIC_ALBUMS_MUTATION, {
    albumIds: albumIds.map(Number),
    infoHash,
    urls,
    releaseTitle,
    force,
  });
  if ("error" in result) return toAlbumsError(result);
  const downloads = result.data.addTorrentToMusicAlbums;
  if (!downloads) return connectionFailed();
  revalidateAlbums(downloads);
  return { success: true, downloads };
}

// Spec 132, REQ-2 REQ-4
export async function addMagnetToMusicAlbumsAction(
  albumIds: string[],
  magnet: string,
  force: boolean,
): Promise<MusicAcquireAlbumsResult> {
  const result = await runRequest<{
    addMagnetToMusicAlbums: Download[] | null;
  }>(ADD_MAGNET_TO_MUSIC_ALBUMS_MUTATION, {
    albumIds: albumIds.map(Number),
    magnet: magnet.trim(),
    force,
  });
  if ("error" in result) return toAlbumsError(result);
  const downloads = result.data.addMagnetToMusicAlbums;
  if (!downloads) return connectionFailed();
  revalidateAlbums(downloads);
  return { success: true, downloads };
}
