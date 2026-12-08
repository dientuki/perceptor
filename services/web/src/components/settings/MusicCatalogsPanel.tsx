"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import Input from "@/components/form/input/InputField";
import Label from "@/components/form/Label";
import Switch from "@/components/form/switch/Switch";
import Badge from "@/components/ui/badge/Badge";

// https://www.discogs.com/settings/developers
const DISCOGS_TOKEN_URL = "https://www.discogs.com/settings/developers";

interface MusicCatalogsPanelProps {
  discogsTokenStored: boolean;
  discogsEnabled: boolean;
  itunesEnabled: boolean;
}

// Spec 140, REQ-2 REQ-3 NFR-6
export default function MusicCatalogsPanel({
  discogsTokenStored,
  discogsEnabled,
  itunesEnabled,
}: MusicCatalogsPanelProps) {
  const t = useTranslations("settings.music");
  const [discogs, setDiscogs] = useState(discogsEnabled);
  const [itunes, setItunes] = useState(itunesEnabled);

  return (
    <div className="space-y-6">
      <div>
        <Switch
          label={t("itunesEnabledLabel")}
          defaultChecked={itunesEnabled}
          onChange={setItunes}
        />
        <input
          type="hidden"
          name="music_catalog_itunes_enabled"
          value={itunes ? "true" : "false"}
        />
      </div>
      <div>
        <Switch
          label={t("discogsEnabledLabel")}
          defaultChecked={discogsEnabled}
          onChange={setDiscogs}
        />
        <input
          type="hidden"
          name="music_catalog_discogs_enabled"
          value={discogs ? "true" : "false"}
        />
      </div>
      <div>
        <Label htmlFor="discogs_token">{t("discogsTokenLabel")}</Label>
        <div className="mb-1.5">
          <Badge color={discogsTokenStored ? "success" : "light"}>
            {discogsTokenStored
              ? t("discogsTokenStored")
              : t("discogsTokenMissing")}
          </Badge>
        </div>
        <Input
          id="discogs_token"
          name="discogs_token"
          type="password"
          autoComplete="off"
        />
        <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
          {t.rich("discogsTokenHint", {
            link: (chunks) => (
              <a
                href={DISCOGS_TOKEN_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-brand-500 underline hover:text-brand-600 dark:text-brand-400"
              >
                {chunks}
              </a>
            ),
          })}
        </p>
      </div>
    </div>
  );
}
