import type { Movie } from "@/actions/movies";
import type { Episode, Season } from "@/actions/shows";
import type { Language } from "@/types/languages";
import type { SubtitleProviderKind } from "@/types/subtitle-providers";

export const MEDIA_TYPE = {
  MOVIE: "movie",
  SHOW: "show",
} as const;

export type MediaType = (typeof MEDIA_TYPE)[keyof typeof MEDIA_TYPE];

// Order here is the single source of `<select>` option order and must stay in
// sync with `api`'s `ContentKind` enum declaration order.
export type ContentKind = "LIVE_ACTION" | "ANIME" | "CGI";

export const CONTENT_KINDS: readonly ContentKind[] = [
  "LIVE_ACTION",
  "ANIME",
  "CGI",
] as const;

// Order here is the single source of `<select>` option order and must stay in
// sync with `api`'s `GrainMode` enum declaration order. Inherit first since
// it is the default.
export type GrainMode = "INHERIT" | "ON" | "OFF";

export const GRAIN_MODES: readonly GrainMode[] = [
  "INHERIT",
  "ON",
  "OFF",
] as const;

// System-wide capability flags — identical for every user, read from the
// `movies_enabled` / `shows_enabled` Settings rows (045-media-type-availability).
export interface MediaCapabilities {
  moviesEnabled: boolean;
  showsEnabled: boolean;
  shortsEnabled: boolean;
  // movie_db_api_key is non-empty (071-tmdb-key-onboarding); never the key itself.
  catalogKeyConfigured: boolean;
  // Spec 103, REQ-1
  subtitleSearchAvailable: boolean;
  // Spec 105, REQ-6
  subtitleTranslationAvailable: boolean;
  // Spec 109, REQ-12
  listImportEnabled: boolean;
  // Spec 125, REQ-1
  musicEnabled: boolean;
  // Spec 155, REQ-4
  musicAutoAcquireEnabled: boolean;
  // Spec 156, REQ-1
  phoneSyncAvailable: boolean;
  // Spec 138, REQ-6
  musicGenresMax: number;
}

// Discriminated union so a target is either a movie or an episode, never
// both — an episode paired with MEDIA_TYPE.MOVIE was exactly how an episode
// id used to reach a movieId argument with no compile error.
export type AcquisitionTarget =
  | { kind: "movie"; movie: Movie }
  | {
      kind: "episode";
      episode: Episode;
      showTitle: string;
      seasonNumber: number;
      // Spec 036, REQ-25
      audioMandatory: boolean;
      audioLanguages: Language[];
    }
  | {
      kind: "season";
      season: Season;
      showTitle: string;
      // Spec 036, REQ-25
      audioMandatory: boolean;
      audioLanguages: Language[];
    }
  // Spec 147, REQ-1 REQ-7
  | {
      kind: "musicAlbum";
      albumId: string;
      albumTitle: string;
      artistName: string;
      libraryFileCount: number;
      acquisitionInFlight: boolean;
      otherOwners: number;
      // Spec 172, REQ-2
      discNumber?: number;
    };

// Spec 147: the targets of the video search modal, which has no album case
export type VideoAcquisitionTarget = Exclude<
  AcquisitionTarget,
  { kind: "musicAlbum" }
>;

// Spec 068, REQ-1; Spec 059, REQ-2
export type FileAcquisitionTarget = AcquisitionTarget;

export type SingleFileAcquisitionTarget = Exclude<
  FileAcquisitionTarget,
  { kind: "season" | "musicAlbum" }
>;

// The discriminated return of every acquisition Server Action (magnet,
// torrent, upload ticket). A `throw` loses `extensions.i18n.key` at the
// Server Action boundary — the message survives, the key does not — which is
// why a refusal (including the expected "already completed" one) arrives as
// data instead. Matches the `{ error?: string } | { success: true }` shape
// services/web/CLAUDE.md documents for write actions. Narrowed to carry no
// payload (059-season-pack-acquisition-ui): `addTorrentToSeason`/
// `addMagnetToSeason` return a `Season`, which has no `status`, and nothing
// reads `id`/`status` off a success today — every caller refreshes the page
// instead of patching state from the response.
export type AcquisitionResult =
  | { success: true }
  | { error: string; errorKey?: string };

