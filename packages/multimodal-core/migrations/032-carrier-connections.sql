-- 承运商连接、不可变版本和交换引用；只扩原操作账。须由正式迁移链执行。
ALTER TABLE `multimodal_operations` ADD COLUMN `carrier_result` JSON NULL;
CREATE TABLE `multimodal_carrier_connections` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(24) NOT NULL, `governing_revision` BIGINT UNSIGNED NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `carrier_enterprise` (`tenant_id`,`enterprise_id`,`state`),
  CONSTRAINT `multimodal_carrier_connections_fk_1` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_connection_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(24) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`), CONSTRAINT `multimodal_carrier_connection_versions_fk_1` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_mappings` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL, `mapping_version` BIGINT UNSIGNED NOT NULL,
  `object_type` VARCHAR(128) NOT NULL, `external_id` VARCHAR(160) NOT NULL, `local_id` VARCHAR(191) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `carrier_external` (`tenant_id`,`connection_id`,`mapping_version`,`object_type`,`external_id`),
  UNIQUE KEY `carrier_local` (`tenant_id`,`connection_id`,`mapping_version`,`object_type`,`local_id`),
  CONSTRAINT `multimodal_carrier_mappings_fk_1` FOREIGN KEY (`tenant_id`,`connection_id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_mapping_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `connection_id` VARCHAR(36) NOT NULL, `mapping_version` BIGINT UNSIGNED NOT NULL, `object_type` VARCHAR(128) NOT NULL,
  `external_id` VARCHAR(160) NOT NULL, `local_id` VARCHAR(191) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(24) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`), CONSTRAINT `multimodal_carrier_mapping_versions_fk_1` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_carrier_mappings` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_inbox` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `connection_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL, `external_request_id` VARCHAR(160) NOT NULL, `event_id` VARCHAR(160) NULL,
  `object_type` VARCHAR(128) NOT NULL, `external_id` VARCHAR(160) NOT NULL, `source_sequence` BIGINT UNSIGNED NULL,
  `disposition` VARCHAR(24) NOT NULL, `received_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `carrier_operation` (`tenant_id`,`connection_id`,`operation_id`),
  UNIQUE KEY `carrier_request` (`tenant_id`,`connection_id`,`external_request_id`), UNIQUE KEY `carrier_event` (`tenant_id`,`connection_id`,`event_id`),
  KEY `carrier_sequence` (`tenant_id`,`connection_id`,`object_type`,`external_id`,`disposition`,`source_sequence`),
  CONSTRAINT `multimodal_carrier_inbox_fk_1` FOREIGN KEY (`tenant_id`,`connection_id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_inbox_fk_2` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operations` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_outbox` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `connection_id` VARCHAR(36) NOT NULL,
  `event_id` VARCHAR(160) NOT NULL, `execution_id` VARCHAR(191) NULL, `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `carrier_outbound_event` (`tenant_id`,`connection_id`,`event_id`), KEY `carrier_execution` (`tenant_id`,`execution_id`),
  CONSTRAINT `multimodal_carrier_outbox_fk_1` FOREIGN KEY (`tenant_id`,`connection_id`) REFERENCES `multimodal_carrier_connections` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
