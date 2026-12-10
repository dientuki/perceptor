-- AlterTable
ALTER TABLE `music_album_retag_items` MODIFY `outcome` ENUM('RETAGGED', 'MISSING', 'FAILED', 'NO_COVER') NULL;

-- AlterTable
ALTER TABLE `music_album_retags` ADD COLUMN `coverOnly` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `coverReworkId` INTEGER NULL,
    ADD COLUMN `noCover` INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `music_cover_reworks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `status` ENUM('QUEUED', 'RUNNING', 'COMPLETED') NOT NULL DEFAULT 'QUEUED',
    `albumsTotal` INTEGER NOT NULL DEFAULT 0,
    `albumsSkippedBusy` INTEGER NOT NULL DEFAULT 0,
    `requestedById` VARCHAR(191) NOT NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `music_album_retags_coverReworkId_idx` ON `music_album_retags`(`coverReworkId`);

-- AddForeignKey
ALTER TABLE `music_album_retags` ADD CONSTRAINT `music_album_retags_coverReworkId_fkey` FOREIGN KEY (`coverReworkId`) REFERENCES `music_cover_reworks`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
