ALTER TABLE `music_artists` ADD COLUMN `discographyAttemptedAt` DATETIME(3) NULL;

UPDATE `music_artists` SET `discographyAttemptedAt` = `discographySyncedAt`;
