"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Input from "@/components/form/input/InputField";
import Label from "@/components/form/Label";
import Select from "@/components/form/Select";

const LAYOUTS = ["perceptor", "album_year", "disc_folders"] as const;
type MusicLibraryLayout = (typeof LAYOUTS)[number];
const DEFAULT_LAYOUT: MusicLibraryLayout = "perceptor";

interface MusicLibraryPanelProps {
  libraryLayout: string;
  compilationsFolder: string;
  compilationsAlbumArtist: string;
  compilationsAlbumArtistError: string | null;
}

// Spec 128, REQ-3 REQ-4 NFR-7; Spec 154, REQ-5 AC-7
export default function MusicLibraryPanel({
  libraryLayout,
  compilationsFolder,
  compilationsAlbumArtist,
  compilationsAlbumArtistError,
}: MusicLibraryPanelProps) {
  const t = useTranslations("settings.music");
  const [layout, setLayout] = useState<MusicLibraryLayout>(
    LAYOUTS.includes(libraryLayout as MusicLibraryLayout)
      ? (libraryLayout as MusicLibraryLayout)
      : DEFAULT_LAYOUT,
  );

  return (
    <div className="space-y-6">
      <div>
        <Label htmlFor="music_library_layout">{t("layoutLabel")}</Label>
        <Select
          id="music_library_layout"
          name="music_library_layout"
          value={layout}
          options={LAYOUTS.map((value) => ({
            value,
            label: t(`layouts.${value}`),
          }))}
          onChange={(event) =>
            setLayout(event.target.value as MusicLibraryLayout)
          }
        />
      </div>

      <div>
        <Label htmlFor="music_compilations_folder">
          {t("compilationsFolderLabel")}
        </Label>
        <Input
          id="music_compilations_folder"
          name="music_compilations_folder"
          type="text"
          autoComplete="off"
          defaultValue={compilationsFolder}
        />
      </div>

      <div>
        <Label htmlFor="music_compilations_album_artist">
          {t("compilationsAlbumArtistLabel")}
        </Label>
        <Input
          id="music_compilations_album_artist"
          name="music_compilations_album_artist"
          type="text"
          autoComplete="off"
          defaultValue={compilationsAlbumArtist}
          error={compilationsAlbumArtistError !== null}
          hint={
            compilationsAlbumArtistError ?? t("compilationsAlbumArtistHint")
          }
        />
      </div>

      <p className="text-theme-sm text-gray-500 dark:text-gray-400">
        {t("libraryHint")}
      </p>
    </div>
  );
}
