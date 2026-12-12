-- 退款失败后继关联候选；正式前进迁移及operation_index的refund_followup注册由中心负责，未执行。
-- 只保存不可变关联与独立收据；原退款、核销、银行资金和旧收据不修改。
CREATE TABLE `multimodal_refund_followups` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `original_refund_id` VARCHAR(36) NOT NULL, `successor_refund_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL, `confirmed_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_refund_followup_original` (`tenant_id`,`enterprise_id`,`original_refund_id`),
  UNIQUE KEY `multimodal_refund_followup_successor` (`tenant_id`,`enterprise_id`,`successor_refund_id`),
  UNIQUE KEY `multimodal_refund_followup_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_refund_followup_original_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`original_refund_id`)
    REFERENCES `multimodal_refunds` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_followup_successor_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`,`successor_refund_id`)
    REFERENCES `multimodal_refunds` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_followup_distinct` CHECK (`original_refund_id`<>`successor_refund_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_refund_followup_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `record_id` VARCHAR(36) NOT NULL, `original_refund_id` VARCHAR(36) NOT NULL, `successor_refund_id` VARCHAR(36) NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_refund_followup_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_followup_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`record_id`)
    REFERENCES `multimodal_refund_followups` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_refund_followup_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
