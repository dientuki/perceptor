"use client";

import { Pencil, RefreshCw, Smartphone } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  addMusicDeviceRuleAction,
  rebuildMusicDeviceAction,
  removeMusicDeviceRuleAction,
  renameMusicDeviceAction,
} from "@/actions/music-devices";
import RemoveDeviceButton from "@/components/music/devices/RemoveDeviceButton";
import Button from "@/components/ui/button/Button";
import { useDateMonthFirst } from "@/context/DateFormatContext";
import { formatBytes, formatDateTime } from "@/lib/format";
import { type ErrorTranslator, translateErrorKey } from "@/lib/graphql-error";
import {
  MUSIC_DEVICE_STALE_ERROR_KEYS,
  type MusicDevice,
  type MusicDeviceActionResult,
  type MusicDeviceRule,
} from "@/types/music-devices";

type Props = {
  device: MusicDevice;
};

const SECTION_TITLE_CLASS = "font-medium text-gray-800 dark:text-white/90";
const MUTED_CLASS = "text-theme-sm text-gray-500 dark:text-gray-400";

// Spec 156, REQ-5
function ruleTarget(rule: MusicDeviceRule) {
  if (rule.artist) {
    return {
      href: `/music/artists/${rule.artist.id}`,
      label: rule.artist.name,
    };
  }
  if (rule.album) {
    return {
      href: `/music/albums/${rule.album.id}`,
      label: `${rule.album.title} — ${rule.album.artist.name}`,
    };
  }
  if (rule.playlist) {
    return {
      href: `/music/playlists/${rule.playlist.id}`,
      label: rule.playlist.name,
    };
  }
  return null;
}

