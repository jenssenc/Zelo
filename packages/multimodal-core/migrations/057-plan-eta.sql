-- 057：原计划ETA不可变观察及独立收据；不改合同、计划或运输事实。
CREATE TABLE `multimodal_plan_eta_observations` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `order_id` VARCHAR(36) NOT NULL, `created_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_plan_eta_enterprise_record` (`tenant_id`,`enterprise_id`,`id`),
  KEY `multimodal_plan_eta_order` (`tenant_id`,`enterprise_id`,`order_id`,`created_at`,`id`),
  KEY `multimodal_plan_eta_history` (`tenant_id`,`enterprise_id`,`created_at`,`id`),
  CONSTRAINT `multimodal_plan_eta_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_plan_eta_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `eta_id` VARCHAR(36) NOT NULL, `revision` INT NOT NULL, `schema_version` INT NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  UNIQUE KEY `multimodal_plan_eta_receipt_observation` (`tenant_id`,`eta_id`),
  CONSTRAINT `multimodal_plan_eta_receipt_operation` FOREIGN KEY (`tenant_id`,`operation_id`)
    REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_plan_eta_receipt_record` FOREIGN KEY (`tenant_id`,`enterprise_id`,`eta_id`)
    REFERENCES `multimodal_plan_eta_observations` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_plan_eta_receipt_revision` CHECK (`revision`=1 AND `schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
