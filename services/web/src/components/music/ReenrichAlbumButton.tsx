"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { reenrichMusicAlbumAction } from "@/actions/music";
import Button from "@/components/ui/button/Button";

type Props = {
  albumId: string;
  hasFiledTracks: boolean;
  className?: string;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const IN_PROGRESS_KEY = "error.music.enrichment_in_progress";

// Spec 148, REQ-9
export default function ReenrichAlbumButton({
  albumId,
  hasFiledTracks,
  className,
}: Props) {
  const t = useTranslations("music.album");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  const [isPending, setIsPending] = useState(false);

  const reenrich = async () => {
    setIsPending(true);
    setError(null);
    setHint(false);
    try {
      const result = await reenrichMusicAlbumAction(albumId);
      if ("error" in result) {
        setError(result.error);
        if (result.errorKey === IN_PROGRESS_KEY) router.refresh();
        return;
      }
      setHint(hasFiledTracks);
      router.refresh();
    } catch (err) {
      console.error("Album re-enrichment failed:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className={`flex flex-col items-start gap-2 ${className ?? ""}`}>
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => void reenrich()}
        disabled={isPending}
        startIcon={
          <RefreshCw size={18} className={isPending ? "animate-spin" : ""} />
        }
      >
        {t("reenrich")}
      </Button>
      {hint && (
        <p role="status" className="text-sm text-gray-500 dark:text-gray-400">
          {t("reenrichRetagHint")}
        </p>
      )}
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
    </div>
  );
}
