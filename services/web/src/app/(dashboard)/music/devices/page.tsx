import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import QRCode from "qrcode";
import { getMediaCapabilities } from "@/actions/media";
import { getMusicDevices, getMusicSyncServer } from "@/actions/music-devices";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import AddDeviceModal from "@/components/music/devices/AddDeviceModal";
import DeviceCard from "@/components/music/devices/DeviceCard";
import RefreshDevicesButton from "@/components/music/devices/RefreshDevicesButton";
import ServerDeviceCard from "@/components/music/devices/ServerDeviceCard";

const DEFAULT_SYNC_PORT = "22000";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("music.devices");

  return {
    title: t("metadataTitle"),
    description: t("metadataDescription"),
  };
}

// Spec 156, REQ-2
async function syncAddress(): Promise<string> {
  const headerStore = await headers();
  const host =
    headerStore.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    headerStore.get("host") ||
    "localhost";
  const { hostname } = new URL(`http://${host}`);
  return `tcp://${hostname}:${process.env.SYNCTHING_PORT || DEFAULT_SYNC_PORT}`;
}

// Spec 156, REQ-1 REQ-2 REQ-10
export default async function MusicDevicesPage() {
  const capabilities = await getMediaCapabilities();

  if (!capabilities.phoneSyncAvailable) {
    notFound();
  }

  const [devices, server, address, t] = await Promise.all([
    getMusicDevices(),
    getMusicSyncServer(),
    syncAddress(),
    getTranslations("music.devices"),
  ]);

  if (devices === null || server === null) {
    notFound();
  }

  const qrSvg = server.deviceId
    ? await QRCode.toString(server.deviceId, { type: "svg", margin: 2 })
    : null;

  const serverCard = (
    <ServerDeviceCard
      deviceId={server.reachable ? server.deviceId : null}
      qrSvg={server.reachable ? qrSvg : null}
      address={address}
    />
  );

  return (
    <div>
      <PageBreadcrumb pageTitle={t("title")}>
        <RefreshDevicesButton />
        <AddDeviceModal />
      </PageBreadcrumb>
      <div className="space-y-6">
        <p className="text-gray-600 dark:text-gray-300">{t("description")}</p>
        {devices.length === 0 ? (
          <>
            <div className="rounded-xl border border-dashed border-gray-300 p-6 text-center dark:border-gray-700">
              <p className="font-medium text-gray-800 dark:text-white/90">
                {t("empty.title")}
              </p>
              <p className="mt-1 text-gray-500 dark:text-gray-400">
                {t("empty.body")}
              </p>
            </div>
            {serverCard}
          </>
        ) : (
          <>
            {devices.map((device) => (
              <DeviceCard key={device.id} device={device} />
            ))}
            {serverCard}
          </>
        )}
      </div>
    </div>
  );
}
