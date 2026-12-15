"use client";

import { useTranslations } from "next-intl";
import type { ChangeEvent } from "react";
import Button from "@/components/ui/button/Button";
import { MUSIC_AUDIO_ACCEPT } from "@/lib/music-upload";

type Props = {
  fileName: string | null;
  percent: number | null;
  disabled: boolean;
  onFile: (file: File) => void;
  onCancel: () => void;
};

// Spec 170, REQ-5
export default function TrackUploadSection({
  fileName,
  percent,
  disabled,
  onFile,
  onCancel,
}: Props) {
  const t = useTranslations("music.trackAcquire");
  const uploading = percent !== null && fileName !== null;

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) onFile(file);
  };

  return (
    <section className="space-y-2">
      <h5 className="font-semibold text-gray-800 dark:text-white/90">
        {t("uploadHeading")}
      </h5>
      <p className="text-theme-sm text-gray-500 dark:text-gray-400">
        {t("uploadHelp")}
      </p>
      {uploading ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-gray-700 dark:text-gray-300">
            <span className="truncate">
              {t("uploading", { name: fileName, percent })}
            </span>
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={onCancel}
            >
              {t("cancelUpload")}
            </Button>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div
              className="h-full rounded-full bg-brand-500 transition-all"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      ) : (
        <input
          type="file"
          aria-label={t("uploadChoose")}
          accept={MUSIC_AUDIO_ACCEPT}
          disabled={disabled}
          onChange={handleChange}
          className="h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-gray-800 shadow-theme-xs file:mr-4 file:rounded-md file:border-0 file:bg-brand-500 file:px-3 file:py-1.5 file:text-white hover:file:bg-brand-600 disabled:opacity-50 dark:border-gray-700 dark:text-white/90"
        />
      )}
    </section>
  );
}
