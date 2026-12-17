"use client";

import { Disc3, MicVocal } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import type { ImageCandidate } from "@/lib/artist-image";

const PLACEHOLDERS = { disc: Disc3, artist: MicVocal } as const;

const FIT_CLASS = { cover: "object-cover", contain: "object-contain" } as const;

const ALIGN_CLASS = { center: "object-center", left: "object-left" } as const;

type Props = {
  src?: string | null;
  sources?: ImageCandidate[];
  alt: string;
  sizes: string;
  unoptimized?: boolean;
  placeholder?: keyof typeof PLACEHOLDERS;
  align?: keyof typeof ALIGN_CLASS;
  onExhausted?: () => void;
};

// Spec 125, NFR-6; Spec 130, REQ-6 REQ-8
export default function MusicCover({
  src = null,
  sources,
  alt,
  sizes,
  unoptimized = false,
  placeholder = "disc",
  align = "center",
  onExhausted,
}: Props) {
  const [failed, setFailed] = useState<string[]>([]);
  const candidates: ImageCandidate[] =
    sources ?? (src ? [{ src, fit: "cover" }] : []);
  const remaining = candidates.filter(
    (candidate) => !failed.includes(candidate.src),
  );
  const current = remaining[0];

  if (!current) {
    const Icon = PLACEHOLDERS[placeholder];
    return (
      <span
        role="img"
        aria-label={alt}
        className="flex h-full w-full items-center justify-center text-gray-400 dark:text-gray-500"
      >
        <Icon className="h-1/3 w-1/3" strokeWidth={1.5} />
      </span>
    );
  }

  return (
    <Image
      key={current.src}
      src={current.src}
      alt={alt}
      fill
      sizes={sizes}
      // Spec 174, REQ-8
      unoptimized={unoptimized || current.src.startsWith("/")}
      onError={() => {
        setFailed((previous) => [...previous, current.src]);
        if (remaining.length === 1) onExhausted?.();
      }}
      className={`${FIT_CLASS[current.fit]} ${ALIGN_CLASS[align]} transition-transform duration-300 group-hover:scale-105`}
    />
  );
}
