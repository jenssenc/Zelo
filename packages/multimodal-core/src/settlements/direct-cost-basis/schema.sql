-- 自营成本核准依据的两表结构候选；正式前进迁移、统一索引storageKind登记归PM，本文件不执行。
-- 仅留原外部费用、不可变依据及独立收据，实际成本仍在原multimodal_cost_allocations。
CREATE TABLE `multimodal_direct_cost_bases` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `basis_id` VARCHAR(36) NOT NULL, `external_reference` VARCHAR(191) NOT NULL,
  `version` BIGINT UNSIGNED NOT NULL, `replaces_id` VARCHAR(36) NULL, `operation_id` VARCHAR(36) NOT NULL,
  `confirmed_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_direct_cost_basis_version` (`tenant_id`,`enterprise_id`,`basis_id`,`version`),
  UNIQUE KEY `multimodal_direct_cost_basis_reference_version` (`tenant_id`,`enterprise_id`,`external_reference`,`version`),
  UNIQUE KEY `multimodal_direct_cost_basis_scope` (`tenant_id`,`enterprise_id`,`basis_id`,`id`),
  UNIQUE KEY `multimodal_direct_cost_basis_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_direct_cost_basis_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_direct_cost_basis_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`basis_id`,`replaces_id`)
    REFERENCES `multimodal_direct_cost_bases` (`tenant_id`,`enterprise_id`,`basis_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_direct_cost_basis_versions` CHECK (`version` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_direct_cost_basis_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `basis_id` VARCHAR(36) NOT NULL, `record_id` VARCHAR(36) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_direct_cost_basis_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_direct_cost_basis_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`basis_id`,`record_id`)
    REFERENCES `multimodal_direct_cost_bases` (`tenant_id`,`enterprise_id`,`basis_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_direct_cost_basis_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
