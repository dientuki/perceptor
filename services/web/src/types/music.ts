import type {
  Download,
  DownloadError,
  MusicTorrentAlbum,
  MusicTorrentFile,
} from "@/types/downloads";
import type { MusicTorrentResult } from "@/types/indexer";
import type { TitleRemovalResult } from "@/types/media";

export type MusicLibraryView = "ARTISTS" | "ALBUMS" | "GENRES";

export type MusicAlbumSort = "ARTIST" | "TITLE" | "YEAR";

export const MUSIC_LIBRARY_VIEWS: readonly MusicLibraryView[] = [
  "ARTISTS",
  "ALBUMS",
  "GENRES",
] as const;

export const MUSIC_ALBUM_SORTS: readonly MusicAlbumSort[] = [
  "ARTIST",
  "TITLE",
  "YEAR",
] as const;

// Spec 140, REQ-1
export type MusicCatalogSource =
  | "MUSICBRAINZ"
  | "DISCOGS"
  | "ITUNES"
  | "SPOTIFY";

// Spec 140, REQ-9
export type MusicCatalogLinkReason =
  | "REGISTRATION"
  | "URL_RELATION"
  | "DISCOGRAPHY_OVERLAP";

export interface MusicCatalogLink {
  source: MusicCatalogSource;
  sourceId: string;
  sourceUrl: string | null;
  linkedBy: MusicCatalogLinkReason;
}

// Spec 140, REQ-7
export interface MusicCatalogReference {
  source: MusicCatalogSource;
  sourceId: string;
}

export interface MusicArtistSearchResult {
  mbid: string | null;
  source: MusicCatalogSource;
  sourceId: string;
  sourceUrl: string | null;
  alsoIn: MusicCatalogSource[];
  name: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
  artistId: number | null;
  logoUrl: string | null;
  thumbUrl: string | null;
  inLibrary: boolean;
}

export interface MusicAlbumSearchResult {
  mbid: string | null;
  source: MusicCatalogSource;
  sourceId: string;
  artistSourceId: string | null;
  sourceUrl: string | null;
  alsoIn: MusicCatalogSource[];
  title: string;
  artistName: string;
  artistMbid: string | null;
  primaryType: string | null;
  secondaryTypes: string[];
  year: number | null;
  coverUrl: string | null;
  albumId: number | null;
  inLibrary: boolean;
}

export interface MusicSearchResults {
  artists: MusicArtistSearchResult[];
  albums: MusicAlbumSearchResult[];
  unavailableSources: MusicCatalogSource[];
}

// Spec 154, REQ-10 REQ-11
export interface MusicTrackArtist {
  name: string;
  artist: { id: string } | null;
}

export interface MusicTrack {
  id: string;
  recordingMbid: string | null;
  discNumber: number;
  position: number;
  title: string;
  // Spec 169, REQ-4 REQ-6
  catalogTitle: string;
  titleEdited: boolean;
  durationMs: number | null;
  // Spec 126, REQ-1
  status: string;
  // Spec 126, REQ-6
  youtubeVideoId: string | null;
  youtubeChosenByUser: boolean;
  // Spec 162, REQ-10
  youtubeSegmentStartMs: number | null;
  youtubeSegmentEndMs: number | null;
  // Spec 126, REQ-5
  audioContainer: string | null;
  audioCodec: string | null;
  audioBitrateKbps: number | null;
  lastError: DownloadError | null;
  // Spec 128, REQ-12
  artistCredit: string | null;
  // Spec 154, REQ-10
  artists: MusicTrackArtist[];
  // Spec 173, REQ-2 REQ-5
  artistsEdited: boolean;
  catalogArtists: MusicTrackArtist[];
  // Spec 126, REQ-2; Spec 131, REQ-2
  source: string | null;
  // Spec 146, REQ-2 REQ-4
  cleanable: boolean;
}

export interface MusicAlbumSummary {
  id: string;
  mbid: string | null;
  source: MusicCatalogSource;
  sourceId: string;
  title: string;
  primaryType: string | null;
  secondaryTypes: string[];
  year: number | null;
  coverUrl: string | null;
  inLibrary: boolean;
  status: string;
  artist: { id: string; name: string };
  // Spec 154, Amendments 0.2.0
  compilationArtistName: string | null;
}

