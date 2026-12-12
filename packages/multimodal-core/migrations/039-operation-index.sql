-- 全域操作号索引只保存原身份、请求摘要、真实企业快照与结果定位。
-- 原结果和全部旧CHECK保持；新公共短信/知识结果不再插入旧宽表。
-- 既有键逐字回填，不推断业务结果；索引、各域收据和审计须同一事务提交。
CREATE TABLE `multimodal_operation_index` (
  `tenant_id` VARCHAR(191) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL,
  `storage_kind` VARCHAR(64) NOT NULL,
  `actor_id` VARCHAR(191) NOT NULL,
  `request_sha256` CHAR(64) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL,
  `enterprise_snapshot` JSON NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_operation_index_storage` CHECK (CHAR_LENGTH(`storage_kind`)>0),
  CONSTRAINT `multimodal_operation_index_enterprise` CHECK (
    (`enterprise_id` IS NULL AND `enterprise_snapshot` IS NULL) OR
    (`enterprise_id` IS NOT NULL AND `enterprise_snapshot` IS NOT NULL AND JSON_TYPE(`enterprise_snapshot`)='OBJECT'
      AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`enterprise_snapshot`,'$.id'))=`enterprise_id`,FALSE))
      AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`enterprise_snapshot`,'$.tenantId'))=`tenant_id`,FALSE)))
  )
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

INSERT INTO `multimodal_operation_index` (`tenant_id`,`operation_id`,`storage_kind`,`actor_id`,`request_sha256`,`enterprise_id`,`enterprise_snapshot`)
  SELECT `tenant_id`,`operation_id`,'legacy',`actor_id`,`fingerprint`,`enterprise_id`,`result` FROM `multimodal_operations`;

ALTER TABLE `multimodal_operations`
  ADD CONSTRAINT `multimodal_operation_global_key` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `multimodal_sms_delivery_receipts`
  DROP FOREIGN KEY `multimodal_sms_receipt_operation`,
  ADD CONSTRAINT `multimodal_sms_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `multimodal_knowledge_binding_receipts`
  DROP FOREIGN KEY `multimodal_knowledge_receipt_operation`,
  ADD CONSTRAINT `multimodal_knowledge_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
