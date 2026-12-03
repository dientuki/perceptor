"use client";

import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import MusicTorrentFilesModal from "@/components/music/MusicTorrentFilesModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";

interface MusicTorrentFilesButtonProps {
  mediaSourceId: number;
  label: string;
  className?: string;
}

// Spec 131, REQ-6
export default function MusicTorrentFilesButton({
  mediaSourceId,
  label,
  className,
}: MusicTorrentFilesButtonProps) {
  const t = useTranslations("music.torrent.files");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={openModal}
        className={className}
      >
        <ListChecks size={16} />
        {t("button")}
      </Button>
      {isOpen && (
        <MusicTorrentFilesModal
          mediaSourceId={mediaSourceId}
          label={label}
          onClose={closeModal}
        />
      )}
    </>
  );
}
