"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import {
  removeMusicAlbumAction,
  removeMusicArtistAction,
} from "@/actions/music";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useModal } from "@/hooks/useModal";

type Props = {
  kind: "artist" | "album";
  id: string;
  title: string;
  className?: string;
};

const ERROR_CLASS =
  "text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg";

// Spec 125, REQ-16
export default function RemoveMusicButton({
  kind,
  id,
  title,
  className,
}: Props) {
  const t = useTranslations("music.remove");
  const router = useRouter();
  const { isOpen, openModal, closeModal } = useModal();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const handleOpen = () => {
    setError(null);
    openModal();
  };

  const handleConfirm = async () => {
    setIsPending(true);
    setError(null);
    try {
      const result =
        kind === "artist"
          ? await removeMusicArtistAction(id)
          : await removeMusicAlbumAction(id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      closeModal();
      router.push("/music");
    } finally {
      setIsPending(false);
    }
  };

  const bold = (chunks: ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={handleOpen}
        className={className}
      >
        <Trash2 size={18} className="text-error-500" />
        {kind === "artist" ? t("artistButton") : t("albumButton")}
      </Button>
      <Modal isOpen={isOpen} onClose={closeModal} className="max-w-[500px] m-4">
        <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
          <div className="px-2 pr-14">
            <h4 className="mb-6 flex items-center gap-2 text-2xl font-semibold text-gray-800 dark:text-white/90">
              <Trash2 className="size-6 text-error-500" />
              {t("title")}
            </h4>
          </div>
          <div className="px-2 space-y-5">
            {error && (
              <p role="alert" className={ERROR_CLASS}>
                {error}
              </p>
            )}
            <p className="text-gray-600 dark:text-gray-300">
              {t.rich(kind === "artist" ? "messageArtist" : "messageAlbum", {
                target: title,
                b: bold,
              })}
            </p>
          </div>
          <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={closeModal}
            >
              {t("cancel")}
            </Button>
            <Button
              size="sm"
              variant="danger"
              type="button"
              disabled={isPending}
              onClick={handleConfirm}
            >
              {isPending ? t("removing") : t("confirm")}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
