-- AlterTable
ALTER TABLE `media_sources` ADD COLUMN `musicTorrentId` INTEGER NULL;

-- CreateTable
CREATE TABLE `music_torrents` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `infoHash` VARCHAR(40) NULL,
    `downloadUrl` TEXT NULL,
    `releaseTitle` TEXT NULL,
    `downloadPath` VARCHAR(500) NOT NULL,
    `awaitingFileSelection` BOOLEAN NOT NULL DEFAULT false,
    `retiredAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `music_torrents_infoHash_key`(`infoHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `media_sources_musicTorrentId_idx` ON `media_sources`(`musicTorrentId`);

-- AddForeignKey
ALTER TABLE `media_sources` ADD CONSTRAINT `media_sources_musicTorrentId_fkey` FOREIGN KEY (`musicTorrentId`) REFERENCES `music_torrents`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: one music_torrents row per 131 music torrent source (spec 132, NFR-5).
INSERT INTO `music_torrents` (`infoHash`, `downloadUrl`, `releaseTitle`, `downloadPath`, `awaitingFileSelection`, `createdAt`, `updatedAt`)
SELECT LOWER(`infoHash`), `downloadUrl`, `releaseTitle`, `downloadPath`, `awaitingFileSelection`, `createdAt`, CURRENT_TIMESTAMP(3)
FROM `media_sources`
WHERE `musicAlbumId` IS NOT NULL
  AND `kind` IN ('TORRENT_SEARCH', 'TORRENT_FILE')
  AND `infoHash` IS NOT NULL
  AND `downloadPath` IS NOT NULL;

UPDATE `media_sources` s
JOIN `music_torrents` t ON t.`infoHash` = LOWER(s.`infoHash`)
SET s.`musicTorrentId` = t.`id`
WHERE s.`musicAlbumId` IS NOT NULL
  AND s.`kind` IN ('TORRENT_SEARCH', 'TORRENT_FILE');

UPDATE `media_sources`
SET `infoHash` = NULL
WHERE `musicTorrentId` IS NOT NULL;
