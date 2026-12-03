"use client";

import { Database, Download, Loader2, Search, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import {
  addMagnetToMusicAlbumAction,
  addMagnetToMusicAlbumsAction,
  addTorrentToMusicAlbumAction,
  addTorrentToMusicAlbumsAction,
  searchMusicArtistTorrentsAction,
  searchMusicTorrentsAction,
} from "@/actions/music-torrents";
import MusicAlbumChecklist from "@/components/music/MusicAlbumChecklist";
import ReplaceMusicSourceModal from "@/components/music/ReplaceMusicSourceModal";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { formatBytes } from "@/lib/format";
import type { MusicTorrentResult } from "@/types/indexer";
import type {
  MusicAcquireAlbumsResult,
  MusicAcquireResult,
  MusicTorrentSearchResult,
} from "@/types/music";

export type MusicTorrentTarget =
  | { kind: "album"; albumId: string; albumTitle: string; artistName: string }
  | { kind: "artist"; artistId: string; artistName: string };

interface SearchMusicTorrentModalProps {
  target: MusicTorrentTarget;
  onClose: () => void;
}

type Release =
  | { kind: "torrent"; result: MusicTorrentResult }
  | { kind: "magnet"; magnet: string };

type PendingReplace = {
  release: Release;
  albumIds: string[] | null;
  busyAlbums: string | null;
};

// Spec 131, REQ-5
const SOURCE_BUSY_KEY = "error.music.album_source_busy";

// Spec 132, GraphQL Contract Delta
const ALBUMS_SOURCE_BUSY_KEY = "error.music.albums_source_busy";

const MAGNET_FIELD_ERROR_KEYS = new Set([
  "error.magnet.not_a_magnet",
  "error.magnet.invalid_infohash",
  "error.magnet.v2_unsupported",
]);

const ERROR_CLASS =
  "flex-shrink-0 rounded-lg bg-red-50 px-4 py-3 text-red-700 dark:bg-red-500/10 dark:text-red-400";

const TH_CLASS =
  "px-4 py-3 text-left text-theme-sm font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400";

const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_150px_100px_90px_80px] items-center";

const INPUT_CLASS =
  "h-11 w-full rounded-lg border border-gray-300 bg-transparent px-4 py-2.5 text-gray-800 shadow-theme-xs placeholder:text-gray-400 focus:border-brand-300 focus:outline-hidden focus:ring-3 focus:ring-brand-500/10 dark:border-gray-700 dark:bg-gray-900 dark:text-white/90 dark:placeholder:text-white/30";

const PACK_CHIP_CLASS =
  "inline-flex items-center rounded-full bg-warning-50 px-2 py-0.5 text-theme-sm font-medium text-warning-700 dark:bg-warning-500/10 dark:text-warning-400";

const FORMAT_CHIP_CLASS =
  "inline-flex items-center rounded-full bg-brand-50 px-2 py-0.5 text-theme-sm font-medium text-brand-600 dark:bg-brand-500/10 dark:text-brand-400";

function urlsOf(result: MusicTorrentResult): string[] {
  return result.items
    .map((item) => item.downloadUrl)
    .filter((url): url is string => !!url);
}

function searchFor(
  kind: MusicTorrentTarget["kind"],
  id: string,
  text: string,
): Promise<MusicTorrentSearchResult> {
  return kind === "album"
    ? searchMusicTorrentsAction(id, text)
    : searchMusicArtistTorrentsAction(id, text);
}

function releaseLabelOf(release: Release, unknown: string): string {
  return release.kind === "torrent"
    ? release.result.title || unknown
    : release.magnet;
}

