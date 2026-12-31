"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import {
  redirectIfUnauthenticated,
  redirectToClearSession,
} from "@/lib/auth-session";
import { DOWNLOAD_FIELDS } from "@/lib/download-fields";
import { fetchGraphQL } from "@/lib/graphql-client";
import { toActionError, translateGraphQLError } from "@/lib/graphql-error";
import { PAGE_SIZES } from "@/lib/library-params";
import {
  MUSIC_DISPLAY_COOKIE,
  parseMusicDisplayCookie,
  serializeMusicDisplayCookie,
} from "@/lib/music-params";
import type { Download } from "@/types/downloads";
import type {
  MusicAcquireArtistResult,
  MusicAcquireResult,
  MusicActionError,
  MusicAddResult,
  MusicAlbum,
  MusicAlbumCleanResult,
  MusicAlbumCompilationResult,
  MusicAlbumDiscYoutubePlaylist,
  MusicAlbumGenresResult,
  MusicAlbumRetagResult,
  MusicAlbumSort,
  MusicAlbumTitleResult,
  MusicArtist,
  MusicArtistChoice,
  MusicArtistChoicesResult,
  MusicArtistRefreshResult,
  MusicAutoAcquireResult,
  MusicCandidatesResult,
  MusicCatalogReference,
  MusicDiscPlaylistResult,
  MusicDiscVideoActionResult,
  MusicEdition,
  MusicEditionSwitchResult,
  MusicEditionsResult,
  MusicLibraryPage,
  MusicLibraryView,
  MusicNewRelease,
  MusicNewReleasesResult,
  MusicReadableArtistInput,
  MusicReadableNames,
  MusicReadableNamesResult,
  MusicReadableNamesSaveResult,
  MusicReadableTrackInput,
  MusicRemovalResult,
  MusicSearchOutcome,
  MusicSearchResults,
  MusicTrack,
  MusicTrackArtistInput,
  MusicTrackCandidate,
  MusicTrackCorrectionResult,
  MusicTrackDetailsResult,
  YoutubeDiscSegmentInput,
} from "@/types/music";
import { MUSIC_DISC_ERROR_KEYS } from "@/types/music";

const TYPE_DISABLED_KEY = "error.media.type_disabled";
const NOT_AVAILABLE_KEY = "error.music.not_available";

const ALBUM_SUMMARY_FIELDS = `
  id
  mbid
  source
  sourceId
  title
  primaryType
  secondaryTypes
  year
  coverUrl
  inLibrary
  status
  artist { id name }
  compilationArtistName
`;

const TRACK_FIELDS = `
  id
  recordingMbid
  discNumber
  position
  title
  catalogTitle
  titleEdited
  durationMs
  status
  youtubeVideoId
  youtubeChosenByUser
  youtubeSegmentStartMs
  youtubeSegmentEndMs
  audioContainer
  audioCodec
  audioBitrateKbps
  artistCredit
  artists {
    name
    artist { id }
  }
  artistsEdited
  catalogArtists {
    name
    artist { id }
  }
  source
  cleanable
  lastError {
    stage
    key
    params
    message
  }
`;

// Spec 144, REQ-9
const RETAG_FIELDS = `
  id
  status
  total
  processed
  coverOnly
  noCover
  retagged
  skippedAdopted
  missing
  failed
  failures {
    trackId
    discNumber
    position
    title
    reasonKey
  }
  startedAt
  finishedAt
  rename {
    kind
    toCompilation
    fromTitle
    toTitle
    outcome
    reasonKey
  }
`;

// Spec 146, REQ-9
const CLEAN_FIELDS = `
  id
  status
  total
  processed
  deleted
  skippedAdopted
  missing
  failed
  failures {
    trackId
    discNumber
    position
    title
    reasonKey
  }
  removeAfter
  removed
  switchAfter
  switched
  startedAt
  finishedAt
`;

const SEARCH_MUSIC_QUERY = `
  query SearchMusic($query: String!) {
    searchMusic(query: $query) {
      artists {
        mbid
        source
        sourceId
        sourceUrl
        alsoIn
        name
        disambiguation
        artistType
        country
        artistId
        logoUrl
        thumbUrl
        inLibrary
      }
      albums {
        mbid
        source
        sourceId
        artistSourceId
        sourceUrl
        alsoIn
        title
        artistName
        artistMbid
        primaryType
        secondaryTypes
        year
        coverUrl
        albumId
        inLibrary
      }
      unavailableSources
    }
  }
`;

const MUSIC_LIBRARY_PAGE_QUERY = `
  query MusicLibraryPage($view: MusicLibraryView!, $sort: MusicAlbumSort!, $genre: String, $page: Int!, $pageSize: Int!, $search: String) {
    musicLibraryPage(view: $view, sort: $sort, genre: $genre, page: $page, pageSize: $pageSize, search: $search) {
      view
      artists {
        id
        mbid
        name
        disambiguation
        artistType
        country
        logoUrl
        thumbUrl
      }
      albums {
        ${ALBUM_SUMMARY_FIELDS}
      }
      genres {
        name
        albumCount
      }
      totalCount
      page
      pageSize
      totalPages
    }
  }
`;

