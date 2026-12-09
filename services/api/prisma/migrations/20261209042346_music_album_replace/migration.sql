-- AlterTable
ALTER TABLE `music_album_clean_items` ADD COLUMN `allowAdopted` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `music_album_cleans` ADD COLUMN `replaceSourceId` INTEGER NULL;

-- CreateIndex
CREATE INDEX `music_album_cleans_replaceSourceId_idx` ON `music_album_cleans`(`replaceSourceId`);

-- AddForeignKey
ALTER TABLE `music_album_cleans` ADD CONSTRAINT `music_album_cleans_replaceSourceId_fkey` FOREIGN KEY (`replaceSourceId`) REFERENCES `media_sources`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
