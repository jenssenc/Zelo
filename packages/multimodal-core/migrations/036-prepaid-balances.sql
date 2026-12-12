-- 原预收余款双签结转、用途及不可变收据；依赖001～035，不增加银行流水或宽表结果列。
-- 原金额消费者须与本结构同版安装；迁移执行仍沿原账和批准窗口。
CREATE TABLE `multimodal_prepaid_carryovers` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `id` VARCHAR(36) NOT NULL,
  `customer_id` VARCHAR(36) NOT NULL,
  `movement_id` VARCHAR(36) NOT NULL,
  `business_kind` VARCHAR(20) NOT NULL,
  `business_id` VARCHAR(36) NOT NULL,
  `proposal_fingerprint` CHAR(64) NOT NULL,
  `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_prepaid_proposal` (`tenant_id`,`enterprise_id`,`movement_id`,`proposal_fingerprint`),
  KEY `multimodal_prepaid_business` (`tenant_id`,`enterprise_id`,`customer_id`,`business_kind`,`business_id`,`created_at`),
  CONSTRAINT `multimodal_prepaid_movement` FOREIGN KEY (`tenant_id`,`enterprise_id`,`movement_id`) REFERENCES `multimodal_money_movements` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_prepaid_customer` FOREIGN KEY (`tenant_id`,`enterprise_id`,`customer_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_prepaid_events` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `carryover_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `action` VARCHAR(20) NOT NULL,
  `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`carryover_id`,`revision`),
  UNIQUE KEY `multimodal_prepaid_event_operation` (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_prepaid_event_carryover` FOREIGN KEY (`tenant_id`,`enterprise_id`,`carryover_id`) REFERENCES `multimodal_prepaid_carryovers` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_prepaid_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `carryover_id` VARCHAR(36) NOT NULL,
  `carryover_revision` BIGINT UNSIGNED NOT NULL,
  `action` VARCHAR(20) NOT NULL,
  `audience` VARCHAR(12) NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL,
  `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_prepaid_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operations` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_prepaid_receipt_carryover` FOREIGN KEY (`tenant_id`,`enterprise_id`,`carryover_id`) REFERENCES `multimodal_prepaid_carryovers` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
