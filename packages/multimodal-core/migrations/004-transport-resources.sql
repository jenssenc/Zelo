-- 只制备DDL，由宿主按原迁移账执行；业务写入继续使用唯一multimodal_operations。
ALTER TABLE `multimodal_operations`
  MODIFY `enterprise_id` VARCHAR(36) NULL,
  MODIFY `result` JSON NULL,
  ADD COLUMN `transport_result` JSON NULL,
  ADD CONSTRAINT `multimodal_operation_result_presence` CHECK (
    (`enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT') OR
    (`enterprise_id` IS NULL AND `result` IS NULL AND `transport_result` IS NOT NULL AND JSON_TYPE(`transport_result`)='OBJECT'
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.operationId'))=`operation_id`,FALSE)
      AND COALESCE(JSON_TYPE(JSON_EXTRACT(`transport_result`,'$.record'))='OBJECT',FALSE)
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.tenantId'))=`tenant_id`,FALSE)
      AND COALESCE(JSON_TYPE(JSON_EXTRACT(`transport_result`,'$.record.enterpriseId'))='NULL',FALSE)
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`transport_result`,'$.record.kind')) IN ('node','reference_route'),FALSE))
  );

CREATE TABLE `multimodal_transport_records` (
  `tenant_id` VARCHAR(36) NOT NULL,
  `id` VARCHAR(36) NOT NULL,
  `enterprise_id` VARCHAR(36) NULL,
  `kind` VARCHAR(24) NOT NULL,
  `state` VARCHAR(20) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `published_version` BIGINT UNSIGNED NULL,
  `resource_type` VARCHAR(24) NULL,
  `registry` VARCHAR(80) NULL,
  `identifier` VARCHAR(120) NULL,
  `live_identifier` VARCHAR(120) NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_transport_identity` (`tenant_id`,`resource_type`,`registry`,`live_identifier`),
  KEY `multimodal_transport_enterprise` (`tenant_id`,`enterprise_id`,`kind`,`state`),
  CONSTRAINT `multimodal_transport_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_transport_owner` CHECK (
    (`kind` IN ('node','reference_route') AND `enterprise_id` IS NULL) OR
    (`kind` IN ('service_route','resource','schedule') AND `enterprise_id` IS NOT NULL)
  ),
  CONSTRAINT `multimodal_transport_state` CHECK (`state` IN ('draft','in_review','published','withdrawn','deleted')),
  CONSTRAINT `multimodal_transport_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_transport_publication` CHECK (`published_version` IS NULL OR `published_version` BETWEEN 1 AND `revision`),
  CONSTRAINT `multimodal_transport_live_identity` CHECK (
    (`state`='deleted' AND `live_identifier` IS NULL) OR (`state`<>'deleted' AND `live_identifier` <=> `identifier`)
  ),
  CONSTRAINT `multimodal_transport_identity_presence` CHECK (
    (`kind`='resource' AND `resource_type` IS NOT NULL AND `registry` IS NOT NULL AND `identifier` IS NOT NULL) OR
    (`kind`<>'resource' AND `resource_type` IS NULL AND `registry` IS NULL AND `identifier` IS NULL)
  )
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_transport_versions` (
  `tenant_id` VARCHAR(36) NOT NULL,
  `id` VARCHAR(36) NOT NULL,
  `revision` BIGINT UNSIGNED NOT NULL,
  `enterprise_id` VARCHAR(36) NULL,
  `kind` VARCHAR(24) NOT NULL,
  `state` VARCHAR(20) NOT NULL,
  `title` VARCHAR(160) NOT NULL,
  `modes` JSON NOT NULL,
  `region` VARCHAR(160) NULL,
  `from_node_id` VARCHAR(36) NULL,
  `to_node_id` VARCHAR(36) NULL,
  `starts_at` DATETIME(3) NULL,
  `ends_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NOT NULL,
  `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  KEY `multimodal_transport_version_page` (`tenant_id`,`kind`,`state`,`updated_at`,`id`),
  KEY `multimodal_transport_version_time` (`tenant_id`,`kind`,`starts_at`,`ends_at`),
  CONSTRAINT `multimodal_transport_version_record` FOREIGN KEY (`tenant_id`,`id`)
    REFERENCES `multimodal_transport_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_transport_version_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_transport_version_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_transport_references` (
  `tenant_id` VARCHAR(36) NOT NULL,
  `source_id` VARCHAR(36) NOT NULL,
  `source_revision` BIGINT UNSIGNED NOT NULL,
  `target_id` VARCHAR(36) NOT NULL,
  `target_revision` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`tenant_id`,`source_id`,`source_revision`,`target_id`,`target_revision`),
  KEY `multimodal_transport_target` (`tenant_id`,`target_id`,`target_revision`),
  CONSTRAINT `multimodal_transport_reference_source` FOREIGN KEY (`tenant_id`,`source_id`,`source_revision`)
    REFERENCES `multimodal_transport_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_transport_reference_target` FOREIGN KEY (`tenant_id`,`target_id`,`target_revision`)
    REFERENCES `multimodal_transport_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
