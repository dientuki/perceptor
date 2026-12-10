"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Switch from "@/components/form/switch/Switch";

interface MusicPhoneSyncPanelProps {
  phoneSyncEnabled: boolean;
  internetEnabled: boolean;
  musicEnabled: boolean;
}

// Spec 156, REQ-1 REQ-1c
export default function MusicPhoneSyncPanel({
  phoneSyncEnabled,
  internetEnabled,
  musicEnabled,
}: MusicPhoneSyncPanelProps) {
  const t = useTranslations("settings.music");
  const [phoneSync, setPhoneSync] = useState(phoneSyncEnabled);
  const [internet, setInternet] = useState(internetEnabled);

  return (
    <div className="space-y-6">
      <div>
        <Switch
          label={t("phoneSyncLabel")}
          defaultChecked={phoneSyncEnabled}
          disabled={!musicEnabled}
          onChange={setPhoneSync}
        />
        <input
          type="hidden"
          name="music_phone_sync_enabled"
          value={phoneSync ? "true" : "false"}
        />
        <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
          {t("phoneSyncHint")}
        </p>
      </div>

      <div>
        <Switch
          label={t("phoneSyncInternetLabel")}
          defaultChecked={internetEnabled}
          disabled={!musicEnabled || !phoneSync}
          onChange={setInternet}
        />
        <input
          type="hidden"
          name="music_phone_sync_internet_enabled"
          value={internet ? "true" : "false"}
        />
        <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
          {t("phoneSyncInternetHint")}
        </p>
      </div>
    </div>
  );
}
