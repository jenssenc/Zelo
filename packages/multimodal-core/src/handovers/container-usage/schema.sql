-- 供根合并的前进表源。正式迁移编号及全域操作号类型由根登记；不直接执行此文件。
CREATE TABLE `multimodal_container_usage` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `container_id` VARCHAR(36) NOT NULL,
  `manager_id` VARCHAR(36) NOT NULL, `responsible_id` VARCHAR(36) NOT NULL, `destination_id` VARCHAR(36) NOT NULL,
  `active_container_id` VARCHAR(36) NULL, `state` VARCHAR(24) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `issued_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `returned_at` DATETIME(3) NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_usage_active_box` (`tenant_id`,`active_container_id`),
  KEY `multimodal_usage_managed` (`tenant_id`,`manager_id`,`updated_at`,`id`),
  KEY `multimodal_usage_responsible` (`tenant_id`,`responsible_id`,`updated_at`,`id`),
  KEY `multimodal_usage_destination` (`tenant_id`,`destination_id`,`updated_at`,`id`),
  KEY `multimodal_usage_box` (`tenant_id`,`container_id`,`state`,`returned_at`),
  KEY `multimodal_usage_at_packing` (`tenant_id`,`container_id`,`issued_at`,`returned_at`),
  CONSTRAINT `multimodal_usage_box_fk` FOREIGN KEY (`tenant_id`,`container_id`)
    REFERENCES `multimodal_container_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_manager_fk` FOREIGN KEY (`tenant_id`,`manager_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_responsible_fk` FOREIGN KEY (`tenant_id`,`responsible_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_destination_fk` FOREIGN KEY (`tenant_id`,`destination_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_active_state` CHECK ((`state`='returned' AND `active_container_id` IS NULL AND `returned_at` IS NOT NULL)
    OR (`state` IN ('in_use','awaiting_receipt','return_rejected') AND `active_container_id` IS NOT NULL AND `active_container_id`=`container_id` AND `returned_at` IS NULL)),
  CONSTRAINT `multimodal_usage_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_container_usage_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_usage_version_fk` FOREIGN KEY (`tenant_id`,`id`)
    REFERENCES `multimodal_container_usage` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_version_num` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_container_usage_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `usage_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `schema_version` INT NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`), UNIQUE KEY `multimodal_usage_receipt_version` (`tenant_id`,`usage_id`,`revision`),
  CONSTRAINT `multimodal_usage_receipt_op_fk` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_receipt_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_receipt_version_fk` FOREIGN KEY (`tenant_id`,`usage_id`,`revision`)
    REFERENCES `multimodal_container_usage_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_usage_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
