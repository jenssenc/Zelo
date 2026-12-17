-- 业务结构随 059-additional-charge-bases.sql 交付，不从模块单独执行。
-- 原费用、交易、核销和发票表不变；同租户原写锁内追加，原合同接受版本另由同Native业务参加者复核。
CREATE TABLE `multimodal_additional_charge_bases` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `basis_id` VARCHAR(36) NOT NULL, `source_kind` VARCHAR(16) NOT NULL, `source_id` VARCHAR(36) NOT NULL, `source_line_id` VARCHAR(80) NOT NULL,
  `business_kind` VARCHAR(16) NOT NULL, `business_id` VARCHAR(36) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `replaces_id` VARCHAR(36) NULL, `operation_id` VARCHAR(36) NOT NULL, `confirmed_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_additional_charge_version` (`tenant_id`,`enterprise_id`,`basis_id`,`version`),
  UNIQUE KEY `multimodal_additional_charge_source` (`tenant_id`,`enterprise_id`,`source_kind`,`source_id`,`source_line_id`,`version`),
  UNIQUE KEY `multimodal_additional_charge_scope` (`tenant_id`,`enterprise_id`,`basis_id`,`id`),
  UNIQUE KEY `multimodal_additional_charge_operation` (`tenant_id`,`operation_id`),
  KEY `multimodal_additional_charge_business` (`tenant_id`,`enterprise_id`,`business_kind`,`business_id`,`basis_id`,`version`),
  CONSTRAINT `multimodal_additional_charge_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_additional_charge_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`basis_id`,`replaces_id`)
    REFERENCES `multimodal_additional_charge_bases` (`tenant_id`,`enterprise_id`,`basis_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_additional_charge_versions` CHECK (`version` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_additional_charge_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `basis_id` VARCHAR(36) NOT NULL, `record_id` VARCHAR(36) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_additional_charge_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_additional_charge_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`basis_id`,`record_id`)
    REFERENCES `multimodal_additional_charge_bases` (`tenant_id`,`enterprise_id`,`basis_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_additional_charge_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
