"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Switch from "@/components/form/switch/Switch";

interface MusicTorrentFallbackPanelProps {
  torrentFallbackEnabled: boolean;
  musicEnabled: boolean;
}

// Spec 131, REQ-10
export default function MusicTorrentFallbackPanel({
  torrentFallbackEnabled,
  musicEnabled,
}: MusicTorrentFallbackPanelProps) {
  const t = useTranslations("settings.music");
  const [fallback, setFallback] = useState(torrentFallbackEnabled);

  return (
    <div>
      <Switch
        label={t("torrentFallbackLabel")}
        defaultChecked={torrentFallbackEnabled}
        disabled={!musicEnabled}
        onChange={setFallback}
      />
      <input
        type="hidden"
        name="music_torrent_fallback_enabled"
        value={fallback ? "true" : "false"}
      />
      <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
        {t("torrentFallbackHint")}
      </p>
    </div>
  );
}
