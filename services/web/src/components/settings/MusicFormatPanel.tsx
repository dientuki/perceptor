"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Label from "@/components/form/Label";
import Select from "@/components/form/Select";
import Switch from "@/components/form/switch/Switch";

const FORMATS = ["flac", "opus", "mp3"] as const;
type MusicFormat = (typeof FORMATS)[number];
const DEFAULT_FORMAT: MusicFormat = "opus";

interface MusicFormatPanelProps {
  musicFormat: string;
  conversionEnabled: boolean;
}

// Spec 127, REQ-1
export default function MusicFormatPanel({
  musicFormat,
  conversionEnabled,
}: MusicFormatPanelProps) {
  const t = useTranslations("settings.music");
  const [format, setFormat] = useState<MusicFormat>(
    FORMATS.includes(musicFormat as MusicFormat)
      ? (musicFormat as MusicFormat)
      : DEFAULT_FORMAT,
  );
  const [conversion, setConversion] = useState(conversionEnabled);

  return (
    <div className="space-y-6">
      <div>
        <Label htmlFor="music_format">{t("formatLabel")}</Label>
        <Select
          id="music_format"
          name="music_format"
          value={format}
          options={FORMATS.map((value) => ({
            value,
            label: t(`formats.${value}`),
          }))}
          onChange={(event) => setFormat(event.target.value as MusicFormat)}
        />
        {format === "mp3" && (
          <p className="mt-1.5 text-theme-sm text-warning-500">
            {t("mp3Hint")}
          </p>
        )}
      </div>

      <div>
        <Switch
          label={t("conversionLabel")}
          defaultChecked={conversionEnabled}
          onChange={setConversion}
        />
        <input
          type="hidden"
          name="music_conversion_enabled"
          value={conversion ? "true" : "false"}
        />
        <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
          {t("conversionHint")}
        </p>
      </div>
    </div>
  );
}
