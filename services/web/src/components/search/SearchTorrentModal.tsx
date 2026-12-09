"use client";
import { Database } from "lucide-react";
import { useTranslations } from "next-intl";
import { Modal } from "@/components/ui/modal";
import { buildAcquisitionTargetLabel } from "@/lib/acquisition-target";
import type { VideoAcquisitionTarget } from "@/types/media";
import SearchTorrent from "./SearchTorrent";

interface SearchTorrentModalProps {
  isOpen: boolean;
  onClose: () => void;
  target: VideoAcquisitionTarget | null;
}

export default function SearchTorrentModal({
  isOpen,
  onClose,
  target,
}: SearchTorrentModalProps) {
  const t = useTranslations("search.torrentModal");
  const tSeasonAccordion = useTranslations("shows.seasonAccordion");
  if (!target) return null;

  const titleText = buildAcquisitionTargetLabel(target, (seasonNumber) =>
    tSeasonAccordion("seasonLabel", { number: seasonNumber }),
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="max-w-[1200px] m-4">
      <div className="relative w-full max-h-[calc(100vh-2rem)] flex flex-col p-4 bg-white rounded-3xl dark:bg-gray-900 lg:p-11 overflow-hidden">
        <div className="px-2 pr-14 flex-shrink-0">
          <h4 className="mb-2 text-2xl font-semibold text-gray-800 dark:text-white/90 flex items-center gap-2">
            <Database className="size-6 text-blue-500" />
            {t("title")}
          </h4>
          <p className="mb-6 text-gray-500 dark:text-gray-400 lg:mb-7">
            {t.rich("description", {
              target: titleText,
              b: (chunks) => (
                <span className="font-medium text-gray-800 dark:text-white">
                  {chunks}
                </span>
              ),
            })}
          </p>
        </div>
        <div className="px-2 flex flex-col flex-1 min-h-0">
          <SearchTorrent target={target} onClose={onClose} />
        </div>
      </div>
    </Modal>
  );
}
