"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useOptimistic, useState, useTransition } from "react";
import { setMusicAlbumCompilationAction } from "@/actions/music";
import Checkbox from "@/components/form/input/Checkbox";

type Props = {
  albumId: string;
  compilation: boolean;
  hasLibraryFile: boolean;
};

// Spec 154, REQ-4 REQ-8 AC-8
export default function CompilationToggle({
  albumId,
  compilation,
  hasLibraryFile,
}: Props) {
  const t = useTranslations("music.compilation");
  const router = useRouter();
  const [checked, setChecked] = useOptimistic(compilation);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const handleChange = (next: boolean) => {
    setError(null);
    startTransition(async () => {
      setChecked(next);
      try {
        const result = await setMusicAlbumCompilationAction(albumId, next);
        if ("error" in result) {
          setError(result.error);
          return;
        }
        router.refresh();
      } catch (err) {
        console.error("Error al cambiar la recopilación:", err);
        setError(t("errorDefault"));
      }
    });
  };

  return (
    <div className="space-y-2">
      <Checkbox
        id="music_album_compilation"
        label={t("label")}
        checked={checked}
        disabled={pending}
        onChange={handleChange}
      />
      {hasLibraryFile && (
        <p className="text-theme-sm text-gray-500 dark:text-gray-400">
          {t("folderNote")}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-theme-sm text-red-700 dark:bg-red-500/10 dark:text-red-400"
        >
          {error}
        </p>
      )}
    </div>
  );
}