/** Outcome of refreshMovie/refreshShow. FAILED outcomes are reported, not thrown. */
export type TitleRefreshResult =
  | {
      success: true;
      catalog: "DONE" | "FAILED";
      mediaServer: "DONE" | "SKIPPED" | "FAILED";
      promoted: number;
      demoted: number;
    }
  | { error: string };

/** Outcome of removeMovie/removeShow; `deleted` is false when only the caller's reference went. */
export type TitleRemovalResult =
  | { success: true; deleted: boolean; remainingOwners: number }
  | { error: string };

export type SubtitleEmbedStatus =
  | "QUEUED"
  | "SYNCING"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED";

/** A sidecar Jellyfin lists for a title; `fileName` is its identity, sent back verbatim. */
export interface ExternalSubtitle {
  fileName: string;
  languageIso3: string | null;
  isForced: boolean;
  title: string;
}

/** The latest embed of a film or episode. */
export interface SubtitleEmbed {
  id: number;
  status: SubtitleEmbedStatus;
  errorKey: string | null;
  warningKey: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface SubtitleEmbedInput {
  fileName: string;
  languageIso3: string;
  isDefault: boolean;
  offsetMs: number;
  // Spec 113, REQ-1
  autoOffset: boolean;
}

// Spec 124, REQ-6
export interface SubtitleUploadInput {
  fileName: string;
  contentBase64: string;
  languageTag: string;
  isForced: boolean;
  isDefault: boolean;
  replace: boolean;
  offsetMs: number;
  autoOffset: boolean;
  // Spec 105, REQ-19
  translateToTag?: string;
}

/** Outcome of embedMovieSubtitles/embedEpisodeSubtitles; `errorKey` lets the caller react to stale_listing. */
export type SubtitleEmbedResult =
  | { success: true }
  | { error: string; errorKey?: string };

// Spec 106, REQ-9
export type SubtitleSearchResult =
  | { search: SubtitleSearch }
  | { error: string; errorKey?: string };

// Spec 103, REQ-13
export type SubtitleSearchStatus =
  | "WAITING"
  | "SEARCHING"
  | "VALIDATING"
  | "EMBEDDING"
  | "COMPLETED"
  | "FAILED";

export type SubtitleSearchLanguageOutcome =
  | "PENDING"
  | "ALREADY_PRESENT"
  | "REPLACED"
  | "RESOLVED"
  | "MISSING"
  | "NOT_FOUND"
  | "REJECTED"
  | "FAILED";

export interface SubtitleSearchLanguage {
  languageIso3: string;
  outcome: SubtitleSearchLanguageOutcome;
  reasonKey: string | null;
  provider: SubtitleProviderKind | null;
}

/** The latest subtitle search of a film or episode. */
export interface SubtitleSearch {
  id: number;
  status: SubtitleSearchStatus;
  errorKey: string | null;
  languages: SubtitleSearchLanguage[];
  createdAt: string;
  finishedAt: string | null;
}

// Spec 105, REQ-10
export type SubtitleTranslationStatus =
  | "WAITING_EMBED"
  | "QUEUED"
  | "EXTRACTING"
  | "TRANSLATING"
  | "EMBEDDING"
  | "COMPLETED"
  | "FAILED";

/** The latest translation of a film or episode. */
export interface SubtitleTranslation {
  id: number;
  status: SubtitleTranslationStatus;
  sourceLanguageIso3: string;
  sourceTitle: string | null;
  targetTag: string;
  cuesDone: number;
  cuesTotal: number | null;
  errorKey: string | null;
  createdAt: string;
  finishedAt: string | null;
}

/** A translatable embedded track; `id` is opaque and sent back unchanged. */
export interface SubtitleTranslationSource {
  id: string;
  languageIso3: string | null;
  title: string | null;
  codec: string;
}

// Spec 105, REQ-7
export type SubtitleTranslationTarget =
  | { movieId: string }
  | { episodeId: string };
