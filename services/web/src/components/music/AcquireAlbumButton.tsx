"use client";

import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { acquireMusicAlbumAction } from "@/actions/music";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import StatusBadge from "@/components/status/StatusBadge";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  albumId: string;
  status: string;
  downloadedTrackCount: number;
  trackCount: number;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 126, REQ-2 REQ-15 AC-1 AC-4 AC-22
export default function AcquireAlbumButton({
  albumId,
  status,
  downloadedTrackCount,
  trackCount,
}: Props) {
  const t = useTranslations("music.acquisition");
  const router = useRouter();
  const notice = useModal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const acquire = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await acquireMusicAlbumAction(albumId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("Album acquisition failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const handleClick = () => {
    if (hasAcceptedYoutubeNotice()) {
      void acquire();
      return;
    }
    notice.openModal();
  };

  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      <div className="flex items-center gap-2">
        <StatusBadge status={status} />
        <span className="text-theme-sm text-gray-500 tabular-nums dark:text-gray-400">
          {t("tracksProgress", {
            done: downloadedTrackCount,
            total: trackCount,
          })}
        </span>
      </div>
      <Button
        size="sm"
        onClick={handleClick}
        disabled={isPending || trackCount === 0}
      >
        <Download size={18} />
        {isPending ? t("acquiring") : t("acquireAlbum")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => void acquire()}
        onClose={notice.closeModal}
      />
    </div>
  );
}
