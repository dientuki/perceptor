"use client";

import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { downloadMusicPlaylistAction } from "@/actions/music-playlists";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  playlistId: string;
  disabled: boolean;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 129, REQ-14 REQ-18 AC-27
export default function DownloadPlaylistButton({
  playlistId,
  disabled,
}: Props) {
  const t = useTranslations("music.playlists.download");
  const router = useRouter();
  const notice = useModal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const download = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await downloadMusicPlaylistAction(playlistId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("Playlist download failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const handleClick = () => {
    if (hasAcceptedYoutubeNotice()) {
      void download();
      return;
    }
    notice.openModal();
  };

  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      <Button
        size="sm"
        onClick={handleClick}
        disabled={isPending || disabled}
        startIcon={<Download size={18} />}
      >
        {isPending ? t("downloading") : t("button")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => void download()}
        onClose={notice.closeModal}
      />
    </div>
  );
}
