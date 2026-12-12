-- 本人物流材料、不可变版本及独立收据；依赖001企业、012运单及039统一操作号。
-- 只新增材料表，正式发到沿原运单收据；不改旧operations结果列或CHECK。
CREATE TABLE `multimodal_transport_event_drafts` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `author_id` VARCHAR(191) NOT NULL, `trip_id` VARCHAR(36) NOT NULL, `waybill_id` VARCHAR(36) NOT NULL,
  `revision` BIGINT NOT NULL, `state` VARCHAR(32) NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), INDEX `multimodal_event_draft_owner_idx` (`tenant_id`,`enterprise_id`,`author_id`,`updated_at`),
  CONSTRAINT `multimodal_event_draft_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_trip_fk` FOREIGN KEY (`tenant_id`,`trip_id`) REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_waybill_fk` FOREIGN KEY (`tenant_id`,`waybill_id`) REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_event_draft_state` CHECK (`state` IN ('draft','withdrawn','submitted'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_transport_event_draft_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_event_draft_version_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_transport_event_drafts` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_version_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_transport_event_draft_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `draft_id` VARCHAR(36) NOT NULL, `revision` BIGINT NOT NULL, `action` VARCHAR(32) NOT NULL,
  `schema_version` INT NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`), INDEX `multimodal_event_draft_receipt_owner` (`tenant_id`,`enterprise_id`,`draft_id`),
  CONSTRAINT `multimodal_event_draft_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_receipt_version` FOREIGN KEY (`tenant_id`,`draft_id`,`revision`) REFERENCES `multimodal_transport_event_draft_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_receipt_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_event_draft_receipt_action` CHECK (`action` IN ('save','withdraw')),
  CONSTRAINT `multimodal_event_draft_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
