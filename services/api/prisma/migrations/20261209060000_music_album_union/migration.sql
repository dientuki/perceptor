-- AlterTable
ALTER TABLE `music_albums` ADD COLUMN `editionSource` ENUM('MUSICBRAINZ', 'DISCOGS', 'ITUNES', 'SPOTIFY') NULL;

-- AlterTable
ALTER TABLE `music_album_genres` ADD COLUMN `fromApple` BOOLEAN NOT NULL DEFAULT false;
