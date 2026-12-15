"use client";

import { Languages } from "lucide-react";
import { useTranslations } from "next-intl";
import ReadableNamesModal from "@/components/music/ReadableNamesModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";

type Props = {
  albumId: string;
};

// Spec 169, REQ-2
export default function ReadableNamesButton({ albumId }: Props) {
  const t = useTranslations("music.readableNames");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <Button size="sm" variant="outline" onClick={openModal}>
        <Languages size={18} />
        {t("button")}
      </Button>
      {isOpen && <ReadableNamesModal albumId={albumId} onClose={closeModal} />}
    </>
  );
}
