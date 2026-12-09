export type CalendarEntryKind = "MOVIE" | "SHORT" | "EPISODES" | "ALBUM";

export type MovieReleaseType = "THEATRICAL" | "DIGITAL" | "PHYSICAL";

export type CalendarEntry = {
  kind: CalendarEntryKind;
  mediaId: number;
  title: string;
  date: string;
  status: string;
  seasonNumber: number | null;
  firstEpisodeNumber: number | null;
  lastEpisodeNumber: number | null;
  episodeTitle: string | null;
  episodeCount: number | null;
  completedCount: number | null;
  releaseTypes: MovieReleaseType[] | null;
  artistName: string | null;
  artistId: number | null;
  inLibrary: boolean | null;
};