const MUSIC_ARTIST_QUERY = `
  query MusicArtist($id: Int!) {
    musicArtist(id: $id) {
      id
      mbid
      name
      catalogName
      nameEdited
      disambiguation
      artistType
      country
      logoUrl
      thumbUrl
      genres
      followed
      discographyPending
      deviceIds
      source
      catalogLinks {
        source
        sourceId
        sourceUrl
        linkedBy
      }
      albums {
        ${ALBUM_SUMMARY_FIELDS}
        genres
        compilation
        firstReleaseDate
      }
      appearsOn {
        album {
          ${ALBUM_SUMMARY_FIELDS}
          genres
          compilation
          firstReleaseDate
        }
        tracks {
          id
          title
        }
      }
    }
  }
`;

const MUSIC_ALBUM_QUERY = `
  query MusicAlbum($id: Int!) {
    musicAlbum(id: $id) {
      ${ALBUM_SUMMARY_FIELDS}
      artist { catalogName }
      hasJapaneseNames
      firstReleaseDate
      autoAcquire
      isNewRelease
      genres
      editionMbid
      editionLabel
      editionSourceId
      sourceUrl
      enrichedFrom
      barcode
      status
      downloadedTrackCount
      otherOwners
      genresEdited
      catalogTitle
      titleEdited
      compilation
      compilationLocked
      coverUploaded
      compilationArtistName
      compilationArtistId
      deviceIds
      lastRetag {
        ${RETAG_FIELDS}
      }
      coverMismatch {
        fixable
        tracks { trackId discNumber position title adopted }
      }
      cleanableTrackCount
      libraryFileCount
      acquisitionInFlight
      discCounts {
        discNumber
        libraryFileCount
        acquisitionInFlight
        openUploadSessionId
      }
      lastClean {
        ${CLEAN_FIELDS}
      }
      discYoutubePlaylists {
        discNumber
        kind
        segmentSource
        videoDurationMs
        tracksDurationMs
        reviewSegments {
          position
          trackTitle
          trackDurationMs
          toleranceMs
          startMs
          endMs
        }
        segmentsReviewed
        youtubePlaylistId
        youtubeUrl
        state
        replacedCount
        lastError {
          stage
          key
          params
          message
        }
        createdAt
      }
      tracks {
        ${TRACK_FIELDS}
      }
    }
  }
`;

// Spec 155, REQ-2
const NEW_MUSIC_RELEASES_QUERY = `
  query NewMusicReleases {
    newMusicReleases {
      ${ALBUM_SUMMARY_FIELDS}
      firstReleaseDate
      isNewRelease
    }
  }
`;

// Spec 155, REQ-3
const SET_MUSIC_ALBUM_AUTO_ACQUIRE_MUTATION = `
  mutation SetMusicAlbumAutoAcquire($albumId: Int!, $enabled: Boolean!) {
    setMusicAlbumAutoAcquire(albumId: $albumId, enabled: $enabled) {
      id
      autoAcquire
      inLibrary
    }
  }
`;

const MUSIC_ARTIST_GENRES_QUERY = `
  query MusicArtistGenres($id: Int!) {
    musicArtist(id: $id) {
      genres
      albums {
        genres
      }
    }
  }
`;

const MUSIC_ALBUM_EDITIONS_QUERY = `
  query MusicAlbumEditions($albumId: Int!) {
    musicAlbumEditions(albumId: $albumId) {
      mbid
      source
      sourceId
      storefront
      title
      date
      country
      format
      trackCount
      disambiguation
      selected
    }
  }
`;

const ADD_MUSIC_ARTIST_MUTATION = `
  mutation AddMusicArtist($source: MusicCatalogSource, $sourceId: String) {
    addMusicArtist(source: $source, sourceId: $sourceId) {
      id
    }
  }
`;

const ADD_MUSIC_ALBUM_MUTATION = `
  mutation AddMusicAlbum($source: MusicCatalogSource, $sourceId: String) {
    addMusicAlbum(source: $source, sourceId: $sourceId) {
      id
    }
  }
`;

const SET_MUSIC_ALBUM_EDITION_MUTATION = `
  mutation SetMusicAlbumEdition(
    $albumId: Int!
    $editionMbid: String
    $editionSourceId: String
    $force: Boolean
  ) {
    setMusicAlbumEdition(
      albumId: $albumId
      editionMbid: $editionMbid
      editionSourceId: $editionSourceId
      force: $force
    ) {
      id
    }
  }
`;

