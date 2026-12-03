"use client";

import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { acceptYoutubeNotice } from "@/lib/youtube-notice";

type Props = {
  isOpen: boolean;
  onAccept: () => void;
  onClose: () => void;
};

// Spec 126, REQ-15 AC-22
export default function YoutubeNoticeModal({
  isOpen,
  onAccept,
  onClose,
}: Props) {
  const t = useTranslations("music.notice");

  const handleAccept = () => {
    acceptYoutubeNotice();
    onClose();
    onAccept();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="max-w-[540px] m-4">
      <div className="relative w-full p-4 overflow-y-auto bg-white no-scrollbar rounded-3xl dark:bg-gray-900 lg:p-11">
        <div className="px-2 pr-14">
          <h4 className="mb-6 flex items-center gap-2 text-2xl font-semibold text-gray-800 dark:text-white/90">
            <TriangleAlert className="size-6 text-warning-500" />
            {t("title")}
          </h4>
        </div>
        <div className="px-2">
          <p className="text-gray-600 dark:text-gray-300">{t("body")}</p>
        </div>
        <div className="flex items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" type="button" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button size="sm" type="button" onClick={handleAccept}>
            {t("accept")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