// Spec 131, REQ-2 REQ-3 REQ-4 REQ-5 NFR-8; Spec 132, REQ-1 REQ-2
export default function SearchMusicTorrentModal({
  target,
  onClose,
}: SearchMusicTorrentModalProps) {
  const t = useTranslations("music.torrent");
  const tErrors = useTranslations("errors");
  const router = useRouter();

  const targetKind = target.kind;
  const targetId = target.kind === "album" ? target.albumId : target.artistId;
  const artistName = target.artistName;
  const albumTitle = target.kind === "album" ? target.albumTitle : "";
  const initialQuery =
    target.kind === "album"
      ? `${artistName} ${albumTitle}`.trim()
      : artistName.trim();
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<MusicTorrentResult[]>([]);
  const [filter, setFilter] = useState("");
  const [showBest, setShowBest] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [magnet, setMagnet] = useState("");
  const [magnetPending, setMagnetPending] = useState(false);
  const [magnetError, setMagnetError] = useState<string | null>(null);
  const [pendingReplace, setPendingReplace] = useState<PendingReplace | null>(
    null,
  );
  const [replacePending, setReplacePending] = useState(false);
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [pick, setPick] = useState<Release | null>(null);
  const [checklistPending, setChecklistPending] = useState(false);
  const [checklistError, setChecklistError] = useState<string | null>(null);

  const runSearch = async (text: string): Promise<void> => {
    setIsLoading(true);
    setSearchError(null);
    setResults([]);
    try {
      const outcome = await searchFor(targetKind, targetId, text);
      if ("error" in outcome) {
        setSearchError(outcome.error || t("searchErrorDefault"));
        return;
      }
      setResults(outcome.results);
    } catch (err) {
      console.error("Music torrent search failed:", err);
      setSearchError(tErrors("network.connectionFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    searchFor(targetKind, targetId, initialQuery)
      .then((outcome) => {
        if (cancelled) return;
        if ("error" in outcome) {
          setSearchError(outcome.error);
          return;
        }
        setResults(outcome.results);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Music torrent search failed:", err);
        setSearchError(tErrors("network.connectionFailed"));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [targetKind, targetId, initialQuery, tErrors]);

  const submit = (
    release: Release,
    albumIds: string[] | null,
    force: boolean,
  ): Promise<MusicAcquireResult | MusicAcquireAlbumsResult> => {
    if (albumIds !== null) {
      if (release.kind === "torrent") {
        return addTorrentToMusicAlbumsAction(
          albumIds,
          release.result.infoHash,
          urlsOf(release.result),
          release.result.title,
          force,
        );
      }
      return addMagnetToMusicAlbumsAction(albumIds, release.magnet, force);
    }
    if (release.kind === "torrent") {
      return addTorrentToMusicAlbumAction(
        targetId,
        release.result.infoHash,
        urlsOf(release.result),
        release.result.title,
        force,
      );
    }
    return addMagnetToMusicAlbumAction(targetId, release.magnet, force);
  };

  const finish = () => {
    setPendingReplace(null);
    onClose();
    router.refresh();
  };

  const handleSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!query.trim() || isLoading) return;
    await runSearch(query);
  };

  const openChecklist = (release: Release) => {
    setChecklistError(null);
    setPick(release);
  };

  const handleAdd = async (result: MusicTorrentResult) => {
    if (targetKind === "artist") {
      setAddError(null);
      openChecklist({ kind: "torrent", result });
      return;
    }
    setAddingId(result.id);
    setAddError(null);
    try {
      const release: Release = { kind: "torrent", result };
      const outcome = await submit(release, null, false);
      if ("error" in outcome) {
        if (outcome.errorKey === SOURCE_BUSY_KEY) {
          setReplaceError(null);
          setPendingReplace({ release, albumIds: null, busyAlbums: null });
          return;
        }
        setAddError(outcome.error || t("addErrorDefault"));
        return;
      }
      finish();
    } catch (err) {
      console.error("Adding a music torrent failed:", err);
      setAddError(t("addErrorDefault"));
    } finally {
      setAddingId(null);
    }
  };

  const handleMagnet = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = magnet.trim();
    if (!value) return;
    setMagnetError(null);
    const release: Release = { kind: "magnet", magnet: value };
    if (targetKind === "artist") {
      openChecklist(release);
      return;
    }
    setMagnetPending(true);
    try {
      const outcome = await submit(release, null, false);
      if ("error" in outcome) {
        if (outcome.errorKey === SOURCE_BUSY_KEY) {
          setReplaceError(null);
          setPendingReplace({ release, albumIds: null, busyAlbums: null });
          return;
        }
        setMagnetError(outcome.error || t("addErrorDefault"));
        return;
      }
      finish();
    } catch (err) {
      console.error("Adding a music magnet failed:", err);
      setMagnetError(t("addErrorDefault"));
    } finally {
      setMagnetPending(false);
    }
  };

  // Spec 132, REQ-2
  const handleChecklistSubmit = async (albumIds: string[]) => {
    if (!pick) return;
    const release = pick;
    setChecklistPending(true);
    setChecklistError(null);
    try {
      const outcome = await submit(release, albumIds, false);
      if ("error" in outcome) {
        const busyAlbums = "busyAlbums" in outcome ? outcome.busyAlbums : null;
        if (outcome.errorKey === ALBUMS_SOURCE_BUSY_KEY && busyAlbums) {
          setReplaceError(null);
          setPendingReplace({ release, albumIds, busyAlbums });
          return;
        }
        if (
          release.kind === "magnet" &&
          outcome.errorKey !== undefined &&
          MAGNET_FIELD_ERROR_KEYS.has(outcome.errorKey)
        ) {
          setPick(null);
          setMagnetError(outcome.error || t("addErrorDefault"));
          return;
        }
        setChecklistError(outcome.error || t("addErrorDefault"));
        return;
      }
      finish();
    } catch (err) {
      console.error("Adding a music torrent to several albums failed:", err);
      setChecklistError(t("addErrorDefault"));
    } finally {
      setChecklistPending(false);
    }
  };

  // Spec 131, REQ-5; Spec 132, REQ-2
  const handleConfirmReplace = async () => {
    if (!pendingReplace) return;
    setReplacePending(true);
    setReplaceError(null);
    try {
      const outcome = await submit(
        pendingReplace.release,
        pendingReplace.albumIds,
        true,
      );
      if ("error" in outcome) {
        setReplaceError(outcome.error || t("addErrorDefault"));
        return;
      }
      finish();
    } catch (err) {
      console.error("Replacing the album source failed:", err);
      setReplaceError(t("addErrorDefault"));
    } finally {
      setReplacePending(false);
    }
  };

  const handleClose = () => {
    if (pendingReplace || checklistPending) return;
    onClose();
  };

  const candidateResults = showBest
    ? results
        .filter((result) => result.candidate)
        .sort((a, b) => (a.candidateRank ?? 0) - (b.candidateRank ?? 0))
    : results;

  const visibleResults = candidateResults.filter((result) =>
    (result.title || "").toLowerCase().includes(filter.toLowerCase()),
  );

  const emptyMessage = isLoading
    ? t("searching")
    : showBest && candidateResults.length === 0 && results.length > 0
      ? targetKind === "artist"
        ? t("artist.rankEmpty")
        : t("rankEmpty")
      : results.length > 0
        ? t("noFilterMatch")
        : t("noResults");

  const replaceLabel = pendingReplace
    ? releaseLabelOf(pendingReplace.release, t("unknownRelease"))
    : "";

  const bold = (chunks: ReactNode) => (
    <span className="font-medium text-gray-800 dark:text-white">{chunks}</span>
  );

  return (
    <Modal isOpen onClose={handleClose} className="max-w-[1200px] m-4">
      <div className="relative w-full max-h-[calc(100vh-2rem)] flex flex-col p-4 bg-white rounded-3xl dark:bg-gray-900 lg:p-11 overflow-hidden">
        <div className="px-2 pr-14 flex-shrink-0">
          <h4 className="mb-2 text-2xl font-semibold text-gray-800 dark:text-white/90 flex items-center gap-2">
            <Database className="size-6 text-blue-500" />
            {t("modalTitle")}
          </h4>
          <p className="mb-6 text-gray-500 dark:text-gray-400 lg:mb-7">
            {targetKind === "artist"
              ? t.rich("artist.modalDescription", {
                  target: artistName,
                  b: bold,
                })
              : t.rich("modalDescription", {
                  target: `${artistName} – ${albumTitle}`,
                  b: bold,
                })}
          </p>
        </div>
        {pick && targetKind === "artist" && (
          <div className="px-2 flex flex-col flex-1 min-h-0 overflow-hidden">
            <MusicAlbumChecklist
              artistId={targetId}
              artistName={artistName}
              releaseLabel={releaseLabelOf(pick, t("unknownRelease"))}
              isPending={checklistPending}
              error={checklistError}
              onBack={() => {
                setChecklistError(null);
                setPick(null);
              }}
              onSubmit={(albumIds) => void handleChecklistSubmit(albumIds)}
            />
          </div>
        )}
        <div
          className={`px-2 flex flex-col flex-1 min-h-0 space-y-6 overflow-hidden${pick ? " hidden" : ""}`}
        >
          <form
            method="post"
            onSubmit={handleSearch}
            className="flex flex-shrink-0 gap-3"
          >
            <div className="relative flex-1">
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("inputPlaceholder")}
                className="w-full rounded-lg border border-gray-200 bg-transparent py-2.5 pl-10 pr-4 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 dark:border-gray-800 dark:text-white"
              />
            </div>
            <Button
              type="submit"
              disabled={isLoading}
              className="min-w-[100px]"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                t("searchButton")
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="md"
              startIcon={<Sparkles className="h-4 w-4" />}
              disabled={isLoading || results.length === 0}
              ariaPressed={showBest}
              onClick={() => setShowBest((prev) => !prev)}
            >
              {t(showBest ? "rankButtonReset" : "rankButton")}
            </Button>
          </form>

          {results.length > 0 && (
            <div className="relative flex-shrink-0">
              <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={t("filterPlaceholder")}
                className="w-full rounded-lg border border-gray-200 bg-transparent py-2 pl-10 pr-4 outline-none transition focus:border-blue-500 dark:border-gray-800 dark:text-white"
              />
            </div>
          )}

          {searchError && (
            <div role="alert" className={ERROR_CLASS}>
              <p>{searchError}</p>
            </div>
          )}

          {addError && (
            <div role="alert" className={ERROR_CLASS}>
              <p>{addError}</p>
            </div>
          )}

          <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-white/[0.03]">
            <div className="flex-1 min-h-0 overflow-x-auto">
              <table className="w-full flex-1 flex flex-col min-h-0 divide-y divide-gray-200 dark:divide-gray-800">
                <thead className="block flex-shrink-0 bg-gray-50 dark:bg-white/[0.02]">
                  <tr className={`${ROW_GRID} w-full`}>
                    <th className={TH_CLASS}>
                      {t("releaseNameHeader", { count: visibleResults.length })}
                    </th>
                    <th className={TH_CLASS}>{t("formatHeader")}</th>
                    <th className={TH_CLASS}>{t("sizeHeader")}</th>
                    <th className={TH_CLASS}>{t("slHeader")}</th>
                    <th className={`${TH_CLASS} text-right`}>
                      {t("actionHeader")}
                    </th>
                  </tr>
                </thead>
                <tbody className="block flex-1 min-h-0 divide-y divide-gray-200 overflow-y-auto dark:divide-gray-800">
                  {visibleResults.length > 0 ? (
                    visibleResults.map((result) => (
                      <tr
                        key={result.id}
                        className={`${ROW_GRID} hover:bg-gray-50 dark:hover:bg-white/[0.01]`}
                      >
                        <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                          <span className="text-base font-medium break-words">
                            {result.title || t("unknownRelease")}
                          </span>
                          {result.pack && (
                            <span className={`ml-2 ${PACK_CHIP_CLASS}`}>
                              {t("pack")}
                            </span>
                          )}
                          <div className="mt-1 flex flex-col gap-0.5 overflow-hidden">
                            {result.infoUrl.map(
                              (link) =>
                                link.downloadUrl && (
                                  <a
                                    key={link.downloadUrl}
                                    href={link.downloadUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[10px] text-blue-500 hover:underline dark:text-blue-400 line-clamp-1"
                                  >
                                    {link.downloadUrl}
                                  </a>
                                ),
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className={FORMAT_CHIP_CLASS}>
                            {t(`format.${result.format}`)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-500 dark:text-gray-400">
                          {formatBytes(result.size)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span className="text-green-500">
                            {result.seeders}
                          </span>{" "}
                          /{" "}
                          <span className="text-gray-400">
                            {result.leechers}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleAdd(result)}
                            disabled={addingId !== null}
                            ariaLabel={t("add")}
                          >
                            {addingId === result.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Download className="h-4 w-4" />
                            )}
                          </Button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr className="flex w-full">
                      <td className="flex-1 px-4 py-10 text-center text-gray-500 dark:text-gray-400">
                        {emptyMessage}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <form
            method="post"
            onSubmit={handleMagnet}
            className="flex-shrink-0 space-y-2"
          >
            <label
              htmlFor="music-torrent-magnet"
              className="block text-theme-sm font-medium text-gray-700 dark:text-gray-400"
            >
              {t("magnetLabel")}
            </label>
            <div className="flex gap-3">
              <input
                id="music-torrent-magnet"
                type="text"
                value={magnet}
                onChange={(e) => {
                  setMagnet(e.target.value);
                  setMagnetError(null);
                }}
                placeholder={t("magnetPlaceholder")}
                className={INPUT_CLASS}
              />
              <Button
                type="submit"
                size="sm"
                disabled={magnetPending || !magnet.trim()}
              >
                {magnetPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  t("magnetSubmit")
                )}
              </Button>
            </div>
            {magnetError && (
              <p role="alert" className="text-error-500">
                {magnetError}
              </p>
            )}
          </form>
        </div>
      </div>
      {pendingReplace && (
        <ReplaceMusicSourceModal
          albumTitle={albumTitle}
          busyAlbums={pendingReplace.busyAlbums ?? undefined}
          releaseLabel={replaceLabel}
          isPending={replacePending}
          error={replaceError}
          onConfirm={() => void handleConfirmReplace()}
          onClose={() => {
            if (!replacePending) setPendingReplace(null);
          }}
        />
      )}
    </Modal>
  );
}
