"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Input from "@/components/form/input/InputField";
import Label from "@/components/form/Label";
import Switch from "@/components/form/switch/Switch";
import PathPicker from "@/components/settings/PathPicker";
import type { MediaRoot } from "@/types/media-roots";

interface MediaManagerPanelProps {
  moviesFolder: string;
  showsFolder: string;
  moviesEnabled: boolean;
  showsEnabled: boolean;
  shortsFolder: string;
  shortsEnabled: boolean;
  musicEnabled: boolean;
  musicFolder: string;
  devicesFolder: string;
  libraryRoot: MediaRoot;
  movieDbApiKey: string;
  onMusicEnabledChange?: (enabled: boolean) => void;
}

// Spec 029, REQ-2; Spec 044, REQ-3 REQ-4; Spec 125, REQ-1; Spec 128, REQ-1; Spec 156, NFR-2
export default function MediaManagerPanel({
  moviesFolder,
  showsFolder,
  moviesEnabled,
  showsEnabled,
  shortsFolder,
  shortsEnabled,
  musicEnabled,
  musicFolder,
  devicesFolder,
  libraryRoot,
  movieDbApiKey,
  onMusicEnabledChange,
}: MediaManagerPanelProps) {
  const t = useTranslations("settings.form");
  const [moviesOn, setMoviesOn] = useState(moviesEnabled);
  const [showsOn, setShowsOn] = useState(showsEnabled);
  const [shortsOn, setShortsOn] = useState(shortsEnabled);
  const [musicOn, setMusicOn] = useState(musicEnabled);

  return (
    <div className="space-y-6">
      <div>
        <Label htmlFor="movie_db_api_key">{t("tmdbApiKeyLabel")}</Label>
        <Input
          id="movie_db_api_key"
          name="movie_db_api_key"
          type="password"
          defaultValue={movieDbApiKey}
        />
      </div>

      <div>
        <Switch
          label={t("moviesEnabledLabel")}
          defaultChecked={moviesEnabled}
          onChange={setMoviesOn}
        />
        <input
          type="hidden"
          name="movies_enabled"
          value={moviesOn ? "true" : "false"}
        />
      </div>

      <PathPicker
        settingKey="path_movies"
        label={t("moviesFolderLabel")}
        root={libraryRoot}
        value={moviesFolder}
        disabled={!moviesOn}
      />

      <div>
        <Switch
          label={t("showsEnabledLabel")}
          defaultChecked={showsEnabled}
          onChange={setShowsOn}
        />
        <input
          type="hidden"
          name="shows_enabled"
          value={showsOn ? "true" : "false"}
        />
      </div>

      <PathPicker
        settingKey="path_shows"
        label={t("showsFolderLabel")}
        root={libraryRoot}
        value={showsFolder}
        disabled={!showsOn}
      />

      <div>
        <Switch
          label={t("shortsEnabledLabel")}
          defaultChecked={shortsEnabled}
          onChange={setShortsOn}
          disabled={!moviesOn}
        />
        <input
          type="hidden"
          name="shorts_enabled"
          value={shortsOn ? "true" : "false"}
        />
      </div>

      <PathPicker
        settingKey="path_shorts"
        label={t("shortsFolderLabel")}
        root={libraryRoot}
        value={shortsFolder}
        disabled={!moviesOn || !shortsOn}
      />

      <div>
        <Switch
          label={t("musicEnabledLabel")}
          defaultChecked={musicEnabled}
          onChange={(enabled) => {
            setMusicOn(enabled);
            onMusicEnabledChange?.(enabled);
          }}
        />
        <input
          type="hidden"
          name="music_enabled"
          value={musicOn ? "true" : "false"}
        />
      </div>

      <PathPicker
        settingKey="path_music"
        label={t("musicFolderLabel")}
        root={libraryRoot}
        value={musicFolder}
        disabled={!musicOn}
      />

      <PathPicker
        settingKey="path_devices"
        label={t("devicesFolderLabel")}
        root={libraryRoot}
        value={devicesFolder}
        disabled={!musicOn}
      />
    </div>
  );
}
