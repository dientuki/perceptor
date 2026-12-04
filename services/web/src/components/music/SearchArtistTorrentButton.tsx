"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import SearchMusicTorrentModal from "@/components/music/SearchMusicTorrentModal";
import Button from "@/components/ui/button/Button";
import { useModal } from "@/hooks/useModal";

type Props = {
  artistId: string;
  artistName: string;
};

// Spec 132, REQ-1
export default function SearchArtistTorrentButton({
  artistId,
  artistName,
}: Props) {
  const t = useTranslations("music.torrent.artist");
  const { isOpen, openModal, closeModal } = useModal();

  return (
    <>
      <Button size="sm" variant="outline" onClick={openModal}>
        <Search size={18} />
        {t("button")}
      </Button>
      {isOpen && (
        <SearchMusicTorrentModal
          target={{ kind: "artist", artistId, artistName }}
          onClose={closeModal}
        />
      )}
    </>
  );
}
