-- AlterTable
ALTER TABLE `music_artists` ADD COLUMN `imagesCheckedAt` DATETIME(3) NULL,
    ADD COLUMN `logoUrl` VARCHAR(512) NULL,
    ADD COLUMN `thumbUrl` VARCHAR(512) NULL;
