-- MM08 container and tracking storage; immutable ordered migration 018.
ALTER TABLE `multimodal_operations`
  ADD COLUMN `container_result` JSON NULL,
  ADD CONSTRAINT `multimodal_container_receipt_scope` CHECK (`container_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`container_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`container_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`container_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)
  ));

CREATE TABLE `multimodal_container_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `operator_enterprise_id` VARCHAR(36) NOT NULL, `receiver_enterprise_id` VARCHAR(36) NULL, `unpacking_enterprise_id` VARCHAR(36) NULL,
  `order_id` VARCHAR(36) NULL, `container_id` VARCHAR(36) NULL, `container_revision` BIGINT UNSIGNED NULL,
  `target_kind` VARCHAR(20) NULL, `target_id` VARCHAR(36) NULL, `resource_id` VARCHAR(36) NULL, `trip_id` VARCHAR(36) NULL,
  `registry` VARCHAR(40) NULL, `identifier` VARCHAR(40) NULL, `provider_key` VARCHAR(160) NULL, `original_event_id` VARCHAR(160) NULL,
  `window_from` DATETIME(3) NULL, `window_until` DATETIME(3) NULL,
  `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_container_kind` (`tenant_id`,`id`,`kind`),
  UNIQUE KEY `multimodal_container_identity` (`tenant_id`,`registry`,`identifier`),
  UNIQUE KEY `multimodal_tracking_identity` (`tenant_id`,`target_kind`,`target_id`,`provider_key`,`original_event_id`),
  KEY `multimodal_container_owner` (`tenant_id`,`enterprise_id`,`kind`,`state`),
  KEY `multimodal_container_operator` (`tenant_id`,`operator_enterprise_id`,`kind`,`state`),
  KEY `multimodal_container_grants` (`tenant_id`,`receiver_enterprise_id`,`kind`,`state`),
  KEY `multimodal_container_unpacker` (`tenant_id`,`unpacking_enterprise_id`,`kind`),
  KEY `multimodal_container_binding` (`tenant_id`,`container_id`,`kind`,`state`),
  KEY `multimodal_container_order` (`tenant_id`,`order_id`,`kind`),
  CONSTRAINT `multimodal_container_owner_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_container_operator_fk` FOREIGN KEY (`tenant_id`,`operator_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_container_receiver_fk` FOREIGN KEY (`tenant_id`,`receiver_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_container_unpacker_fk` FOREIGN KEY (`tenant_id`,`unpacking_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_container_order_fk` FOREIGN KEY (`tenant_id`,`order_id`) REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_container_relation_fk` FOREIGN KEY (`tenant_id`,`container_id`) REFERENCES `multimodal_container_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_tracking_resource_fk` FOREIGN KEY (`tenant_id`,`resource_id`) REFERENCES `multimodal_transport_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_tracking_trip_fk` FOREIGN KEY (`tenant_id`,`trip_id`) REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_container_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_container_registry_presence` CHECK ((`kind`='container' AND `registry` IS NOT NULL AND `identifier` IS NOT NULL AND `container_id` IS NULL)
    OR (`kind`<>'container' AND `registry` IS NULL AND `identifier` IS NULL)),
  CONSTRAINT `multimodal_container_order_presence` CHECK ((`kind`='binding' AND `order_id` IS NOT NULL) OR (`kind`<>'binding' AND `order_id` IS NULL)),
  CONSTRAINT `multimodal_container_unpacking_presence` CHECK ((`kind`='binding' AND `state`='unpacked' AND `unpacking_enterprise_id` IS NOT NULL) OR ((`kind`<>'binding' OR `state`<>'unpacked') AND `unpacking_enterprise_id` IS NULL)),
  CONSTRAINT `multimodal_container_grant_presence` CHECK ((`kind`='grant' AND `receiver_enterprise_id` IS NOT NULL) OR (`kind`<>'grant' AND `receiver_enterprise_id` IS NULL)),
  CONSTRAINT `multimodal_container_bound_presence` CHECK ((`kind` IN ('grant','binding') AND `container_id` IS NOT NULL AND `container_revision` IS NOT NULL)
    OR (`kind`='seal' AND `container_id` IS NOT NULL AND `container_revision` IS NULL)
    OR (`kind` IN ('container','tracking') AND `container_revision` IS NULL)),
  CONSTRAINT `multimodal_container_window` CHECK ((`kind` IN ('container','grant') AND `window_from` IS NOT NULL AND `window_until` IS NOT NULL AND `window_from`<`window_until`)
    OR (`kind` NOT IN ('container','grant') AND `window_from` IS NULL AND `window_until` IS NULL)),
  CONSTRAINT `multimodal_tracking_presence` CHECK ((`kind`='tracking' AND `target_id` IS NOT NULL AND `provider_key` IS NOT NULL AND `original_event_id` IS NOT NULL AND (
      (`target_kind`='container' AND `container_id`=`target_id` AND `container_id` IS NOT NULL AND `resource_id` IS NULL AND `trip_id` IS NULL)
      OR (`target_kind`='resource' AND `resource_id`=`target_id` AND `resource_id` IS NOT NULL AND `container_id` IS NULL AND `trip_id` IS NULL)
      OR (`target_kind`='trip' AND `trip_id`=`target_id` AND `trip_id` IS NOT NULL AND `container_id` IS NULL AND `resource_id` IS NULL)))
    OR (`kind`<>'tracking' AND `target_kind` IS NULL AND `target_id` IS NULL AND `resource_id` IS NULL AND `trip_id` IS NULL AND `provider_key` IS NULL AND `original_event_id` IS NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_container_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_container_history_fk` FOREIGN KEY (`tenant_id`,`id`,`kind`) REFERENCES `multimodal_container_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