// Spec 161, REQ-16 REQ-17
const SET_MUSIC_ALBUM_DISC_YOUTUBE_PLAYLIST_MUTATION = `
  mutation SetMusicAlbumDiscYoutubePlaylist(
    $albumId: Int!
    $discNumber: Int!
    $url: String!
    $force: Boolean
  ) {
    setMusicAlbumDiscYoutubePlaylist(
      albumId: $albumId
      discNumber: $discNumber
      url: $url
      force: $force
    ) {
      discNumber
      kind
      segmentSource
      videoDurationMs
      tracksDurationMs
      youtubePlaylistId
      youtubeUrl
      state
      replacedCount
      lastError {
        stage
        key
        params
        message
      }
      createdAt
    }
  }
`;

// Spec 162, REQ-6
const CONFIRM_MUSIC_ALBUM_DISC_VIDEO_DURATIONS_MUTATION = `
  mutation ConfirmMusicAlbumDiscVideoDurations($albumId: Int!, $discNumber: Int!) {
    confirmMusicAlbumDiscVideoDurations(albumId: $albumId, discNumber: $discNumber) {
      discNumber
      state
    }
  }
`;

// Spec 162, REQ-19
const CONFIRM_MUSIC_ALBUM_DISC_VIDEO_SEGMENTS_MUTATION = `
  mutation ConfirmMusicAlbumDiscVideoSegments(
    $albumId: Int!
    $discNumber: Int!
    $segments: [YoutubeDiscSegmentInput!]!
    $acceptOutOfWindow: Boolean
  ) {
    confirmMusicAlbumDiscVideoSegments(
      albumId: $albumId
      discNumber: $discNumber
      segments: $segments
      acceptOutOfWindow: $acceptOutOfWindow
    ) {
      discNumber
      state
    }
  }
`;

// Spec 162, REQ-6 REQ-13
const DISMISS_MUSIC_ALBUM_DISC_YOUTUBE_PLAYLIST_MUTATION = `
  mutation DismissMusicAlbumDiscYoutubePlaylist($albumId: Int!, $discNumber: Int!) {
    dismissMusicAlbumDiscYoutubePlaylist(albumId: $albumId, discNumber: $discNumber)
  }
`;

// Spec 144, REQ-1 REQ-4
const SET_MUSIC_ALBUM_GENRES_MUTATION = `
  mutation SetMusicAlbumGenres($albumId: Int!, $genres: [String!]) {
    setMusicAlbumGenres(albumId: $albumId, genres: $genres) {
      id
      genres
    }
  }
`;

// Spec 144, REQ-16 REQ-20
const SET_MUSIC_ALBUM_TITLE_MUTATION = `
  mutation SetMusicAlbumTitle($albumId: Int!, $title: String) {
    setMusicAlbumTitle(albumId: $albumId, title: $title) {
      id
      title
    }
  }
`;

// Spec 169, REQ-3
const MUSIC_READABLE_NAMES_QUERY = `
  query MusicReadableNames($albumId: Int!) {
    musicReadableNames(albumId: $albumId) {
      tracks {
        trackId
        discNumber
        position
        catalogTitle
        proposedTitle
      }
      artists {
        artistId
        catalogName
        proposedName
      }
    }
  }
`;

// Spec 173, REQ-3
const MUSIC_ARTIST_CHOICES_QUERY = `
  query MusicArtistChoices($query: String!) {
    musicArtistChoices(query: $query) {
      id
      name
      catalogName
      disambiguation
      thumbUrl
    }
  }
`;

// Spec 173, REQ-4 REQ-5 REQ-6
const SET_MUSIC_TRACK_DETAILS_MUTATION = `
  mutation SetMusicTrackDetails(
    $trackId: Int!
    $title: String
    $artists: [MusicTrackArtistInput!]
  ) {
    setMusicTrackDetails(trackId: $trackId, title: $title, artists: $artists) {
      id
    }
  }
`;

// Spec 169, REQ-4
const SET_MUSIC_READABLE_NAMES_MUTATION = `
  mutation SetMusicReadableNames(
    $albumId: Int!
    $tracks: [MusicReadableTrackInput!]!
    $artists: [MusicReadableArtistInput!]!
  ) {
    setMusicReadableNames(albumId: $albumId, tracks: $tracks, artists: $artists) {
      id
    }
  }
`;

// Spec 154, REQ-4
const SET_MUSIC_ALBUM_COMPILATION_MUTATION = `
  mutation SetMusicAlbumCompilation($albumId: ID!, $compilation: Boolean!) {
    setMusicAlbumCompilation(albumId: $albumId, compilation: $compilation) {
      id
    }
  }
`;

// Spec 144, REQ-5
const RETAG_MUSIC_ALBUM_MUTATION = `
  mutation RetagMusicAlbum($albumId: Int!) {
    retagMusicAlbum(albumId: $albumId) {
      id
    }
  }
`;

// Spec 146, REQ-1 REQ-2 REQ-11
const CLEAN_MUSIC_ALBUM_MUTATION = `
  mutation CleanMusicAlbum($albumId: Int!, $trackIds: [Int!], $removeAfter: Boolean) {
    cleanMusicAlbum(albumId: $albumId, trackIds: $trackIds, removeAfter: $removeAfter) {
      id
    }
  }
`;

