import { ExternalLink, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicDeviceChoices } from "@/actions/music-devices";
import { getMusicPlaylist } from "@/actions/music-playlists";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import DownloadErrorLine from "@/components/downloads/DownloadErrorLine";
import DiscographyPendingNotice from "@/components/music/DiscographyPendingNotice";
import DownloadPlaylistButton from "@/components/music/DownloadPlaylistButton";
import MusicCover from "@/components/music/MusicCover";
import PlaylistEntryRow from "@/components/music/PlaylistEntryRow";
import PlaylistSyncButton from "@/components/music/PlaylistSyncButton";
import PlaylistSyncStateBadge from "@/components/music/PlaylistSyncStateBadge";
import RemovePlaylistButton from "@/components/music/RemovePlaylistButton";
import SendToPhoneButton from "@/components/music/SendToPhoneButton";

const getPlaylist = cache(getMusicPlaylist);

interface PageProps {
  params: Promise<{ id: string }>;
}

function parsePlaylistId(id: string): number | null {
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

// Spec 129, REQ-12 AC-14
export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const playlistId = parsePlaylistId(id);

  const tNotFound = await getTranslations("notFound");
  const unavailableMetadata: Metadata = {
    title: tNotFound("metadataTitle"),
    description: tNotFound("message"),
  };

  if (playlistId === null) return unavailableMetadata;

  const playlist = await getPlaylist(playlistId);
  if (!playlist) return unavailableMetadata;

  const t = await getTranslations("music.playlists");
  return {
    title: `${playlist.name} | Perceptor`,
    description: t("metadataDescription"),
  };
}

// Spec 129, REQ-3 REQ-9 REQ-10 REQ-11 REQ-12 REQ-13 AC-3 AC-7 AC-14; Spec 156, REQ-5
export default async function MusicPlaylistPage({ params }: PageProps) {
  const { id } = await params;
  const playlistId = parsePlaylistId(id);

  if (playlistId === null) notFound();

  const [capabilities, playlist] = await Promise.all([
    getMediaCapabilities(),
    getPlaylist(playlistId),
  ]);

  if (!capabilities.musicEnabled || !playlist) notFound();

  // Spec 156, REQ-1 REQ-5
  const phones = capabilities.phoneSyncAvailable
    ? await getMusicDeviceChoices()
    : null;

  const t = await getTranslations("music.playlists");
  const entries = [...playlist.entries].sort((a, b) => a.position - b.position);
  const playlistKey = String(playlist.id);
  // Spec 129, REQ-18
  const hasPending = entries.some(
    (entry) =>
      entry.match === "MATCHED" &&
      !entry.removedFromLibrary &&
      (entry.track?.status === "MISSING" || entry.track?.status === "ERROR"),
  );

  return (
    <div>
      <PageBreadcrumb pageTitle={playlist.name} />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-8">
          <div className="grid gap-6 md:grid-cols-[minmax(0,12rem)_1fr_auto]">
            <div className="group relative aspect-square w-full max-w-48 overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800">
              <MusicCover
                src={playlist.coverUrl}
                alt={playlist.name}
                sizes="(max-width: 768px) 100vw, 12rem"
                unoptimized
              />
            </div>
            <div className="space-y-3">
              {playlist.ownerName && (
                <p className="text-lg font-semibold text-gray-800 dark:text-white/90">
                  {t("card.by", { owner: playlist.ownerName })}
                </p>
              )}
              <p className="text-gray-600 tabular-nums dark:text-gray-300">
                {[
                  t("card.entries", { count: playlist.entryCount }),
                  t("card.matched", { count: playlist.matchedCount }),
                  t("card.completed", { count: playlist.completedCount }),
                ].join(" · ")}
              </p>
              <PlaylistSyncStateBadge state={playlist.syncState} />
              {playlist.lastError && (
                <DownloadErrorLine error={playlist.lastError} hideStage />
              )}
              <a
                href={playlist.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-brand-500 hover:text-brand-600 max-md:min-h-11"
              >
                <ExternalLink size={16} />
                {t(`source.${playlist.source}`)}
              </a>
            </div>
            <div className="flex flex-col items-start gap-3 md:items-end">
              <DownloadPlaylistButton
                playlistId={playlistKey}
                disabled={playlist.syncState === "SYNCING" || !hasPending}
              />
              <PlaylistSyncButton playlistId={playlistKey} />
              {phones && (
                <SendToPhoneButton
                  kind="PLAYLIST"
                  targetId={playlistKey}
                  deviceIds={playlist.deviceIds}
                  devices={phones}
                />
              )}
              <RemovePlaylistButton
                playlistId={playlistKey}
                name={playlist.name}
              />
            </div>
          </div>

          {playlist.possiblyTruncated && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-lg bg-warning-50 px-4 py-3 text-warning-700 dark:bg-warning-500/10 dark:text-warning-400"
            >
              <TriangleAlert size={18} className="mt-0.5 shrink-0" />
              <p>{t("detail.truncated")}</p>
            </div>
          )}

          {playlist.syncState === "SYNCING" && (
            <DiscographyPendingNotice message={t("detail.syncing")} />
          )}

          {entries.length === 0 ? (
            <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700">
              <p className="text-gray-500">{t("detail.empty")}</p>
            </div>
          ) : (
            <ol className="divide-y divide-gray-100 dark:divide-gray-800">
              {entries.map((entry) => (
                <PlaylistEntryRow
                  key={`${entry.position}:${entry.youtubeVideoId ?? entry.spotifyTrackId}`}
                  playlistId={playlistKey}
                  source={playlist.source}
                  entry={entry}
                />
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}
