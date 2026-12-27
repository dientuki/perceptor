-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `gainOwedAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `loudness` ENUM('WRITTEN', 'SILENT', 'FAILED') NULL;

-- CreateTable
CREATE TABLE `music_album_gains` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED') NOT NULL DEFAULT 'QUEUED',
    `outcome` ENUM('WRITTEN', 'FAILED') NULL,
    `written` INTEGER NOT NULL DEFAULT 0,
    `reasonKey` VARCHAR(100) NULL,
    `orphanCount` INTEGER NOT NULL DEFAULT 0,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,

    INDEX `music_album_gains_albumId_idx`(`albumId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_album_gains` ADD CONSTRAINT `music_album_gains_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
