"use client";

import { useTranslations } from "next-intl";

interface AlbumReplaceWarningProps {
  target: string;
  files: number;
  inFlight: boolean;
  otherOwners: number;
  variant?: "acquisition" | "switch" | "disc" | "discUpload";
  discNumber?: number;
}

// Spec 147, REQ-7; Spec 151, REQ-2; Spec 161, REQ-17
export default function AlbumReplaceWarning({
  target,
  files,
  inFlight,
  otherOwners,
  variant = "acquisition",
  discNumber = 0,
}: AlbumReplaceWarningProps) {
  const t = useTranslations("music.replace");
  const bold = (chunks: React.ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );
  const messageKey =
    variant === "acquisition"
      ? "warning"
      : variant === "discUpload"
        ? files > 0
          ? "discUploadWarning"
          : "discUploadWarningNoFiles"
        : variant === "disc"
          ? files > 0
            ? "discWarning"
            : "discWarningNoFiles"
          : files > 0
            ? "switchWarning"
            : "switchWarningNoFiles";

  return (
    <div className="mb-4 rounded-lg border border-warning-500/30 bg-warning-50 px-4 py-3 text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/10 dark:text-warning-400">
      {variant === "discUpload" && (
        <p className="mb-1 font-medium">
          {t("discUploadTitle", { number: discNumber })}
        </p>
      )}
      <p>{t.rich(messageKey, { target, files, b: bold })}</p>
      {inFlight && <p className="mt-2">{t("inFlight")}</p>}
      {otherOwners > 0 && (
        <p className="mt-2">{t("otherOwners", { count: otherOwners })}</p>
      )}
    </div>
  );
}