export interface MusicArtistSummary {
  id: string;
  mbid: string | null;
  name: string;
  disambiguation: string | null;
  artistType: string | null;
  country: string | null;
  // Spec 130, REQ-5
  logoUrl: string | null;
  thumbUrl: string | null;
}

// Spec 125, REQ-13
export type MusicArtistAlbum = MusicAlbumSummary & {
  genres: string[];
  compilation: boolean;
  firstReleaseDate: string | null;
};

// Spec 154, REQ-14
export interface MusicArtistAppearance {
  album: MusicArtistAlbum;
  tracks: Pick<MusicTrack, "id" | "title">[];
}

export interface MusicArtist extends MusicArtistSummary {
  // Spec 169, REQ-4 REQ-6
  catalogName: string;
  nameEdited: boolean;
  source: MusicCatalogSource;
  catalogLinks: MusicCatalogLink[];
  genres: string[];
  followed: boolean;
  discographyPending: boolean;
  albums: MusicArtistAlbum[];
  // Spec 154, REQ-14
  appearsOn: MusicArtistAppearance[];
  // Spec 156, REQ-5
  deviceIds: number[];
}

// Spec 144, REQ-9
export type MusicAlbumRetagStatus = "QUEUED" | "RUNNING" | "COMPLETED";

export interface MusicAlbumRetagFailure {
  trackId: number;
  discNumber: number;
  position: number;
  title: string;
  reasonKey: string;
}

// Spec 153, REQ-7
export type MusicRetagOutcome = "RETAGGED" | "MISSING" | "FAILED" | "NO_COVER";

// Spec 144, REQ-21
export type MusicAlbumRenameOutcome = "RENAMED" | "UNCHANGED" | "FAILED";

export type MusicAlbumRenameKind = "TITLE" | "COMPILATION";

export interface MusicAlbumRename {
  // Spec 171, REQ-1
  kind: MusicAlbumRenameKind;
  toCompilation: boolean | null;
  fromTitle: string;
  toTitle: string;
  outcome: MusicAlbumRenameOutcome | null;
  reasonKey: string | null;
}

export interface MusicAlbumRetag {
  id: number;
  status: MusicAlbumRetagStatus;
  // Spec 153, REQ-8
  coverOnly: boolean;
  noCover: number;
  total: number;
  processed: number;
  retagged: number;
  skippedAdopted: number;
  missing: number;
  failed: number;
  failures: MusicAlbumRetagFailure[];
  startedAt: string;
  finishedAt: string | null;
  rename: MusicAlbumRename | null;
}

// Spec 153, REQ-10
export type MusicCoverReworkStatus = "QUEUED" | "RUNNING" | "COMPLETED";

export interface MusicCoverRework {
  id: number;
  status: MusicCoverReworkStatus;
  albumsTotal: number;
  albumsProcessed: number;
  albumsSkippedBusy: number;
  reworked: number;
  skippedAdopted: number;
  missing: number;
  noCover: number;
  failed: number;
  startedAt: string;
  finishedAt: string | null;
}

// Spec 182, REQ-7
export type MusicCoverCheckStatus = "QUEUED" | "RUNNING" | "COMPLETED";

export interface MusicCoverCheck {
  id: number;
  status: MusicCoverCheckStatus;
  total: number;
  processed: number;
  missing: number;
  failed: number;
  startedAt: string;
  finishedAt: string | null;
}

// Spec 146, REQ-9
export type MusicAlbumCleanStatus = "QUEUED" | "RUNNING" | "COMPLETED";

export interface MusicAlbumCleanFailure {
  trackId: number;
  discNumber: number;
  position: number;
  title: string;
  reasonKey: string;
}

export interface MusicAlbumClean {
  id: number;
  status: MusicAlbumCleanStatus;
  total: number;
  processed: number;
  deleted: number;
  skippedAdopted: number;
  missing: number;
  failed: number;
  failures: MusicAlbumCleanFailure[];
  removeAfter: boolean;
  removed: boolean;
  // Spec 151, REQ-3 REQ-7
  switchAfter: boolean;
  switched: boolean;
  startedAt: string;
  finishedAt: string | null;
}

// Spec 182, REQ-4 REQ-6
export interface MusicAlbumCoverMismatchTrack {
  trackId: number;
  discNumber: number;
  position: number;
  title: string;
  adopted: boolean;
}

