-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `disambiguationBackfilledAt` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `music_tracks` ADD COLUMN `recordingDisambiguation` VARCHAR(512) NULL;
