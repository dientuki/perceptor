"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { setMusicAlbumAutoAcquireAction } from "@/actions/music";
import Switch from "@/components/form/switch/Switch";
import YoutubeNoticeModal from "@/components/music/YoutubeNoticeModal";
import { useModal } from "@/hooks/useModal";
import { hasAcceptedYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  albumId: string;
  initial: boolean;
  taskEnabled: boolean;
};

const NOT_NEW_RELEASE_KEY = "error.music.not_new_release";

// Spec 155, REQ-3 REQ-4
export default function AlbumAutoAcquireCheck({
  albumId,
  initial,
  taskEnabled,
}: Props) {
  const t = useTranslations("music.autoAcquire");
  const router = useRouter();
  const notice = useModal();
  const [value, setValue] = useState(initial);
  const [switchKey, setSwitchKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Spec 155, REQ-3
  const resetSwitch = () => setSwitchKey((key) => key + 1);

  const save = (checked: boolean) => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await setMusicAlbumAutoAcquireAction(albumId, checked);
        if ("error" in result) {
          setError(result.errorKey ? result.error : t("errorDefault"));
          if (result.errorKey === NOT_NEW_RELEASE_KEY) router.refresh();
          return;
        }
        setValue(result.album.autoAcquire);
      } catch (err) {
        console.error("Automatic download toggle failed:", err);
        setError(t("errorDefault"));
      } finally {
        resetSwitch();
      }
    });
  };

  const handleToggle = (checked: boolean) => {
    if (checked && !hasAcceptedYoutubeNotice()) {
      resetSwitch();
      notice.openModal();
      return;
    }
    save(checked);
  };

  return (
    <div className="space-y-1">
      <Switch
        key={switchKey}
        label={t("label")}
        defaultChecked={value}
        disabled={isPending}
        onChange={handleToggle}
      />
      {!taskEnabled && (
        <p className="text-theme-xs text-warning-600 dark:text-warning-500">
          {t("taskOff")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-theme-sm text-error-500">
          {error}
        </p>
      )}
      <YoutubeNoticeModal
        isOpen={notice.isOpen}
        onAccept={() => save(true)}
        onClose={notice.closeModal}
      />
    </div>
  );
}
