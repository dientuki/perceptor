"use client";

import { ChevronDown, FileVideo, Magnet, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { Episode, Season } from "@/actions/shows";
import {
  embedEpisodeSubtitlesAction,
  searchEpisodeSubtitlesAction,
  uploadEpisodeSubtitlesAction,
} from "@/actions/shows";
import ImportSeasonFilesModal from "@/components/import/ImportSeasonFilesModal";
import ImportFileModal from "@/components/import/importFileModal";
import ImportMagnetModal from "@/components/import/importMagnetModal";
import EmbedSubtitlesButton from "@/components/media/EmbedSubtitlesButton";
import FileTrackLanguages from "@/components/media/FileTrackLanguages";
import SearchSubtitlesButton from "@/components/media/SearchSubtitlesButton";
import SubtitleEmbedOutcome from "@/components/media/SubtitleEmbedOutcome";
import SubtitleSearchStatus from "@/components/media/SubtitleSearchStatus";
import TranslateSubtitlesButton from "@/components/media/TranslateSubtitlesButton";
import UploadSubtitlesButton from "@/components/media/UploadSubtitlesButton";
import SearchTorrentModal from "@/components/search/SearchTorrentModal";
import SeasonAcquisitionButtons from "@/components/shows/SeasonAcquisitionButtons";
import StatusBadge from "@/components/status/StatusBadge";
import Button from "@/components/ui/button/Button";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { useModal } from "@/hooks/useModal";
import { formatDate } from "@/lib/format";
import { replaceableSubtitleLanguages } from "@/lib/replaceable-subtitle-languages";
import type { Language } from "@/types/languages";
import type { VideoAcquisitionTarget } from "@/types/media";

function EpisodeRow({
  episode,
  subtitleSearchAvailable,
  subtitleTranslationAvailable,
  subtitleLanguages,
  onOpenSearchModal,
  onOpenFileModal,
  onOpenMagnetModal,
}: {
  episode: Episode;
  subtitleSearchAvailable: boolean;
  subtitleTranslationAvailable: boolean;
  subtitleLanguages: Language[];
  onOpenSearchModal: (episode: Episode) => void;
  onOpenFileModal: (episode: Episode) => void;
  onOpenMagnetModal: (episode: Episode) => void;
}) {
  const t = useTranslations("shows.seasonAccordion");
  const monthFirst = useDateMonthFirst();
  return (
    <tr>
      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
        {episode.episodeNumber}
      </td>
      <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
        <div className="font-medium">
          {episode.title ||
            t("episodeDefaultTitle", { number: episode.episodeNumber })}
        </div>
        {episode.overview && (
          <div className="mt-1 line-clamp-2 text-base text-gray-500 dark:text-gray-400">
            {episode.overview}
          </div>
        )}
        {episode.latestSubtitleSearch && (
          <div className="mt-2">
            <SubtitleSearchStatus search={episode.latestSubtitleSearch} />
          </div>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 text-gray-700 dark:text-gray-300">
        {episode.releaseDate
          ? formatDate(episode.releaseDate, monthFirst)
          : "-"}
      </td>
      <td className="px-4 py-3">
        <StatusBadge status={episode.status} />
      </td>
      {/* Spec 108, REQ-6 */}
      <td className="px-4 py-3">
        <div className="space-y-1">
          <FileTrackLanguages
            variant="compact"
            audio={episode.fileAudioLanguages}
            subtitles={null}
          />
          <FileTrackLanguages
            variant="compact"
            audio={null}
            subtitles={episode.fileSubtitleLanguages}
          />
          {episode.status === "COMPLETED" && (
            <>
              {/* Spec 106, REQ-9; Spec 124, REQ-1 */}
              <div className="flex items-center gap-2">
                {subtitleSearchAvailable && (
                  <SearchSubtitlesButton
                    compact
                    fullWidth
                    search={episode.latestSubtitleSearch}
                    onSearch={searchEpisodeSubtitlesAction.bind(
                      null,
                      episode.id,
                    )}
                    replaceableLanguages={replaceableSubtitleLanguages(
                      episode.fileSubtitleLanguages,
                      subtitleLanguages,
                    )}
                  />
                )}
                <UploadSubtitlesButton
                  compact
                  embed={episode.subtitleEmbed}
                  search={episode.latestSubtitleSearch}
                  fileSubtitleLanguages={episode.fileSubtitleLanguages}
                  onUpload={uploadEpisodeSubtitlesAction.bind(null, episode.id)}
                  translationAvailable={subtitleTranslationAvailable}
                />
              </div>
              {/* Spec 105, REQ-6 */}
              <TranslateSubtitlesButton
                compact
                available={subtitleTranslationAvailable}
                target={{ episodeId: episode.id }}
                latest={episode.latestSubtitleTranslation}
              />
              {/* Spec 124, REQ-15 */}
              <SubtitleEmbedOutcome embed={episode.subtitleEmbed} />
            </>
          )}
        </div>
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            title={t("searchButtonTitle")}
            onClick={() => onOpenSearchModal(episode)}
          >
            <Search size={16} />
          </Button>
          <Button
            size="sm"
            variant="outline"
            title={t("importFileButtonTitle")}
            onClick={() => onOpenFileModal(episode)}
          >
            <FileVideo size={16} />
          </Button>
          <Button
            size="sm"
            variant="outline"
            title={t("addTorrentButtonTitle")}
            onClick={() => onOpenMagnetModal(episode)}
          >
            <Magnet size={16} className="text-red-500" />
          </Button>
          <EmbedSubtitlesButton
            compact
            subtitles={episode.externalSubtitles}
            embed={episode.subtitleEmbed}
            onEmbed={embedEpisodeSubtitlesAction.bind(null, episode.id)}
          />
        </div>
      </td>
    </tr>
  );
}

export default function SeasonAccordion({
  season,
  defaultOpen,
  showTitle,
  audioMandatory,
  audioLanguages,
  subtitleSearchAvailable,
  subtitleTranslationAvailable,
  subtitleLanguages,
}: {
  season: Season;
  defaultOpen: boolean;
  showTitle: string;
  audioMandatory: boolean;
  audioLanguages: Language[];
  subtitleSearchAvailable: boolean;
  subtitleTranslationAvailable: boolean;
  subtitleLanguages: Language[];
}) {
  const t = useTranslations("shows.seasonAccordion");
  const hasEpisodes = season.episodes.length > 0;
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [activeTarget, setActiveTarget] =
    useState<VideoAcquisitionTarget | null>(null);

  const {
    isOpen: isFileModalOpen,
    openModal: openFileModal,
    closeModal: closeFileModal,
  } = useModal();
  const {
    isOpen: isMagnetModalOpen,
    openModal: openMagnetModal,
    closeModal: closeMagnetModal,
  } = useModal();
  const {
    isOpen: isSearchModalOpen,
    openModal: openSearchModal,
    closeModal: closeSearchModal,
  } = useModal();

  const {
    isOpen: isSeasonFileModalOpen,
    openModal: openSeasonFileModal,
    closeModal: closeSeasonFileModal,
  } = useModal();

  const handleOpenFileModal = (episode: Episode) => {
    setActiveTarget({
      kind: "episode",
      episode,
      showTitle,
      seasonNumber: season.seasonNumber,
      audioMandatory,
      audioLanguages,
    });
    openFileModal();
  };

  const handleOpenMagnetModal = (episode: Episode) => {
    setActiveTarget({
      kind: "episode",
      episode,
      showTitle,
      seasonNumber: season.seasonNumber,
      audioMandatory,
      audioLanguages,
    });
    openMagnetModal();
  };

  const handleOpenSearchModal = (episode: Episode) => {
    setActiveTarget({
      kind: "episode",
      episode,
      showTitle,
      seasonNumber: season.seasonNumber,
      audioMandatory,
      audioLanguages,
    });
    openSearchModal();
  };

  const handleOpenSeasonSearchModal = () => {
    setActiveTarget({
      kind: "season",
      season,
      showTitle,
      audioMandatory,
      audioLanguages,
    });
    openSearchModal();
  };

  const handleOpenSeasonFileModal = () => {
    setActiveTarget({
      kind: "season",
      season,
      showTitle,
      audioMandatory,
      audioLanguages,
    });
    openSeasonFileModal();
  };

  const handleOpenSeasonMagnetModal = () => {
    setActiveTarget({
      kind: "season",
      season,
      showTitle,
      audioMandatory,
      audioLanguages,
    });
    openMagnetModal();
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
      {hasEpisodes ? (
        <div className="flex w-full items-center justify-between px-5 py-4">
          <button
            type="button"
            onClick={() => setIsOpen((open) => !open)}
            className="flex flex-1 items-center justify-between text-left"
          >
            <h4 className="text-base font-semibold text-gray-800 dark:text-white/90">
              {t("seasonLabel", { number: season.seasonNumber })}
            </h4>
            <ChevronDown
              size={20}
              className={`text-gray-400 transition-transform ${
                isOpen ? "rotate-180" : ""
              }`}
            />
          </button>
          <div className="ml-4">
            <SeasonAcquisitionButtons
              onSearch={handleOpenSeasonSearchModal}
              onImportFile={handleOpenSeasonFileModal}
              onMagnet={handleOpenSeasonMagnetModal}
            />
          </div>
        </div>
      ) : (
        <div className="flex w-full items-center px-5 py-4">
          <h4 className="text-base font-semibold text-gray-800 dark:text-white/90">
            {t("seasonLabel", { number: season.seasonNumber })}
          </h4>
        </div>
      )}

      {hasEpisodes && isOpen && (
        <div className="overflow-x-auto border-t border-gray-200 dark:border-gray-800">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-800">
            <thead className="bg-gray-50 dark:bg-white/[0.02]">
              <tr>
                <th className="px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("numberHeader")}
                </th>
                <th className="px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("titleHeader")}
                </th>
                <th className="whitespace-nowrap px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("releaseDateHeader")}
                </th>
                <th className="px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("statusHeader")}
                </th>
                <th className="whitespace-nowrap px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("tracksHeader")}
                </th>
                <th className="px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                  {t("actionsHeader")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-800 dark:bg-transparent">
              {/* Display order only — newest episode first; the underlying array stays in the order the API sent it. */}
              {[...season.episodes].reverse().map((episode) => (
                <EpisodeRow
                  key={episode.id}
                  episode={episode}
                  subtitleSearchAvailable={subtitleSearchAvailable}
                  subtitleTranslationAvailable={subtitleTranslationAvailable}
                  subtitleLanguages={subtitleLanguages}
                  onOpenSearchModal={handleOpenSearchModal}
                  onOpenFileModal={handleOpenFileModal}
                  onOpenMagnetModal={handleOpenMagnetModal}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ImportFileModal
        isOpen={isFileModalOpen}
        onClose={closeFileModal}
        target={activeTarget?.kind === "season" ? null : activeTarget}
      />
      <ImportSeasonFilesModal
        isOpen={isSeasonFileModalOpen}
        onClose={closeSeasonFileModal}
        target={activeTarget?.kind === "season" ? activeTarget : null}
      />
      <ImportMagnetModal
        isOpen={isMagnetModalOpen}
        onClose={closeMagnetModal}
        target={activeTarget}
      />
      <SearchTorrentModal
        isOpen={isSearchModalOpen}
        onClose={closeSearchModal}
        target={activeTarget}
      />
    </div>
  );
}
