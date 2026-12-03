"use client";

import { ListChecks, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  getMusicTorrentAlbumsAction,
  getMusicTorrentFilesAction,
  setMusicTorrentFilesAction,
} from "@/actions/music-torrents";
import MusicTorrentFileTree from "@/components/music/MusicTorrentFileTree";
import MusicTorrentFolderAlbumSelect from "@/components/music/MusicTorrentFolderAlbumSelect";
import Button from "@/components/ui/button/Button";
import { Modal } from "@/components/ui/modal";
import { formatBytes } from "@/lib/format";
import {
  applyFolderChoices,
  audioFolders,
  buildMusicTorrentTree,
  folderFilesToTick,
} from "@/lib/music-torrent-tree";
import type {
  MusicTorrentAlbum,
  MusicTorrentFile,
  MusicTorrentFolderAlbum,
} from "@/types/downloads";

interface MusicTorrentFilesModalProps {
  mediaSourceId: number;
  label: string;
  onClose: () => void;
}

// Spec 131, REQ-6
const SELECTION_CLOSED_KEY = "error.music.torrent_selection_closed";

const ERROR_CLASS =
  "flex-shrink-0 rounded-lg bg-red-50 px-4 py-3 text-red-700 dark:bg-red-500/10 dark:text-red-400";

// Spec 131, REQ-6; Spec 132, REQ-5 REQ-6
export default function MusicTorrentFilesModal({
  mediaSourceId,
  label,
  onClose,
}: MusicTorrentFilesModalProps) {
  const t = useTranslations("music.torrent.files");
  const tErrors = useTranslations("errors");
  const router = useRouter();

  const [files, setFiles] = useState<MusicTorrentFile[]>([]);
  const [albums, setAlbums] = useState<MusicTorrentAlbum[]>([]);
  const [choices, setChoices] = useState<MusicTorrentFolderAlbum[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closeAndRefresh = () => {
    onClose();
    router.refresh();
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getMusicTorrentFilesAction(mediaSourceId),
      getMusicTorrentAlbumsAction(mediaSourceId),
    ])
      .then(([outcome, albumsOutcome]) => {
        if (cancelled) return;
        if ("error" in outcome) {
          if (outcome.errorKey === SELECTION_CLOSED_KEY) {
            onClose();
            router.refresh();
            return;
          }
          setError(outcome.error || t("loadErrorDefault"));
          return;
        }
        if ("error" in albumsOutcome) {
          setError(albumsOutcome.error || t("loadErrorDefault"));
          return;
        }
        setFiles(outcome.files);
        setAlbums(albumsOutcome.albums);
        setSelected(
          new Set(
            outcome.files.filter((file) => file.selected).map((f) => f.path),
          ),
        );
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Loading the torrent's files failed:", err);
        setError(tErrors("network.connectionFailed"));
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mediaSourceId, onClose, router, t, tErrors]);

  const handleToggle = (paths: string[], checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const path of paths) {
        if (checked) next.add(path);
        else next.delete(path);
      }
      return next;
    });
  };

  const effectiveFiles = applyFolderChoices(files, choices, albums);
  const selectorFolders =
    albums.length >= 2 ? audioFolders(effectiveFiles) : new Set<string>();

  const handleFolderAlbumChange = (
    folderKey: string,
    albumId: number | null,
  ) => {
    const folder = folderKey.replace(/\/$/, "");
    setChoices((prev) => [
      ...prev.filter((choice) => choice.folder !== folder),
      { folder, albumId },
    ]);
    if (albumId !== null) {
      handleToggle(folderFilesToTick(files, folderKey), true);
    }
  };

  const renderFolderControl = (folderKey: string, folderName: string) =>
    selectorFolders.has(folderKey) ? (
      <MusicTorrentFolderAlbumSelect
        folderKey={folderKey}
        folderName={folderName}
        files={effectiveFiles}
        albums={albums}
        disabled={isSaving}
        onChange={handleFolderAlbumChange}
      />
    ) : null;

  const handleConfirm = async () => {
    setIsSaving(true);
    setError(null);
    try {
      const paths = files
        .map((file) => file.path)
        .filter((path) => selected.has(path));
      const outcome = await setMusicTorrentFilesAction(
        mediaSourceId,
        paths,
        choices,
      );
      if ("error" in outcome) {
        if (outcome.errorKey === SELECTION_CLOSED_KEY) {
          closeAndRefresh();
          return;
        }
        setError(outcome.error || t("saveErrorDefault"));
        return;
      }
      closeAndRefresh();
    } catch (err) {
      console.error("Saving the torrent's file selection failed:", err);
      setError(t("saveErrorDefault"));
    } finally {
      setIsSaving(false);
    }
  };

  const tree = buildMusicTorrentTree(effectiveFiles);
  const selectedFiles = files.filter((file) => selected.has(file.path));
  const selectedBytes = selectedFiles.reduce(
    (sum, file) => sum + file.sizeBytes,
    0,
  );
  const totalBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const selectedAudio = selectedFiles.filter((file) => file.audio).length;

  return (
    <Modal isOpen onClose={onClose} className="max-w-[900px] m-4">
      <div className="relative w-full max-h-[calc(100vh-2rem)] flex flex-col p-4 bg-white rounded-3xl dark:bg-gray-900 lg:p-11 overflow-hidden">
        <div className="px-2 pr-14 flex-shrink-0">
          <h4 className="mb-2 text-2xl font-semibold text-gray-800 dark:text-white/90 flex items-center gap-2">
            <ListChecks className="size-6 text-blue-500" />
            {t("title")}
          </h4>
          <p className="mb-6 text-gray-500 dark:text-gray-400">
            {t.rich("description", {
              target: label,
              b: (chunks) => (
                <span className="font-medium text-gray-800 dark:text-white">
                  {chunks}
                </span>
              ),
            })}
          </p>
        </div>
        <div className="px-2 flex flex-col flex-1 min-h-0 space-y-4 overflow-hidden">
          {error && (
            <div role="alert" className={ERROR_CLASS}>
              <p>{error}</p>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-gray-200 p-3 dark:border-gray-800">
            {isLoading ? (
              <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("loading")}
              </div>
            ) : files.length === 0 ? (
              <p className="text-gray-500 dark:text-gray-400">{t("empty")}</p>
            ) : (
              <MusicTorrentFileTree
                nodes={tree}
                selected={selected}
                disabled={isSaving}
                onToggle={handleToggle}
                renderFolderControl={renderFolderControl}
              />
            )}
          </div>
          <p className="flex-shrink-0 text-theme-sm text-gray-500 dark:text-gray-400">
            {t("summary", {
              files: selectedFiles.length,
              audio: selectedAudio,
              selected: formatBytes(selectedBytes),
              total: formatBytes(totalBytes),
            })}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-3 px-2 mt-6 lg:justify-end">
          <Button size="sm" variant="outline" onClick={onClose} type="button">
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            type="button"
            disabled={isLoading || isSaving || files.length === 0}
            onClick={handleConfirm}
          >
            {isSaving ? t("confirming") : t("confirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
