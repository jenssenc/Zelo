-- 知识绑定独立脱敏收据候选；唯一操作号、真实企业快照和审计仍参加原Native。
-- 公共NULL索引保留旧030兼容缺口；正式迁移及根保存围栏由中心核收，本文件不执行或改旧CHECK。
CREATE TABLE `multimodal_knowledge_binding_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL,
  `actor_id` VARCHAR(191) NOT NULL,
  `fingerprint` CHAR(64) NOT NULL,
  `binding_id` VARCHAR(36) NOT NULL,
  `binding_revision` BIGINT UNSIGNED NOT NULL,
  `action` VARCHAR(12) NOT NULL,
  `state` VARCHAR(12) NOT NULL,
  `audience` VARCHAR(12) NOT NULL,
  `schema_version` SMALLINT UNSIGNED NOT NULL,
  `recorded_at` DATETIME(3) NOT NULL,
  `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  KEY `multimodal_knowledge_receipt_binding` (`tenant_id`,`binding_id`,`binding_revision`),
  CONSTRAINT `multimodal_knowledge_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operations` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
