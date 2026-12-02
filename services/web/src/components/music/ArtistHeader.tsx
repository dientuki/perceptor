"use client";

import { useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import MusicCover from "@/components/music/MusicCover";
import { artistHeaderCandidates } from "@/lib/artist-image";

type Props = {
  name: string;
  logoUrl: string | null;
  thumbUrl: string | null;
};

const HEADING_CLASS = "text-xl font-semibold text-gray-800 dark:text-white/90";

// Spec 130, REQ-7 REQ-8 AC-2
export default function ArtistHeader({ name, logoUrl, thumbUrl }: Props) {
  const { logo, thumb } = artistHeaderCandidates({ logoUrl, thumbUrl });
  const [logoFailed, setLogoFailed] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  if (logo && !logoFailed) {
    return (
      <div className="mb-6">
        <h2 className="sr-only">{name}</h2>
        <div className="relative h-20 w-72 max-w-full">
          <MusicCover
            sources={[logo]}
            alt={name}
            sizes="288px"
            placeholder="artist"
            align="left"
            onExhausted={() => setLogoFailed(true)}
          />
        </div>
      </div>
    );
  }

  if (thumb && !thumbFailed) {
    return (
      <div className="mb-6 flex items-center gap-3">
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
          <MusicCover
            sources={[thumb]}
            alt=""
            sizes="48px"
            placeholder="artist"
            onExhausted={() => setThumbFailed(true)}
          />
        </div>
        <h2 className={HEADING_CLASS}>{name}</h2>
      </div>
    );
  }

  return <PageBreadcrumb pageTitle={name} />;
}
