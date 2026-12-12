-- 多式联运Reporting正式迁移；参加原操作账，结构追加后不回写历史迁移。
CREATE TABLE `multimodal_period_financials` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `state` VARCHAR(20) NOT NULL, `from_at` DATETIME(3) NOT NULL, `until_at` DATETIME(3) NOT NULL, `replaces_id` VARCHAR(36) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_period_window` (`tenant_id`,`enterprise_id`,`state`,`from_at`,`until_at`),
  CONSTRAINT `multimodal_period_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_period_replacement` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_period_financials` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_period_state` CHECK (`state` IN ('draft','confirmed')),
  CONSTRAINT `multimodal_period_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_report_snapshots` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `kind` VARCHAR(20) NOT NULL, `cutoff_at` DATETIME(3) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_report_cutoff` (`tenant_id`,`enterprise_id`,`kind`,`cutoff_at`),
  CONSTRAINT `multimodal_report_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_report_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_supervision_notes` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `reference_kind` VARCHAR(30) NOT NULL, `reference_id` VARCHAR(191) NOT NULL, `previous_id` VARCHAR(36) NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_supervision_source` (`tenant_id`,`enterprise_id`,`reference_kind`,`reference_id`),
  CONSTRAINT `multimodal_supervision_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_supervision_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`previous_id`) REFERENCES `multimodal_supervision_notes` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_supervision_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_operations` ADD COLUMN `reporting_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD CONSTRAINT `multimodal_operation_reporting_enterprise` CHECK (`reporting_result` IS NULL OR (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL));
CREATE TABLE `multimodal_supervision_cases` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `reference_kind` VARCHAR(30) NOT NULL, `reference_id` VARCHAR(191) NOT NULL, `state` VARCHAR(30) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_supervision_cases_state` (`tenant_id`,`enterprise_id`,`state`,`created_at`),
  CONSTRAINT `multimodal_supervision_case_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_supervision_case_state` CHECK (`state` IN ('awaiting_reply','awaiting_review','closed')),
  CONSTRAINT `multimodal_supervision_case_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_supervision_case_events` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `case_id` VARCHAR(36) NOT NULL, `case_revision` BIGINT UNSIGNED NOT NULL, `kind` VARCHAR(30) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_supervision_case_step` (`tenant_id`,`enterprise_id`,`case_id`,`case_revision`),
  CONSTRAINT `multimodal_supervision_event_case` FOREIGN KEY (`tenant_id`,`enterprise_id`,`case_id`) REFERENCES `multimodal_supervision_cases` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_supervision_event_kind` CHECK (`kind` IN ('requested','replied','supplement_requested','closed')),
  CONSTRAINT `multimodal_supervision_event_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_performance_policies` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `effective_at` DATETIME(3) NOT NULL, `replaces_id` VARCHAR(36) NULL, `predecessor_key` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_performance_policy_chain` (`tenant_id`,`enterprise_id`,`predecessor_key`),
  CONSTRAINT `multimodal_performance_policy_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_performance_policy_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_performance_policies` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_performance_policy_chain_key` CHECK ((`replaces_id` IS NULL AND `predecessor_key` = 'root') OR (`replaces_id` IS NOT NULL AND `predecessor_key` = `replaces_id`)),
  CONSTRAINT `multimodal_performance_policy_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_performance_reviews` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `report_id` VARCHAR(36) NOT NULL, `subject_kind` VARCHAR(20) NOT NULL, `subject_id` VARCHAR(191) NOT NULL, `action` VARCHAR(20) NOT NULL,
  `replaces_id` VARCHAR(36) NULL, `decision_key` CHAR(64) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), UNIQUE KEY `multimodal_performance_review_once` (`tenant_id`,`enterprise_id`,`decision_key`),
  CONSTRAINT `multimodal_performance_review_report` FOREIGN KEY (`tenant_id`,`enterprise_id`,`report_id`) REFERENCES `multimodal_report_snapshots` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_performance_review_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`replaces_id`) REFERENCES `multimodal_performance_reviews` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_performance_review_action` CHECK (`action` IN ('reward','improvement')),
  CONSTRAINT `multimodal_performance_review_append` CHECK (`revision` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
