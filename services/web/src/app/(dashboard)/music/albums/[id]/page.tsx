import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { getDownloads } from "@/actions/downloads";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicAlbum } from "@/actions/music";
import { getMusicDeviceChoices } from "@/actions/music-devices";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import DownloadsPanel from "@/components/downloads/DownloadsPanel";
import AcquireAlbumButton from "@/components/music/AcquireAlbumButton";
import AlbumAcquisitionButtons from "@/components/music/AlbumAcquisitionButtons";
import AlbumAutoAcquireCheck from "@/components/music/AlbumAutoAcquireCheck";
import AlbumCleanStatus from "@/components/music/AlbumCleanStatus";
import AlbumCoverButton from "@/components/music/AlbumCoverButton";
import AlbumCoverMismatch from "@/components/music/AlbumCoverMismatch";
import AlbumRetagStatus from "@/components/music/AlbumRetagStatus";
import CatalogSourceBadge from "@/components/music/CatalogSourceBadge";
import CleanAlbumButton from "@/components/music/CleanAlbumButton";
import CompilationToggle from "@/components/music/CompilationToggle";
import EditionButton from "@/components/music/EditionButton";
import MusicCover from "@/components/music/MusicCover";
import MusicGenreChips from "@/components/music/MusicGenreChips";
import MusicTorrentFilesButton from "@/components/music/MusicTorrentFilesButton";
import ReadableNamesButton from "@/components/music/ReadableNamesButton";
import ReenrichAlbumButton from "@/components/music/ReenrichAlbumButton";
import RemoveMusicButton from "@/components/music/RemoveMusicButton";
import RetagAlbumButton from "@/components/music/RetagAlbumButton";
import SendToPhoneButton from "@/components/music/SendToPhoneButton";
import TrackList from "@/components/music/TrackList";
import StatusBadge from "@/components/status/StatusBadge";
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

