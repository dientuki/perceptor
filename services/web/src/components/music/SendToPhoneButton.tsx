"use client";

import { ChevronDown, Send, Smartphone, TrashLeaf } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import {
  addMusicDeviceRuleAction,
  removeMusicDeviceRuleAction,
} from "@/actions/music-devices";
import Checkbox from "@/components/form/input/Checkbox";
import Button from "@/components/ui/button/Button";
import {
  MUSIC_DEVICE_STALE_ERROR_KEYS,
  type MusicDeviceChoice,
  type MusicDeviceRuleKind,
} from "@/types/music-devices";

type Props = {
  kind: Exclude<MusicDeviceRuleKind, "ALL">;
  targetId: string;
  deviceIds: number[];
  devices: MusicDeviceChoice[];
  className?: string;
};

// Spec 156, REQ-5
export default function SendToPhoneButton({
  kind,
  targetId,
  deviceIds,
  devices,
  className,
}: Props) {
  const t = useTranslations("music.sendToPhone");
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const holds = (device: MusicDeviceChoice) =>
    deviceIds.includes(Number(device.id));

  const toggle = (device: MusicDeviceChoice, send: boolean) => {
    setError(null);
    const rule = device.rules.find(
      (candidate) =>
        candidate.kind === kind && candidate.targetId === String(targetId),
    );

    if (!send && !rule) {
      router.refresh();
      return;
    }

    startTransition(async () => {
      try {
        const result =
          !send && rule
            ? await removeMusicDeviceRuleAction(rule.id)
            : await addMusicDeviceRuleAction(device.id, kind, String(targetId));
        if ("error" in result) {
          setError(result.error);
          if (MUSIC_DEVICE_STALE_ERROR_KEYS.includes(result.errorKey ?? "")) {
            router.refresh();
          }
          return;
        }
        router.refresh();
      } catch (err) {
        console.error("Send to phone toggle failed:", err);
        setError(t("errorDefault"));
      }
    });
  };

  const single = devices.length === 1 ? devices[0] : null;
  // Spec 156, REQ-4
  const receivingAll =
    kind === "PLAYLIST"
      ? []
      : devices.filter((device) =>
          device.rules.some((rule) => rule.kind === "ALL"),
        );

  const singleLabel = (device: MusicDeviceChoice) => {
    if (isPending) return holds(device) ? t("removing") : t("sending");
    return holds(device) ? t("remove") : t("send");
  };

  // Spec 156, REQ-4
  const coveredByAll = (device: MusicDeviceChoice) =>
    receivingAll.some((candidate) => candidate.id === device.id) &&
    !device.rules.some(
      (rule) => rule.kind === kind && rule.targetId === String(targetId),
    );

  const singleHint = (device: MusicDeviceChoice) => {
    if (holds(device) && coveredByAll(device)) {
      return t("allHint", { name: device.name });
    }
    return holds(device)
      ? t("removeHint", { name: device.name })
      : t("sendHint", { name: device.name });
  };

  return (
    <div className="flex flex-col gap-2">
      {devices.length === 0 && (
        <Link
          href="/music/devices"
          className={`inline-flex items-center justify-center gap-2 rounded-lg bg-white px-4 py-3 text-base font-medium text-gray-700 ring-1 ring-inset ring-gray-300 transition hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-400 dark:ring-gray-700 dark:hover:bg-white/[0.03] dark:hover:text-gray-300 max-md:min-h-11 ${className ?? ""}`}
        >
          <Smartphone size={18} className="shrink-0" />
          {t("noDevices")}
        </Link>
      )}
      {single && (
        <Button
          size="sm"
          variant="outline"
          disabled={isPending || (holds(single) && coveredByAll(single))}
          onClick={() => toggle(single, !holds(single))}
          className={className}
          title={singleHint(single)}
          startIcon={
            holds(single) ? <TrashLeaf size={18} /> : <Send size={18} />
          }
        >
          {singleLabel(single)}
        </Button>
      )}
      {devices.length > 1 && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => setIsOpen((open) => !open)}
          className={className}
          startIcon={<Send size={18} />}
          endIcon={
            <ChevronDown size={18} className={isOpen ? "rotate-180" : ""} />
          }
        >
          {t("send")}
        </Button>
      )}
      {devices.length > 1 && isOpen && (
        <fieldset className="rounded-lg border border-gray-200 p-3 text-left dark:border-gray-800">
          <legend className="px-1 text-theme-sm text-gray-500 dark:text-gray-400">
            {t("menuTitle")}
          </legend>
          <div className="space-y-2">
            {devices.map((device) => (
              <Checkbox
                key={device.id}
                label={device.name}
                checked={holds(device)}
                disabled={isPending}
                onChange={(checked) => toggle(device, checked)}
              />
            ))}
          </div>
        </fieldset>
      )}
      {devices.length > 1 &&
        receivingAll.map((device) => (
          <p
            key={device.id}
            className="text-theme-xs text-gray-500 dark:text-gray-400"
          >
            {t("allHint", { name: device.name })}
          </p>
        ))}
      {error && (
        <p role="alert" className="text-theme-sm text-error-500">
          {error}
        </p>
      )}
    </div>
  );
}
