import Image from "next/image";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import CopyTextButton from "@/components/music/devices/CopyTextButton";

type Props = {
  deviceId: string | null;
  qrSvg: string | null;
  address: string;
};

const SYNCTHING_FORK_URL =
  "https://play.google.com/store/apps/details?id=com.github.catfriend1.syncthingandroid";

const CODE_CLASS =
  "min-w-0 break-all rounded-lg bg-gray-100 px-3 py-2 font-mono text-theme-sm text-gray-800 dark:bg-white/[0.05] dark:text-white/90";

// Spec 156, REQ-2
export default async function ServerDeviceCard({
  deviceId,
  qrSvg,
  address,
}: Props) {
  const t = await getTranslations("music.devices.server");

  const link = (chunks: ReactNode) => (
    <a
      href={SYNCTHING_FORK_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="text-brand-500 hover:underline"
    >
      {chunks}
    </a>
  );

  return (
    <section className="space-y-5 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-white/[0.03] lg:p-6">
      <h3 className="text-lg font-semibold text-gray-800 dark:text-white/90">
        {t("title")}
      </h3>

      {deviceId && qrSvg ? (
        <div className="flex flex-col items-start gap-4 sm:flex-row">
          <Image
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg)}`}
            alt={t("qrLabel")}
            width={192}
            height={192}
            unoptimized
            className="shrink-0 rounded-lg bg-white"
          />
          <div className="min-w-0 space-y-2">
            <p className="font-medium text-gray-700 dark:text-gray-400">
              {t("idLabel")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className={CODE_CLASS}>{deviceId}</code>
              <CopyTextButton value={deviceId} />
            </div>
          </div>
        </div>
      ) : (
        <p
          role="alert"
          className="rounded-lg bg-warning-50 p-3 text-warning-600 dark:bg-warning-500/10"
        >
          {t("unreachable")}
        </p>
      )}

      <div className="space-y-2">
        <h4 className="font-medium text-gray-800 dark:text-white/90">
          {t("stepsTitle")}
        </h4>
        <ol className="list-decimal space-y-2 pl-5 text-gray-600 dark:text-gray-300">
          <li>{t.rich("stepInstall", { link })}</li>
          <li>{t("stepAddDevice")}</li>
          <li>
            {t("stepAddress")}
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <code className={CODE_CLASS}>{address}</code>
              <CopyTextButton value={address} />
            </div>
            <p className="mt-1 text-theme-sm text-gray-500 dark:text-gray-400">
              {t("addressHint")}
            </p>
          </li>
          <li>{t("stepLink")}</li>
          <li>{t("stepAcceptFolder")}</li>
          <li>{t("stepPermission")}</li>
        </ol>
      </div>
    </section>
  );
}
