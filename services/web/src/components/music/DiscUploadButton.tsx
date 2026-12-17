"use client";

import { FileVideo } from "lucide-react";
import { useTranslations } from "next-intl";
import ImportSeasonFilesModal from "@/components/import/ImportSeasonFilesModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import type { MusicAlbumDiscCounts } from "@/types/music";

type Props = {
  albumId: string;
  albumTitle: string;
  artistName: string;
  discNumber: number;
  counts: MusicAlbumDiscCounts | null;
  otherOwners: number;
};

// Spec 172, REQ-1 REQ-2
export default function DiscUploadButton({
  albumId,
  albumTitle,
  artistName,
  discNumber,
  counts,
  otherOwners,
}: Props) {
  const t = useTranslations("shows.seasonAccordion");
  const tUpload = useTranslations("music.upload");
  const modal = useModal();

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="shrink-0"
        title={t("importFileButtonTitle")}
        onClick={modal.openModal}
      >
        <FileVideo size={16} />
        {tUpload("discButton")}
      </Button>
      <ImportSeasonFilesModal
        isOpen={modal.isOpen}
        onClose={modal.closeModal}
        target={{
          kind: "musicAlbum",
          albumId,
          albumTitle,
          artistName,
          libraryFileCount: counts?.libraryFileCount ?? 0,
          acquisitionInFlight: counts?.acquisitionInFlight ?? false,
          otherOwners,
          discNumber,
        }}
      />
    </>
  );
}