// Spec 156, REQ-4 REQ-7 REQ-10
export default function DeviceCard({ device }: Props) {
  const t = useTranslations("music.devices.card");
  const tErrors = useTranslations("errors");
  const router = useRouter();
  const monthFirst = useDateMonthFirst();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState<string | null>(null);
  // Spec 096, REQ-7a NFR-2
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const allRule = device.rules.find((rule) => rule.kind === "ALL");
  const listedRules = device.rules.filter((rule) => rule.kind !== "ALL");
  const { syncStatus } = device;

  const run = async (
    key: string,
    action: () => Promise<MusicDeviceActionResult>,
    onSuccess?: () => void,
  ) => {
    setPending(key);
    setError(null);
    try {
      const result = await action();
      if ("error" in result) {
        setError(result.error || t("errorDefault"));
        if (MUSIC_DEVICE_STALE_ERROR_KEYS.includes(result.errorKey ?? "")) {
          router.refresh();
        }
        return;
      }
      onSuccess?.();
      router.refresh();
    } catch (err) {
      console.error("Device action failed:", err);
      setError(t("errorDefault"));
    } finally {
      setPending(null);
    }
  };

  const handleRename = (event: React.FormEvent) => {
    event.preventDefault();
    if (draftName === null) return;
    void run(
      "rename",
      () => renameMusicDeviceAction(device.id, draftName),
      () => setDraftName(null),
    );
  };

  const toggleAll = () => {
    void run("all", () =>
      allRule
        ? removeMusicDeviceRuleAction(allRule.id)
        : addMusicDeviceRuleAction(device.id, "ALL", null),
    );
  };

  const dated = (iso: string) =>
    mounted ? formatDateTime(iso, monthFirst) : "…";

  return (
    <section className="space-y-5 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          {draftName === null ? (
            <div className="flex flex-wrap items-center gap-3">
              <h3 className="flex min-w-0 items-center gap-2 text-lg font-semibold text-gray-800 dark:text-white/90">
                <Smartphone size={20} className="shrink-0" />
                <span className="break-all">{device.name}</span>
              </h3>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setError(null);
                  setDraftName(device.name);
                }}
              >
                <Pencil size={16} />
                {t("rename")}
              </Button>
            </div>
          ) : (
            <form
              onSubmit={handleRename}
              className="flex flex-col gap-3 sm:flex-row"
            >
              <input
                type="text"
                value={draftName}
                onChange={(event) => setDraftName(event.target.value)}
                aria-label={t("nameLabel")}
                className="h-11 w-full min-w-0 max-w-sm rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-base text-gray-800 shadow-theme-xs focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90"
              />
              <Button size="sm" type="submit" disabled={pending !== null}>
                {pending === "rename" ? t("saving") : t("save")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setError(null);
                  setDraftName(null);
                }}
              >
                {t("cancel")}
              </Button>
            </form>
          )}
          <p className={`${MUTED_CLASS} break-all`}>
            {t("deviceIdLabel")}: {device.syncthingDeviceId}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            disabled={pending !== null}
            onClick={() =>
              void run("sync", () => rebuildMusicDeviceAction(device.id))
            }
          >
            <RefreshCw size={16} />
            {pending === "sync" ? t("syncing") : t("syncNow")}
          </Button>
          <RemoveDeviceButton deviceId={device.id} name={device.name} />
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="text-base text-error-500 bg-error-50 dark:bg-error-500/10 p-3 rounded-lg"
        >
          {error}
        </p>
      )}

      <div className="space-y-3">
        <h4 className={SECTION_TITLE_CLASS}>{t("rulesTitle")}</h4>
        <div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(allRule)}
            disabled={pending !== null}
            onClick={toggleAll}
            className="flex cursor-pointer items-center gap-3 font-medium text-gray-700 disabled:cursor-not-allowed disabled:opacity-50 max-md:min-h-11 dark:text-gray-400"
          >
            <span
              className={`relative block h-6 w-11 shrink-0 rounded-full transition ${
                allRule ? "bg-brand-500" : "bg-gray-200 dark:bg-white/10"
              }`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-theme-sm transition-transform ${
                  allRule ? "translate-x-full" : "translate-x-0"
                }`}
              />
            </span>
            {t("allLabel")}
          </button>
          <p className={`mt-1 ${MUTED_CLASS}`}>{t("allHint")}</p>
        </div>

        {device.rules.length === 0 && (
          <p className="text-gray-500 dark:text-gray-400">{t("noRules")}</p>
        )}

        {listedRules.length > 0 && (
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
            {listedRules.map((rule) => {
              const target = ruleTarget(rule);
              return (
                <li
                  key={rule.id}
                  className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className={MUTED_CLASS}>{t(`kind.${rule.kind}`)}</p>
                    {target && (
                      <Link
                        href={target.href}
                        className="block break-words font-medium text-brand-500 hover:underline"
                      >
                        {target.label}
                      </Link>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending !== null}
                    className="shrink-0"
                    onClick={() =>
                      void run(rule.id, () =>
                        removeMusicDeviceRuleAction(rule.id),
                      )
                    }
                  >
                    {pending === rule.id ? t("removingRule") : t("removeRule")}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1 text-gray-600 dark:text-gray-300">
          <h4 className={SECTION_TITLE_CLASS}>{t("folderTitle")}</h4>
          <p>{t("fileCount", { count: device.fileCount })}</p>
          <p>{t("totalSize", { size: formatBytes(device.totalBytes) })}</p>
          <p>{t(`rebuild.${device.rebuildState}`)}</p>
          {device.lastErrorKey && (
            <p className="text-error-500">
              {translateErrorKey(
                tErrors as unknown as ErrorTranslator,
                device.lastErrorKey,
                undefined,
                device.lastErrorKey,
              )}
            </p>
          )}
          <p className={MUTED_CLASS}>
            {device.lastRebuiltAt
              ? t("lastRebuiltAt", { date: dated(device.lastRebuiltAt) })
              : t("neverRebuilt")}
          </p>
        </div>
        <div className="space-y-1 text-gray-600 dark:text-gray-300">
          <h4 className={SECTION_TITLE_CLASS}>{t("syncTitle")}</h4>
          {syncStatus.reachable ? (
            <>
              <p>{syncStatus.connected ? t("connected") : t("disconnected")}</p>
              <p>
                {syncStatus.completion === null
                  ? t("completionUnknown")
                  : t("completion", {
                      percent: Math.floor(syncStatus.completion),
                    })}
              </p>
              {syncStatus.needBytes !== null && (
                <p>
                  {t("needBytes", {
                    size: formatBytes(syncStatus.needBytes),
                  })}
                </p>
              )}
              <p className={MUTED_CLASS}>
                {syncStatus.lastSeenAt
                  ? t("lastSeenAt", { date: dated(syncStatus.lastSeenAt) })
                  : t("neverSeen")}
              </p>
            </>
          ) : (
            <p className="text-warning-600 dark:text-warning-400">
              {t("unreachable")}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
