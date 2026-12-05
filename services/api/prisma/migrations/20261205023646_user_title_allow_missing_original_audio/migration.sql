-- AlterTable
ALTER TABLE `user_movies` ADD COLUMN `allowMissingOriginalAudio` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `user_shows` ADD COLUMN `allowMissingOriginalAudio` BOOLEAN NOT NULL DEFAULT false;
