"use client";
import { FileVideo, Magnet } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  setMovieAllowMissingOriginalAudioAction,
  setMovieAudioMandatoryAction,
  setMoviePreferredTrackLanguagesAction,
} from "@/actions/languages";
import type { Movie as MovieRecord } from "@/actions/movies";
import {
  embedMovieSubtitlesAction,
  refreshMovieAction,
  removeMovieAction,
  searchMovieSubtitlesAction,
  setMovieContentKindAction,
  setMovieGrainModeAction,
  setMovieShortAction,
  uploadMovieSubtitlesAction,
} from "@/actions/movies";
import Switch from "@/components/form/switch/Switch";
import ImportFileModal from "@/components/import/importFileModal";
import ImportMagnetModal from "@/components/import/importMagnetModal";
import AutoAcquireSwitch from "@/components/media/AutoAcquireSwitch";
import ContentKindSelect from "@/components/media/ContentKindSelect";
import EmbedSubtitlesButton from "@/components/media/EmbedSubtitlesButton";
import FileTrackLanguages from "@/components/media/FileTrackLanguages";
import GrainModeSelect from "@/components/media/GrainModeSelect";
import RankingDebugPanel from "@/components/media/RankingDebugPanel";
import RefreshTitleButton from "@/components/media/RefreshTitleButton";
import RemoveTitleButton from "@/components/media/RemoveTitleButton";
import SearchSubtitlesButton from "@/components/media/SearchSubtitlesButton";
import SkipEncodeSwitch from "@/components/media/SkipEncodeSwitch";
import SubtitleEmbedOutcome from "@/components/media/SubtitleEmbedOutcome";
import TitleLanguagesPanel from "@/components/media/TitleLanguagesPanel";
import TranslateSubtitlesButton from "@/components/media/TranslateSubtitlesButton";
import UploadSubtitlesButton from "@/components/media/UploadSubtitlesButton";
import MovieReleaseDates from "@/components/movies/MovieReleaseDates";
import StatusBadge from "@/components/status/StatusBadge";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { effectiveLanguages } from "@/lib/effective-languages";
import { replaceableSubtitleLanguages } from "@/lib/replaceable-subtitle-languages";
import type { Language } from "@/types/languages";
import type { AcquisitionTarget, ContentKind, GrainMode } from "@/types/media";
import type { UserPreferences } from "@/types/preferences";

