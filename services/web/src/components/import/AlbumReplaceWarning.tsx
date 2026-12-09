"use client";

import { useTranslations } from "next-intl";

interface AlbumReplaceWarningProps {
  target: string;
  files: number;
  inFlight: boolean;
  otherOwners: number;
}

// Spec 147, REQ-7
export default function AlbumReplaceWarning({
  target,
  files,
  inFlight,
  otherOwners,
}: AlbumReplaceWarningProps) {
  const t = useTranslations("music.replace");
  const bold = (chunks: React.ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <div className="mb-4 rounded-lg border border-warning-500/30 bg-warning-50 px-4 py-3 text-warning-700 dark:border-warning-500/30 dark:bg-warning-500/10 dark:text-warning-400">
      <p>{t.rich("warning", { target, files, b: bold })}</p>
      {inFlight && <p className="mt-2">{t("inFlight")}</p>}
      {otherOwners > 0 && (
        <p className="mt-2">{t("otherOwners", { count: otherOwners })}</p>
      )}
    </div>
  );
}
