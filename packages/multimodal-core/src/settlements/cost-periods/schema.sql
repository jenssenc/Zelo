-- 采购成本期间归属两表候选。正式迁移编号、摘要和登记由中心核定。
CREATE TABLE `multimodal_cost_period_approvals` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `charge_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `previous_id` VARCHAR(36) NULL,
  `operation_id` VARCHAR(36) NOT NULL, `decision_reference` VARCHAR(160) NOT NULL, `approved_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_cost_period_charge_version` (`tenant_id`,`enterprise_id`,`charge_id`,`revision`),
  UNIQUE KEY `multimodal_cost_period_charge_record` (`tenant_id`,`enterprise_id`,`charge_id`,`id`),
  UNIQUE KEY `multimodal_cost_period_previous` (`tenant_id`,`enterprise_id`,`previous_id`),
  UNIQUE KEY `multimodal_cost_period_reference` (`tenant_id`,`enterprise_id`,`decision_reference`),
  UNIQUE KEY `multimodal_cost_period_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_cost_period_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`)
    REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_cost_period_previous_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`,`previous_id`)
    REFERENCES `multimodal_cost_period_approvals` (`tenant_id`,`enterprise_id`,`charge_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_cost_period_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_cost_period_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `record_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL, `schema_version` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_cost_period_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_cost_period_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`,`record_id`)
    REFERENCES `multimodal_cost_period_approvals` (`tenant_id`,`enterprise_id`,`charge_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_cost_period_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