export interface MusicAlbumCoverMismatch {
  tracks: MusicAlbumCoverMismatchTrack[];
  // Spec 182, REQ-5
  fixable: boolean;
}

export interface MusicAlbum extends MusicAlbumSummary {
  // Spec 169, REQ-6
  artist: { id: string; name: string; catalogName: string };
  // Spec 169, REQ-2
  hasJapaneseNames: boolean;
  firstReleaseDate: string | null;
  // Spec 155, REQ-1 REQ-3
  autoAcquire: boolean;
  isNewRelease: boolean;
  genres: string[];
  // Spec 154, REQ-1
  compilation: boolean;
  // Spec 171, REQ-14
  compilationLocked: boolean;
  // Spec 174, REQ-12
  coverUploaded: boolean;
  // Spec 154, Amendments 0.2.0
  compilationArtistName: string | null;
  // Spec 154, Amendments 0.2.0
  compilationArtistId: number | null;
  editionMbid: string | null;
  // Spec 148, REQ-11
  editionLabel: string | null;
  // Spec 142, REQ-6
  editionSourceId: string | null;
  sourceUrl: string | null;
  enrichedFrom: MusicCatalogSource[];
  otherOwners: number;
  barcode: string | null;
  tracks: MusicTrack[];
  // Spec 126, REQ-1
  downloadedTrackCount: number;
  // Spec 144, REQ-1 REQ-9
  genresEdited: boolean;
  // Spec 144, REQ-16 REQ-17
  catalogTitle: string;
  titleEdited: boolean;
  lastRetag: MusicAlbumRetag | null;
  // Spec 182, REQ-4
  coverMismatch: MusicAlbumCoverMismatch | null;
  // Spec 146, REQ-1 REQ-9
  cleanableTrackCount: number;
  // Spec 147, REQ-7
  libraryFileCount: number;
  acquisitionInFlight: boolean;
  lastClean: MusicAlbumClean | null;
  // Spec 156, REQ-5
  deviceIds: number[];
  // Spec 161, REQ-18
  discYoutubePlaylists: MusicAlbumDiscYoutubePlaylist[];
  // Spec 172, REQ-3
  discCounts: MusicAlbumDiscCounts[];
}

// Spec 172, REQ-3 REQ-10
export interface MusicAlbumDiscCounts {
  discNumber: number;
  libraryFileCount: number;
  acquisitionInFlight: boolean;
  openUploadSessionId: number | null;
}

export interface MusicEdition {
  mbid: string | null;
  // Spec 142, REQ-13
  source: MusicCatalogSource;
  sourceId: string;
  storefront: string | null;
  title: string;
  date: string | null;
  country: string | null;
  format: string | null;
  trackCount: number;
  disambiguation: string | null;
  selected: boolean;
}

export interface MusicGenreCount {
  name: string;
  albumCount: number;
}

