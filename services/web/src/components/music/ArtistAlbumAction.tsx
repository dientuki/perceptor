"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addMusicAlbumAction } from "@/actions/music";
import MusicResultAction from "@/components/music/MusicResultAction";

type Props = {
  mbid: string;
};

// Spec 125, REQ-7 REQ-13
export default function ArtistAlbumAction({ mbid }: Props) {
  const t = useTranslations("music.search");
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async () => {
    setAdding(true);
    setError(null);
    try {
      const result = await addMusicAlbumAction(mbid);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setAddedId(result.id);
      router.refresh();
    } catch (err) {
      console.error("Error al agregar el álbum:", err);
      setError(t("errorAdd"));
    } finally {
      setAdding(false);
    }
  };

  return (
    <MusicResultAction
      ownedHref={addedId ? `/music/albums/${addedId}` : null}
      adding={adding}
      error={error}
      onAdd={handleAdd}
    />
  );
}
