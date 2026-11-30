"use client";

import { Disc3 } from "lucide-react";
import Image from "next/image";
import { useState } from "react";

type Props = {
  src: string | null;
  alt: string;
  sizes: string;
  unoptimized?: boolean;
};

// Spec 125, NFR-6
export default function MusicCover({
  src,
  alt,
  sizes,
  unoptimized = false,
}: Props) {
  const [failed, setFailed] = useState<string | null>(null);

  if (!src || failed === src) {
    return (
      <span
        role="img"
        aria-label={alt}
        className="flex h-full w-full items-center justify-center text-gray-400 dark:text-gray-500"
      >
        <Disc3 className="h-1/3 w-1/3" strokeWidth={1.5} />
      </span>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes={sizes}
      unoptimized={unoptimized}
      onError={() => setFailed(src)}
      className="object-cover transition-transform duration-300 group-hover:scale-105"
    />
  );
}
