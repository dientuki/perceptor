"use client";

import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { acquireMusicArtistAction } from "@/actions/music";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  artistId: string;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

const INFO_CLASS =
  "text-base text-gray-700 bg-gray-100 dark:text-gray-300 dark:bg-white/5 p-3 rounded-lg";

// Spec 126, REQ-2 REQ-15 AC-22
export default function AcquireArtistButton({ artistId }: Props) {
  const t = useTranslations("music.acquisition");
  const router = useRouter();
  const notice = useModal();
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const acquire = async () => {
    setIsPending(true);
    setError(null);
    setOutcome(null);
    try {
      const result = await acquireMusicArtistAction(artistId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      const count = result.downloads.length;
      setOutcome(
        count === 0 ? t("nothingMissing") : t("artistStarted", { count }),
      );
      router.refresh();
    } catch (err) {
      console.error("Artist acquisition failed:", err);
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
      <Button size="sm" onClick={handleClick} disabled={isPending}>
        <Download size={18} />
        {isPending ? t("acquiring") : t("acquireArtist")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
      {outcome && (
        <p role="status" className={INFO_CLASS}>
          {outcome}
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