export default function Movie({
  movie,
  languageOptions,
  shortsEnabled,
  subtitleSearchAvailable,
  subtitleTranslationAvailable,
  preferences,
}: {
  movie: MovieRecord;
  languageOptions: Language[];
  shortsEnabled: boolean;
  subtitleSearchAvailable: boolean;
  subtitleTranslationAvailable: boolean;
  preferences: UserPreferences | null;
}) {
  const t = useTranslations("movies.detail");
  const [isShort, setIsShort] = useState(movie.isShort);
  const [shortSwitchKey, setShortSwitchKey] = useState(0);
  const [shortError, setShortError] = useState<string | null>(null);
  const [isShortPending, startShortTransition] = useTransition();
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
  const target: AcquisitionTarget = { kind: "movie", movie };

  const effective = effectiveLanguages(movie, preferences);
  const effectiveGroups = preferences
    ? preferences.movieTorrentGroups.map((g) => g.name)
    : [];
  const setMovieAudioLanguages = setMoviePreferredTrackLanguagesAction.bind(
    null,
    movie.id,
    "AUDIO",
  );
  const setMovieSubtitleLanguages = setMoviePreferredTrackLanguagesAction.bind(
    null,
    movie.id,
    "SUBTITLE",
  );
  const setMovieAudioMandatory = setMovieAudioMandatoryAction.bind(
    null,
    movie.id,
  );
  const setMovieAllowMissingOriginalAudio =
    setMovieAllowMissingOriginalAudioAction.bind(null, movie.id);
  const handleContentKindSave = (kind: ContentKind) =>
    setMovieContentKindAction(Number(movie.id), kind);
  const handleGrainModeSave = (mode: GrainMode) =>
    setMovieGrainModeAction(Number(movie.id), mode);

  // The Switch component owns its own display state internally
  // (defaultChecked, not a controlled `checked`), so reverting it on a
  // server refusal means remounting it with the previous value rather than
  // re-rendering with a new prop — the same reason PathPicker et al. use a
  // raw controlled input instead. shortSwitchKey forces that remount.
  const handleShortToggle = (checked: boolean) => {
    setShortError(null);
    startShortTransition(async () => {
      const result = await setMovieShortAction(movie.id, checked);
      if ("error" in result) {
        setShortError(result.error);
        setShortSwitchKey((key) => key + 1);
        return;
      }
      setIsShort(checked);
    });
  };

  return (
    <div className="grid grid-cols-1 gap-8 md:grid-cols-[16rem_minmax(0,1fr)_20rem]">
      <div className="min-w-0">
        {movie.posterUrl ? (
          <Image
            src={movie.posterUrl}
            alt={movie.title}
            width={300}
            height={450}
            className="rounded-xl shadow-md"
            priority
          />
        ) : (
          <div className="flex aspect-[2/3] items-center justify-center rounded-xl bg-gray-100 dark:bg-gray-800">
            <span className="text-gray-400 italic">{t("noPoster")}</span>
          </div>
        )}
        <FileTrackLanguages
          audio={movie.fileAudioLanguages ?? null}
          subtitles={movie.fileSubtitleLanguages ?? null}
          variant="boxes"
        />
        {movie.status !== "COMPLETED" && (
          <AutoAcquireSwitch
            kind="movie"
            id={movie.id}
            initial={movie.autoAcquire ?? false}
          />
        )}
      </div>

      <div className="min-w-0 space-y-6">
        <div>
          <h3 className="mb-2 text-2xl font-bold text-gray-800 dark:text-white/90">
            {movie.title}
          </h3>
          <p className="text-gray-500 dark:text-gray-400">
            {movie.releaseDate
              ? new Date(movie.releaseDate).getUTCFullYear()
              : t("unknownYear")}{" "}
            • {movie.originalLanguage.toUpperCase()} •{" "}
            <StatusBadge status={movie.status} />
          </p>
          <MovieReleaseDates movie={movie} />
        </div>

        <div className="flex flex-wrap gap-3">
          <Button size="sm" variant="outline" onClick={openFileModal}>
            <FileVideo size={18} />
            {t("fileButton")}
          </Button>
          <Button size="sm" variant="outline" onClick={openMagnetModal}>
            <Magnet size={18} className="text-red-500" />
            {t("magnetButton")}
          </Button>
        </div>

        <div className="space-y-2">
          <h4 className="font-semibold uppercase tracking-wider text-gray-400">
            {t("synopsisTitle")}
          </h4>
          <p className="text-gray-600 dark:text-gray-300 leading-relaxed italic">
            {movie.overview || t("noOverview")}
          </p>
        </div>

        <RankingDebugPanel
          scopeLabel="MOVIE"
          preferences={preferences}
          effectiveGroups={effectiveGroups}
          usingGlobalLanguages={effective.audioInherited}
          effectiveAudioLanguages={effective.audioLanguages}
          effectiveAudioMandatory={effective.audioMandatory}
          usingGlobalSubtitles={effective.subtitlesInherited}
          effectiveSubtitleLanguages={effective.subtitleLanguages}
          titleAudioMandatory={movie.audioMandatory}
          titleAudioLanguages={movie.audioLanguages}
          titleSubtitleLanguages={movie.subtitleLanguages}
        />
      </div>

      <div className="min-w-0 space-y-6">
        <div className="flex flex-wrap gap-3">
          <RefreshTitleButton
            onRefresh={refreshMovieAction.bind(null, movie.id)}
          />
          <RemoveTitleButton
            title={movie.title}
            otherOwners={movie.otherOwners ?? 0}
            hasLibraryFile={movie.status === "COMPLETED"}
            redirectTo={isShort ? "/shorts" : "/movies"}
            onConfirm={removeMovieAction.bind(null, movie.id)}
          />
        </div>

        {shortsEnabled && (
          <div className="space-y-1">
            <Switch
              key={shortSwitchKey}
              label={t("shortLabel")}
              defaultChecked={isShort}
              disabled={isShortPending}
              onChange={handleShortToggle}
            />
            {shortError && <p className="text-error-500">{shortError}</p>}
          </div>
        )}

        <ContentKindSelect
          value={movie.contentKind}
          onSave={handleContentKindSave}
          label={t("contentKindLabel")}
        />

        <GrainModeSelect
          value={movie.grainMode}
          onSave={handleGrainModeSave}
          label={t("grainModeLabel")}
        />

        <SkipEncodeSwitch
          kind="movie"
          id={movie.id}
          initial={movie.skipEncode ?? false}
        />

        <TitleLanguagesPanel
          effective={effective}
          options={languageOptions}
          audioSelected={movie.audioLanguages}
          subtitleSelected={movie.subtitleLanguages}
          audioMandatory={movie.audioMandatory}
          allowMissingOriginalAudio={movie.allowMissingOriginalAudio}
          setAudioAction={setMovieAudioLanguages}
          setSubtitleAction={setMovieSubtitleLanguages}
          setAudioMandatoryAction={setMovieAudioMandatory}
          setAllowMissingOriginalAudioAction={setMovieAllowMissingOriginalAudio}
          latestSubtitleSearch={movie.latestSubtitleSearch}
          footer={
            <>
              {movie.status === "COMPLETED" && (
                <>
                  {/* Spec 124, REQ-1 */}
                  <div className="flex w-full gap-2">
                    {subtitleSearchAvailable && (
                      <div className="min-w-0 flex-1">
                        <SearchSubtitlesButton
                          search={movie.latestSubtitleSearch}
                          onSearch={searchMovieSubtitlesAction.bind(
                            null,
                            movie.id,
                          )}
                          replaceableLanguages={replaceableSubtitleLanguages(
                            movie.fileSubtitleLanguages,
                            effective.subtitleLanguages,
                          )}
                          fullWidth
                        />
                      </div>
                    )}
                    <UploadSubtitlesButton
                      embed={movie.subtitleEmbed}
                      search={movie.latestSubtitleSearch}
                      fileSubtitleLanguages={movie.fileSubtitleLanguages}
                      onUpload={uploadMovieSubtitlesAction.bind(null, movie.id)}
                      translationAvailable={subtitleTranslationAvailable}
                    />
                  </div>
                  {/* Spec 105, REQ-6 */}
                  <TranslateSubtitlesButton
                    available={subtitleTranslationAvailable}
                    target={{ movieId: movie.id }}
                    latest={movie.latestSubtitleTranslation}
                  />
                  {/* Spec 124, REQ-15 */}
                  <SubtitleEmbedOutcome embed={movie.subtitleEmbed} />
                </>
              )}
              <EmbedSubtitlesButton
                subtitles={movie.externalSubtitles ?? []}
                embed={movie.subtitleEmbed}
                onEmbed={embedMovieSubtitlesAction.bind(null, movie.id)}
                fullWidth
              />
            </>
          }
        />
      </div>

      <ImportFileModal
        isOpen={isFileModalOpen}
        onClose={closeFileModal}
        target={target}
      />
      <ImportMagnetModal
        isOpen={isMagnetModalOpen}
        onClose={closeMagnetModal}
        target={target}
      />
    </div>
  );
}
