-- 本人通知的处理元数据与不可变原操作结果，不复制原消息正文或改变投递事实。
CREATE TABLE `personal_notification_states` (
    `tenantId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `notificationId` VARCHAR(191) NOT NULL,
    `isRead` BOOLEAN NOT NULL,
    `archived` BOOLEAN NOT NULL,
    `revision` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`tenantId`, `userId`, `notificationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `personal_notification_operations` (
    `tenantId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `operationId` VARCHAR(36) NOT NULL,
    `requestHash` VARCHAR(64) NOT NULL,
    `receipt` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL,
    PRIMARY KEY (`tenantId`, `userId`, `operationId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE INDEX `NotificationSendLog_personal_sent_idx` ON `NotificationSendLog` (`tenantId`, `targetName`, `sentAt`, `id`);
