-- CreateTable
CREATE TABLE `music_artists` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `mbid` VARCHAR(36) NOT NULL,
    `name` VARCHAR(512) NOT NULL,
    `sortName` VARCHAR(512) NOT NULL,
    `disambiguation` VARCHAR(512) NULL,
    `artistType` VARCHAR(50) NULL,
    `country` VARCHAR(10) NULL,
    `discographySyncedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `music_artists_mbid_key`(`mbid`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_albums` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `mbid` VARCHAR(36) NOT NULL,
    `artistId` INTEGER NOT NULL,
    `title` VARCHAR(512) NOT NULL,
    `primaryType` VARCHAR(50) NULL,
    `secondaryTypes` JSON NOT NULL,
    `firstReleaseDate` VARCHAR(10) NULL,
    `coverUrl` VARCHAR(255) NULL,
    `editionMbid` VARCHAR(36) NOT NULL,
    `barcode` VARCHAR(64) NULL,
    `tracksSyncedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `music_albums_mbid_key`(`mbid`),
    INDEX `music_albums_artistId_idx`(`artistId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_tracks` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `albumId` INTEGER NOT NULL,
    `recordingMbid` VARCHAR(36) NOT NULL,
    `discNumber` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `title` VARCHAR(1024) NOT NULL,
    `durationMs` INTEGER NULL,
    `isrcs` JSON NOT NULL,

    UNIQUE INDEX `music_tracks_albumId_discNumber_position_key`(`albumId`, `discNumber`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_genres` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `music_genres_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_album_genres` (
    `albumId` INTEGER NOT NULL,
    `genreId` INTEGER NOT NULL,

    INDEX `music_album_genres_genreId_idx`(`genreId`),
    PRIMARY KEY (`albumId`, `genreId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_artist_genres` (
    `artistId` INTEGER NOT NULL,
    `genreId` INTEGER NOT NULL,

    INDEX `music_artist_genres_genreId_idx`(`genreId`),
    PRIMARY KEY (`artistId`, `genreId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_music_artists` (
    `userId` VARCHAR(191) NOT NULL,
    `artistId` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_music_artists_artistId_idx`(`artistId`),
    PRIMARY KEY (`userId`, `artistId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `user_music_albums` (
    `userId` VARCHAR(191) NOT NULL,
    `albumId` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_music_albums_albumId_idx`(`albumId`),
    PRIMARY KEY (`userId`, `albumId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_albums` ADD CONSTRAINT `music_albums_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_tracks` ADD CONSTRAINT `music_tracks_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_genres` ADD CONSTRAINT `music_album_genres_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_album_genres` ADD CONSTRAINT `music_album_genres_genreId_fkey` FOREIGN KEY (`genreId`) REFERENCES `music_genres`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_artist_genres` ADD CONSTRAINT `music_artist_genres_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_artist_genres` ADD CONSTRAINT `music_artist_genres_genreId_fkey` FOREIGN KEY (`genreId`) REFERENCES `music_genres`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_artists` ADD CONSTRAINT `user_music_artists_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_artists` ADD CONSTRAINT `user_music_artists_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_albums` ADD CONSTRAINT `user_music_albums_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `user_music_albums` ADD CONSTRAINT `user_music_albums_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
