"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import Label from "@/components/form/Label";
import LibraryTagMigrationBlock from "@/components/settings/LibraryTagMigrationBlock";
import Badge from "@/components/ui/badge/Badge";
import type { EnvironmentInfo } from "@/types/environment";
import type { LibraryTagMigration } from "@/types/library-tags";

interface EnvironmentPanelProps {
  environment: EnvironmentInfo;
  uploadEndpoint: string | null;
  webDomain: string | null;
  libraryTagMigration: LibraryTagMigration | null;
}

const EM_DASH = "—";

// Scheme-agnostic on purpose: the page's scheme decides the upload endpoint's
// scheme at request time, so only host, port and path are comparable.
function stripScheme(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

const RECREATE_COMMAND = "docker compose up -d --force-recreate";
const RECREATE_API_WEB_COMMAND = `${RECREATE_COMMAND} api web`;

// Spec 055, REQ-10
export default function EnvironmentPanel({
  environment,
  uploadEndpoint,
  webDomain,
  libraryTagMigration,
}: EnvironmentPanelProps) {
  const t = useTranslations("settings.environment");
  const { useTraefik, useHttps, domain, endpoints, expectedUploadEndpoint } =
    environment;

  // Spec 080, REQ-6 AC-9
  const [installable, setInstallable] = useState<boolean | null>(null);

  useEffect(() => {
    setInstallable(window.isSecureContext && "serviceWorker" in navigator);
  }, []);

  // Spec 055, REQ-6
  const uploadConsistent =
    useTraefik && expectedUploadEndpoint !== null
      ? uploadEndpoint !== null &&
        stripScheme(expectedUploadEndpoint) === stripScheme(uploadEndpoint)
      : null;

  // Spec 055, REQ-7
  const domainsDisagree =
    domain !== null && webDomain !== null && domain !== webDomain;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label>{t("versionLabel")}</Label>
        <p className="text-gray-700 dark:text-gray-300">
          {environment.perceptorVersion ?? EM_DASH}
        </p>
      </div>

      <div className="space-y-2">
        <Label>{t("routingModeLabel")}</Label>
        <div>
          <Badge color={useTraefik ? "success" : "light"}>
            {useTraefik ? t("routingEnabled") : t("routingDisabled")}
          </Badge>
        </div>
      </div>

      <div className="space-y-2">
        <Label>{t("httpsLabel")}</Label>
        <div>
          <Badge color={useHttps ? "success" : "light"}>
            {useHttps ? t("httpsEnabled") : t("httpsDisabled")}
          </Badge>
          {useHttps && (
            <a
              href="/ca.crt"
              download
              className="ml-3 text-brand-500 hover:underline"
            >
              {t("caDownload")}
            </a>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>{t("installableLabel")}</Label>
        <div>
          <Badge color={installable ? "success" : "light"}>
            {installable
              ? t("installableAvailable")
              : t("installableUnavailable")}
          </Badge>
        </div>
      </div>

      <div className="space-y-2">
        <Label>{t("domainLabel")}</Label>
        <div className="flex flex-wrap items-center gap-2 text-gray-700 dark:text-gray-300">
          <span>{domain ?? t("domainNotSet")}</span>
          {!useTraefik && (
            <span className="text-gray-500 dark:text-gray-400">
              {t("domainNotInEffect")}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label>{t("endpointsLabel")}</Label>
        <div className="space-y-2">
          {endpoints.map((endpoint) => (
            <div
              key={endpoint.id}
              className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 dark:border-gray-800"
            >
              <span className="font-medium text-gray-800 dark:text-white/90">
                {t.has(`serviceNames.${endpoint.id}`)
                  ? t(`serviceNames.${endpoint.id}`)
                  : endpoint.id}
              </span>
              <span className="text-gray-500 dark:text-gray-400">
                {t("portLabel")}: {endpoint.port ?? EM_DASH}
              </span>
              <span className="text-gray-500 dark:text-gray-400">
                {endpoint.url ?? t("urlNotDerivable")}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Spec 126, NFR-5 */}
      <div className="space-y-2">
        <Label>{t("ytDlpLabel")}</Label>
        <p className="text-gray-700 dark:text-gray-300">
          {environment.ytDlpVersion ?? t("ytDlpUnknown")}
        </p>
      </div>

      <div className="space-y-2">
        <Label>{t("uploadEndpointLabel")}</Label>
        <div className="flex flex-wrap items-center gap-3 text-gray-700 dark:text-gray-300">
          <span>{uploadEndpoint ?? t("uploadEndpointNotConfigured")}</span>
          {uploadConsistent !== null && (
            <Badge color={uploadConsistent ? "success" : "error"}>
              {uploadConsistent
                ? t("uploadConsistent")
                : t("uploadInconsistent")}
            </Badge>
          )}
        </div>
        {uploadConsistent === false && expectedUploadEndpoint !== null && (
          <p className="text-gray-500 dark:text-gray-400">
            {t("uploadExpectedValue", { value: expectedUploadEndpoint })}
          </p>
        )}
      </div>

      {domainsDisagree && (
        <div className="rounded-lg bg-warning-50 p-3 text-warning-600 dark:bg-warning-500/15 dark:text-orange-400">
          {t("domainDisagreement", {
            apiDomain: domain ?? "",
            webDomain: webDomain ?? "",
          })}
          <br />
          <code>{RECREATE_API_WEB_COMMAND}</code>
        </div>
      )}

      <div className="space-y-2">
        <Label>{t("howToChangeLabel")}</Label>
        <p className="text-gray-700 dark:text-gray-300">
          {t("howToChangeDescription")}
        </p>
        <ul className="list-inside list-disc text-gray-700 dark:text-gray-300">
          <li>USE_TRAEFIK</li>
          <li>DOMAIN</li>
          <li>USE_HTTPS</li>
          <li>COMPOSE_PROFILES</li>
          <li>PUBLIC_UPLOAD_URL</li>
        </ul>
        <p className="text-gray-500 dark:text-gray-400">
          {t("howToChangeRecreate")}
        </p>
        <code>{RECREATE_COMMAND}</code>
      </div>

      {!useTraefik && (
        <div className="space-y-2">
          <Label>{t("hostGuidanceLabel")}</Label>
          <p className="text-gray-700 dark:text-gray-300">
            {t("hostGuidanceDescription")}
          </p>
        </div>
      )}

      {/* Spec 123, REQ-12 */}
      <LibraryTagMigrationBlock migration={libraryTagMigration} />
    </div>
  );
}
