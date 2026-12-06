"use client";

import { Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ChangeEvent, useRef, useState } from "react";
import {
  clearYoutubeCookiesAction,
  setYoutubeCookiesAction,
} from "@/actions/youtube-cookies";
import Label from "@/components/form/Label";
import RemoveYoutubeCookiesModal from "@/components/settings/RemoveYoutubeCookiesModal";
import Badge from "@/components/ui/badge/Badge";
import Button from "@/components/ui/button/Button";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatDate } from "@/lib/format";
import type { YoutubeCookiesStatus } from "@/types/youtube-cookies";

interface MusicPanelProps {
  initial: YoutubeCookiesStatus;
}

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";
const NOTICE_CLASS =
  "rounded-lg bg-warning-50 p-3 text-warning-600 dark:bg-warning-500/15 dark:text-orange-400";

// https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies
const YT_DLP_COOKIES_URL =
  "https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies";

const GUIDE_STEPS = [
  "guideStep1",
  "guideStep2",
  "guideStep3",
  "guideStep4",
  "guideStep5",
] as const;

// Spec 126, REQ-14 REQ-15
export default function MusicPanel({ initial }: MusicPanelProps) {
  const t = useTranslations("settings.music");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);

  const statusLabel = !status.configured
    ? t("notConfigured")
    : status.uploadedAt
      ? t("configuredAt", { date: formatDate(status.uploadedAt, monthFirst) })
      : t("configured");

  // Spec 126, REQ-14
  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setUploading(true);
    setError(null);

    try {
      const content = await file.text();
      const result = await setYoutubeCookiesAction(content);

      if ("status" in result) {
        setStatus(result.status);
        router.refresh();
        return;
      }

      setError(result.error || t("errorDefault"));
    } catch {
      setError(t("errorDefault"));
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = async (): Promise<string | null> => {
    const result = await clearYoutubeCookiesAction();

    if ("status" in result) {
      setStatus(result.status);
      setError(null);
      router.refresh();
      return null;
    }

    return result.error;
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label>{t("cookiesLabel")}</Label>
        <p className="text-gray-500 dark:text-gray-400">{t("description")}</p>
        <div>
          <Badge color={status.configured ? "success" : "light"}>
            {statusLabel}
          </Badge>
        </div>
      </div>

      {error && <p className={ERROR_CLASS}>{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={inputRef}
          type="file"
          accept=".txt,text/plain"
          className="hidden"
          onChange={handleFile}
        />
        <Button
          size="sm"
          startIcon={<Upload size={16} />}
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          {uploading
            ? t("uploading")
            : status.configured
              ? t("replace")
              : t("upload")}
        </Button>
        {status.configured && (
          <Button
            size="sm"
            variant="outline"
            startIcon={<Trash2 size={16} />}
            disabled={uploading}
            onClick={() => setRemoving(true)}
          >
            {t("remove")}
          </Button>
        )}
      </div>

      <details className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
        <summary className="cursor-pointer font-medium text-gray-700 dark:text-gray-300">
          {t("guideTitle")}
        </summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-gray-500 dark:text-gray-400">
          {GUIDE_STEPS.map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
        <p className="mt-3 text-theme-sm text-gray-500 dark:text-gray-400">
          {t.rich("guideMore", {
            link: (chunks) => (
              <a
                href={YT_DLP_COOKIES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-500 underline hover:text-brand-600 dark:text-brand-400"
              >
                {chunks}
              </a>
            ),
          })}
        </p>
      </details>

      <div className={NOTICE_CLASS}>{t("accountWarning")}</div>
      <div className={NOTICE_CLASS}>{t("termsNotice")}</div>

      <RemoveYoutubeCookiesModal
        isOpen={removing}
        onClose={() => setRemoving(false)}
        onConfirm={handleRemove}
      />
    </div>
  );
}
