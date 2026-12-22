"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { syncMusicPlaylistAction } from "@/actions/music-playlists";
import Button from "@/components/ui/button/Button";

type Props = {
  playlistId: string;
  onSynced?: () => void;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 129, REQ-9 AC-7 AC-12
export default function PlaylistSyncButton({ playlistId, onSynced }: Props) {
  const t = useTranslations("music.playlists.sync");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const sync = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result = await syncMusicPlaylistAction(playlistId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      onSynced?.();
      router.refresh();
    } catch (err) {
      console.error("Playlist sync failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-2 md:items-end">
      <Button
        size="sm"
        variant="outline"
        onClick={() => void sync()}
        disabled={isPending}
        startIcon={<RefreshCw size={18} />}
      >
        {isPending ? t("syncing") : t("button")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
    </div>
  );
}
