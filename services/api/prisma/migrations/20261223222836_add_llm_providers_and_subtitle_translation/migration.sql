-- AlterTable
ALTER TABLE `episodes` ADD COLUMN `fileSubtitleSources` JSON NULL;

-- AlterTable
ALTER TABLE `movies` ADD COLUMN `fileSubtitleSources` JSON NULL;

-- CreateTable
CREATE TABLE `llm_providers` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `kind` ENUM('OLLAMA') NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `baseUrl` VARCHAR(500) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `llm_providers_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `llm_models` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `providerId` INTEGER NOT NULL,
    `model` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NULL,
    `inUse` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `llm_models_providerId_model_key`(`providerId`, `model`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `subtitle_translations` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `movieId` INTEGER NULL,
    `episodeId` INTEGER NULL,
    `requestedById` VARCHAR(191) NULL,
    `modelId` INTEGER NULL,
    `modelDisplayName` VARCHAR(191) NOT NULL,
    `uploadEmbedId` INTEGER NULL,
    `resultEmbedId` INTEGER NULL,
    `libraryPath` VARCHAR(500) NOT NULL,
    `mode` ENUM('TRANSLATE', 'ADAPT') NOT NULL,
    `status` ENUM('WAITING_EMBED', 'QUEUED', 'EXTRACTING', 'TRANSLATING', 'EMBEDDING', 'COMPLETED', 'FAILED') NOT NULL,
    `sourceOrdinal` INTEGER NULL,
    `sourceLanguageIso3` VARCHAR(3) NOT NULL,
    `sourceTitle` VARCHAR(500) NULL,
    `targetTag` VARCHAR(35) NOT NULL,
    `cuesDone` INTEGER NOT NULL DEFAULT 0,
    `cuesTotal` INTEGER NULL,
    `errorKey` VARCHAR(100) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `subtitle_translations_status_createdAt_idx`(`status`, `createdAt`),
    INDEX `subtitle_translations_movieId_createdAt_idx`(`movieId`, `createdAt`),
    INDEX `subtitle_translations_episodeId_createdAt_idx`(`episodeId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `llm_models` ADD CONSTRAINT `llm_models_providerId_fkey` FOREIGN KEY (`providerId`) REFERENCES `llm_providers`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_translations` ADD CONSTRAINT `subtitle_translations_movieId_fkey` FOREIGN KEY (`movieId`) REFERENCES `movies`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_translations` ADD CONSTRAINT `subtitle_translations_episodeId_fkey` FOREIGN KEY (`episodeId`) REFERENCES `episodes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_translations` ADD CONSTRAINT `subtitle_translations_requestedById_fkey` FOREIGN KEY (`requestedById`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_translations` ADD CONSTRAINT `subtitle_translations_modelId_fkey` FOREIGN KEY (`modelId`) REFERENCES `llm_models`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_translations` ADD CONSTRAINT `subtitle_translations_uploadEmbedId_fkey` FOREIGN KEY (`uploadEmbedId`) REFERENCES `subtitle_embeds`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `subtitle_translations` ADD CONSTRAINT `subtitle_translations_resultEmbedId_fkey` FOREIGN KEY (`resultEmbedId`) REFERENCES `subtitle_embeds`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
