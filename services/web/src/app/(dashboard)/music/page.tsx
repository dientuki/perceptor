import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMediaCapabilities } from "@/actions/media";
import { getYoutubeAlbumImports } from "@/actions/music-playlists";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import MusicLibrary from "@/components/music/MusicLibrary";
import PlaylistImportBar from "@/components/music/PlaylistImportBar";
import YoutubeAlbumImportList from "@/components/music/YoutubeAlbumImportList";
import type { RawSearchParams } from "@/lib/library-params";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.music");

  return {
    title: t("metadataTitle"),
    description: t("metadataDescription"),
  };
}

// Spec 125, REQ-2 REQ-12; Spec 129, REQ-1 REQ-13; Spec 161, REQ-7
export default async function MusicPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const t = await getTranslations("pages.music");
  const capabilities = await getMediaCapabilities();

  if (!capabilities.musicEnabled) {
    notFound();
  }

  const albumImports = await getYoutubeAlbumImports();

  return (
    <div>
      <PageBreadcrumb pageTitle={t("title")} />
      <div className="space-y-6">
        <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
          <PlaylistImportBar />
          <YoutubeAlbumImportList imports={albumImports} />
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
          <MusicLibrary
            searchParams={await searchParams}
            phoneSyncAvailable={capabilities.phoneSyncAvailable}
          />
        </div>
      </div>
    </div>
  );
}
