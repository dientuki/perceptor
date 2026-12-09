-- CreateTable
CREATE TABLE `music_album_cleans` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED') NOT NULL DEFAULT 'QUEUED',
    `total` INTEGER NOT NULL DEFAULT 0,
    `processed` INTEGER NOT NULL DEFAULT 0,
    `deleted` INTEGER NOT NULL DEFAULT 0,
    `skippedAdopted` INTEGER NOT NULL DEFAULT 0,
    `missing` INTEGER NOT NULL DEFAULT 0,
    `failed` INTEGER NOT NULL DEFAULT 0,
    `removeAfter` BOOLEAN NOT NULL DEFAULT false,
    `removed` BOOLEAN NOT NULL DEFAULT false,
    `requestedById` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `music_album_cleans_albumId_idx`(`albumId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_album_clean_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `cleanId` INTEGER NOT NULL,
    `trackId` INTEGER NOT NULL,
    `relativePath` VARCHAR(1000) NOT NULL,
    `outcome` ENUM('DELETED', 'MISSING', 'REFUSED', 'FAILED') NULL,
    `reasonKey` VARCHAR(100) NULL,
    `startedAt` DATETIME(3) NULL,
    `orphanCount` INTEGER NOT NULL DEFAULT 0,

    INDEX `music_album_clean_items_cleanId_idx`(`cleanId`),
    INDEX `music_album_clean_items_trackId_idx`(`trackId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_album_cleans` ADD CONSTRAINT `music_album_cleans_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_clean_items` ADD CONSTRAINT `music_album_clean_items_cleanId_fkey` FOREIGN KEY (`cleanId`) REFERENCES `music_album_cleans`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_clean_items` ADD CONSTRAINT `music_album_clean_items_trackId_fkey` FOREIGN KEY (`trackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
