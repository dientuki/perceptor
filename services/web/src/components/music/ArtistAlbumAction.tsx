"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addMusicAlbumAction } from "@/actions/music";
import MusicResultAction from "@/components/music/MusicResultAction";
import type { MusicCatalogReference } from "@/types/music";

type Props = MusicCatalogReference;

// Spec 125, REQ-7 REQ-13
export default function ArtistAlbumAction({ source, sourceId }: Props) {
  const t = useTranslations("music.search");
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [addedId, setAddedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sourceDisabled, setSourceDisabled] = useState(false);

  const handleAdd = async () => {
    setAdding(true);
    setError(null);
    try {
      const result = await addMusicAlbumAction({ source, sourceId });
      if ("error" in result) {
        setError(result.error);
        setSourceDisabled(
          result.errorKey === "error.music.catalog_source_disabled",
        );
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
      canAdd={!sourceDisabled}
      onAdd={handleAdd}
    />
  );
}
