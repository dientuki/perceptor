"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { setMusicAlbumCompilationAction } from "@/actions/music";
import Switch from "@/components/form/switch/Switch";

type Props = {
  albumId: string;
  compilation: boolean;
  locked: boolean;
  busy: boolean;
};

// Spec 154, REQ-4 REQ-8 AC-8; Spec 171, REQ-7 REQ-14
export default function CompilationToggle({
  albumId,
  compilation,
  locked,
  busy,
}: Props) {
  const t = useTranslations("music.compilation");
  const router = useRouter();
  const [switchKey, setSwitchKey] = useState(0);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const handleChange = (next: boolean) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await setMusicAlbumCompilationAction(albumId, next);
        if ("error" in result) {
          setError(result.error);
          setSwitchKey((key) => key + 1);
          return;
        }
        router.refresh();
      } catch (err) {
        console.error("Error al cambiar la recopilación:", err);
        setError(t("errorDefault"));
        setSwitchKey((key) => key + 1);
      }
    });
  };

  return (
    <div className="space-y-2">
      <Switch
        key={`${compilation}-${switchKey}`}
        label={t("label")}
        defaultChecked={compilation}
        disabled={pending || busy || (locked && compilation)}
        onChange={handleChange}
      />
      {locked && compilation && (
        <p className="text-theme-sm text-gray-500 dark:text-gray-400">
          {t("lockedHint")}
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
