"use client";

import {
  Captions,
  Cast,
  Clock,
  Cloud,
  Container,
  FileVideoCamera,
  Globe,
  Library,
  Music,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { updateSettingsAction } from "@/actions/settings";
import StatefulForm from "@/components/form/StatefulForm";
import CompressionPanel from "@/components/settings/CompressionPanel";
import EnvironmentPanel from "@/components/settings/EnvironmentPanel";
import GeneralPanel from "@/components/settings/GeneralPanel";
import MediaManagerPanel from "@/components/settings/MediaManagerPanel";
import MediaServerFields from "@/components/settings/MediaServerFields";
import MusicArtworkPanel from "@/components/settings/MusicArtworkPanel";
import MusicCatalogsPanel from "@/components/settings/MusicCatalogsPanel";
import MusicCoverCheckBlock from "@/components/settings/MusicCoverCheckBlock";
import MusicCoverReworkBlock from "@/components/settings/MusicCoverReworkBlock";
import MusicFormatPanel from "@/components/settings/MusicFormatPanel";
import MusicLibraryPanel from "@/components/settings/MusicLibraryPanel";
import MusicPanel from "@/components/settings/MusicPanel";
import MusicPhoneSyncPanel from "@/components/settings/MusicPhoneSyncPanel";
import MusicTagsPanel from "@/components/settings/MusicTagsPanel";
import MusicTorrentFallbackPanel from "@/components/settings/MusicTorrentFallbackPanel";
import SchedulingPanel from "@/components/settings/SchedulingPanel";
import TorrentManagerPanel from "@/components/settings/TorrentManagerPanel";
import TranslationPanel from "@/components/settings/TranslationPanel";
import SubtitleProvidersPanel from "@/components/subtitle-providers/SubtitleProvidersPanel";
import Button from "@/components/ui/button/Button";
import TabNav, { type TabNavItem } from "@/components/ui/tabs/TabNav";
import type { EnvironmentInfo } from "@/types/environment";
import type { Language } from "@/types/languages";
import type { LibraryTagMigration } from "@/types/library-tags";
import type { MediaRoot } from "@/types/media-roots";
import type {
  MediaServerIndexStatus,
  MediaServerOption,
} from "@/types/media-server";
import type { MusicCoverCheck, MusicCoverRework } from "@/types/music";
import type { TorrentGroup } from "@/types/preferences";
import type { ScheduledTask } from "@/types/scheduler";
import type { Setting } from "@/types/settings";
import type { SubtitleProviderSettings } from "@/types/subtitle-providers";
import type { LlmProvider, TranslationRules } from "@/types/translation";
import type { YoutubeCookiesStatus } from "@/types/youtube-cookies";

interface SettingsFormProps {
  settings: Setting[];
  mediaRoots: MediaRoot[];
  mediaServerOptions: MediaServerOption[];
  mediaServerIndexStatus: MediaServerIndexStatus;
  scheduledTasks: ScheduledTask[];
  torrentGroups: TorrentGroup[];
  environment: EnvironmentInfo;
  subtitleProviders: SubtitleProviderSettings;
  llmProviders: LlmProvider[];
  translationRules: TranslationRules;
  languages: Language[];
  uploadEndpoint: string | null;
  webDomain: string | null;
  libraryTagMigration: LibraryTagMigration | null;
  youtubeCookies: YoutubeCookiesStatus;
  musicCoverRework: MusicCoverRework | null;
  musicCoverCheck: MusicCoverCheck | null;
}

const TABS = [
  "general",
  "mediaManager",
  "mediaServer",
  "torrentManager",
  "subtitles",
  "music",
  "compression",
  "scheduling",
  "environment",
] as const;
type TabKey = (typeof TABS)[number];

// Spec 029, REQ-3 AC-2
export default function SettingsForm({
  settings,
  mediaRoots,
  mediaServerOptions,
  mediaServerIndexStatus,
  scheduledTasks,
  torrentGroups,
  environment,
  subtitleProviders,
  llmProviders,
  translationRules,
  languages,
  uploadEndpoint,
  webDomain,
  libraryTagMigration,
  youtubeCookies,
  musicCoverRework,
  musicCoverCheck,
}: SettingsFormProps) {
  const t = useTranslations("settings.form");
  const tTabs = useTranslations("settings.tabs");
  const router = useRouter();
  const [state, formAction, isPending] = useActionState(
    updateSettingsAction,
    null,
  );

  // A successful save can change data another route's Server Components read
  // (e.g. movies_enabled/shows_enabled feeding the (dashboard) layout's
  // sidebar) — router.refresh() clears the client Router Cache so the next
  // navigation re-fetches those shared segments instead of serving the stale
  // cached RSC payload from before this save.
  useEffect(() => {
    if (state && "success" in state && state.success) {
      router.refresh();
    }
  }, [state, router]);
  const [activeTab, setActiveTab] = useState<TabKey>("general");
  // Tracks whether the current `state` (success/error) has been dismissed by
  // a tab change. Reset to false whenever `state` itself changes — i.e. a
  // new save attempt — via the "adjust state during render" pattern, since a
  // ref would not trigger the re-render that hides/shows the message.
  const [messageDismissed, setMessageDismissed] = useState(false);
  const [lastState, setLastState] = useState(state);
  if (state !== lastState) {
    setLastState(state);
    setMessageDismissed(false);
  }

  // Spec 154, AC-7
  const albumArtistError =
    !messageDismissed &&
    state &&
    "error" in state &&
    state.errorKey === "error.setting.expected_album_artist"
      ? (state.error ?? null)
      : null;

  const getSettingValue = (key: string) =>
    settings.find((setting) => setting.key === key)?.value ?? "";
  // Spec 131, REQ-10
  const [musicOn, setMusicOn] = useState(
    getSettingValue("music_enabled") === "true",
  );
  const rootOf = (id: string): MediaRoot =>
    mediaRoots.find((root) => root.id === id) ?? {
      id,
      label: id,
      hostPath: "?",
      available: false,
    };

  const tabItems: TabNavItem[] = [
    { key: "general", label: tTabs("general"), icon: Globe },
    { key: "mediaManager", label: tTabs("mediaManager"), icon: Library },
    { key: "mediaServer", label: tTabs("mediaServer"), icon: Cast },
    { key: "torrentManager", label: tTabs("torrentManager"), icon: Cloud },
    { key: "subtitles", label: tTabs("subtitles"), icon: Captions },
    { key: "music", label: tTabs("music"), icon: Music },
    {
      key: "compression",
      label: tTabs("compression"),
      icon: FileVideoCamera,
    },
    { key: "scheduling", label: tTabs("scheduling"), icon: Clock },
    { key: "environment", label: tTabs("environment"), icon: Container },
  ];

  const panelClass = (key: TabKey) => (key === activeTab ? "" : "hidden");

  const handleTabChange = (key: string) => {
    setActiveTab(key as TabKey);
    setMessageDismissed(true);
  };

  return (
    <div>
      <TabNav items={tabItems} active={activeTab} onChange={handleTabChange} />

      {/* Spec 055, REQ-10 */}
      <div className={activeTab === "environment" ? "mt-6" : "hidden"}>
        <EnvironmentPanel
          environment={environment}
          uploadEndpoint={uploadEndpoint}
          webDomain={webDomain}
          libraryTagMigration={libraryTagMigration}
        />
      </div>

      {/* Spec 121, REQ-3 */}
      <div className={activeTab === "subtitles" ? "mt-6" : "hidden"}>
        <SubtitleProvidersPanel
          initial={subtitleProviders}
          languages={languages}
        />
        {/* Spec 105, REQ-18 */}
        <div className="mt-8 border-t border-gray-200 pt-6 dark:border-gray-800">
          <TranslationPanel providers={llmProviders} rules={translationRules} />
        </div>
      </div>

      {/* Spec 126, REQ-14 */}
      <div className={activeTab === "music" ? "mt-6" : "hidden"}>
        <MusicPanel initial={youtubeCookies} />
      </div>

      <StatefulForm
        action={formAction}
        className={
          activeTab === "environment" || activeTab === "subtitles"
            ? "hidden"
            : ""
        }
      >
        <div className="mt-6 space-y-6">
          <div className={panelClass("general")}>
            <GeneralPanel
              uiLocale={getSettingValue("ui_locale")}
              dateMonthFirst={getSettingValue("date_month_first")}
              musicbrainzContact={getSettingValue("musicbrainz_contact")}
            />
          </div>

          <div className={panelClass("mediaManager")}>
            <MediaManagerPanel
              moviesFolder={getSettingValue("path_movies")}
              showsFolder={getSettingValue("path_shows")}
              moviesEnabled={getSettingValue("movies_enabled") === "true"}
              showsEnabled={getSettingValue("shows_enabled") === "true"}
              shortsFolder={getSettingValue("path_shorts")}
              shortsEnabled={getSettingValue("shorts_enabled") === "true"}
              musicEnabled={getSettingValue("music_enabled") === "true"}
              musicFolder={getSettingValue("path_music")}
              devicesFolder={getSettingValue("path_devices")}
              libraryRoot={rootOf("library")}
              movieDbApiKey={getSettingValue("movie_db_api_key")}
              onMusicEnabledChange={setMusicOn}
            />
          </div>

          <div className={panelClass("mediaServer")}>
            <MediaServerFields
              options={mediaServerOptions}
              client={getSettingValue("media_server_client")}
              host={getSettingValue("media_server_host")}
              port={getSettingValue("media_server_port")}
              apiKey={getSettingValue("media_server_api_key")}
              indexStatus={mediaServerIndexStatus}
            />
          </div>

          <div className={panelClass("torrentManager")}>
            <TorrentManagerPanel
              downloadsFolder={getSettingValue("path_downloads")}
              trackerApiKey={getSettingValue("tracker_api_key")}
              downloadsRoot={rootOf("downloads")}
              torrentGroups={torrentGroups}
            />
          </div>

          {/* Spec 127, REQ-1; Spec 128, REQ-3 REQ-4; Spec 130, REQ-12; Spec 131, REQ-10; Spec 133, REQ-9; Spec 138, REQ-7; Spec 140, REQ-2 REQ-3; Spec 156, REQ-1 REQ-1c */}
          <div className={`space-y-6 ${panelClass("music")}`}>
            <MusicFormatPanel
              musicFormat={getSettingValue("music_format")}
              conversionEnabled={
                getSettingValue("music_conversion_enabled") === "true"
              }
            />
            <MusicTorrentFallbackPanel
              torrentFallbackEnabled={
                getSettingValue("music_torrent_fallback_enabled") === "true"
              }
              musicEnabled={musicOn}
            />
            <MusicPhoneSyncPanel
              phoneSyncEnabled={
                getSettingValue("music_phone_sync_enabled") === "true"
              }
              internetEnabled={
                getSettingValue("music_phone_sync_internet_enabled") === "true"
              }
              musicEnabled={musicOn}
            />
            <MusicLibraryPanel
              libraryLayout={getSettingValue("music_library_layout")}
              compilationsFolder={getSettingValue("music_compilations_folder")}
              compilationsAlbumArtist={getSettingValue(
                "music_compilations_album_artist",
              )}
              compilationsAlbumArtistError={albumArtistError}
            />
            <MusicTagsPanel
              coverSize={getSettingValue("music_cover_size")}
              coverQuality={getSettingValue("music_cover_quality")}
              genresMax={getSettingValue("music_genres_max")}
            />
            <MusicCatalogsPanel
              discogsTokenStored={getSettingValue("discogs_token") !== ""}
              discogsEnabled={
                getSettingValue("music_catalog_discogs_enabled") !== "false"
              }
              itunesEnabled={
                getSettingValue("music_catalog_itunes_enabled") !== "false"
              }
            />
            <MusicArtworkPanel
              fanartClientKey={getSettingValue("fanart_client_key")}
              theAudioDbApiKey={getSettingValue("theaudiodb_api_key")}
            />
          </div>

          <div className={panelClass("compression")}>
            <CompressionPanel
              compressionEnabled={
                getSettingValue("compression_enabled") === "true"
              }
              compressionResolution={getSettingValue("compression_resolution")}
              grainAutoEnabled={
                getSettingValue("grain_auto_enabled") === "true"
              }
              dubTrimEnabled={getSettingValue("dub_trim_enabled") === "true"}
              streamEndTrimEnabled={
                getSettingValue("stream_end_trim_enabled") === "true"
              }
              subtitlesEnabled={getSettingValue("subtitles_enabled") === "true"}
              subtitlesTextEnabled={
                getSettingValue("subtitles_text_enabled") === "true"
              }
              subtitlesTextFormats={getSettingValue("subtitles_text_formats")}
              subtitlesImageEnabled={
                getSettingValue("subtitles_image_enabled") === "true"
              }
              subtitlesImageFormats={getSettingValue("subtitles_image_formats")}
            />
          </div>

          <div className={panelClass("scheduling")}>
            <SchedulingPanel tasks={scheduledTasks} />
          </div>
        </div>

        {!messageDismissed &&
          state &&
          "error" in state &&
          state.error &&
          !(albumArtistError && activeTab === "music") && (
            <p className="mt-6 rounded-lg bg-error-50 p-3 text-error-500 dark:bg-error-500/10">
              {state.error}
            </p>
          )}

        {!messageDismissed && state && "success" in state && state.success && (
          <p className="mt-6 text-success-500">{t("saved")}</p>
        )}

        <div className="mt-6">
          <Button type="submit" size="sm" disabled={isPending}>
            {isPending ? t("saving") : t("save")}
          </Button>
        </div>
      </StatefulForm>

      {/* Spec 153, REQ-5 */}
      <div
        className={
          activeTab === "music"
            ? "mt-6 border-t border-gray-200 pt-6 dark:border-gray-800"
            : "hidden"
        }
      >
        <MusicCoverReworkBlock rework={musicCoverRework} />
      </div>

      {/* Spec 182, REQ-7 */}
      <div
        className={
          activeTab === "music"
            ? "mt-6 border-t border-gray-200 pt-6 dark:border-gray-800"
            : "hidden"
        }
      >
        <MusicCoverCheckBlock check={musicCoverCheck} />
      </div>
    </div>
  );
}
