-- 模块草稿，依赖正式001～008及原orders迁移；待PM分配正式序号，不由正式迁移入口加载。
ALTER TABLE `multimodal_operations`
  ADD COLUMN `plans_result` JSON NULL,
  ADD CONSTRAINT `multimodal_plans_receipt_scope` CHECK (`plans_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`plans_result`,'$.operationId'))=`operation_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`plans_result`,'$.tenantId'))=`tenant_id`,FALSE)
    AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`plans_result`,'$.enterpriseId'))=`enterprise_id`,FALSE)
  ));

CREATE TABLE `multimodal_plan_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL, `order_kind` VARCHAR(20) NOT NULL,
  `supplier_enterprise_id` VARCHAR(36) NULL, `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `updated_at` DATETIME(3) NOT NULL, `issued_at` DATETIME(3) NULL, `plan_version` BIGINT UNSIGNED NULL,
  `active_plan_order` VARCHAR(36) NULL, `draft_plan_order` VARCHAR(36) NULL,
  `commission_predecessor` VARCHAR(36) NULL, `receipt_source_key` VARCHAR(64) NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  UNIQUE KEY `multimodal_plan_kind` (`tenant_id`,`id`,`kind`),
  UNIQUE KEY `multimodal_plan_version` (`tenant_id`,`order_id`,`plan_version`),
  UNIQUE KEY `multimodal_plan_confirmed` (`tenant_id`,`active_plan_order`),
  UNIQUE KEY `multimodal_plan_draft` (`tenant_id`,`draft_plan_order`),
  UNIQUE KEY `multimodal_commission_successor` (`tenant_id`,`commission_predecessor`),
  UNIQUE KEY `multimodal_cargo_receipt_source` (`tenant_id`,`enterprise_id`,`receipt_source_key`),
  KEY `multimodal_plan_enterprise` (`tenant_id`,`enterprise_id`,`kind`,`state`),
  KEY `multimodal_plan_order` (`tenant_id`,`order_id`,`kind`),
  KEY `multimodal_commission_supplier` (`tenant_id`,`supplier_enterprise_id`,`kind`,`state`),
  CONSTRAINT `multimodal_plan_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_plan_supplier_fk` FOREIGN KEY (`tenant_id`,`supplier_enterprise_id`)
    REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_plan_order_fk` FOREIGN KEY (`tenant_id`,`order_id`,`order_kind`)
    REFERENCES `multimodal_order_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_plan_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_plan_order_kind` CHECK (`order_kind`='order'),
  CONSTRAINT `multimodal_plan_version_presence` CHECK ((`kind`='plan' AND `plan_version` IS NOT NULL) OR (`kind`<>'plan' AND `plan_version` IS NULL)),
  CONSTRAINT `multimodal_plan_confirmed_presence` CHECK ((`kind`='plan' AND `state`='confirmed' AND `active_plan_order` IS NOT NULL AND `active_plan_order`=`order_id`) OR ((`kind`<>'plan' OR `state`<>'confirmed') AND `active_plan_order` IS NULL)),
  CONSTRAINT `multimodal_plan_draft_presence` CHECK ((`kind`='plan' AND `state`='draft' AND `draft_plan_order` IS NOT NULL AND `draft_plan_order`=`order_id`) OR ((`kind`<>'plan' OR `state`<>'draft') AND `draft_plan_order` IS NULL)),
  CONSTRAINT `multimodal_plan_supplier_kind` CHECK (`supplier_enterprise_id` IS NULL OR (`kind`='commission' AND `supplier_enterprise_id`<>`enterprise_id`))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_plan_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  `kind` VARCHAR(20) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_plan_history_fk` FOREIGN KEY (`tenant_id`,`id`,`kind`)
    REFERENCES `multimodal_plan_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
