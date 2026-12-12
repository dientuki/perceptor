import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicPlaylists } from "@/actions/music-playlists";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import PlaylistCard from "@/components/music/PlaylistCard";

const GRID_CLASS =
  "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-4";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("music.playlists");

  return {
    title: t("metadataTitle"),
    description: t("metadataDescription"),
  };
}

// Spec 129, REQ-11 REQ-12 REQ-13
export default async function MusicPlaylistsPage() {
  const capabilities = await getMediaCapabilities();

  if (!capabilities.musicEnabled) {
    notFound();
  }

  const [playlists, t] = await Promise.all([
    getMusicPlaylists(),
    getTranslations("music.playlists"),
  ]);

  if (playlists === null) {
    notFound();
  }

  return (
    <div>
      <PageBreadcrumb pageTitle={t("title")} />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        {playlists.length === 0 ? (
          <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-gray-300 p-4 text-center dark:border-gray-700">
            <p className="text-gray-500">{t("empty")}</p>
          </div>
        ) : (
          <div className={GRID_CLASS}>
            {playlists.map((playlist) => (
              <PlaylistCard
                key={playlist.id}
                id={String(playlist.id)}
                name={playlist.name}
                ownerName={playlist.ownerName}
                coverUrl={playlist.coverUrl}
                entryCount={playlist.entryCount}
                matchedCount={playlist.matchedCount}
                completedCount={playlist.completedCount}
                syncState={playlist.syncState}
                source={playlist.source}
                sourceUrl={playlist.sourceUrl}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
