"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { refreshMusicArtistAction } from "@/actions/music";
import Button from "@/components/ui/button/Button";

type Props = {
  artistId: string;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const IN_PROGRESS_KEY = "error.music.discography_refresh_in_progress";

// Spec 145, REQ-9 REQ-10 AC-6
export default function RefreshDiscographyButton({ artistId }: Props) {
  const t = useTranslations("music.artist");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const refresh = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await refreshMusicArtistAction(artistId);
      if ("error" in result) {
        setError(result.error);
        if (result.errorKey === IN_PROGRESS_KEY) router.refresh();
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("Discography refresh failed:", err);
      setError(tErrors("network.connectionFailed"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      <Button
        size="sm"
        variant="outline"
        onClick={() => void refresh()}
        disabled={isPending}
        startIcon={
          <RefreshCw size={18} className={isPending ? "animate-spin" : ""} />
        }
      >
        {t("refreshDiscography")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
    </div>
  );
}
