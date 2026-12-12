"use client";

import { Tags } from "lucide-react";
import { useTranslations } from "next-intl";
import RetagAlbumModal from "@/components/music/RetagAlbumModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";
import type { MusicAlbumRetagStatus } from "@/types/music";

type Props = {
  albumId: string;
  artistId: string;
  title: string;
  catalogTitle: string;
  titleEdited: boolean;
  genres: string[];
  genresEdited: boolean;
  retagStatus: MusicAlbumRetagStatus | null;
  className?: string;
};

// Spec 144, REQ-1 REQ-5 REQ-12
export default function RetagAlbumButton({
  albumId,
  artistId,
  title,
  catalogTitle,
  titleEdited,
  genres,
  genresEdited,
  retagStatus,
  className,
}: Props) {
  const t = useTranslations("music.retag");
  const { isOpen, openModal, closeModal } = useModal();
  const inFlight = retagStatus === "QUEUED" || retagStatus === "RUNNING";

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={inFlight}
        onClick={openModal}
        className={className}
      >
        <Tags size={18} />
        {t("button")}
      </Button>
      {isOpen && (
        <RetagAlbumModal
          albumId={albumId}
          artistId={artistId}
          title={title}
          catalogTitle={catalogTitle}
          titleEdited={titleEdited}
          genres={genres}
          genresEdited={genresEdited}
          onClose={closeModal}
        />
      )}
    </>
  );
}
