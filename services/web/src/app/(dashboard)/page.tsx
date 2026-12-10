import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/actions/auth";
import { getMediaCapabilities, getPopularMedia } from "@/actions/media";
import { getNewMusicReleases } from "@/actions/music";
import { PopularCarousel } from "@/components/billboard/PopularCarousel";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import NewReleasesCarousel from "@/components/music/NewReleasesCarousel";
import TmdbKeyOnboarding from "@/components/onboarding/TmdbKeyOnboarding";
import type { MediaSearchResult } from "@/types/search";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.billboard");

  return {
    title: t("metadataTitle"),
    description: t("metadataDescription"),
  };
}

export default async function BillboardPage() {
  const t = await getTranslations("pages.billboard");
  const b = await getTranslations("billboard");

  const {
    moviesEnabled,
    showsEnabled,
    catalogKeyConfigured,
    musicEnabled,
    musicAutoAcquireEnabled,
  } = await getMediaCapabilities();

  // Spec 071, REQ-3
  const needsCatalogKey =
    !catalogKeyConfigured && (moviesEnabled || showsEnabled);

  // Spec 045, REQ-3
  const jobs: Array<{
    type: "movie" | "show";
    promise: ReturnType<typeof getPopularMedia>;
  }> = [];
  if (moviesEnabled && !needsCatalogKey) {
    jobs.push({ type: "movie", promise: getPopularMedia("movie") });
  }
  if (showsEnabled && !needsCatalogKey) {
    jobs.push({ type: "show", promise: getPopularMedia("show") });
  }

  // Spec 155, REQ-2
  const [[musicResult], settled] = await Promise.all([
    Promise.allSettled([musicEnabled ? getNewMusicReleases() : null]),
    Promise.allSettled(jobs.map((job) => job.promise)),
  ]);

  // redirectToClearSession (inside getPopularMedia) throws Next's internal
  // redirect error on an auth failure. Promise.allSettled swallows any
  // rejection into a settled "rejected" result, so a stale session would
  // otherwise land on a permanent error page instead of bouncing to /login —
  // unstable_rethrow must run on every rejection before it is treated as a
  // catalog failure.
  for (const result of [musicResult, ...settled]) {
    if (result.status === "rejected") {
      unstable_rethrow(result.reason);
    }
  }

  const musicValue =
    musicResult.status === "fulfilled" ? musicResult.value : null;
  const newReleases =
    musicValue && "items" in musicValue ? musicValue.items : [];
  let newReleasesError =
    musicValue && "error" in musicValue ? musicValue.error : null;
  if (musicResult.status === "rejected") {
    const tErrors = await getTranslations("errors");
    newReleasesError = tErrors("network.connectionFailed");
  }
  const showNewReleases = newReleases.length > 0 || newReleasesError !== null;
  const newReleasesCarousel = showNewReleases && (
    <NewReleasesCarousel
      items={newReleases}
      taskEnabled={musicAutoAcquireEnabled}
      initialError={newReleasesError}
    />
  );

  if (needsCatalogKey) {
    const { isAdmin } = await getCurrentUser();
    return (
      <div>
        <PageBreadcrumb pageTitle={t("title")} />
        <div className="space-y-8">
          {newReleasesCarousel}
          <TmdbKeyOnboarding isAdmin={isAdmin} keyRejected={false} />
        </div>
      </div>
    );
  }

  const resultByType = new Map<
    "movie" | "show",
    PromiseSettledResult<Awaited<ReturnType<typeof getPopularMedia>>>
  >(jobs.map((job, index) => [job.type, settled[index]]));

  const moviesResult = resultByType.get("movie");
  const moviesValue =
    moviesResult?.status === "fulfilled" ? moviesResult.value : null;
  const movies: MediaSearchResult[] =
    moviesValue && "items" in moviesValue ? moviesValue.items : [];
  const moviesError =
    moviesValue && "error" in moviesValue
      ? moviesValue.error
      : moviesResult?.status === "rejected"
        ? moviesResult.reason instanceof Error
          ? moviesResult.reason.message
          : String(moviesResult.reason)
        : null;

  const showsResult = resultByType.get("show");
  const showsValue =
    showsResult?.status === "fulfilled" ? showsResult.value : null;
  const shows: MediaSearchResult[] =
    showsValue && "items" in showsValue ? showsValue.items : [];
  const showsError =
    showsValue && "error" in showsValue
      ? showsValue.error
      : showsResult?.status === "rejected"
        ? showsResult.reason instanceof Error
          ? showsResult.reason.message
          : String(showsResult.reason)
        : null;

  const unauthorizedKey = "error.media.catalog_unauthorized";
  const keyRejected = [moviesValue, showsValue].some(
    (value) => value && "error" in value && value.errorKey === unauthorizedKey,
  );
  if (keyRejected) {
    const { isAdmin } = await getCurrentUser();
    return (
      <div>
        <PageBreadcrumb pageTitle={t("title")} />
        <div className="space-y-8">
          {newReleasesCarousel}
          <TmdbKeyOnboarding isAdmin={isAdmin} keyRejected />
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageBreadcrumb pageTitle={t("title")} />
      {moviesEnabled || showsEnabled || showNewReleases ? (
        <div className="space-y-8">
          {newReleasesCarousel}
          {moviesEnabled && (
            <PopularCarousel
              items={movies}
              heading={b("moviesHeading")}
              initialError={moviesError}
            />
          )}
          {showsEnabled && (
            <PopularCarousel
              items={shows}
              heading={b("showsHeading")}
              initialError={showsError}
            />
          )}
        </div>
      ) : (
        <p className="text-gray-500 dark:text-gray-400">{b("unavailable")}</p>
      )}
    </div>
  );
}
