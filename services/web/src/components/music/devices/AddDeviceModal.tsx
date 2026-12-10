"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { addMusicDeviceAction } from "@/actions/music-devices";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { useModal } from "@/hooks/useModal";

const INPUT_CLASS =
  "h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30 dark:focus:border-brand-800";

const LABEL_CLASS =
  "mb-1.5 block text-base font-medium text-gray-700 dark:text-gray-400";

// Spec 156, REQ-3 AC-3
export default function AddDeviceModal() {
  const t = useTranslations("music.devices.add");
  const router = useRouter();
  const { isOpen, openModal, closeModal } = useModal();
  const [name, setName] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  const handleOpen = () => {
    setName("");
    setDeviceId("");
    setError(null);
    openModal();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsPending(true);
    setError(null);
    try {
      const result = await addMusicDeviceAction(name, deviceId);
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        return;
      }
      closeModal();
      router.refresh();
    } catch (err) {
      console.error("Linking the device failed:", err);
      setError(t("errorDefault"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <>
      <Button size="sm" onClick={handleOpen}>
        <Plus size={18} />
        {t("button")}
      </Button>
      <Modal isOpen={isOpen} onClose={closeModal} className="max-w-[560px] m-4">
        <form
          onSubmit={handleSubmit}
          className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11"
        >
          <div className="px-2 pr-14">
            <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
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
            <div>
              <label htmlFor="music-device-name" className={LABEL_CLASS}>
                {t("nameLabel")}
              </label>
              <input
                id="music-device-name"
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("namePlaceholder")}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="music-device-id" className={LABEL_CLASS}>
                {t("idLabel")}
              </label>
              <input
                id="music-device-id"
                type="text"
                value={deviceId}
                onChange={(event) => setDeviceId(event.target.value)}
                placeholder={t("idPlaceholder")}
                autoComplete="off"
                spellCheck={false}
                className={`${INPUT_CLASS} font-mono`}
              />
              <p className="mt-1.5 text-theme-sm text-gray-500 dark:text-gray-400">
                {t("idHint")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
            <Button size="sm" variant="outline" onClick={closeModal}>
              {t("cancel")}
            </Button>
            <Button size="sm" type="submit" disabled={isPending}>
              {isPending ? t("submitting") : t("submit")}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
