-- CreateTable
CREATE TABLE `music_devices` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(100) NOT NULL,
    `syncthingDeviceId` VARCHAR(63) NOT NULL,
    `fileCount` INTEGER NOT NULL DEFAULT 0,
    `totalBytes` BIGINT NOT NULL DEFAULT 0,
    `rebuildOwedAt` DATETIME(3) NULL,
    `removedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `music_devices_syncthingDeviceId_key`(`syncthingDeviceId`),
    INDEX `music_devices_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_device_rules` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `deviceId` INTEGER NOT NULL,
    `kind` ENUM('ALL', 'ARTIST', 'ALBUM', 'PLAYLIST') NOT NULL,
    `artistId` INTEGER NULL,
    `albumId` INTEGER NULL,
    `playlistId` INTEGER NULL,
    `targetKey` INTEGER AS (COALESCE(`artistId`, `albumId`, `playlistId`, 0)) VIRTUAL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `music_device_rules_artistId_idx`(`artistId`),
    INDEX `music_device_rules_albumId_idx`(`albumId`),
    INDEX `music_device_rules_playlistId_idx`(`playlistId`),
    UNIQUE INDEX `music_device_rules_deviceId_kind_targetKey_key`(`deviceId`, `kind`, `targetKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `music_device_rebuilds` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `deviceId` INTEGER NOT NULL,
    `state` ENUM('QUEUED', 'RUNNING', 'DONE', 'FAILED') NOT NULL DEFAULT 'QUEUED',
    `linked` INTEGER NOT NULL DEFAULT 0,
    `removed` INTEGER NOT NULL DEFAULT 0,
    `errorKey` VARCHAR(100) NULL,
    `orphanCount` INTEGER NOT NULL DEFAULT 0,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `music_device_rebuilds_deviceId_idx`(`deviceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `music_devices` ADD CONSTRAINT `music_devices_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_device_rules` ADD CONSTRAINT `music_device_rules_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `music_devices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_device_rules` ADD CONSTRAINT `music_device_rules_artistId_fkey` FOREIGN KEY (`artistId`) REFERENCES `music_artists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_device_rules` ADD CONSTRAINT `music_device_rules_albumId_fkey` FOREIGN KEY (`albumId`) REFERENCES `music_albums`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_device_rules` ADD CONSTRAINT `music_device_rules_playlistId_fkey` FOREIGN KEY (`playlistId`) REFERENCES `user_music_playlists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `music_device_rebuilds` ADD CONSTRAINT `music_device_rebuilds_deviceId_fkey` FOREIGN KEY (`deviceId`) REFERENCES `music_devices`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

