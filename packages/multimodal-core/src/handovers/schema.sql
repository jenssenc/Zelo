-- MM08模块草稿；正式序号由专项负责人分配，原迁移加载器不得读取本文件。依赖原订单、计划、运单表。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `handover_result` JSON NULL,
  ADD CONSTRAINT `multimodal_handover_receipt_scope` CHECK (`handover_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`handover_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`handover_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`handover_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)
  ));

CREATE TABLE `multimodal_handover_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `operator_enterprise_id` VARCHAR(36) NOT NULL, `receiver_enterprise_id` VARCHAR(36) NULL,
  `order_id` VARCHAR(36) NULL, `waybill_id` VARCHAR(36) NULL, `position_id` VARCHAR(36) NULL,
  `station_id` VARCHAR(36) NULL, `stay_id` VARCHAR(36) NULL,
  `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_handover_kind` (`tenant_id`,`id`,`kind`),
  KEY `multimodal_handover_order` (`tenant_id`,`order_id`,`kind`,`state`),
  KEY `multimodal_handover_sender` (`tenant_id`,`operator_enterprise_id`,`kind`,`state`),
  KEY `multimodal_handover_receiver` (`tenant_id`,`receiver_enterprise_id`,`kind`,`state`),
  KEY `multimodal_handover_waybill` (`tenant_id`,`waybill_id`,`state`),
  KEY `multimodal_quality_position` (`tenant_id`,`position_id`,`state`),
  KEY `multimodal_station_tasks` (`tenant_id`,`station_id`,`kind`,`state`),
  CONSTRAINT `multimodal_handover_owner_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_handover_operator_fk` FOREIGN KEY (`tenant_id`,`operator_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_handover_receiver_fk` FOREIGN KEY (`tenant_id`,`receiver_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_handover_order_fk` FOREIGN KEY (`tenant_id`,`order_id`) REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_handover_waybill_fk` FOREIGN KEY (`tenant_id`,`waybill_id`) REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_quality_position_fk` FOREIGN KEY (`tenant_id`,`position_id`) REFERENCES `multimodal_plan_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_station_relation_fk` FOREIGN KEY (`tenant_id`,`station_id`) REFERENCES `multimodal_handover_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_stay_relation_fk` FOREIGN KEY (`tenant_id`,`stay_id`) REFERENCES `multimodal_handover_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_handover_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_handover_order_presence` CHECK ((`kind`='station' AND `order_id` IS NULL AND `enterprise_id`=`operator_enterprise_id`) OR (`kind`<>'station' AND `order_id` IS NOT NULL)),
  CONSTRAINT `multimodal_handover_presence` CHECK ((`kind`='handover' AND `waybill_id` IS NOT NULL AND `receiver_enterprise_id` IS NOT NULL AND `position_id` IS NULL AND `stay_id` IS NOT NULL AND `station_id` IS NULL)
    OR (`kind`='quality' AND `position_id` IS NOT NULL AND `waybill_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
    OR (`kind`='station' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NULL)
    OR (`kind`='stay' AND `waybill_id` IS NOT NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NULL AND `station_id` IS NOT NULL)
    OR (`kind`='task' AND `waybill_id` IS NULL AND `position_id` IS NULL AND `receiver_enterprise_id` IS NULL AND `stay_id` IS NOT NULL AND `station_id` IS NOT NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_handover_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_handover_history_fk` FOREIGN KEY (`tenant_id`,`id`,`kind`) REFERENCES `multimodal_handover_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
