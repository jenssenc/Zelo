-- 原申请分票的独立收据与父子关系；沿原统一索引和发票申请同Native保存。
CREATE TABLE `multimodal_invoice_split_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `parent_request_id` VARCHAR(36) NOT NULL,
  `parent_revision` BIGINT UNSIGNED NOT NULL,
  `schema_version` INT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL,
  `result_json` JSON NOT NULL,
  CONSTRAINT `mm_invoice_split_revision` CHECK (`parent_revision` >= 1 AND `parent_revision` <= 9007199254740990 AND `schema_version` = 1),
  PRIMARY KEY (`tenant_id`,`operation_id`),
  UNIQUE KEY `multimodal_invoice_split_parent` (`tenant_id`,`enterprise_id`,`parent_request_id`),
  UNIQUE KEY `multimodal_invoice_split_enterprise` (`tenant_id`,`enterprise_id`,`operation_id`),
  CONSTRAINT `multimodal_invoice_split_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_split_parent_request` FOREIGN KEY (`tenant_id`,`enterprise_id`,`parent_request_id`)
    REFERENCES `multimodal_invoice_requests` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_invoice_split_links` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `parent_request_id` VARCHAR(36) NOT NULL,
  `child_request_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `ordinal` INT UNSIGNED NOT NULL,
  CONSTRAINT `mm_invoice_split_ordinal` CHECK (`ordinal` >= 1 AND `ordinal` <= 100),
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`child_request_id`),
  UNIQUE KEY `multimodal_invoice_split_ordinal` (`tenant_id`,`enterprise_id`,`operation_id`,`ordinal`),
  CONSTRAINT `multimodal_invoice_split_receipt_link` FOREIGN KEY (`tenant_id`,`enterprise_id`,`operation_id`)
    REFERENCES `multimodal_invoice_split_receipts` (`tenant_id`,`enterprise_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_split_link_parent` FOREIGN KEY (`tenant_id`,`enterprise_id`,`parent_request_id`)
    REFERENCES `multimodal_invoice_requests` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_invoice_split_child_request` FOREIGN KEY (`tenant_id`,`enterprise_id`,`child_request_id`)
    REFERENCES `multimodal_invoice_requests` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