const REMOVE_MUSIC_ARTIST_MUTATION = `
  mutation RemoveMusicArtist($id: Int!) {
    removeMusicArtist(id: $id) {
      deleted
      remainingOwners
    }
  }
`;

const REMOVE_MUSIC_ALBUM_MUTATION = `
  mutation RemoveMusicAlbum($id: Int!) {
    removeMusicAlbum(id: $id) {
      deleted
      remainingOwners
    }
  }
`;

// Spec 126, REQ-6
const MUSIC_TRACK_CANDIDATES_QUERY = `
  query MusicTrackCandidates($trackId: Int!) {
    musicTrackCandidates(trackId: $trackId) {
      videoId
      title
      channel
      durationMs
      kind
      score
      passed
      thumbnailUrl
      watchUrl
      selected
    }
  }
`;

// Spec 126, REQ-2
const ACQUIRE_MUSIC_ALBUM_MUTATION = `
  mutation AcquireMusicAlbum($albumId: Int!) {
    acquireMusicAlbum(albumId: $albumId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 126, REQ-2
const ACQUIRE_MUSIC_TRACK_MUTATION = `
  mutation AcquireMusicTrack($trackId: Int!) {
    acquireMusicTrack(trackId: $trackId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 126, REQ-2
const ACQUIRE_MUSIC_ARTIST_MUTATION = `
  mutation AcquireMusicArtist($artistId: Int!) {
    acquireMusicArtist(artistId: $artistId) {
      ${DOWNLOAD_FIELDS}
    }
  }
`;

// Spec 145, REQ-9
const REFRESH_MUSIC_ARTIST_MUTATION = `
  mutation RefreshMusicArtist($id: Int!) {
    refreshMusicArtist(id: $id) {
      id
      discographyPending
    }
  }
`;

// Spec 148, REQ-9
const REENRICH_MUSIC_ALBUM_MUTATION = `
  mutation ReenrichMusicAlbum($albumId: Int!, $musicBrainzUrl: String) {
    reenrichMusicAlbum(albumId: $albumId, musicBrainzUrl: $musicBrainzUrl) {
      id
    }
  }
`;

// Spec 126, REQ-6; Spec 170, REQ-9
const SET_MUSIC_TRACK_YOUTUBE_MUTATION = `
  mutation SetMusicTrackYoutube($trackId: Int!, $youtube: String!, $force: Boolean) {
    setMusicTrackYoutube(trackId: $trackId, youtube: $youtube, force: $force) {
      ${TRACK_FIELDS}
    }
  }
`;

async function connectionFailed(): Promise<MusicActionError> {
  const t = await getTranslations("errors");
  return { error: t("network.connectionFailed") };
}

async function runMutation<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<{ data: T } | MusicActionError> {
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

// Spec 125, REQ-5
export async function searchMusicForPage(
  query: string,
): Promise<MusicSearchOutcome> {
  const empty: MusicSearchResults = {
    artists: [],
    albums: [],
    unavailableSources: [],
  };
  if (!query.trim()) return { results: empty };

  const { data, errors } = await fetchGraphQL<{
    searchMusic: MusicSearchResults;
  }>(SEARCH_MUSIC_QUERY, { query });

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    return toActionError(errors[0]);
  }

  return { results: data?.searchMusic ?? empty };
}

// Spec 125, REQ-12
export async function getMusicLibraryPage(
  view: MusicLibraryView,
  sort: MusicAlbumSort,
  genre: string | null,
  page: number,
  pageSize: number,
  search: string | null = null,
): Promise<MusicLibraryPage | null> {
  const empty: MusicLibraryPage = {
    view,
    artists: [],
    albums: [],
    genres: [],
    totalCount: 0,
    page: 1,
    pageSize,
    totalPages: 1,
  };

  const { data, errors } = await fetchGraphQL<{
    musicLibraryPage: MusicLibraryPage;
  }>(MUSIC_LIBRARY_PAGE_QUERY, {
    view,
    sort,
    genre,
    page,
    pageSize,
    search,
  });

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    if (errors[0]?.extensions?.i18n?.key === TYPE_DISABLED_KEY) return null;
    console.error(
      "Error al obtener la biblioteca de música:",
      errors[0]?.message,
    );
    return empty;
  }

  return data?.musicLibraryPage ?? empty;
}

// Spec 125, REQ-13 REQ-15
export async function getMusicArtist(id: number): Promise<MusicArtist | null> {
  const { data, errors } = await fetchGraphQL<{
    musicArtist: MusicArtist | null;
  }>(MUSIC_ARTIST_QUERY, { id });

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    const key = errors[0]?.extensions?.i18n?.key;
    if (key === NOT_AVAILABLE_KEY || key === TYPE_DISABLED_KEY) return null;
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.musicArtist ?? null;
}

// Spec 125, REQ-14 REQ-15
export async function getMusicAlbum(id: number): Promise<MusicAlbum | null> {
  const { data, errors } = await fetchGraphQL<{
    musicAlbum: MusicAlbum | null;
  }>(MUSIC_ALBUM_QUERY, { id });

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    const key = errors[0]?.extensions?.i18n?.key;
    if (key === NOT_AVAILABLE_KEY || key === TYPE_DISABLED_KEY) return null;
    throw new Error(await translateGraphQLError(errors[0]));
  }

  return data?.musicAlbum ?? null;
}