// Spec 125, REQ-2 REQ-8 REQ-14 REQ-15 REQ-16; Spec 126, REQ-1 REQ-2 REQ-15; Spec 131, REQ-2 REQ-6; Spec 143, REQ-1; Spec 144, REQ-1 REQ-5 REQ-9; Spec 146, REQ-1 REQ-9 REQ-11; Spec 154, REQ-4 REQ-8; Spec 155, REQ-3; Spec 156, REQ-5; Spec 182, REQ-4
export default async function MusicAlbumPage({ params }: PageProps) {
  const { id } = await params;
  const albumId = parseAlbumId(id);

  if (albumId === null) notFound();

  const [capabilities, album] = await Promise.all([
    getMediaCapabilities(),
    getAlbum(albumId),
  ]);

  if (!capabilities.musicEnabled || !album) notFound();

  const albumDownloads = album.inLibrary
    ? (await getDownloads()).filter(
        (download) => download.musicAlbumId === Number(album.id),
      )
    : [];

  const awaitingSelection =
    albumDownloads.find(
      (download) =>
        download.infoHash != null &&
        download.owned &&
        download.awaitingFileSelection,
    ) ?? null;

  // Spec 156, REQ-1 REQ-5
  const phones =
    capabilities.phoneSyncAvailable && album.inLibrary
      ? await getMusicDeviceChoices()
      : null;

  const t = await getTranslations("music");
  const canChangeEdition =
    album.inLibrary &&
    (album.source === "MUSICBRAINZ" ||
      album.source === "ITUNES" ||
      (album.source === "SPOTIFY" && album.mbid !== null));
  // Spec 154, Amendments 0.2.0
  const albumArtistName = album.compilationArtistName ?? album.artist.name;
  const albumArtistId =
    album.compilationArtistName !== null
      ? album.compilationArtistId
      : album.artist.id;
  const meta = [
    album.year,
    musicTypeLabel(t, album.primaryType, album.secondaryTypes),
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <div>
      <PageBreadcrumb pageTitle={`${albumArtistName} | ${album.title}`}>
        {album.inLibrary && (
          <>
            <CleanAlbumButton
              albumId={album.id}
              albumTitle={album.title}
              tracks={album.tracks}
              cleanableTrackCount={album.cleanableTrackCount}
              otherOwners={album.otherOwners}
              cleanStatus={album.lastClean?.status ?? null}
            />
            <RemoveMusicButton
              kind="album"
              id={album.id}
              title={album.title}
              artistId={String(album.artist.id)}
              cleanableTrackCount={album.cleanableTrackCount}
              otherOwners={album.otherOwners}
            />
          </>
        )}
      </PageBreadcrumb>
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
        <div className="space-y-8">
          <div className="grid gap-6 md:grid-cols-[minmax(0,16rem)_1fr_auto]">
            <div className="w-full max-w-64 space-y-4">
              <div className="group relative aspect-square w-full overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800">
                <MusicCover
                  src={musicCoverUrl(album.coverUrl, 500)}
                  alt={album.title}
                  sizes="(max-width: 768px) 100vw, 16rem"
                />
                {album.inLibrary && (
                  <AlbumCoverButton
                    albumId={album.id}
                    coverUploaded={album.coverUploaded}
                    busy={
                      album.lastRetag?.status === "QUEUED" ||
                      album.lastRetag?.status === "RUNNING"
                    }
                    className="absolute bottom-2 right-2"
                  />
                )}
              </div>
              {album.inLibrary && (
                <CompilationToggle
                  albumId={album.id}
                  compilation={album.compilation}
                  locked={album.compilationLocked}
                  busy={
                    album.lastRetag?.status === "QUEUED" ||
                    album.lastRetag?.status === "RUNNING"
                  }
                />
              )}
            </div>
            <div className="space-y-3">
              <h1 className="text-lg font-semibold text-gray-800 dark:text-white/90">
                {album.title}
              </h1>
              <p className="text-gray-600 dark:text-gray-300">
                {albumArtistId !== null ? (
                  <Link
                    href={`/music/artists/${albumArtistId}`}
                    className="font-medium text-brand-500 hover:text-brand-600 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                  >
                    {albumArtistName}
                  </Link>
                ) : (
                  <span className="font-medium">{albumArtistName}</span>
                )}
                {meta && ` · ${meta}`}
              </p>
              <MusicGenreChips
                genres={album.genres}
                linked
                filing={{
                  max: capabilities.musicGenresMax,
                  overflowLabel: t("artist.genreNotFiled"),
                }}
              />
              <div>
                <CatalogSourceBadge
                  source={album.source}
                  sourceUrl={album.sourceUrl}
                />
              </div>
              {(album.editionMbid || canChangeEdition) && (
                <div className="flex flex-wrap items-center gap-3">
                  {album.editionMbid && (
                    <p className="text-theme-sm text-gray-500 dark:text-gray-400">
                      {t("album.edition")}:{" "}
                      <a
                        href={`https://musicbrainz.org/release/${album.editionMbid}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`text-brand-500 hover:text-brand-600 max-md:inline-flex max-md:min-h-11 max-md:items-center ${
                          album.editionLabel ? "" : "break-all font-mono"
                        }`}
                      >
                        {album.editionLabel ?? album.editionMbid}
                      </a>
                    </p>
                  )}
                  {canChangeEdition && (
                    <EditionButton
                      albumId={album.id}
                      libraryFileCount={album.libraryFileCount}
                      acquisitionInFlight={album.acquisitionInFlight}
                      otherOwners={album.otherOwners}
                      className="!px-3 !py-1.5 !text-sm"
                    />
                  )}
                </div>
              )}
              {album.inLibrary && (
                <div className="flex items-center gap-2">
                  <StatusBadge status={album.status} />
                  <span className="text-theme-sm text-gray-500 tabular-nums dark:text-gray-400">
                    {t("acquisition.tracksProgress", {
                      done: album.downloadedTrackCount,
                      total: album.tracks.length,
                    })}
                  </span>
                </div>
              )}
              {!album.inLibrary && album.isNewRelease && (
                <AlbumAutoAcquireCheck
                  albumId={album.id}
                  initial={album.autoAcquire}
                  taskEnabled={capabilities.musicAutoAcquireEnabled}
                />
              )}
            </div>
            {album.inLibrary && (
              <div className="flex w-full flex-col items-stretch gap-3 md:w-[21rem]">
                <AcquireAlbumButton
                  albumId={album.id}
                  trackCount={album.tracks.length}
                  className="w-full"
                />
                {album.isNewRelease && (
                  <AlbumAutoAcquireCheck
                    albumId={album.id}
                    initial={album.autoAcquire}
                    taskEnabled={capabilities.musicAutoAcquireEnabled}
                  />
                )}
                {awaitingSelection && (
                  <MusicTorrentFilesButton
                    mediaSourceId={awaitingSelection.mediaSourceId}
                    label={`${album.artist.name} — ${album.title}`}
                    className="w-full"
                  />
                )}
                <AlbumAcquisitionButtons
                  albumId={album.id}
                  albumTitle={album.catalogTitle}
                  artistName={album.artist.catalogName}
                  libraryFileCount={album.libraryFileCount}
                  acquisitionInFlight={album.acquisitionInFlight}
                  otherOwners={album.otherOwners}
                />
                {(album.source === "ITUNES" || album.source === "SPOTIFY") && (
                  <ReenrichAlbumButton
                    albumId={album.id}
                    mbid={album.mbid}
                    hasFiledTracks={album.cleanableTrackCount > 0}
                    className="w-full"
                  />
                )}
                <RetagAlbumButton
                  albumId={album.id}
                  artistId={album.artist.id}
                  title={album.title}
                  catalogTitle={album.catalogTitle}
                  titleEdited={album.titleEdited}
                  genres={album.genres}
                  genresEdited={album.genresEdited}
                  retagStatus={album.lastRetag?.status ?? null}
                  className="w-full"
                />
                {phones && (
                  <SendToPhoneButton
                    kind="ALBUM"
                    targetId={album.id}
                    deviceIds={album.deviceIds}
                    devices={phones}
                    className="w-full"
                  />
                )}
              </div>
            )}
          </div>

          {album.coverMismatch && (
            <AlbumCoverMismatch
              albumId={album.id}
              mismatch={album.coverMismatch}
              multiDisc={
                new Set(album.tracks.map((track) => track.discNumber)).size > 1
              }
              inLibrary={album.inLibrary}
            />
          )}

          {album.lastRetag && <AlbumRetagStatus retag={album.lastRetag} />}

          {album.lastClean && (
            <AlbumCleanStatus
              key={album.lastClean.id}
              clean={album.lastClean}
            />
          )}

          {album.inLibrary && <DownloadsPanel downloads={albumDownloads} />}

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-gray-800 dark:text-white/90">
                {t("album.tracks")}
              </h2>
              {album.inLibrary && album.hasJapaneseNames && (
                <ReadableNamesButton albumId={album.id} />
              )}
            </div>
            <TrackList
              tracks={album.tracks}
              owned={album.inLibrary}
              albumArtist={album.artist.name}
              albumId={album.id}
              discPlaylists={album.discYoutubePlaylists}
              albumTitle={album.catalogTitle}
              discCounts={album.discCounts}
              otherOwners={album.otherOwners}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
