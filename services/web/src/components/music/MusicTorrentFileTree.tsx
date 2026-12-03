"use client";

import { Disc3, FileAudio, FileIcon, Folder } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { formatBytes } from "@/lib/format";
import type { MusicTorrentTreeNode } from "@/lib/music-torrent-tree";

interface MusicTorrentFileTreeProps {
  nodes: MusicTorrentTreeNode[];
  selected: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (paths: string[], checked: boolean) => void;
  renderFolderControl?: (folderKey: string, folderName: string) => ReactNode;
}

const AUDIO_CHIP_CLASS =
  "inline-flex items-center rounded-full bg-brand-50 px-2 py-0.5 text-theme-sm font-medium text-brand-600 dark:bg-brand-500/10 dark:text-brand-400";

// Spec 131, REQ-6; Spec 132, REQ-5 REQ-6
export default function MusicTorrentFileTree({
  nodes,
  selected,
  disabled,
  onToggle,
  renderFolderControl,
}: MusicTorrentFileTreeProps) {
  const t = useTranslations("music.torrent.files");

  return (
    <ul className="space-y-1">
      {nodes.map((node) => {
        if (node.kind === "file") {
          const checked = selected.has(node.file.path);
          return (
            <li key={node.key}>
              <label className="flex items-center gap-3 rounded px-2 py-1 hover:bg-gray-50 max-md:min-h-11 dark:hover:bg-white/[0.03]">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={(e) => onToggle([node.file.path], e.target.checked)}
                />
                {node.file.audio ? (
                  <FileAudio size={16} className="shrink-0 text-brand-500" />
                ) : (
                  <FileIcon size={16} className="shrink-0 text-gray-400" />
                )}
                <span className="min-w-0 flex-1 break-all text-gray-700 dark:text-gray-300">
                  {node.name}
                </span>
                {node.file.audio && (
                  <span className={AUDIO_CHIP_CLASS}>{t("audio")}</span>
                )}
                <span className="whitespace-nowrap text-theme-sm text-gray-500 dark:text-gray-400">
                  {formatBytes(node.file.sizeBytes)}
                </span>
              </label>
            </li>
          );
        }

        const selectedCount = node.paths.filter((path) =>
          selected.has(path),
        ).length;
        const allSelected = selectedCount === node.paths.length;
        const partial = selectedCount > 0 && !allSelected;

        if (node.kind === "album") {
          const albumName = node.albumTitle ?? t("unassigned");
          return (
            <li key={node.key} className="pt-2 first:pt-0">
              <label className="flex items-center gap-3 rounded border-b border-gray-200 px-2 py-1.5 font-semibold hover:bg-gray-50 max-md:min-h-11 dark:border-gray-800 dark:hover:bg-white/[0.03]">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={disabled}
                  aria-label={t("folderToggle", { folder: albumName })}
                  ref={(el) => {
                    if (el) el.indeterminate = partial;
                  }}
                  onChange={() => onToggle(node.paths, !allSelected)}
                />
                <Disc3 size={16} className="shrink-0 text-brand-500" />
                <span
                  className={
                    node.albumTitle === null
                      ? "min-w-0 flex-1 break-all italic text-gray-500 dark:text-gray-400"
                      : "min-w-0 flex-1 break-all text-gray-800 dark:text-white/90"
                  }
                >
                  {albumName}
                </span>
              </label>
              <div className="mt-1">
                <MusicTorrentFileTree
                  nodes={node.children}
                  selected={selected}
                  disabled={disabled}
                  onToggle={onToggle}
                  renderFolderControl={renderFolderControl}
                />
              </div>
            </li>
          );
        }

        return (
          <li key={node.key}>
            <div className="flex items-center gap-3">
              <label className="flex min-w-0 flex-1 items-center gap-3 rounded px-2 py-1 font-medium hover:bg-gray-50 max-md:min-h-11 dark:hover:bg-white/[0.03]">
                <input
                  type="checkbox"
                  checked={allSelected}
                  disabled={disabled}
                  aria-label={t("folderToggle", { folder: node.name })}
                  ref={(el) => {
                    if (el) el.indeterminate = partial;
                  }}
                  onChange={() => onToggle(node.paths, !allSelected)}
                />
                <Folder size={16} className="shrink-0 text-warning-500" />
                <span className="min-w-0 flex-1 break-all text-gray-800 dark:text-white/90">
                  {node.name}
                </span>
              </label>
              {renderFolderControl?.(node.key, node.name)}
            </div>
            <div className="ml-6 border-l border-gray-200 pl-2 dark:border-gray-800">
              <MusicTorrentFileTree
                nodes={node.children}
                selected={selected}
                disabled={disabled}
                onToggle={onToggle}
                renderFolderControl={renderFolderControl}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
