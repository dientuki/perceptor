"use client";

import { Check, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addMusicArtistAction } from "@/actions/music";
import Button from "@/components/ui/button/Button";

type Props = {
  mbid: string;
  followed?: boolean;
};

const ERROR_CLASS =
  "rounded-lg bg-red-50 px-3 py-2 text-theme-sm text-red-700 dark:bg-red-500/10 dark:text-red-400";

// Spec 125, REQ-6
export default function FollowArtistButton({ mbid, followed = false }: Props) {
  const t = useTranslations("music");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFollow = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await addMusicArtistAction(mbid);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      router.refresh();
    } catch (err) {
      console.error("Error al seguir al artista:", err);
      setError(t("search.errorAdd"));
    } finally {
      setPending(false);
    }
  };

  if (followed) {
    return (
      <div
        aria-disabled="true"
        className="pointer-events-none inline-flex select-none items-center justify-center gap-2 rounded-lg bg-white px-4 py-3 text-base font-medium text-gray-700 ring-1 ring-inset ring-gray-300 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 max-md:min-h-11"
      >
        <Check size={18} className="text-success-500" />
        {t("artist.following")}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        size="sm"
        onClick={handleFollow}
        disabled={pending}
        startIcon={<UserPlus size={18} />}
      >
        {pending ? t("artist.followPending") : t("artist.follow")}
      </Button>
      {error && (
        <p role="alert" className={ERROR_CLASS}>
          {error}
        </p>
      )}
    </div>
  );
}
