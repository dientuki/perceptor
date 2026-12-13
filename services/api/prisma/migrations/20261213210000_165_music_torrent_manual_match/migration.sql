-- AlterTable
ALTER TABLE `media_sources` ADD COLUMN `unmatchedFileFacts` JSON NULL;

-- AlterTable
ALTER TABLE `music_track_downloads` ADD COLUMN `matchedByHand` BOOLEAN NOT NULL DEFAULT false;
