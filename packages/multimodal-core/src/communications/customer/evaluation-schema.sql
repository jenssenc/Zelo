-- 客户已交付评价候选；只新增不可变正文和独立收据。正式迁移编号、数据版本及根恢复由 PM 装配，未执行。
CREATE TABLE `multimodal_customer_evaluations` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `customer_id` VARCHAR(36) NOT NULL, `user_id` VARCHAR(191) NOT NULL,
  `source_kind` VARCHAR(12) NOT NULL, `order_id` VARCHAR(36) NOT NULL, `order_revision` BIGINT UNSIGNED NOT NULL,
  `delivery_id` VARCHAR(36) NOT NULL, `delivery_revision` BIGINT UNSIGNED NOT NULL,
  `delivered_at` DATETIME(3) NOT NULL, `recorded_at` DATETIME(3) NOT NULL, `schema_version` SMALLINT UNSIGNED NOT NULL,
  `body_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_customer_evaluation_operation` (`tenant_id`,`operation_id`),
  KEY `multimodal_customer_evaluation_delivery` (`tenant_id`,`user_id`,`source_kind`,`order_id`,`delivery_id`,`recorded_at`,`id`),
  CONSTRAINT `multimodal_customer_evaluation_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_customer_evaluation_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `evaluation_id` VARCHAR(36) NOT NULL, `user_id` VARCHAR(191) NOT NULL, `customer_id` VARCHAR(36) NOT NULL,
  `audience` VARCHAR(12) NOT NULL, `action` VARCHAR(40) NOT NULL, `schema_version` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_customer_evaluation_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_customer_evaluation_receipt_body` FOREIGN KEY (`tenant_id`,`evaluation_id`)
    REFERENCES `multimodal_customer_evaluations` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_customer_evaluation_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
