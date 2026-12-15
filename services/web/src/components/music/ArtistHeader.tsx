"use client";

import { type ReactNode, useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import MusicCover from "@/components/music/MusicCover";
import { artistHeaderCandidates } from "@/lib/artist-image";

type Props = {
  name: string;
  catalogName?: string | null;
  logoUrl: string | null;
  thumbUrl: string | null;
  actions: ReactNode;
  footer?: ReactNode;
  empty?: boolean;
  children: ReactNode;
};

const CARD_CLASS =
  "rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6";
const HEADING_CLASS = "text-xl font-semibold text-gray-800 dark:text-white/90";

// Spec 130, REQ-7 REQ-8 AC-2 AC-19 AC-20; Spec 154, REQ-14; Spec 169, REQ-6
export default function ArtistHeader({
  name,
  catalogName = null,
  logoUrl,
  thumbUrl,
  actions,
  footer,
  empty = false,
  children,
}: Props) {
  const { logo, thumb } = artistHeaderCandidates({ logoUrl, thumbUrl });
  const [logoFailed, setLogoFailed] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const layout = (image: ReactNode) => (
    <div className={CARD_CLASS}>
      <div className="flex flex-col gap-6 md:flex-row md:items-start">
        <div className="min-w-0 flex-1 space-y-4">
          {image}
          {children}
        </div>
        <div className="flex w-full shrink-0 flex-col items-stretch gap-3 md:w-72 lg:w-80 [&>button]:w-full [&>div]:w-full [&>div]:items-stretch [&>div>button]:w-full [&>div>button]:whitespace-nowrap [&>button]:whitespace-nowrap">
          {actions}
        </div>
      </div>
      {footer && <div className="mt-6">{footer}</div>}
    </div>
  );

  if (logo && !logoFailed) {
    return layout(
      <div className="space-y-2">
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
        <div>
          <h2 className={HEADING_CLASS}>{name}</h2>
          {catalogName && (
            <div className="text-theme-sm text-gray-500 dark:text-gray-400">
              {catalogName}
            </div>
          )}
        </div>
      </div>,
    );
  }

  if (thumb && !thumbFailed) {
    return layout(
      <div className="flex items-center gap-3">
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
          <MusicCover
            sources={[thumb]}
            alt=""
            sizes="48px"
            placeholder="artist"
            onExhausted={() => setThumbFailed(true)}
          />
        </div>
        <div>
          <h2 className={HEADING_CLASS}>{name}</h2>
          {catalogName && (
            <div className="text-theme-sm text-gray-500 dark:text-gray-400">
              {catalogName}
            </div>
          )}
        </div>
      </div>,
    );
  }

  return (
    <>
      <PageBreadcrumb pageTitle={name} />
      {!empty && layout(null)}
    </>
  );
}
