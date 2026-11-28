import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import {
  getMediaCapabilities,
  searchAllMedia,
  searchMediaForPage,
} from "@/actions/media";
import { searchMusicForPage } from "@/actions/music";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import MusicSearchSections from "@/components/music/MusicSearchSections";
import { MultiSearchResults } from "@/components/search/MultiSearchResults";
import { MEDIA_TYPE } from "@/types/media";
import type { MusicSearchResults } from "@/types/music";
import type { MediaSearchResult } from "@/types/search";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.search");

  return {
    title: t("metadataTitle"),
    description: t("metadataDescription"),
  };
}

interface SearchPageProps {
  searchParams: Promise<{ q?: string | string[] }>;
}

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const t = await getTranslations("pages.search");
  const tContainer = await getTranslations("search.container");
  const tMusic = await getTranslations("music.search");
  const params = await searchParams;
  const rawQuery = params.q;
  const query = (Array.isArray(rawQuery) ? rawQuery[0] : rawQuery) ?? "";
  const searched = query.trim().length > 0;

  const { moviesEnabled, showsEnabled, shortsEnabled, musicEnabled } =
    await getMediaCapabilities();
  const mediaEnabled = moviesEnabled || showsEnabled;

  if (!mediaEnabled && !musicEnabled) {
    return (
      <div>
        <PageBreadcrumb pageTitle={t("title")} />
        <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
          <p className="text-gray-500 dark:text-gray-400">
            {tContainer("unavailable")}
          </p>
        </div>
      </div>
    );
  }

  // Spec 125, REQ-5
  const searchMediaHalf = async (): Promise<{
    results: MediaSearchResult[];
    error: string | null;
  }> => {
    if (!mediaEnabled) return { results: [], error: null };
    try {
      const results =
        moviesEnabled && showsEnabled
          ? await searchAllMedia(query)
          : await searchMediaForPage(
              query,
              moviesEnabled ? MEDIA_TYPE.MOVIE : MEDIA_TYPE.SHOW,
            );
      return { results, error: null };
    } catch (err) {
      // redirectToClearSession (inside searchAllMedia/searchMediaForPage) throws
      // Next's internal redirect error on an auth failure — it must propagate,
      // not be treated as a search error.
      unstable_rethrow(err);
      console.error("Error al buscar:", err);
      return {
        results: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  // Spec 125, REQ-2 REQ-5
  const searchMusicHalf = async (): Promise<{
    results: MusicSearchResults | null;
    error: string | null;
  }> => {
    if (!musicEnabled || !searched) return { results: null, error: null };
    try {
      const outcome = await searchMusicForPage(query);
      if ("results" in outcome)
        return { results: outcome.results, error: null };
      if (outcome.errorKey === "error.media.type_disabled")
        return { results: null, error: null };
      return { results: null, error: outcome.error };
    } catch (err) {
      unstable_rethrow(err);
      console.error("Error al buscar música:", err);
      return { results: null, error: tMusic("errorSearch") };
    }
  };

  const [media, music] = await Promise.all([
    searchMediaHalf(),
    searchMusicHalf(),
  ]);

  return (
    <div>
      <PageBreadcrumb pageTitle={t("title")} />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-10">
          {mediaEnabled && (
            <MultiSearchResults
              results={media.results}
              searched={searched}
              initialError={media.error}
              shortsEnabled={shortsEnabled}
            />
          )}
          {musicEnabled && (
            <MusicSearchSections results={music.results} error={music.error} />
          )}
          {!mediaEnabled && !searched && (
            <p className="text-gray-500 dark:text-gray-400">
              {tMusic("prompt")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
