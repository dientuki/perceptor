-- AlterTable
ALTER TABLE `media_sources` ADD COLUMN `musicTrackId` INTEGER NULL;

-- CreateIndex
CREATE INDEX `media_sources_musicTrackId_idx` ON `media_sources`(`musicTrackId`);

-- AddForeignKey
ALTER TABLE `media_sources` ADD CONSTRAINT `media_sources_musicTrackId_fkey` FOREIGN KEY (`musicTrackId`) REFERENCES `music_tracks`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
