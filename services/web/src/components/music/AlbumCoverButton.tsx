"use client";

import { ImageUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { setMusicAlbumCover } from "@/actions/music-album-cover";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useModal } from "@/hooks/useModal";

type Props = {
  albumId: string;
  coverUploaded: boolean;
  busy: boolean;
  className?: string;
};

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_SKEW = 5;
const MIN_SIDE = 150;

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function readDimensions(
  file: File,
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    image.src = url;
  });
}

// Spec 174, REQ-8 REQ-10 REQ-12
export default function AlbumCoverButton({
  albumId,
  coverUploaded,
  busy,
  className,
}: Props) {
  const t = useTranslations("music.cover");
  const router = useRouter();
  const { isOpen, openModal, closeModal } = useModal();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const close = () => {
    setFile(null);
    setError(null);
    setConfirmReset(false);
    closeModal();
  };

  const handlePick = async (picked: File | null) => {
    setError(null);
    setFile(null);
    if (!picked) return;
    if (picked.size > MAX_BYTES) {
      setError(t("tooLarge"));
      return;
    }
    const size = await readDimensions(picked);
    if (!size) {
      setError(t("notImage"));
      return;
    }
    if (Math.abs(size.width - size.height) > MAX_SKEW) {
      setError(t("notSquare", { width: size.width, height: size.height }));
      return;
    }
    const side = Math.min(size.width, size.height);
    if (side < MIN_SIDE) {
      setError(t("tooSmall", { side }));
      return;
    }
    setFile(picked);
  };

  const submit = async (content: File | null) => {
    setIsPending(true);
    setError(null);
    try {
      const base64 = content
        ? toBase64(new Uint8Array(await content.arrayBuffer()))
        : null;
      const result = await setMusicAlbumCover(albumId, base64);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      close();
      router.refresh();
    } catch (err) {
      console.error("Error al cambiar la portada:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      <div className="space-y-1">
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={openModal}
          className={className}
        >
          <ImageUp size={18} />
          {t("button")}
        </Button>
        {coverUploaded && (
          <p className="text-theme-sm text-gray-500 dark:text-gray-400">
            {t("uploadedHint")}
          </p>
        )}
      </div>
      {isOpen && (
        <Modal isOpen onClose={close} className="max-w-[560px] m-4">
          <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
            <div className="px-2 pr-14">
              <h4 className="mb-4 text-2xl font-semibold text-gray-800 dark:text-white/90">
                {t("title")}
              </h4>
            </div>
            <div className="px-2 space-y-5">
              <p className="text-base text-gray-600 dark:text-gray-400">
                {t("description")}
              </p>
              {error && (
                <p role="alert" className={ERROR_CLASS}>
                  {error}
                </p>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={isPending}
                onChange={(e) => handlePick(e.target.files?.[0] ?? null)}
                className="block w-full text-base text-gray-700 dark:text-gray-300"
              />
              {confirmReset && (
                <div className="space-y-3 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                  <p className="text-base text-gray-700 dark:text-gray-300">
                    {t("resetConfirm")}
                  </p>
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isPending}
                      onClick={() => setConfirmReset(false)}
                    >
                      {t("cancel")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={isPending}
                      onClick={() => submit(null)}
                    >
                      {t("resetConfirmButton")}
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  {coverUploaded && !confirmReset && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isPending}
                      onClick={() => setConfirmReset(true)}
                    >
                      {t("reset")}
                    </Button>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={close}
                  >
                    {t("cancel")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={isPending || !file}
                    onClick={() => submit(file)}
                  >
                    {isPending ? t("uploading") : t("upload")}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
