"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import Button from "@/components/ui/button/Button";

// Spec 156, REQ-10
export default function RefreshDevicesButton() {
  const t = useTranslations("music.devices");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={isPending}
      onClick={() => startTransition(() => router.refresh())}
    >
      <RefreshCw size={18} className={isPending ? "animate-spin" : ""} />
      {t("refresh")}
    </Button>
  );
}
