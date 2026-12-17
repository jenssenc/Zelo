-- 055：保留正式报价的货主诉求、销售答复和原操作；不改报价或合同历史。
CREATE TABLE `multimodal_quote_negotiations` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `quote_id` VARCHAR(36) NOT NULL, `quote_revision` BIGINT UNSIGNED NOT NULL,
  `customer_user_id` VARCHAR(191) NOT NULL, `revision` SMALLINT UNSIGNED NOT NULL,
  `requested_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  KEY `multimodal_negotiation_enterprise` (`tenant_id`,`enterprise_id`,`requested_at`,`id`),
  KEY `multimodal_negotiation_customer` (`tenant_id`,`enterprise_id`,`quote_id`,`customer_user_id`,`requested_at`,`id`),
  KEY `multimodal_negotiation_original_quote` (`tenant_id`,`quote_id`,`quote_revision`),
  CONSTRAINT `multimodal_negotiation_quote_fk` FOREIGN KEY (`tenant_id`,`quote_id`,`quote_revision`)
    REFERENCES `multimodal_order_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_negotiation_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_negotiation_revision` CHECK (`revision` IN (1,2))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_quote_negotiation_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `negotiation_id` VARCHAR(36) NOT NULL, `revision` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  UNIQUE KEY `multimodal_negotiation_receipt_revision` (`tenant_id`,`enterprise_id`,`negotiation_id`,`revision`),
  CONSTRAINT `multimodal_negotiation_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_negotiation_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`negotiation_id`)
    REFERENCES `multimodal_quote_negotiations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_negotiation_receipt_version` CHECK (`revision` IN (1,2))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
