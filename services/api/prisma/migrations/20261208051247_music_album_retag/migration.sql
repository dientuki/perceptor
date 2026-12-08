-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `fileAdopted` BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE `music_album_genre_overrides` (
    `albumId` INTEGER NOT NULL,
    `genreId` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,

    INDEX `music_album_genre_overrides_genreId_idx`(`genreId`),
    UNIQUE INDEX `music_album_genre_overrides_albumId_position_key`(`albumId`, `position`),
    PRIMARY KEY (`albumId`, `genreId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_album_retags` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED') NOT NULL DEFAULT 'QUEUED',
    `total` INTEGER NOT NULL DEFAULT 0,
    `processed` INTEGER NOT NULL DEFAULT 0,
    `retagged` INTEGER NOT NULL DEFAULT 0,
    `skippedAdopted` INTEGER NOT NULL DEFAULT 0,
    `missing` INTEGER NOT NULL DEFAULT 0,
    `failed` INTEGER NOT NULL DEFAULT 0,
    `requestedById` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `music_album_retags_albumId_idx`(`albumId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_album_retag_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `retagId` INTEGER NOT NULL,
    `trackId` INTEGER NOT NULL,
    `outcome` ENUM('RETAGGED', 'MISSING', 'FAILED') NULL,
    `reasonKey` VARCHAR(100) NULL,
    `startedAt` DATETIME(3) NULL,
    `orphanCount` INTEGER NOT NULL DEFAULT 0,

    INDEX `music_album_retag_items_retagId_idx`(`retagId`),
    INDEX `music_album_retag_items_trackId_idx`(`trackId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_album_genre_overrides` ADD CONSTRAINT `music_album_genre_overrides_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_genre_overrides` ADD CONSTRAINT `music_album_genre_overrides_genreId_fkey` FOREIGN KEY (`genreId`) REFERENCES `music_genres`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_retags` ADD CONSTRAINT `music_album_retags_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_retag_items` ADD CONSTRAINT `music_album_retag_items_retagId_fkey` FOREIGN KEY (`retagId`) REFERENCES `music_album_retags`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_retag_items` ADD CONSTRAINT `music_album_retag_items_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Spec 144, REQ-8
UPDATE `music_tracks` SET `fileAdopted` = true
WHERE `filePath` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `music_track_downloads`
    WHERE `music_track_downloads`.`trackId` = `music_tracks`.`id`
      AND `music_track_downloads`.`filedAt` IS NOT NULL
  );
