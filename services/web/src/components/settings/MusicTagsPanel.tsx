"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Input from "@/components/form/input/InputField";
import Radio from "@/components/form/input/Radio";
import Label from "@/components/form/Label";

const DEFAULT_COVER_SIZE = "500";
const DEFAULT_COVER_QUALITY = "75";
const DEFAULT_GENRES_MAX = "3";

type GenresMode = "single" | "multi";

function isIntegerBetween(value: string, min: number, max: number) {
  if (!/^\d+$/.test(value)) {
    return false;
  }
  const parsed = Number(value);
  return parsed >= min && parsed <= max;
}

interface MusicTagsPanelProps {
  coverSize: string;
  coverQuality: string;
  genresMax: string;
}

// Spec 138, REQ-1 REQ-6 REQ-7 REQ-9 REQ-10
export default function MusicTagsPanel({
  coverSize,
  coverQuality,
  genresMax,
}: MusicTagsPanelProps) {
  const t = useTranslations("settings.music");
  const [mode, setMode] = useState<GenresMode>(
    genresMax.trim() === "1" ? "single" : "multi",
  );
  const [max, setMax] = useState(
    isIntegerBetween(genresMax.trim(), 2, 10)
      ? genresMax.trim()
      : DEFAULT_GENRES_MAX,
  );

  return (
    <div className="space-y-6">
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <Label htmlFor="music_cover_size">{t("coverSizeLabel")}</Label>
          <Input
            id="music_cover_size"
            name="music_cover_size"
            type="number"
            min="100"
            max="3000"
            step={1}
            defaultValue={
              /^\d+$/.test(coverSize.trim())
                ? coverSize.trim()
                : DEFAULT_COVER_SIZE
            }
          />
        </div>
        {/* Spec 153, REQ-1 */}
        <div>
          <Label htmlFor="music_cover_quality">{t("coverQualityLabel")}</Label>
          <Input
            id="music_cover_quality"
            name="music_cover_quality"
            type="number"
            min="1"
            max="100"
            step={1}
            defaultValue={
              /^\d+$/.test(coverQuality.trim())
                ? coverQuality.trim()
                : DEFAULT_COVER_QUALITY
            }
          />
          <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
            {t("coverQualityHint")}
          </p>
        </div>
      </div>

      <div>
        <p className="mb-2 font-medium text-gray-700 dark:text-gray-400">
          {t("genresLabel")}
        </p>
        <div className="flex flex-col gap-3">
          <Radio
            id="music-genres-single"
            // Spec 044, REQ-6
            name=""
            value="single"
            checked={mode === "single"}
            label={t("genresSingle")}
            onChange={(value) => setMode(value as GenresMode)}
          />
          <Radio
            id="music-genres-multi"
            name=""
            value="multi"
            checked={mode === "multi"}
            label={t("genresMulti")}
            onChange={(value) => setMode(value as GenresMode)}
          />
        </div>
        {mode === "multi" && (
          <div className="mt-4">
            <Label htmlFor="music-genres-max">{t("genresMaxLabel")}</Label>
            <input
              id="music-genres-max"
              type="number"
              min={2}
              max={10}
              step={1}
              value={max}
              onChange={(event) => setMax(event.target.value)}
              className="h-11 w-full appearance-none rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800"
            />
          </div>
        )}
        <input
          type="hidden"
          name="music_genres_max"
          value={mode === "single" ? "1" : max}
        />
      </div>

      <p className="text-theme-sm text-gray-500 dark:text-gray-400">
        {t("tagsHint")}
      </p>
    </div>
  );
}
