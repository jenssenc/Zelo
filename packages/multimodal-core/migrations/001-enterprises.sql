-- 本Core独立命名空间。仅制备迁移材料，不由应用启动或登记自动执行。
CREATE TABLE `multimodal_tenant_locks` (
  `tenant_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_enterprises` (
  `tenant_id` VARCHAR(36) NOT NULL,
  `id` VARCHAR(36) NOT NULL,
  `legal_name` VARCHAR(160) NOT NULL,
  `credit_code` CHAR(18) NOT NULL,
  `contact_name` VARCHAR(80) NOT NULL,
  `contact_phone` VARCHAR(40) NOT NULL,
  `evidence` TEXT NOT NULL,
  `created_by` VARCHAR(36) NOT NULL,
  `organization_id` VARCHAR(36) NULL,
  `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `review_note` TEXT NULL,
  `reviewed_by` VARCHAR(36) NULL,
  `reviewed_at` DATETIME(3) NULL,
  `administrator_id` VARCHAR(36) NULL,
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`, `id`),
  UNIQUE KEY `multimodal_enterprise_credit` (`tenant_id`, `credit_code`),
  KEY `multimodal_enterprise_creator` (`tenant_id`, `created_by`, `created_at`, `id`),
  CONSTRAINT `multimodal_enterprise_state` CHECK (`state` IN ('submitted','approved','rejected','active','suspended')),
  CONSTRAINT `multimodal_enterprise_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_enterprise_members` (
  `tenant_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(36) NOT NULL,
  `role` VARCHAR(32) NOT NULL,
  `active` BOOLEAN NOT NULL,
  `evidence` TEXT NOT NULL,
  PRIMARY KEY (`tenant_id`, `enterprise_id`, `user_id`),
  CONSTRAINT `multimodal_member_enterprise` FOREIGN KEY (`tenant_id`, `enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_member_role` CHECK (`role` IN ('administrator'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_operations` (
  `tenant_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `actor_id` VARCHAR(36) NOT NULL,
  `fingerprint` CHAR(64) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `result` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`, `operation_id`),
  KEY `multimodal_operation_enterprise` (`tenant_id`, `enterprise_id`),
  CONSTRAINT `multimodal_operation_enterprise_fk` FOREIGN KEY (`tenant_id`, `enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`, `id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
