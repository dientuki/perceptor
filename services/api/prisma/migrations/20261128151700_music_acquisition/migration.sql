-- AlterTable
ALTER TABLE `media_sources` ADD COLUMN `musicAlbumId` INTEGER NULL,
    MODIFY `kind` ENUM('TORRENT_SEARCH', 'TORRENT_FILE', 'LOCAL_FILE', 'LOCAL_FOLDER', 'YOUTUBE_MUSIC') NOT NULL;

-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `status` ENUM('MISSING', 'QUEUED', 'DOWNLOADING', 'PAUSED', 'DOWNLOADED', 'ENCODING', 'COMPLETED', 'ERROR') NOT NULL DEFAULT 'MISSING';

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `status` ENUM('MISSING', 'QUEUED', 'DOWNLOADING', 'PAUSED', 'DOWNLOADED', 'ENCODING', 'COMPLETED', 'ERROR') NOT NULL DEFAULT 'MISSING',
    ADD COLUMN `youtubeChosenByUser` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `youtubeVideoId` VARCHAR(16) NULL;

-- CreateTable
CREATE TABLE `music_track_downloads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `mediaSourceId` INTEGER NOT NULL,
    `trackId` INTEGER NOT NULL,
    `status` ENUM('PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED', 'READY', 'SCANNED', 'ERROR') NOT NULL DEFAULT 'QUEUED',
    `progress` DOUBLE NOT NULL DEFAULT 0,
    `relativePath` VARCHAR(1000) NULL,
    `audioContainer` VARCHAR(16) NULL,
    `audioCodec` VARCHAR(64) NULL,
    `audioBitrateKbps` INTEGER NULL,
    `durationMs` INTEGER NULL,
    `videoId` VARCHAR(16) NULL,
    `errorKey` VARCHAR(100) NULL,
    `retryable` BOOLEAN NOT NULL DEFAULT false,
    `orphanCount` INTEGER NOT NULL DEFAULT 0,
    `discardedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `music_track_downloads_mediaSourceId_trackId_idx`(`mediaSourceId`, `trackId`),
    INDEX `music_track_downloads_trackId_idx`(`trackId`),
    INDEX `music_track_downloads_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_track_candidates` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `trackId` INTEGER NOT NULL,
    `videoId` VARCHAR(16) NOT NULL,
    `title` VARCHAR(1024) NOT NULL,
    `channel` VARCHAR(512) NULL,
    `durationMs` INTEGER NULL,
    `kind` ENUM('SONG', 'VIDEO', 'UPLOAD') NOT NULL,
    `score` DOUBLE NOT NULL,
    `passed` BOOLEAN NOT NULL,
    `thumbnailUrl` VARCHAR(1000) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `music_track_candidates_trackId_idx`(`trackId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `media_sources_musicAlbumId_idx` ON `media_sources`(`musicAlbumId`);

-- AddForeignKey
ALTER TABLE `media_sources` ADD CONSTRAINT `media_sources_musicAlbumId_fkey` FOREIGN KEY (`musicAlbumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_track_downloads` ADD CONSTRAINT `music_track_downloads_mediaSourceId_fkey` FOREIGN KEY (`mediaSourceId`) REFERENCES `media_sources`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_track_downloads` ADD CONSTRAINT `music_track_downloads_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_track_candidates` ADD CONSTRAINT `music_track_candidates_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
