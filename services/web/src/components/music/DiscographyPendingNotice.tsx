"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/button/Button";

// Spec 125, REQ-13 NFR-4
export default function DiscographyPendingNotice() {
  const t = useTranslations("music.artist");
  const router = useRouter();

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-blue-light-50 px-4 py-3 text-blue-light-700 dark:bg-blue-light-500/10 dark:text-blue-light-400"
    >
      <p>{t("pending")}</p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => router.refresh()}
        startIcon={<RefreshCw size={18} />}
      >
        {t("refresh")}
      </Button>
    </div>
  );
}
