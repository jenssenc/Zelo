-- 阶段收入净额核准及独立收据候选；正式迁移编号和全域原号登记由中心核定，未执行。
CREATE TABLE `multimodal_revenue_stage_approvals` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `charge_id` VARCHAR(36) NOT NULL, `performance_id` VARCHAR(36) NOT NULL, `decision_reference` VARCHAR(160) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL, `approved_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  `revision` INT NOT NULL DEFAULT 1, `previous_approval_id` VARCHAR(36) NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_revenue_stage_source` (`tenant_id`,`enterprise_id`,`charge_id`,`performance_id`,`revision`),
  UNIQUE KEY `multimodal_revenue_stage_previous` (`tenant_id`,`enterprise_id`,`previous_approval_id`),
  UNIQUE KEY `multimodal_revenue_stage_reference` (`tenant_id`,`enterprise_id`,`decision_reference`),
  UNIQUE KEY `multimodal_revenue_stage_operation` (`tenant_id`,`operation_id`),
  KEY `multimodal_revenue_stage_charge` (`tenant_id`,`enterprise_id`,`charge_id`,`approved_at`,`id`),
  CONSTRAINT `multimodal_revenue_stage_charge_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`)
    REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_revenue_stage_previous_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`previous_approval_id`)
    REFERENCES `multimodal_revenue_stage_approvals` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_revenue_stage_approval_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `record_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL, `schema_version` INT NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_revenue_stage_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_revenue_stage_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`record_id`)
    REFERENCES `multimodal_revenue_stage_approvals` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_revenue_stage_receipt_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`)
    REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
