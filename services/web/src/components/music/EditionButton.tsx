"use client";

import { Disc3 } from "lucide-react";
import { useTranslations } from "next-intl";
import EditionModal from "@/components/music/EditionModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";

type Props = {
  albumId: string;
  libraryFileCount: number;
  acquisitionInFlight: boolean;
  otherOwners: number;
  className?: string;
};

// Spec 125, REQ-8
export default function EditionButton({
  albumId,
  libraryFileCount,
  acquisitionInFlight,
  otherOwners,
  className,
}: Props) {
  const t = useTranslations("music.edition");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={openModal}
        className={className}
      >
        <Disc3 size={18} />
        {t("button")}
      </Button>
      {isOpen && (
        <EditionModal
          albumId={albumId}
          libraryFileCount={libraryFileCount}
          acquisitionInFlight={acquisitionInFlight}
          otherOwners={otherOwners}
          onClose={closeModal}
        />
      )}
    </>
  );
}
