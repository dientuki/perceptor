import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getDownloads } from "@/actions/downloads";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicAlbum } from "@/actions/music";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import AcquireAlbumButton from "@/components/music/AcquireAlbumButton";
import EditionButton from "@/components/music/EditionButton";
import MusicCover from "@/components/music/MusicCover";
import MusicGenreChips from "@/components/music/MusicGenreChips";
import MusicTorrentFilesButton from "@/components/music/MusicTorrentFilesButton";
import RemoveMusicButton from "@/components/music/RemoveMusicButton";
import SearchMusicTorrentButton from "@/components/music/SearchMusicTorrentButton";
import TrackList from "@/components/music/TrackList";
import { musicCoverUrl } from "@/lib/music-cover";
import { musicTypeLabel } from "@/lib/music-type";

const getAlbum = cache(getMusicAlbum);

interface PageProps {
  params: Promise<{ id: string }>;
}

function parseAlbumId(id: string): number | null {
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { id } = await params;
  const albumId = parseAlbumId(id);

  const tNotFound = await getTranslations("notFound");
  const unavailableMetadata: Metadata = {
    title: tNotFound("metadataTitle"),
    description: tNotFound("message"),
  };

  if (albumId === null) return unavailableMetadata;

  const album = await getAlbum(albumId);
  if (!album) return unavailableMetadata;

  const t = await getTranslations("pages.music");
  return {
    title: `${album.title} | Perceptor`,
    description: t("metadataDescription"),
  };
}

// Spec 125, REQ-2 REQ-8 REQ-14 REQ-15 REQ-16; Spec 126, REQ-1 REQ-2 REQ-15; Spec 131, REQ-2 REQ-6
export default async function MusicAlbumPage({ params }: PageProps) {
  const { id } = await params;
  const albumId = parseAlbumId(id);

  if (albumId === null) notFound();

  const [capabilities, album] = await Promise.all([
    getMediaCapabilities(),
    getAlbum(albumId),
  ]);

  if (!capabilities.musicEnabled || !album) notFound();

  const awaitingSelection = album.inLibrary
    ? ((await getDownloads()).find(
        (download) =>
          download.musicAlbumId === Number(album.id) &&
          download.infoHash != null &&
          download.owned &&
          download.awaitingFileSelection,
      ) ?? null)
    : null;

  const t = await getTranslations("music");
  const meta = [
    album.year,
    musicTypeLabel(t, album.primaryType, album.secondaryTypes),
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <div>
      <PageBreadcrumb pageTitle={album.title} />
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-8">
          <div className="grid gap-6 md:grid-cols-[minmax(0,16rem)_1fr_auto]">
            <div className="group relative aspect-square w-full max-w-64 overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800">
              <MusicCover
                src={musicCoverUrl(album.coverUrl, 500)}
                alt={album.title}
                sizes="(max-width: 768px) 100vw, 16rem"
              />
            </div>
            <div className="space-y-3">
              <Link
                href={`/music/artists/${album.artist.id}`}
                className="inline-flex items-center text-lg font-semibold text-brand-500 hover:text-brand-600 max-md:min-h-11"
              >
                {album.artist.name}
              </Link>
              {meta && (
                <p className="text-gray-600 dark:text-gray-300">{meta}</p>
              )}
              <MusicGenreChips genres={album.genres} linked />
              <p className="text-theme-sm text-gray-500 dark:text-gray-400">
                {t("album.edition")}:{" "}
                <a
                  href={`https://musicbrainz.org/release/${album.editionMbid}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="break-all font-mono text-brand-500 hover:text-brand-600 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                >
                  {album.editionMbid}
                </a>
              </p>
            </div>
            {album.inLibrary && (
              <div className="flex flex-col items-start gap-3 md:items-end">
                <AcquireAlbumButton
                  albumId={album.id}
                  status={album.status}
                  downloadedTrackCount={album.downloadedTrackCount}
                  trackCount={album.tracks.length}
                />
                {awaitingSelection && (
                  <MusicTorrentFilesButton
                    mediaSourceId={awaitingSelection.mediaSourceId}
                    label={`${album.artist.name} — ${album.title}`}
                  />
                )}
                <SearchMusicTorrentButton
                  albumId={album.id}
                  albumTitle={album.title}
                  artistName={album.artist.name}
                />
                <EditionButton
                  albumId={album.id}
                  otherOwners={album.otherOwners}
                />
                <RemoveMusicButton
                  kind="album"
                  id={album.id}
                  title={album.title}
                />
              </div>
            )}
          </div>

          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-gray-800 dark:text-white/90">
              {t("album.tracks")}
            </h2>
            <TrackList
              tracks={album.tracks}
              owned={album.inLibrary}
              albumArtist={album.artist.name}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
