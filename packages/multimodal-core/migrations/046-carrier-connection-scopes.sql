-- 真实公共Webhook连接的人工企业读取范围；批准版本、当前指针及独立原号沿原统一索引。
-- 同一Native保存并审计，不改公共连接、服务grant、投递账或旧operations约束。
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
