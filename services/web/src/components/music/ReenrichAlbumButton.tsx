"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import ReenrichAlbumModal from "@/components/music/ReenrichAlbumModal";
import Button from "@/components/ui/button/Button";

type Props = {
  albumId: string;
  mbid: string | null;
  hasFiledTracks: boolean;
  className?: string;
};

// Spec 148, REQ-9; Spec 167, REQ-1
export default function ReenrichAlbumButton({
  albumId,
  mbid,
  hasFiledTracks,
  className,
}: Props) {
  const t = useTranslations("music.album");
  const [hint, setHint] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className={`flex flex-col items-start gap-2 ${className ?? ""}`}>
      <Button
        size="sm"
        variant="outline"
        className="w-full"
        onClick={() => {
          setHint(false);
          setIsOpen(true);
        }}
        startIcon={<RefreshCw size={18} />}
      >
        {t("reenrich")}
      </Button>
      {hint && (
        <p role="status" className="text-sm text-gray-500 dark:text-gray-400">
          {t("reenrichRetagHint")}
        </p>
      )}
      {isOpen && (
        <ReenrichAlbumModal
          albumId={albumId}
          mbid={mbid}
          onClose={() => setIsOpen(false)}
          onDone={() => setHint(hasFiledTracks)}
        />
      )}
    </div>
  );
}
