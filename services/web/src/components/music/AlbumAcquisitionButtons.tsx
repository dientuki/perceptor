"use client";

import ImportSeasonFilesModal from "@/components/import/ImportSeasonFilesModal";
import ImportMagnetModal from "@/components/import/importMagnetModal";
import SearchMusicTorrentModal from "@/components/music/SearchMusicTorrentModal";
import SeasonAcquisitionButtons from "@/components/shows/SeasonAcquisitionButtons";
import { useModal } from "@/hooks/useModal";
import type { AcquisitionTarget } from "@/types/media";

type AlbumTarget = Extract<AcquisitionTarget, { kind: "musicAlbum" }>;

type Props = {
  albumId: string;
  albumTitle: string;
  artistName: string;
  libraryFileCount: number;
  acquisitionInFlight: boolean;
  otherOwners: number;
};

// Spec 147, REQ-1
export default function AlbumAcquisitionButtons({
  albumId,
  albumTitle,
  artistName,
  libraryFileCount,
  acquisitionInFlight,
  otherOwners,
}: Props) {
  const search = useModal();
  const files = useModal();
  const magnet = useModal();

  const target: AlbumTarget = {
    kind: "musicAlbum",
    albumId,
    albumTitle,
    artistName,
    libraryFileCount,
    acquisitionInFlight,
    otherOwners,
  };

  return (
    <div className="flex justify-stretch [&>div]:w-full [&>div>button]:flex-1">
      <SeasonAcquisitionButtons
        onSearch={search.openModal}
        onImportFile={files.openModal}
        onMagnet={magnet.openModal}
      />
      {search.isOpen && (
        <SearchMusicTorrentModal
          target={{
            kind: "album",
            albumId,
            albumTitle,
            artistName,
            libraryFileCount,
            acquisitionInFlight,
            otherOwners,
          }}
          onClose={search.closeModal}
        />
      )}
      <ImportSeasonFilesModal
        isOpen={files.isOpen}
        onClose={files.closeModal}
        target={target}
      />
      <ImportMagnetModal
        isOpen={magnet.isOpen}
        onClose={magnet.closeModal}
        target={target}
      />
    </div>
  );
}
