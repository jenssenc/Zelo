-- 人工企业读取范围候选；公共Webhook仍是唯一消息投递账，本域只保存批准事实和原操作收据。
-- 正式迁移及carrier_connection_scope索引域登记由根宿主办理，本文件不执行SQL。
-- 公共连接/服务沿SDK同Native核验，不假定跨归属表的字符排序规则；不可变版本仅追加。
CREATE TABLE `multimodal_carrier_scope_versions` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL,
  `target_version` INT UNSIGNED NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `service_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `state` VARCHAR(12) NOT NULL,
  `body` JSON NOT NULL,
  `body_sha256` CHAR(64) NOT NULL,
  PRIMARY KEY (`tenant_id`,`connection_id`,`target_version`,`revision`),
  UNIQUE KEY `mm_carrier_scope_version_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `mm_carrier_scope_version_state` CHECK (`state` IN ('confirmed','revoked')),
  CONSTRAINT `mm_carrier_scope_version_numbers` CHECK (`target_version` >= 1 AND `revision` >= 1 AND `revision` <= 9007199254740991),
  CONSTRAINT `mm_carrier_scope_version_index` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_carrier_scope_current` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL,
  `target_version` INT UNSIGNED NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`tenant_id`,`connection_id`,`target_version`),
  CONSTRAINT `mm_carrier_scope_current_version` FOREIGN KEY (`tenant_id`,`connection_id`,`target_version`,`revision`)
    REFERENCES `multimodal_carrier_scope_versions` (`tenant_id`,`connection_id`,`target_version`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_carrier_scope_operations` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL,
  `target_version` INT UNSIGNED NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `body` JSON NOT NULL,
  `body_sha256` CHAR(64) NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  UNIQUE KEY `mm_carrier_scope_receipt_version` (`tenant_id`,`connection_id`,`target_version`,`revision`),
  CONSTRAINT `mm_carrier_scope_receipt_index` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `mm_carrier_scope_receipt_version` FOREIGN KEY (`tenant_id`,`connection_id`,`target_version`,`revision`)
    REFERENCES `multimodal_carrier_scope_versions` (`tenant_id`,`connection_id`,`target_version`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