export interface MusicLibraryPage {
  view: MusicLibraryView;
  artists: MusicArtistSummary[];
  albums: MusicAlbumSummary[];
  genres: MusicGenreCount[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type MusicActionError = { error: string; errorKey?: string };

export type MusicSearchOutcome =
  | { results: MusicSearchResults }
  | MusicActionError;

export type MusicAddResult = { success: true; id: string } | MusicActionError;

export type MusicEditionsResult =
  | { editions: MusicEdition[] }
  | MusicActionError;

export type MusicEditionSwitchResult = { success: true } | MusicActionError;

export type MusicRemovalResult = TitleRemovalResult;

// Spec 144, REQ-1 REQ-4
export type MusicAlbumGenresResult =
  | { success: true; genres: string[] }
  | MusicActionError;

// Spec 154, REQ-4
export type MusicAlbumCompilationResult = { success: true } | MusicActionError;

// Spec 144, REQ-5
export type MusicAlbumRetagResult = { success: true } | MusicActionError;

// Spec 173, REQ-3
export interface MusicArtistChoice {
  id: string;
  name: string;
  catalogName: string;
  disambiguation: string | null;
  thumbUrl: string | null;
}

// Spec 173, REQ-5
export interface MusicTrackArtistInput {
  artistId?: number;
  name?: string;
}

// Spec 173, REQ-4 REQ-5 REQ-6
export type MusicTrackDetailsResult = { success: true } | MusicActionError;

export type MusicArtistChoicesResult =
  | { choices: MusicArtistChoice[] }
  | MusicActionError;

// Spec 144, REQ-16
export type MusicAlbumTitleResult = { success: true } | MusicActionError;

// Spec 169, REQ-3
export interface MusicReadableTrackProposal {
  trackId: number;
  discNumber: number;
  position: number;
  catalogTitle: string;
  proposedTitle: string;
}

export interface MusicReadableArtistProposal {
  artistId: number;
  catalogName: string;
  proposedName: string;
}

export interface MusicReadableNames {
  tracks: MusicReadableTrackProposal[];
  artists: MusicReadableArtistProposal[];
}

// Spec 169, REQ-4
export interface MusicReadableTrackInput {
  trackId: number;
  title: string | null;
}

export interface MusicReadableArtistInput {
  artistId: number;
  name: string | null;
}

export type MusicReadableNamesResult =
  | { names: MusicReadableNames }
  | MusicActionError;

export type MusicReadableNamesSaveResult = { success: true } | MusicActionError;

// Spec 146, REQ-1 REQ-2 REQ-11
export type MusicAlbumCleanResult = { success: true } | MusicActionError;

// Spec 155, REQ-2
export type MusicNewRelease = MusicAlbumSummary &
  Pick<MusicAlbum, "firstReleaseDate" | "isNewRelease">;

// Spec 155, REQ-2
export type MusicNewReleasesResult =
  | { items: MusicNewRelease[] }
  | MusicActionError;

// Spec 155, REQ-3
export type MusicAutoAcquireResult =
  | { album: Pick<MusicAlbum, "id" | "autoAcquire" | "inLibrary"> }
  | MusicActionError;

// Spec 126, REQ-3 REQ-6
export type MusicCandidateKind = "SONG" | "VIDEO" | "UPLOAD";

export interface MusicTrackCandidate {
  videoId: string;
  title: string;
  channel: string | null;
  durationMs: number | null;
  kind: MusicCandidateKind;
  score: number;
  passed: boolean;
  thumbnailUrl: string | null;
  watchUrl: string;
  selected: boolean;
}

// Spec 126, REQ-2
export type MusicAcquireResult =
  | { success: true; download: Download }
  | MusicActionError;

export type MusicAcquireArtistResult =
  | { success: true; downloads: Download[] }
  | MusicActionError;

// Spec 145, REQ-9
export type MusicArtistRefreshResult = { success: true } | MusicActionError;

// Spec 126, REQ-6
export type MusicCandidatesResult =
  | { candidates: MusicTrackCandidate[] }
  | MusicActionError;

export type MusicTrackCorrectionResult =
  | { success: true; track: MusicTrack }
  | MusicActionError;

// Spec 129, GraphQL Contract Delta
export type MusicPlaylistSyncState = "SYNCING" | "READY" | "FAILED";

export type MusicPlaylistEntryMatch = "PENDING" | "MATCHED" | "UNMATCHED";

export type MusicPlaylistSource = "SPOTIFY" | "YOUTUBE";

export interface MusicPlaylistEntry {
  position: number;
  spotifyTrackId: string;
  // Spec 161, REQ-9
  youtubeVideoId: string | null;
  title: string;
  artistLine: string;
  durationMs: number | null;
  match: MusicPlaylistEntryMatch;
  track: Pick<
    MusicTrack,
    "id" | "title" | "status" | "discNumber" | "position"
  > | null;
  album: Pick<MusicAlbumSummary, "id" | "title" | "coverUrl" | "year"> | null;
  lastError: DownloadError | null;
  matchChosenByUser: boolean;
  removedFromLibrary: boolean;
}

export interface MusicPlaylistSummary {
  id: string;
  spotifyId: string;
  spotifyUrl: string;
  // Spec 161, REQ-13
  source: MusicPlaylistSource;
  youtubePlaylistId: string | null;
  sourceUrl: string;
  name: string;
  ownerName: string | null;
  coverUrl: string | null;
  syncState: MusicPlaylistSyncState;
  possiblyTruncated: boolean;
  entryCount: number;
  matchedCount: number;
  completedCount: number;
  lastSyncedAt: string | null;
  lastError: DownloadError | null;
}

export interface MusicPlaylist extends MusicPlaylistSummary {
  entries: MusicPlaylistEntry[];
  // Spec 156, REQ-5
  deviceIds: number[];
}

// Spec 129, GraphQL Contract Delta (error table)
export const MUSIC_PLAYLIST_ERROR_KEYS = {
  typeDisabled: "error.media.type_disabled",
  urlInvalid: "error.music.playlist_url_invalid",
  notFound: "error.music.playlist_not_found",
  unavailable: "error.music.playlist_unavailable",
  notAvailable: "error.music.not_available",
  entryNotFound: "error.music.playlist_entry_not_found",
  youtubeAlbumNoMatch: "error.music.youtube_album_no_match",
  noMatch: "error.music.playlist_no_match",
  trackNotInAlbum: "error.music.playlist_track_not_in_album",
  catalogUnavailable: "error.music.catalog_unavailable",
  spotifyAlbumNoMatch: "error.music.spotify_album_no_match",
} as const;

type PlaylistKeys = typeof MUSIC_PLAYLIST_ERROR_KEYS;

export type MusicPlaylistImportErrorKey =
  | PlaylistKeys["typeDisabled"]
  | PlaylistKeys["urlInvalid"]
  | PlaylistKeys["notFound"]
  | PlaylistKeys["unavailable"];

export type MusicPlaylistSyncErrorKey =
  | PlaylistKeys["typeDisabled"]
  | PlaylistKeys["notFound"]
  | PlaylistKeys["unavailable"]
  | PlaylistKeys["notAvailable"];

export type MusicPlaylistRemoveErrorKey = PlaylistKeys["notAvailable"];

export type MusicPlaylistEntryErrorKey =
  | PlaylistKeys["typeDisabled"]
  | PlaylistKeys["notAvailable"]
  | PlaylistKeys["entryNotFound"];

export type MusicPlaylistActionError<K extends string> = {
  error: string;
  errorKey: K | null;
};

export type MusicPlaylistImportResult =
  | { success: true; id: string }
  | MusicPlaylistActionError<MusicPlaylistImportErrorKey>;

export type MusicPlaylistSyncResult =
  | { success: true; syncState: MusicPlaylistSyncState }
  | MusicPlaylistActionError<MusicPlaylistSyncErrorKey>;

export type MusicPlaylistRemoveResult =
  | { success: true }
  | MusicPlaylistActionError<MusicPlaylistRemoveErrorKey>;

export type MusicPlaylistEntryResult =
  | { success: true; match: MusicPlaylistEntryMatch }
  | MusicPlaylistActionError<MusicPlaylistEntryErrorKey>;

// Spec 129, REQ-15 REQ-16
export type SpotifyLinkKind = "PLAYLIST" | "ALBUM" | "TRACK";

// Spec 129, REQ-15 REQ-16
export interface SpotifyLinkImport {
  kind: SpotifyLinkKind;
  playlist: { id: number } | null;
  album: { id: number } | null;
  track: { id: number } | null;
}

// Spec 129, REQ-1 REQ-15 REQ-16
export type SpotifyLinkImportErrorKey =
  | PlaylistKeys["typeDisabled"]
  | PlaylistKeys["urlInvalid"]
  | PlaylistKeys["notFound"]
  | PlaylistKeys["unavailable"]
  | PlaylistKeys["catalogUnavailable"]
  | PlaylistKeys["spotifyAlbumNoMatch"]
  | PlaylistKeys["noMatch"]
  | PlaylistKeys["trackNotInAlbum"];

// Spec 129, REQ-15 REQ-16
export type SpotifyLinkImportResult =
  | { success: true; href: string }
  | (MusicPlaylistActionError<SpotifyLinkImportErrorKey> & {
      artist: string | null;
      name: string | null;
    });

// Spec 131, GraphQL Contract Delta
export type MusicTorrentSearchResult =
  | { results: MusicTorrentResult[] }
  | MusicActionError;

export type MusicTorrentFilesResult =
  | { files: MusicTorrentFile[] }
  | MusicActionError;

// Spec 132, REQ-5
export type MusicTorrentAlbumsResult =
  | { albums: MusicTorrentAlbum[] }
  | MusicActionError;

// Spec 132, REQ-2
export interface MusicAlbumChecklistItem {
  id: string;
  title: string;
  year: number | null;
  trackCount: number;
  busy: boolean;
}

export type MusicAlbumChecklistResult =
  | { albums: MusicAlbumChecklistItem[] }
  | MusicActionError;

// Spec 132, GraphQL Contract Delta
export type MusicAcquireAlbumsResult =
  | { success: true; downloads: Download[] }
  | (MusicActionError & { busyAlbums?: string });

// Spec 161, GraphQL Contract Delta
export type YoutubeLinkKind = "PLAYLIST" | "ALBUM";

// Spec 162, GraphQL Contract Delta: AWAITING_CONFIRMATION is a disc video only
export type YoutubeAlbumImportState =
  | "READING"
  | "DONE"
  | "FAILED"
  | "AWAITING_CONFIRMATION"
  | "AWAITING_REVIEW";

// Spec 162, GraphQL Contract Delta
export type YoutubePlaylistReadKind =
  | "PLAYLIST"
  | "ALBUM"
  | "DISC"
  | "DISC_VIDEO";

export type YoutubeDiscSegmentSource =
  | "CHAPTERS"
  | "DESCRIPTION"
  | "TRACK_DURATIONS";

// Spec 162, REQ-17
export interface YoutubeDiscSegmentReviewRow {
  position: number;
  trackTitle: string;
  trackDurationMs: number | null;
  toleranceMs: number | null;
  startMs: number;
  endMs: number;
}

export interface YoutubeDiscSegmentInput {
  startMs: number;
  endMs: number;
}

export interface YoutubeAlbumImport {
  id: string;
  youtubePlaylistId: string;
  youtubeUrl: string;
  state: YoutubeAlbumImportState;
  album: { id: string } | null;
  lastError: DownloadError | null;
  createdAt: string;
}

export interface MusicAlbumDiscYoutubePlaylist {
  discNumber: number;
  kind: YoutubePlaylistReadKind;
  segmentSource: YoutubeDiscSegmentSource | null;
  videoDurationMs: number | null;
  tracksDurationMs: number | null;
  reviewSegments: YoutubeDiscSegmentReviewRow[] | null;
  segmentsReviewed: boolean;
  youtubePlaylistId: string;
  youtubeUrl: string;
  state: YoutubeAlbumImportState;
  replacedCount: number | null;
  lastError: DownloadError | null;
  createdAt: string;
}

export interface YoutubeLinkImport {
  kind: YoutubeLinkKind;
  playlist: { id: number } | null;
  albumImport: { id: number } | null;
}

// Spec 161, REQ-1 REQ-2 REQ-3
export type YoutubeLinkImportErrorKey =
  | PlaylistKeys["typeDisabled"]
  | PlaylistKeys["urlInvalid"]
  | PlaylistKeys["notFound"]
  | PlaylistKeys["unavailable"];

export type YoutubeLinkImportResult =
  | { success: true; kind: "PLAYLIST"; href: string }
  | { success: true; kind: "ALBUM" }
  | MusicPlaylistActionError<YoutubeLinkImportErrorKey>;

export type YoutubeAlbumImportDismissResult =
  | { success: true }
  | MusicPlaylistActionError<PlaylistKeys["notAvailable"]>;

// Spec 161, REQ-16 REQ-17
export const MUSIC_DISC_ERROR_KEYS = {
  discNotFound: "error.music.album_disc_not_found",
  replaceRequired: "error.music.album_replace_required",
  trackCountMismatch: "error.music.youtube_disc_track_count_mismatch",
  cleanFailed: "error.music.youtube_disc_replace_clean_failed",
  // Spec 162, GraphQL Contract Delta
  videoUnavailable: "error.music.video_unavailable",
  videoNotVod: "error.music.youtube_disc_video_not_vod",
  segmentCountMismatch: "error.music.youtube_disc_segment_count_mismatch",
  segmentDurationMismatch: "error.music.youtube_disc_segment_duration_mismatch",
  trackDurationUnknown: "error.music.youtube_disc_track_duration_unknown",
  videoDurationMismatch: "error.music.youtube_disc_video_duration_mismatch",
  nothingToConfirm: "error.music.youtube_disc_nothing_to_confirm",
  segmentsInvalid: "error.music.youtube_disc_segments_invalid",
} as const;

// Spec 162, REQ-6
export type MusicDiscVideoActionResult =
  | { success: true }
  | { error: string; errorKey: string | null };

export type MusicDiscPlaylistResult =
  | { success: true; disc: MusicAlbumDiscYoutubePlaylist }
  | {
      replaceRequired: { files: number; inFlight: boolean };
    }
  | { error: string; errorKey: string | null };
