-- 新短信领域收据候选；唯一操作号、企业快照和原审计仍由原Native及multimodal_operations提供。
-- 只保存既有SmsReceipt脱敏投影；正式迁移及公共范围索引准入由中心核收，不执行或改旧CHECK。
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
