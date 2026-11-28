"use client";

import { Replace } from "lucide-react";
import { useTranslations } from "next-intl";
import TrackCorrectionModal from "@/components/music/TrackCorrectionModal";
import { useModal } from "@/hooks/useModal";

type Props = {
  trackId: string;
  trackTitle: string;
};

const BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

// Spec 126, REQ-6
export default function TrackCorrectionButton({ trackId, trackTitle }: Props) {
  const t = useTranslations("music.acquisition");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <button type="button" onClick={openModal} className={BUTTON_CLASS}>
        <Replace size={16} />
        {t("notThisOne")}
      </button>
      {isOpen && (
        <TrackCorrectionModal
          trackId={trackId}
          trackTitle={trackTitle}
          onClose={closeModal}
        />
      )}
    </>
  );
}
