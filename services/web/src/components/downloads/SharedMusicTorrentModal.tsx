"use client";

import { Play, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";

export type SharedMusicTorrentAction = "stop" | "play";

interface SharedMusicTorrentModalProps {
  action: SharedMusicTorrentAction | null;
  albumCount: number;
  onClose: () => void;
  onConfirm: (action: SharedMusicTorrentAction) => void;
}

// Spec 132, REQ-9 AC-7
export default function SharedMusicTorrentModal({
  action,
  albumCount,
  onClose,
  onConfirm,
}: SharedMusicTorrentModalProps) {
  const t = useTranslations("downloads.musicSharedModal");

  if (action == null) {
    return null;
  }

  const isStop = action === "stop";

  return (
    <Modal isOpen onClose={onClose} className="max-w-[500px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90 flex items-center gap-2">
            {isStop ? (
              <Square className="size-6 text-warning-500" />
            ) : (
              <Play className="size-6 text-brand-500" />
            )}
            {isStop ? t("stopTitle") : t("playTitle")}
          </h4>
        </div>
        <div className="px-2">
          <p className="text-gray-600 dark:text-gray-300">
            {isStop
              ? t("stopMessage", { count: albumCount })
              : t("playMessage", { count: albumCount })}
          </p>
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose} type="button">
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            type="button"
            onClick={() => onConfirm(action)}
          >
            {isStop ? t("stopConfirm") : t("playConfirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
