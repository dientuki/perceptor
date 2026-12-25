import type { Metadata } from "next";
import { notFound, unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getShowDownloads } from "@/actions/downloads";
import { getLanguages } from "@/actions/languages";
import { getMediaCapabilities } from "@/actions/media";
import { getPreferences } from "@/actions/preferences";
import { getShowById } from "@/actions/shows";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import DownloadsPanel from "@/components/downloads/DownloadsPanel";
import SeasonAccordion from "@/components/shows/SeasonAccordion";
import Show from "@/components/shows/Show";
import { effectiveLanguages } from "@/lib/effective-languages";

const getShow = cache(getShowById);

interface PageProps {
  params: Promise<{ id: string }>;
}

// Parses the route param as a positive integer, or null if it isn't one.
// Must run before any fetch — a NaN sent to the API as an Int! comes back
// as a non-auth GraphQL error that getShowById doesn't catch.
function parseShowId(id: string): number | null {
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const showId = parseShowId(id);

  // Metadata for the unavailable path — identical whether the id doesn't
  // exist, belongs to another user, or fails validation. Carries no
  // show-derived text.
  const tNotFound = await getTranslations("notFound");
  const unavailableMetadata: Metadata = {
    title: tNotFound("metadataTitle"),
    description: tNotFound("message"),
  };

  if (showId === null) {
    return unavailableMetadata;
  }

  const show = await getShow(showId);

  if (!show) {
    return unavailableMetadata;
  }

  const t = await getTranslations("pages.showDetail");

  return {
    title: `${show.title} | Perceptor`,
    description: show.overview || t("metadataDescription"),
  };
}

export default async function ShowDetailsPage({ params }: PageProps) {
  const { id } = await params;
  const showId = parseShowId(id);

  if (showId === null) {
    notFound();
  }

  const [show, languageOptions, downloads, capabilities, preferences] =
    await Promise.all([
      getShow(showId),
      getLanguages(),
      getShowDownloads(showId),
      getMediaCapabilities(),
      getPreferences().catch((error) => {
        unstable_rethrow(error);
        return null;
      }),
    ]);

  if (!show) {
    notFound();
  }

  // Spec 119, T007
  const effectiveSubtitleLanguages = effectiveLanguages(
    {
      audioLanguages: show.audioLanguages ?? [],
      audioMandatory: show.audioMandatory ?? false,
      subtitleLanguages: show.subtitleLanguages ?? [],
    },
    preferences,
  ).subtitleLanguages;

  const seasons = show.seasons ?? [];
  const lastSeasonNumber = Math.max(...seasons.map((s) => s.seasonNumber));
  // Display order only — newest season first. Episodes within a season and
  // the underlying seasons array both stay in the order the API sent them.
  const seasonsNewestFirst = [...seasons].reverse();

  return (
    <div>
      <PageBreadcrumb pageTitle={show.title} />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-6">
          <Show
            show={show}
            languageOptions={languageOptions}
            preferences={preferences}
          />
          <DownloadsPanel downloads={downloads} />
        </div>
      </div>
      <div className="mt-6 space-y-4">
        {seasonsNewestFirst.map((season) => (
          <SeasonAccordion
            key={season.id}
            season={season}
            defaultOpen={season.seasonNumber === lastSeasonNumber}
            showTitle={show.title}
            audioMandatory={show.audioMandatory ?? false}
            audioLanguages={show.audioLanguages ?? []}
            subtitleSearchAvailable={capabilities.subtitleSearchAvailable}
            subtitleTranslationAvailable={
              capabilities.subtitleTranslationAvailable
            }
            subtitleLanguages={effectiveSubtitleLanguages}
          />
        ))}
      </div>
    </div>
  );
}
