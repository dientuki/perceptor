"use client";

import { Disc3, ListMusic } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";

type Props = {
  isOpen: boolean;
  onPick: (asAlbum: boolean) => void;
  onClose: () => void;
};

const OPTION_CLASS =
  "flex w-full items-center gap-4 rounded-xl border border-gray-200 p-4 text-left hover:border-brand-500 hover:bg-gray-50 dark:border-gray-800 dark:hover:border-brand-500 dark:hover:bg-white/[0.03]";

// Spec 161, REQ-19 AC-27
export default function YoutubeListKindModal({
  isOpen,
  onPick,
  onClose,
}: Props) {
  const t = useTranslations("music.playlists.listKind");
  const options = [
    { key: "record", asAlbum: true, Icon: Disc3 },
    { key: "playlist", asAlbum: false, Icon: ListMusic },
  ] as const;

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="max-w-[540px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 text-2xl font-semibold text-gray-800 dark:text-white/90">
            {t("title")}
          </h4>
        </div>
        <div className="space-y-3 px-2">
          {options.map(({ key, asAlbum, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => onPick(asAlbum)}
              className={OPTION_CLASS}
            >
              <Icon className="size-6 shrink-0 text-brand-500" />
              <span>
                <span className="block font-medium text-gray-800 dark:text-white/90">
                  {t(`${key}.label`)}
                </span>
                <span className="block text-gray-500 dark:text-gray-400">
                  {t(`${key}.description`)}
                </span>
              </span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