// Spec 144, REQ-14
export async function getMusicGenreSuggestionsAction(
  artistId: string,
): Promise<{ artist: string[]; all: string[] }> {
  const libraryPage = (page: number) =>
    getMusicLibraryPage(
      "GENRES",
      "ARTIST",
      null,
      page,
      Math.max(...PAGE_SIZES),
    );
  const [result, first] = await Promise.all([
    runMutation<{
      musicArtist: {
        genres: string[];
        albums: { genres: string[] }[];
      } | null;
    }>(MUSIC_ARTIST_GENRES_QUERY, { id: Number(artistId) }),
    libraryPage(1),
  ]);
  const rest = await Promise.all(
    Array.from({ length: (first?.totalPages ?? 1) - 1 }, (_, index) =>
      libraryPage(index + 2),
    ),
  );
  const found = "error" in result ? null : result.data.musicArtist;
  const own = found
    ? [...found.genres, ...found.albums.flatMap((album) => album.genres)]
    : [];
  const library = [first, ...rest].flatMap(
    (page) => page?.genres.map((genre) => genre.name) ?? [],
  );
  const unique = (names: string[]) =>
    [...new Map(names.map((name) => [name.toLowerCase(), name])).values()].sort(
      (a, b) => a.localeCompare(b),
    );
  return { artist: unique(own), all: unique([...library, ...own]) };
}

// Spec 125, REQ-8
export async function getMusicAlbumEditionsAction(
  albumId: string,
): Promise<MusicEditionsResult> {
  const result = await runMutation<{ musicAlbumEditions: MusicEdition[] }>(
    MUSIC_ALBUM_EDITIONS_QUERY,
    { albumId: Number(albumId) },
  );
  if ("error" in result) return result;
  return { editions: result.data.musicAlbumEditions ?? [] };
}

// Spec 125, REQ-6
export async function addMusicArtistAction({
  source,
  sourceId,
}: MusicCatalogReference): Promise<MusicAddResult> {
  const result = await runMutation<{ addMusicArtist: { id: number } | null }>(
    ADD_MUSIC_ARTIST_MUTATION,
    { source, sourceId },
  );
  if ("error" in result) return result;
  const id = result.data.addMusicArtist?.id;
  if (id === undefined || id === null) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true, id: String(id) };
}

// Spec 125, REQ-7
export async function addMusicAlbumAction({
  source,
  sourceId,
}: MusicCatalogReference): Promise<MusicAddResult> {
  const result = await runMutation<{ addMusicAlbum: { id: number } | null }>(
    ADD_MUSIC_ALBUM_MUTATION,
    { source, sourceId },
  );
  if ("error" in result) return result;
  const id = result.data.addMusicAlbum?.id;
  if (id === undefined || id === null) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true, id: String(id) };
}

// Spec 125, REQ-8; Spec 142, REQ-13; Spec 151, REQ-2
export async function setMusicAlbumEditionAction(
  albumId: string,
  edition: Pick<MusicEdition, "source" | "sourceId">,
  force: boolean,
): Promise<MusicEditionSwitchResult> {
  const result = await runMutation<{
    setMusicAlbumEdition: { id: number } | null;
  }>(SET_MUSIC_ALBUM_EDITION_MUTATION, {
    albumId: Number(albumId),
    ...(edition.source === "MUSICBRAINZ"
      ? { editionMbid: edition.sourceId }
      : { editionSourceId: edition.sourceId }),
    ...(force ? { force } : {}),
  });
  if ("error" in result) return result;
  if (!result.data.setMusicAlbumEdition) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 161, REQ-16 REQ-17
export async function setMusicAlbumDiscYoutubePlaylistAction(
  albumId: string,
  discNumber: number,
  url: string,
  force: boolean,
): Promise<MusicDiscPlaylistResult> {
  let result: Awaited<
    ReturnType<
      typeof fetchGraphQL<{
        setMusicAlbumDiscYoutubePlaylist: MusicAlbumDiscYoutubePlaylist | null;
      }>
    >
  >;
  try {
    result = await fetchGraphQL(
      SET_MUSIC_ALBUM_DISC_YOUTUBE_PLAYLIST_MUTATION,
      {
        albumId: Number(albumId),
        discNumber,
        url,
        ...(force ? { force } : {}),
      },
    );
  } catch (_err) {
    return { ...(await connectionFailed()), errorKey: null };
  }

  const { data, errors } = result;
  if (errors && errors.length > 0) {
    await redirectIfUnauthenticated(errors);
    const first = errors[0];
    if (first.extensions?.i18n?.key === MUSIC_DISC_ERROR_KEYS.replaceRequired) {
      const params = first.extensions.i18n.params ?? {};
      return {
        replaceRequired: {
          files: Number(params.files ?? 0),
          inFlight: params.inFlight === true,
        },
      };
    }
    const mapped = await toActionError(first);
    return { error: mapped.error, errorKey: mapped.errorKey ?? null };
  }
  if (!data?.setMusicAlbumDiscYoutubePlaylist) {
    return { ...(await connectionFailed()), errorKey: null };
  }
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true, disc: data.setMusicAlbumDiscYoutubePlaylist };
}

