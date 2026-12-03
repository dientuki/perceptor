-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `conversion` VARCHAR(16) NULL,
    ADD COLUMN `convertOrphanCount` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `convertStartedAt` DATETIME(3) NULL,
    ADD COLUMN `convertedAt` DATETIME(3) NULL;
