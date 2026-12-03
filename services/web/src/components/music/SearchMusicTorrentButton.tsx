"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import SearchMusicTorrentModal from "@/components/music/SearchMusicTorrentModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";

type Props = {
  albumId: string;
  albumTitle: string;
  artistName: string;
  className?: string;
};

// Spec 131, REQ-2
export default function SearchMusicTorrentButton({
  albumId,
  albumTitle,
  artistName,
  className,
}: Props) {
  const t = useTranslations("music.torrent");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={openModal}
        className={className}
      >
        <Search size={18} />
        {t("button")}
      </Button>
      {isOpen && (
        <SearchMusicTorrentModal
          target={{ kind: "album", albumId, albumTitle, artistName }}
          onClose={closeModal}
        />
      )}
    </>
  );
}
