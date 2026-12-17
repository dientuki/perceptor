-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `appleCoverCheckedAt` DATETIME(3) NULL,
    ADD COLUMN `appleCoverUrl` VARCHAR(1000) NULL;

-- CreateTable
CREATE TABLE `music_album_cover_uploads` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `bytes` MEDIUMBLOB NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `uploadedById` VARCHAR(191) NOT NULL,
    `uploadedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `music_album_cover_uploads_albumId_key`(`albumId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_album_cover_uploads` ADD CONSTRAINT `music_album_cover_uploads_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
