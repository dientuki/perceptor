"use client";

import { useTranslations } from "next-intl";
import Input from "@/components/form/input/InputField";
import Label from "@/components/form/Label";

const FANART_KEY_URL = "https://fanart.tv/get-an-api-key/";

interface MusicArtworkPanelProps {
  fanartClientKey: string;
}

// Spec 130, REQ-12
export default function MusicArtworkPanel({
  fanartClientKey,
}: MusicArtworkPanelProps) {
  const t = useTranslations("settings.music");

  return (
    <div>
      <Label htmlFor="fanart_client_key">{t("fanartClientKeyLabel")}</Label>
      <Input
        id="fanart_client_key"
        name="fanart_client_key"
        type="password"
        autoComplete="off"
        defaultValue={fanartClientKey}
      />
      <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
        {t.rich("fanartClientKeyHint", {
          link: (chunks) => (
            <a
              href={FANART_KEY_URL}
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
  );
}
