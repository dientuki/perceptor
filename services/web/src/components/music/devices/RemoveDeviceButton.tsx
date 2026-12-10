"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { removeMusicDeviceAction } from "@/actions/music-devices";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useModal } from "@/hooks/useModal";
import { MUSIC_DEVICE_STALE_ERROR_KEYS } from "@/types/music-devices";

type Props = {
  deviceId: string;
  name: string;
};

// Spec 156, REQ-9
export default function RemoveDeviceButton({ deviceId, name }: Props) {
  const t = useTranslations("music.devices.remove");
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
      const result = await removeMusicDeviceAction(deviceId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        if (MUSIC_DEVICE_STALE_ERROR_KEYS.includes(result.errorKey ?? "")) {
          router.refresh();
        }
        return;
      }
      closeModal();
      router.refresh();
    } catch (err) {
      console.error("Device removal failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={handleOpen}>
        <Trash2 size={18} className="text-error-500" />
        {t("button")}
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
              <p
                role="alert"
                className="text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg"
              >
                {error}
              </p>
            )}
            <p className="break-words text-gray-600 dark:text-gray-300">
              {t("message", { name })}
            </p>
          </div>
          <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
            <Button size="sm" variant="outline" onClick={closeModal}>
              {t("cancel")}
            </Button>
            <Button
              size="sm"
              variant="danger"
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
