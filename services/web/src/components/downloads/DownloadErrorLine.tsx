"use client";

import { useTranslations } from "next-intl";
import { translateErrorKey } from "@/lib/graphql-error";
import type { DownloadError } from "@/types/downloads";

interface DownloadErrorLineProps {
  error: DownloadError;
  hideStage?: boolean;
}

const KNOWN_STAGES = ["DOWNLOAD", "SCAN", "ENCODE", "REPLACED"];

function parseParams(raw: string | null): Record<string, unknown> | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export default function DownloadErrorLine({
  error,
  hideStage = false,
}: DownloadErrorLineProps) {
  const t = useTranslations("downloads.panel");
  const tErrors = useTranslations("errors");

  const message = translateErrorKey(
    tErrors,
    error.key,
    parseParams(error.params),
    error.message,
  );
  const stageLabel =
    !hideStage && KNOWN_STAGES.includes(error.stage)
      ? t(`stage.${error.stage}`)
      : null;

  return (
    <div className="mt-1 text-base text-error-500">
      {stageLabel && <span className="font-medium">{stageLabel}: </span>}
      {message}
      {/* Spec 137, REQ-10 */}
      {error.key === "error.encode.no_original_audio" && (
        <p className="text-gray-500 dark:text-gray-400">
          {t("noOriginalAudioHint")}
        </p>
      )}
      {/* Spec 177, REQ-16 */}
      {error.key === "error.encode.output_invalid" && (
        <p className="text-gray-500 dark:text-gray-400">
          {t("outputInvalidHint")}
        </p>
      )}
    </div>
  );
}
