-- 检查、维护、司机工作及场站安全版本；同一原操作账支持无企业的公共安全结果。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `resource_safety_result` JSON NULL,
  DROP CHECK `multimodal_operation_result_presence`,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK (
    (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT') OR
    (`enterprise_id` IS NULL AND `result` IS NULL AND (
      (`transport_result` IS NOT NULL AND `resource_safety_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`transport_result`,'$.record.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.kind')) IN ('node','reference_route'),FALSE)) OR
      (`resource_safety_result` IS NOT NULL AND `transport_result` IS NULL
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.operationId'))=`operation_id`,FALSE)
        AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`resource_safety_result`,'$.safety.tenantId'))=`tenant_id`,FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.enterpriseId'))='NULL',FALSE)
        AND COALESCE(JSON_TYPE(JSON_EXTRACT(`resource_safety_result`,'$.safety.data'))='OBJECT',FALSE))
    ))
  );

CREATE TABLE `multimodal_safety_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NULL,
  `kind` VARCHAR(24) NOT NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `active_version` BIGINT UNSIGNED NULL, `target_id` VARCHAR(36) NULL, `registry` VARCHAR(80) NULL, `identifier` VARCHAR(120) NULL,
  `live_identifier` VARCHAR(120) NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_safety_equipment_identity` (`tenant_id`,`registry`,`live_identifier`),
  KEY `multimodal_safety_owner` (`tenant_id`,`enterprise_id`,`kind`,`state`),
  KEY `multimodal_safety_target` (`tenant_id`,`target_id`,`kind`),
  CONSTRAINT `multimodal_safety_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_safety_kind` CHECK (`kind` IN ('standard','equipment','plan','inspection','maintenance','unavailability','driver_work','training','driver_policy')),
  CONSTRAINT `multimodal_safety_state` CHECK (`state` IN ('draft','active','recorded','in_progress','completed','reviewed','retired','released','deleted')),
  CONSTRAINT `multimodal_safety_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_safety_active_revision` CHECK (`active_version` IS NULL OR `active_version` BETWEEN 1 AND `revision`),
  CONSTRAINT `multimodal_safety_live_identity` CHECK (
    (`state`='deleted' AND `live_identifier` IS NULL) OR (`state`<>'deleted' AND `live_identifier` <=> `identifier`)),
  CONSTRAINT `multimodal_safety_equipment_presence` CHECK (
    (`kind`='equipment' AND `registry` IS NOT NULL AND `identifier` IS NOT NULL) OR (`kind`<>'equipment' AND `registry` IS NULL AND `identifier` IS NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_safety_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `enterprise_id` VARCHAR(36) NULL, `kind` VARCHAR(24) NOT NULL, `title` VARCHAR(160) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_safety_version_record` FOREIGN KEY (`tenant_id`,`id`)
    REFERENCES `multimodal_safety_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_safety_version_owner` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_safety_references` (
  `id` VARCHAR(36) NOT NULL,
  `tenant_id` VARCHAR(191) NOT NULL, `source_id` VARCHAR(36) NOT NULL, `source_revision` BIGINT UNSIGNED NOT NULL,
  `transport_id` VARCHAR(36) NULL, `transport_revision` BIGINT UNSIGNED NULL,
  `safety_id` VARCHAR(36) NULL, `safety_revision` BIGINT UNSIGNED NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_safety_transport_ref` (`tenant_id`,`source_id`,`source_revision`,`transport_id`,`transport_revision`),
  UNIQUE KEY `multimodal_safety_self_ref` (`tenant_id`,`source_id`,`source_revision`,`safety_id`,`safety_revision`),
  KEY `multimodal_safety_transport_target` (`tenant_id`,`transport_id`,`transport_revision`),
  KEY `multimodal_safety_self_target` (`tenant_id`,`safety_id`,`safety_revision`),
  CONSTRAINT `multimodal_safety_ref_source` FOREIGN KEY (`tenant_id`,`source_id`,`source_revision`)
    REFERENCES `multimodal_safety_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_safety_ref_transport` FOREIGN KEY (`tenant_id`,`transport_id`,`transport_revision`)
    REFERENCES `multimodal_transport_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_safety_ref_safety` FOREIGN KEY (`tenant_id`,`safety_id`,`safety_revision`)
    REFERENCES `multimodal_safety_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_safety_ref_presence` CHECK (
    (`transport_id` IS NOT NULL AND `transport_revision` IS NOT NULL AND `safety_id` IS NULL AND `safety_revision` IS NULL) OR
    (`transport_id` IS NULL AND `transport_revision` IS NULL AND `safety_id` IS NOT NULL AND `safety_revision` IS NOT NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
