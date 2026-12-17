-- 短信原操作的独立脱敏收据；同一Native先保存原operations索引，再保存本表和审计。
-- 公共NULL索引仍受030原约束限制；本迁移不扩旧结果列或CHECK，不执行外部短信。
CREATE TABLE `multimodal_sms_delivery_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL,
  `actor_id` VARCHAR(191) NOT NULL,
  `fingerprint` CHAR(64) NOT NULL,
  `target_id` VARCHAR(191) NOT NULL,
  `event_id` VARCHAR(191) NOT NULL,
  `action` VARCHAR(12) NOT NULL,
  `audience` VARCHAR(12) NOT NULL,
  `delivery_count` SMALLINT UNSIGNED NOT NULL,
  `deliveries_sha256` CHAR(64) NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL,
  `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  KEY `multimodal_sms_receipt_event` (`tenant_id`,`event_id`,`recorded_at`),
  CONSTRAINT `multimodal_sms_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operations` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
