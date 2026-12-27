import type { Metadata } from "next";
import { notFound, unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getMovieDownloads } from "@/actions/downloads";
import { getLanguages } from "@/actions/languages";
import { getMediaCapabilities } from "@/actions/media";
import { getMovieById } from "@/actions/movies";
import { getPreferences } from "@/actions/preferences";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import DownloadsPanel from "@/components/downloads/DownloadsPanel";
import Movie from "@/components/movies/Movie";
import SearchTorrent from "@/components/search/SearchTorrent";
import type { AcquisitionTarget } from "@/types/media";

const getMovie = cache(getMovieById);

interface PageProps {
  params: Promise<{ id: string }>;
}

// Parses the route param as a positive integer, or null if it isn't one.
// Must run before any fetch — a NaN sent to the API as an Int! comes back
// as a non-auth GraphQL error that getMovieById doesn't catch.
function parseMovieId(id: string): number | null {
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const movieId = parseMovieId(id);

  // Metadata for the unavailable path — identical whether the id doesn't
  // exist, belongs to another user, or fails validation. Carries no
  // film-derived text.
  const tNotFound = await getTranslations("notFound");
  const unavailableMetadata: Metadata = {
    title: tNotFound("metadataTitle"),
    description: tNotFound("message"),
  };

  if (movieId === null) {
    return unavailableMetadata;
  }

  const movie = await getMovie(movieId);

  if (!movie) {
    return unavailableMetadata;
  }

  const t = await getTranslations("pages.movieDetail");

  return {
    title: `${movie.title} | Perceptor`,
    description: movie.overview || t("metadataDescription"),
  };
}

export default async function MovieDetailsPage({ params }: PageProps) {
  const { id } = await params;
  const movieId = parseMovieId(id);

  if (movieId === null) {
    notFound();
  }

  const [movie, languages, downloads, capabilities, preferences] =
    await Promise.all([
      getMovie(movieId),
      getLanguages(),
      getMovieDownloads(movieId),
      getMediaCapabilities(),
      getPreferences().catch((error) => {
        unstable_rethrow(error);
        return null;
      }),
    ]);

  if (!movie) {
    notFound();
  }

  const target: AcquisitionTarget = { kind: "movie", movie };

  return (
    <div>
      <PageBreadcrumb pageTitle={movie.title} />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-6">
          <Movie
            movie={movie}
            languageOptions={languages}
            shortsEnabled={capabilities.shortsEnabled}
            subtitleSearchAvailable={capabilities.subtitleSearchAvailable}
            subtitleTranslationAvailable={
              capabilities.subtitleTranslationAvailable
            }
            preferences={preferences}
          />
          <DownloadsPanel downloads={downloads} />
          <SearchTorrent target={target} />
        </div>
      </div>
    </div>
  );
}
