"use client";

import { Download, Replace } from "lucide-react";
import { useTranslations } from "next-intl";
import TrackAcquireModal from "@/components/music/TrackAcquireModal";
import { useModal } from "@/hooks/useModal";

type Props = {
  trackId: string;
  trackTitle: string;
  durationMs: number | null;
  status: string;
};

const BUTTON_CLASS =
  "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white px-3 py-1.5 text-theme-sm font-medium text-gray-700 ring-1 ring-gray-300 hover:bg-gray-50 max-md:min-h-11 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700 dark:hover:bg-white/[0.03]";

// Spec 170, REQ-1
export default function TrackAcquireButton({
  trackId,
  trackTitle,
  durationMs,
  status,
}: Props) {
  const t = useTranslations("music.acquisition");
  const { isOpen, openModal, closeModal } = useModal();
  const fresh = status === "MISSING" || status === "ERROR";
  const Icon = fresh ? Download : Replace;

  return (
    <>
      <button type="button" onClick={openModal} className={BUTTON_CLASS}>
        <Icon size={16} />
        {fresh ? t("acquireTrack") : t("notThisOne")}
      </button>
      {isOpen && (
        <TrackAcquireModal
          trackId={trackId}
          trackTitle={trackTitle}
          durationMs={durationMs}
          status={status}
          onClose={closeModal}
        />
      )}
    </>
  );
}
