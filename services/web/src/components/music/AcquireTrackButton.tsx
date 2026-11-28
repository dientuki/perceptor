"use client";

import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { acquireMusicTrackAction } from "@/actions/music";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  trackId: string;
};

const BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

// Spec 126, REQ-2 REQ-15 AC-4
export default function AcquireTrackButton({ trackId }: Props) {
  const t = useTranslations("music.acquisition");
  const router = useRouter();
  const notice = useModal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const acquire = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await acquireMusicTrackAction(trackId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("Track acquisition failed:", err);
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
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={isPending}
        className={BUTTON_CLASS}
      >
        <Download size={16} />
        {isPending ? t("acquiring") : t("acquireTrack")}
      </button>
      {error && (
        <p role="alert" className="text-theme-sm text-error-500">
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
