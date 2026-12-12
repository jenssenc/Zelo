-- 原账单逐行认可、异议、答复与实际处理归属；仅新增本域五表。
-- 收据引用039统一操作号，不增加旧操作结果列或更改已有CHECK；本文件不执行迁移。
CREATE TABLE `multimodal_statement_reviews` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `statement_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(20) NOT NULL,
  `created_at` DATETIME(3) NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`statement_id`),
  CONSTRAINT `multimodal_statement_review_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`)
    REFERENCES `multimodal_statements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_review_state` CHECK (`state` IN ('disputed','answered','agreed','applied')),
  CONSTRAINT `multimodal_statement_review_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_statement_review_items` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `statement_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`statement_id`,`charge_id`), KEY `multimodal_statement_review_charge` (`tenant_id`,`enterprise_id`,`charge_id`),
  CONSTRAINT `multimodal_statement_review_item_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`)
    REFERENCES `multimodal_statement_reviews` (`tenant_id`,`enterprise_id`,`statement_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_review_item_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_id`)
    REFERENCES `multimodal_charges` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_statement_review_events` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `statement_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `action` VARCHAR(20) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`statement_id`,`revision`), UNIQUE KEY `multimodal_statement_review_event_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_statement_review_event_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`)
    REFERENCES `multimodal_statement_reviews` (`tenant_id`,`enterprise_id`,`statement_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_review_event_action` CHECK (`action` IN ('decide','respond','apply')),
  CONSTRAINT `multimodal_statement_review_event_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_statement_review_credits` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `adjustment_id` VARCHAR(36) NOT NULL,
  `statement_id` VARCHAR(36) NOT NULL, `charge_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`adjustment_id`),
  CONSTRAINT `multimodal_statement_review_credit_line` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`,`charge_id`)
    REFERENCES `multimodal_statement_review_items` (`tenant_id`,`enterprise_id`,`statement_id`,`charge_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_review_credit_original` FOREIGN KEY (`tenant_id`,`enterprise_id`,`adjustment_id`)
    REFERENCES `multimodal_charge_adjustments` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_statement_review_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `statement_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `action` VARCHAR(20) NOT NULL,
  `audience` VARCHAR(16) NOT NULL, `schema_version` SMALLINT UNSIGNED NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_statement_review_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_review_receipt_event` FOREIGN KEY (`tenant_id`,`enterprise_id`,`statement_id`,`revision`)
    REFERENCES `multimodal_statement_review_events` (`tenant_id`,`enterprise_id`,`statement_id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_statement_review_receipt_action` CHECK (`action` IN ('decide','respond','apply')),
  CONSTRAINT `multimodal_statement_review_receipt_audience` CHECK (`audience` IN ('operator','client')),
  CONSTRAINT `multimodal_statement_review_receipt_schema` CHECK (`schema_version` = 1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
