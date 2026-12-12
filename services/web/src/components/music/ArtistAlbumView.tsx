"use client";

import { LayoutGrid, List } from "lucide-react";
import { useTranslations } from "next-intl";
import { createContext, type ReactNode, useContext, useState } from "react";
import {
  ARTIST_VIEWS,
  type ArtistView,
  writeArtistViewCookie,
} from "@/lib/music-artist-view";

type Props = {
  initialView: ArtistView;
  children: ReactNode;
};

const ArtistAlbumViewContext = createContext<ArtistView>("grid");

export function useArtistAlbumView(): ArtistView {
  return useContext(ArtistAlbumViewContext);
}

const viewButtonClass = (active: boolean) =>
  `flex h-11 w-11 items-center justify-center rounded-lg border ${
    active
      ? "border-brand-500 bg-brand-500 text-white"
      : "border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-white/[0.05]"
  }`;

// Spec 125, REQ-13
export default function ArtistAlbumView({ initialView, children }: Props) {
  const t = useTranslations("music.artist.view");
  const [view, setView] = useState<ArtistView>(initialView);

  const change = (next: ArtistView) => {
    setView(next);
    writeArtistViewCookie(next);
  };

  return (
    <ArtistAlbumViewContext.Provider value={view}>
      <fieldset className="flex justify-end gap-1">
        <legend className="sr-only">{t("label")}</legend>
        {ARTIST_VIEWS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={view === option}
            aria-label={t(option)}
            title={t(option)}
            onClick={() => change(option)}
            className={viewButtonClass(view === option)}
          >
            {option === "grid" ? <LayoutGrid size={18} /> : <List size={18} />}
          </button>
        ))}
      </fieldset>
      {children}
    </ArtistAlbumViewContext.Provider>
  );
}
