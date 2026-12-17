-- 模块草稿，依赖原orders与transport-plans正式迁移，序号由PM分配，不由迁移加载器读取本草稿。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `waybill_result` JSON NULL,
  ADD CONSTRAINT `multimodal_waybill_receipt_scope` CHECK (`waybill_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`waybill_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`waybill_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`waybill_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)
  ));

CREATE TABLE `multimodal_waybill_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `operator_enterprise_id` VARCHAR(36) NOT NULL,
  `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  `order_id` VARCHAR(36) NULL, `order_number` VARCHAR(160) NULL, `plan_id` VARCHAR(36) NULL, `commission_id` VARCHAR(36) NULL,
  `trip_id` VARCHAR(36) NULL, `waybill_id` VARCHAR(36) NULL, `booking_id` VARCHAR(36) NULL, `requester_user_id` VARCHAR(191) NULL, `target_id` VARCHAR(36) NULL, `mode` VARCHAR(16) NULL,
  `live_number` VARCHAR(160) NULL, `document_number` VARCHAR(160) NULL, `document_identity` VARCHAR(64) NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_waybill_kind` (`tenant_id`,`id`,`kind`),
  UNIQUE KEY `multimodal_waybill_number` (`tenant_id`,`operator_enterprise_id`,`kind`,`live_number`),
  UNIQUE KEY `multimodal_carrier_document_unique` (`tenant_id`,`operator_enterprise_id`,`document_identity`),
  KEY `multimodal_waybill_order` (`tenant_id`,`order_id`,`kind`,`state`),
  KEY `multimodal_waybill_trip` (`tenant_id`,`trip_id`,`kind`,`state`),
  KEY `multimodal_waybill_commission` (`tenant_id`,`commission_id`,`kind`),
  KEY `multimodal_capacity_target` (`tenant_id`,`target_id`,`state`),
  KEY `multimodal_waybill_operator` (`tenant_id`,`operator_enterprise_id`,`kind`,`state`),
  KEY `multimodal_booking_requester` (`tenant_id`,`requester_user_id`,`kind`,`state`),
  KEY `multimodal_booking_capacity` (`tenant_id`,`booking_id`,`kind`,`state`),
  KEY `multimodal_carrier_number` (`tenant_id`,`document_number`),
  CONSTRAINT `multimodal_waybill_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_waybill_operator_fk` FOREIGN KEY (`tenant_id`,`operator_enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_waybill_order_fk` FOREIGN KEY (`tenant_id`,`order_id`)
    REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_waybill_plan_fk` FOREIGN KEY (`tenant_id`,`plan_id`)
    REFERENCES `multimodal_plan_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_waybill_commission_fk` FOREIGN KEY (`tenant_id`,`commission_id`)
    REFERENCES `multimodal_plan_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_capacity_target_fk` FOREIGN KEY (`tenant_id`,`target_id`)
    REFERENCES `multimodal_transport_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_waybill_trip_fk` FOREIGN KEY (`tenant_id`,`trip_id`)
    REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_capacity_waybill_fk` FOREIGN KEY (`tenant_id`,`waybill_id`)
    REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_capacity_booking_fk` FOREIGN KEY (`tenant_id`,`booking_id`)
    REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_waybill_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_waybill_origin` CHECK ((`kind`='waybill' AND `order_id` IS NOT NULL AND `plan_id` IS NOT NULL AND `commission_id` IS NOT NULL) OR (`kind`<>'waybill' AND `order_id` IS NULL AND `plan_id` IS NULL AND `commission_id` IS NULL)),
  CONSTRAINT `multimodal_capacity_presence` CHECK ((`kind`='capacity' AND `target_id` IS NOT NULL AND (`trip_id` IS NOT NULL OR `booking_id` IS NOT NULL)) OR (`kind`<>'capacity' AND `target_id` IS NULL)),
  CONSTRAINT `multimodal_booking_identity` CHECK ((`kind`='booking' AND `requester_user_id` IS NOT NULL) OR (`kind`<>'booking' AND `requester_user_id` IS NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_waybill_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `kind` VARCHAR(20) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_waybill_history_fk` FOREIGN KEY (`tenant_id`,`id`,`kind`)
    REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
