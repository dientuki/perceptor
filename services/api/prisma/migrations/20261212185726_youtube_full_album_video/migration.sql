-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `discVideoDownloadId` INTEGER NULL,
    ADD COLUMN `segmentEndMs` INTEGER NULL,
    ADD COLUMN `segmentStartMs` INTEGER NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `youtubeSegmentEndMs` INTEGER NULL,
    ADD COLUMN `youtubeSegmentStartMs` INTEGER NULL;

-- AlterTable
ALTER TABLE `youtube_playlist_reads` ADD COLUMN `description` TEXT NULL,
    ADD COLUMN `forceAccepted` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `segmentSource` ENUM('CHAPTERS', 'DESCRIPTION', 'TRACK_DURATIONS') NULL,
    ADD COLUMN `segments` JSON NULL,
    ADD COLUMN `videoDurationMs` INTEGER NULL,
    ADD COLUMN `videoTitle` VARCHAR(500) NULL,
    MODIFY `kind` ENUM('PLAYLIST', 'ALBUM', 'DISC', 'DISC_VIDEO') NOT NULL,
    MODIFY `state` ENUM('READING', 'DONE', 'FAILED', 'AWAITING_CONFIRMATION') NOT NULL DEFAULT 'READING';

-- CreateTable
CREATE TABLE `music_disc_video_downloads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `discNumber` INTEGER NOT NULL,
    `readId` INTEGER NULL,
    `mediaSourceId` INTEGER NOT NULL,
    `youtubeVideoId` VARCHAR(16) NOT NULL,
    `status` ENUM('PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED', 'READY', 'SCANNED', 'ERROR') NOT NULL DEFAULT 'QUEUED',
    `progress` DOUBLE NOT NULL DEFAULT 0,
    `relativePath` VARCHAR(1000) NULL,
    `container` VARCHAR(16) NULL,
    `codec` VARCHAR(64) NULL,
    `bitrateKbps` INTEGER NULL,
    `durationMs` INTEGER NULL,
    `errorKey` VARCHAR(100) NULL,
    `retryable` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `music_disc_video_downloads_albumId_discNumber_idx`(`albumId`, `discNumber`),
    INDEX `music_disc_video_downloads_mediaSourceId_idx`(`mediaSourceId`),
    INDEX `music_disc_video_downloads_status_idx`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `music_track_downloads_discVideoDownloadId_idx` ON `music_track_downloads`(`discVideoDownloadId`);

-- AddForeignKey
ALTER TABLE `music_track_downloads` ADD CONSTRAINT `music_track_downloads_discVideoDownloadId_fkey` FOREIGN KEY (`discVideoDownloadId`) REFERENCES `music_disc_video_downloads`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_disc_video_downloads` ADD CONSTRAINT `music_disc_video_downloads_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_disc_video_downloads` ADD CONSTRAINT `music_disc_video_downloads_readId_fkey` FOREIGN KEY (`readId`) REFERENCES `youtube_playlist_reads`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_disc_video_downloads` ADD CONSTRAINT `music_disc_video_downloads_mediaSourceId_fkey` FOREIGN KEY (`mediaSourceId`) REFERENCES `media_sources`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
