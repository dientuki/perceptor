-- AlterTable
ALTER TABLE `music_artists` ADD COLUMN `nameOverride` VARCHAR(512) NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `titleOverride` VARCHAR(1024) NULL;
