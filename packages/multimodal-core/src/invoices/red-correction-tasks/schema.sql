-- 仅供中心核收为正式迁移；运行入口不扫描或执行本草稿。不新增资金、票据或操作账。
CREATE TABLE `multimodal_invoice_red_tasks` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `business_kind` VARCHAR(20) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `source_fingerprint` CHAR(64) NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  KEY `multimodal_red_task_queue` (`tenant_id`,`enterprise_id`,`state`,`created_at`,`id`),
  KEY `multimodal_red_task_business` (`tenant_id`,`enterprise_id`,`business_kind`,`business_id`,`state`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_invoice_red_task_events` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `task_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`task_id`,`revision`),
  KEY `multimodal_red_task_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_red_task_event_parent` FOREIGN KEY (`tenant_id`,`enterprise_id`,`task_id`)
    REFERENCES `multimodal_invoice_red_tasks` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
