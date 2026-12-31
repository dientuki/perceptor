-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `coverReadAt` DATETIME(3) NULL,
    ADD COLUMN `coverSha256` CHAR(64) NULL;

-- CreateTable
CREATE TABLE `music_cover_checks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED') NOT NULL DEFAULT 'QUEUED',
    `total` INTEGER NOT NULL DEFAULT 0,
    `requestedById` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_cover_check_items` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `checkId` INTEGER NOT NULL,
    `trackId` INTEGER NOT NULL,
    `outcome` ENUM('READ', 'MISSING', 'FAILED') NULL,
    `startedAt` DATETIME(3) NULL,
    `orphanCount` INTEGER NOT NULL DEFAULT 0,

    INDEX `music_cover_check_items_checkId_outcome_idx`(`checkId`, `outcome`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_cover_check_items` ADD CONSTRAINT `music_cover_check_items_checkId_fkey` FOREIGN KEY (`checkId`) REFERENCES `music_cover_checks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
