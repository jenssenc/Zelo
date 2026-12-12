-- 已由021-publishing登记的四张存量表；本候选仅用于仓储结构核对，不是新增迁移或执行入口。
-- 事件、news订阅、收件及存量communications_result继续使用原表；033+新增领域收据另由中心登记。
CREATE TABLE `multimodal_notification_drafts` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NULL,
  `state` VARCHAR(20) NOT NULL, `title` VARCHAR(160) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `notification_scope` (`tenant_id`,`enterprise_id`,`state`,`updated_at`),
  CONSTRAINT `multimodal_notification_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_notification_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_notification_version_owner` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_notification_drafts` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_report_subscriptions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `user_id` VARCHAR(191) NOT NULL, `audience` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `report_subscription_owner` (`tenant_id`,`user_id`,`audience`,`updated_at`),
  CONSTRAINT `multimodal_report_subscription_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_report_subscription_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_report_subscription_version_owner` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_report_subscriptions` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
