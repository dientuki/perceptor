"use client";

import { Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import TrackEditModal from "@/components/music/TrackEditModal";
import { useModal } from "@/hooks/useModal";
import type { MusicTrack } from "@/types/music";

type Props = {
  track: MusicTrack;
};

const BUTTON_CLASS =
  "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

// Spec 173, REQ-1
export default function TrackEditButton({ track }: Props) {
  const t = useTranslations("music.trackEdit");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        aria-label={t("editTrack")}
        title={t("editTrack")}
        className={BUTTON_CLASS}
      >
        <Pencil size={16} />
      </button>
      {isOpen && <TrackEditModal track={track} onClose={closeModal} />}
    </>
  );
}
