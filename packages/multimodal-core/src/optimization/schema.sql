-- MM17优化方案后继草稿；由专项负责人定序迁入原链，本文件不参与正式迁移加载。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `optimization_result` JSON NULL,
  ADD CONSTRAINT `multimodal_optimization_receipt_scope` CHECK (`optimization_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`optimization_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`optimization_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`optimization_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)
  ));

CREATE TABLE `multimodal_optimization_runs` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `waybill_id` VARCHAR(36) NOT NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  `assignment_operation_id` VARCHAR(36) NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `multimodal_optimization_enterprise` (`tenant_id`,`enterprise_id`,`updated_at`),
  UNIQUE KEY `multimodal_optimization_assignment` (`tenant_id`,`assignment_operation_id`),
  CONSTRAINT `multimodal_optimization_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_optimization_waybill_fk` FOREIGN KEY (`tenant_id`,`waybill_id`) REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_optimization_assignment_fk` FOREIGN KEY (`tenant_id`,`assignment_operation_id`) REFERENCES `multimodal_operations` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_optimization_state` CHECK (`state` IN ('prepared','selected','adopted','discarded')),
  CONSTRAINT `multimodal_optimization_result` CHECK ((`state`='adopted' AND `assignment_operation_id` IS NOT NULL) OR (`state`<>'adopted' AND `assignment_operation_id` IS NULL)),
  CONSTRAINT `multimodal_optimization_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_optimization_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_optimization_history_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_optimization_runs` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
