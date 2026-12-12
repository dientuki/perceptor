"use client";

import { Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  type MusicPlaylistEntryKey,
  restoreMusicPlaylistEntryAction,
} from "@/actions/music-playlists";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  playlistId: string;
  position: number;
  entryKey: MusicPlaylistEntryKey;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 129, REQ-10b REQ-14 AC-10b
export default function PlaylistEntryRestoreButton({
  playlistId,
  position,
  entryKey,
}: Props) {
  const t = useTranslations("music.playlists.entry");
  const router = useRouter();
  const notice = useModal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const restore = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await restoreMusicPlaylistEntryAction(
        playlistId,
        position,
        entryKey,
      );
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("Playlist entry restore failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  const handleClick = () => {
    if (hasAcceptedYoutubeNotice()) {
      void restore();
      return;
    }
    notice.openModal();
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        size="sm"
        variant="outline"
        onClick={handleClick}
        disabled={isPending}
        startIcon={<Undo2 size={16} />}
      >
        {isPending ? t("restoring") : t("restore")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => void restore()}
        onClose={notice.closeModal}
      />
    </div>
  );
}
