-- 原理赔科目与价税依据及独立收据的前进迁移；不改索赔责任、费用、资金或旧操作宽表。
-- 结构来源：src/settlements/claim-accounting/schema.sql；仅制备，执行沿独立数据库授权。
CREATE TABLE `multimodal_claim_accounting_bases` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `claim_id` VARCHAR(36) NOT NULL, `claim_revision` BIGINT UNSIGNED NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `replaces_id` VARCHAR(36) NULL, `operation_id` VARCHAR(36) NOT NULL, `confirmed_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_claim_accounting_version` (`tenant_id`,`enterprise_id`,`claim_id`,`version`),
  UNIQUE KEY `multimodal_claim_accounting_scope` (`tenant_id`,`enterprise_id`,`claim_id`,`id`),
  UNIQUE KEY `multimodal_claim_accounting_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_claim_accounting_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_claim_accounting_claim` FOREIGN KEY (`tenant_id`,`claim_id`)
    REFERENCES `multimodal_exception_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_claim_accounting_previous` FOREIGN KEY (`tenant_id`,`enterprise_id`,`claim_id`,`replaces_id`)
    REFERENCES `multimodal_claim_accounting_bases` (`tenant_id`,`enterprise_id`,`claim_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_claim_accounting_versions` CHECK (`version` BETWEEN 1 AND 9007199254740990 AND `claim_revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_claim_accounting_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `claim_id` VARCHAR(36) NOT NULL, `record_id` VARCHAR(36) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_claim_accounting_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_claim_accounting_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`claim_id`,`record_id`)
    REFERENCES `multimodal_claim_accounting_bases` (`tenant_id`,`enterprise_id`,`claim_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_claim_accounting_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
