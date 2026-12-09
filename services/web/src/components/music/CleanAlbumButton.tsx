"use client";

import { Eraser } from "lucide-react";
import { useTranslations } from "next-intl";
import CleanAlbumModal from "@/components/music/CleanAlbumModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import type { MusicAlbumCleanStatus, MusicTrack } from "@/types/music";

type Props = {
  albumId: string;
  albumTitle: string;
  tracks: MusicTrack[];
  cleanableTrackCount: number;
  otherOwners: number;
  cleanStatus: MusicAlbumCleanStatus | null;
  className?: string;
};

// Spec 146, REQ-1 REQ-2 REQ-7
export default function CleanAlbumButton({
  albumId,
  albumTitle,
  tracks,
  cleanableTrackCount,
  otherOwners,
  cleanStatus,
  className,
}: Props) {
  const t = useTranslations("music.clean");
  const { isOpen, openModal, closeModal } = useModal();
  const inFlight = cleanStatus === "QUEUED" || cleanStatus === "RUNNING";

  return (
    <>
      {cleanableTrackCount > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={inFlight}
          onClick={openModal}
          className={className}
        >
          <Eraser size={18} />
          {t("button")}
        </Button>
      )}
      {isOpen && (
        <CleanAlbumModal
          albumId={albumId}
          albumTitle={albumTitle}
          tracks={tracks}
          otherOwners={otherOwners}
          onClose={closeModal}
        />
      )}
    </>
  );
}