// Spec 162, REQ-6
export async function confirmMusicAlbumDiscVideoDurationsAction(
  albumId: string,
  discNumber: number,
): Promise<MusicDiscVideoActionResult> {
  const result = await runMutation<{
    confirmMusicAlbumDiscVideoDurations: { state: string } | null;
  }>(CONFIRM_MUSIC_ALBUM_DISC_VIDEO_DURATIONS_MUTATION, {
    albumId: Number(albumId),
    discNumber,
  });
  if ("error" in result) {
    return { error: result.error, errorKey: result.errorKey ?? null };
  }
  if (!result.data.confirmMusicAlbumDiscVideoDurations) {
    return { ...(await connectionFailed()), errorKey: null };
  }
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 162, REQ-19
export async function confirmMusicAlbumDiscVideoSegmentsAction(
  albumId: string,
  discNumber: number,
  segments: YoutubeDiscSegmentInput[],
  acceptOutOfWindow: boolean,
): Promise<MusicDiscVideoActionResult> {
  const result = await runMutation<{
    confirmMusicAlbumDiscVideoSegments: { state: string } | null;
  }>(CONFIRM_MUSIC_ALBUM_DISC_VIDEO_SEGMENTS_MUTATION, {
    albumId: Number(albumId),
    discNumber,
    segments,
    ...(acceptOutOfWindow ? { acceptOutOfWindow } : {}),
  });
  if ("error" in result) {
    return { error: result.error, errorKey: result.errorKey ?? null };
  }
  if (!result.data.confirmMusicAlbumDiscVideoSegments) {
    return { ...(await connectionFailed()), errorKey: null };
  }
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 162, REQ-6 REQ-13
export async function dismissMusicAlbumDiscYoutubePlaylistAction(
  albumId: string,
  discNumber: number,
): Promise<MusicDiscVideoActionResult> {
  const result = await runMutation<{
    dismissMusicAlbumDiscYoutubePlaylist: boolean;
  }>(DISMISS_MUSIC_ALBUM_DISC_YOUTUBE_PLAYLIST_MUTATION, {
    albumId: Number(albumId),
    discNumber,
  });
  if ("error" in result) {
    return { error: result.error, errorKey: result.errorKey ?? null };
  }
  if (result.data.dismissMusicAlbumDiscYoutubePlaylist !== true) {
    return { ...(await connectionFailed()), errorKey: null };
  }
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 144, REQ-1 REQ-4
export async function setMusicAlbumGenresAction(
  albumId: string,
  genres: string[] | null,
): Promise<MusicAlbumGenresResult> {
  const result = await runMutation<{
    setMusicAlbumGenres: { id: number; genres: string[] } | null;
  }>(SET_MUSIC_ALBUM_GENRES_MUTATION, { albumId: Number(albumId), genres });
  if ("error" in result) return result;
  const album = result.data.setMusicAlbumGenres;
  if (!album) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true, genres: album.genres };
}

// Spec 144, REQ-16 REQ-20 REQ-21
export async function setMusicAlbumTitleAction(
  albumId: string,
  title: string | null,
): Promise<MusicAlbumTitleResult> {
  const result = await runMutation<{
    setMusicAlbumTitle: { id: number; title: string } | null;
  }>(SET_MUSIC_ALBUM_TITLE_MUTATION, { albumId: Number(albumId), title });
  if ("error" in result) return result;
  if (!result.data.setMusicAlbumTitle) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 169, REQ-3
export async function getMusicReadableNamesAction(
  albumId: string,
): Promise<MusicReadableNamesResult> {
  const result = await runMutation<{
    musicReadableNames: MusicReadableNames | null;
  }>(MUSIC_READABLE_NAMES_QUERY, { albumId: Number(albumId) });
  if ("error" in result) return result;
  if (!result.data.musicReadableNames) return connectionFailed();
  return { names: result.data.musicReadableNames };
}

// Spec 169, REQ-4
export async function setMusicReadableNamesAction(
  albumId: string,
  tracks: MusicReadableTrackInput[],
  artists: MusicReadableArtistInput[],
): Promise<MusicReadableNamesSaveResult> {
  const result = await runMutation<{
    setMusicReadableNames: { id: number } | null;
  }>(SET_MUSIC_READABLE_NAMES_MUTATION, {
    albumId: Number(albumId),
    tracks,
    artists,
  });
  if ("error" in result) return result;
  if (!result.data.setMusicReadableNames) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 173, REQ-3
export async function getMusicArtistChoicesAction(
  query: string,
): Promise<MusicArtistChoicesResult> {
  const result = await runMutation<{
    musicArtistChoices: MusicArtistChoice[] | null;
  }>(MUSIC_ARTIST_CHOICES_QUERY, { query });
  if ("error" in result) return result;
  if (!result.data.musicArtistChoices) return connectionFailed();
  return { choices: result.data.musicArtistChoices };
}

// Spec 173, REQ-4 REQ-5 REQ-6
export async function setMusicTrackDetailsAction(
  trackId: string,
  title: string | null,
  artists: MusicTrackArtistInput[] | null,
): Promise<MusicTrackDetailsResult> {
  const result = await runMutation<{
    setMusicTrackDetails: { id: number } | null;
  }>(SET_MUSIC_TRACK_DETAILS_MUTATION, {
    trackId: Number(trackId),
    title,
    artists,
  });
  if ("error" in result) return result;
  if (!result.data.setMusicTrackDetails) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 154, REQ-4 REQ-7
export async function setMusicAlbumCompilationAction(
  albumId: string,
  compilation: boolean,
): Promise<MusicAlbumCompilationResult> {
  const result = await runMutation<{
    setMusicAlbumCompilation: { id: number } | null;
  }>(SET_MUSIC_ALBUM_COMPILATION_MUTATION, { albumId, compilation });
  if ("error" in result) return result;
  if (!result.data.setMusicAlbumCompilation) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 144, REQ-5
export async function retagMusicAlbumAction(
  albumId: string,
): Promise<MusicAlbumRetagResult> {
  const result = await runMutation<{
    retagMusicAlbum: { id: number } | null;
  }>(RETAG_MUSIC_ALBUM_MUTATION, { albumId: Number(albumId) });
  if ("error" in result) return result;
  if (!result.data.retagMusicAlbum) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 146, REQ-1 REQ-2 REQ-11
export async function cleanMusicAlbumAction(
  albumId: string,
  trackIds: string[] | null,
  removeAfter: boolean,
): Promise<MusicAlbumCleanResult> {
  const result = await runMutation<{
    cleanMusicAlbum: { id: number } | null;
  }>(CLEAN_MUSIC_ALBUM_MUTATION, {
    albumId: Number(albumId),
    trackIds: trackIds === null ? null : trackIds.map(Number),
    removeAfter,
  });
  if ("error" in result) return result;
  if (!result.data.cleanMusicAlbum) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 125, REQ-16
export async function removeMusicArtistAction(
  id: string,
): Promise<MusicRemovalResult> {
  const result = await runMutation<{
    removeMusicArtist: { deleted: boolean; remainingOwners: number } | null;
  }>(REMOVE_MUSIC_ARTIST_MUTATION, { id: Number(id) });
  if ("error" in result) return { error: result.error };
  const removal = result.data.removeMusicArtist;
  if (!removal) return connectionFailed();
  revalidatePath("/music", "layout");
  return {
    success: true,
    deleted: removal.deleted,
    remainingOwners: removal.remainingOwners,
  };
}

// Spec 125, REQ-16
export async function removeMusicAlbumAction(
  id: string,
): Promise<MusicRemovalResult> {
  const result = await runMutation<{
    removeMusicAlbum: { deleted: boolean; remainingOwners: number } | null;
  }>(REMOVE_MUSIC_ALBUM_MUTATION, { id: Number(id) });
  if ("error" in result) return { error: result.error };
  const removal = result.data.removeMusicAlbum;
  if (!removal) return connectionFailed();
  revalidatePath("/music", "layout");
  return {
    success: true,
    deleted: removal.deleted,
    remainingOwners: removal.remainingOwners,
  };
}

// Spec 125, REQ-16
export async function musicArtistHref(artistId: string): Promise<string> {
  try {
    const artist = await getMusicArtist(Number(artistId));
    return artist ? `/music/artists/${artist.id}` : "/music";
  } catch {
    return "/music";
  }
}

// Spec 125, REQ-12
export async function setMusicDisplay(
  view: string,
  sort: string,
  pageSize: number,
): Promise<void> {
  const size = PAGE_SIZES.find((s) => s === pageSize);
  const display = parseMusicDisplayCookie(`${view}:${sort}:${size ?? ""}`);
  const cookieStore = await cookies();
  cookieStore.set(MUSIC_DISPLAY_COOKIE, serializeMusicDisplayCookie(display), {
    path: "/",
    sameSite: "lax",
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 365,
  });
}

// Spec 126, REQ-2
export async function acquireMusicAlbumAction(
  albumId: string,
): Promise<MusicAcquireResult> {
  const result = await runMutation<{ acquireMusicAlbum: Download | null }>(
    ACQUIRE_MUSIC_ALBUM_MUTATION,
    { albumId: Number(albumId) },
  );
  if ("error" in result) return result;
  const download = result.data.acquireMusicAlbum;
  if (!download) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true, download };
}

// Spec 126, REQ-2
export async function acquireMusicTrackAction(
  trackId: string,
): Promise<MusicAcquireResult> {
  const result = await runMutation<{ acquireMusicTrack: Download | null }>(
    ACQUIRE_MUSIC_TRACK_MUTATION,
    { trackId: Number(trackId) },
  );
  if ("error" in result) return result;
  const download = result.data.acquireMusicTrack;
  if (!download) return connectionFailed();
  if (download.musicAlbumId !== null) {
    revalidatePath(`/music/albums/${download.musicAlbumId}`);
  }
  return { success: true, download };
}

// Spec 126, REQ-2
export async function acquireMusicArtistAction(
  artistId: string,
): Promise<MusicAcquireArtistResult> {
  const result = await runMutation<{ acquireMusicArtist: Download[] | null }>(
    ACQUIRE_MUSIC_ARTIST_MUTATION,
    { artistId: Number(artistId) },
  );
  if ("error" in result) return result;
  const downloads = result.data.acquireMusicArtist;
  if (!downloads) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true, downloads };
}

// Spec 145, REQ-9 REQ-10
export async function refreshMusicArtistAction(
  id: string,
): Promise<MusicArtistRefreshResult> {
  const result = await runMutation<{
    refreshMusicArtist: { id: number; discographyPending: boolean } | null;
  }>(REFRESH_MUSIC_ARTIST_MUTATION, { id: Number(id) });
  if ("error" in result) return result;
  if (!result.data.refreshMusicArtist) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true };
}

// Spec 148, REQ-9; Spec 167, REQ-1
export async function reenrichMusicAlbumAction(
  albumId: string,
  musicBrainzUrl: string,
): Promise<MusicArtistRefreshResult> {
  const result = await runMutation<{
    reenrichMusicAlbum: { id: number } | null;
  }>(REENRICH_MUSIC_ALBUM_MUTATION, {
    albumId: Number(albumId),
    musicBrainzUrl,
  });
  if ("error" in result) return result;
  if (!result.data.reenrichMusicAlbum) return connectionFailed();
  revalidatePath(`/music/albums/${albumId}`);
  return { success: true };
}

// Spec 126, REQ-6
export async function getMusicTrackCandidatesAction(
  trackId: string,
): Promise<MusicCandidatesResult> {
  const result = await runMutation<{
    musicTrackCandidates: MusicTrackCandidate[] | null;
  }>(MUSIC_TRACK_CANDIDATES_QUERY, { trackId: Number(trackId) });
  if ("error" in result) return result;
  return { candidates: result.data.musicTrackCandidates ?? [] };
}

// Spec 126, REQ-6; Spec 170, REQ-9
export async function setMusicTrackYoutubeAction(
  trackId: string,
  youtube: string,
  force = false,
): Promise<MusicTrackCorrectionResult> {
  const result = await runMutation<{
    setMusicTrackYoutube: MusicTrack | null;
  }>(SET_MUSIC_TRACK_YOUTUBE_MUTATION, {
    trackId: Number(trackId),
    youtube,
    force,
  });
  if ("error" in result) return result;
  const track = result.data.setMusicTrackYoutube;
  if (!track) return connectionFailed();
  revalidatePath("/music", "layout");
  return { success: true, track };
}

// Spec 155, REQ-2
export async function getNewMusicReleases(): Promise<MusicNewReleasesResult> {
  const { data, errors } = await fetchGraphQL<{
    newMusicReleases: MusicNewRelease[];
  }>(NEW_MUSIC_RELEASES_QUERY);

  if (errors && errors.length > 0) {
    redirectToClearSession(errors);
    return toActionError(errors[0]);
  }

  return { items: data?.newMusicReleases ?? [] };
}

// Spec 155, REQ-3
export async function setMusicAlbumAutoAcquireAction(
  albumId: string,
  enabled: boolean,
): Promise<MusicAutoAcquireResult> {
  const result = await runMutation<{
    setMusicAlbumAutoAcquire: Pick<
      MusicAlbum,
      "id" | "autoAcquire" | "inLibrary"
    > | null;
  }>(SET_MUSIC_ALBUM_AUTO_ACQUIRE_MUTATION, {
    albumId: Number(albumId),
    enabled,
  });
  if ("error" in result) return result;
  const album = result.data.setMusicAlbumAutoAcquire;
  if (!album) return connectionFailed();
  revalidatePath("/");
  revalidatePath("/music", "layout");
  return { album };
}
