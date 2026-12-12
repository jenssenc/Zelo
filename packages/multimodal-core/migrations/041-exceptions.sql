-- 签收异常的独立记录、历史和收据；逆向计划及同企业逆向运单复用原业务账。
-- 依赖001～040，保留旧迁移字节；不回写旧operations结果，不执行数据回填。

CREATE TABLE `multimodal_exception_records` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL,
  `enterprise_id` VARCHAR(36) NOT NULL, `operator_enterprise_id` VARCHAR(36) NOT NULL, `order_id` VARCHAR(36) NOT NULL,
  `customer_user_id` VARCHAR(191) NOT NULL, `waybill_id` VARCHAR(36) NULL, `incident_id` VARCHAR(36) NULL,
  `policy_key` CHAR(64) NULL,
  `claim_key` CHAR(64) NULL,
  `state` VARCHAR(32) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_exception_kind` (`tenant_id`,`id`,`kind`),
  UNIQUE KEY `multimodal_exception_policy` (`tenant_id`,`policy_key`),
  UNIQUE KEY `multimodal_exception_claim` (`tenant_id`,`claim_key`),
  KEY `multimodal_exception_order` (`tenant_id`,`order_id`,`kind`,`state`),
  KEY `multimodal_exception_operator` (`tenant_id`,`operator_enterprise_id`,`order_id`,`kind`),
  CONSTRAINT `multimodal_exception_owner_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_operator_fk` FOREIGN KEY (`tenant_id`,`operator_enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_order_fk` FOREIGN KEY (`tenant_id`,`order_id`) REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_waybill_fk` FOREIGN KEY (`tenant_id`,`waybill_id`) REFERENCES `multimodal_waybill_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_source_fk` FOREIGN KEY (`tenant_id`,`incident_id`) REFERENCES `multimodal_exception_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990),
  CONSTRAINT `multimodal_exception_presence` CHECK ((`kind`='delivery' AND `waybill_id` IS NOT NULL AND `incident_id` IS NULL)
    OR (`kind`='incident' AND `incident_id` IS NULL)
    OR (`kind`='incident_draft' AND `incident_id` IS NULL AND (`waybill_id` IS NOT NULL OR `enterprise_id`=`operator_enterprise_id`))
    OR (`kind`='emergency_plan' AND `incident_id` IS NULL AND (`waybill_id` IS NOT NULL OR `enterprise_id`=`operator_enterprise_id`))
    OR (`kind`='emergency' AND `incident_id` IS NOT NULL AND (`waybill_id` IS NOT NULL OR `enterprise_id`=`operator_enterprise_id`))
    OR (`kind`='change_request' AND `incident_id` IS NULL AND (`waybill_id` IS NOT NULL OR `enterprise_id`=`operator_enterprise_id`))
    OR (`kind` IN ('authority','policy') AND `waybill_id` IS NULL AND `incident_id` IS NULL AND `enterprise_id`=`operator_enterprise_id`)
    OR (`kind` IN ('disposition','claim') AND `waybill_id` IS NULL AND `incident_id` IS NOT NULL AND `enterprise_id`=`operator_enterprise_id`)),
  CONSTRAINT `multimodal_exception_policy_key` CHECK ((`kind`='policy' AND ((`state`='withdrawn' AND `policy_key` IS NULL) OR (`state`<>'withdrawn' AND `policy_key` IS NOT NULL)))
    OR (`kind`<>'policy' AND `policy_key` IS NULL)),
  CONSTRAINT `multimodal_exception_claim_key` CHECK ((`kind`='claim' AND ((`state` IN ('rejected','withdrawn') AND `claim_key` IS NULL) OR (`state` NOT IN ('rejected','withdrawn') AND `claim_key` IS NOT NULL)))
    OR (`kind`<>'claim' AND `claim_key` IS NULL))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_exception_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `kind` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_exception_history_fk` FOREIGN KEY (`tenant_id`,`id`,`kind`) REFERENCES `multimodal_exception_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

CREATE TABLE `multimodal_exception_receipts` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `order_id` VARCHAR(36) NOT NULL, `action` VARCHAR(48) NOT NULL, `schema_version` SMALLINT UNSIGNED NOT NULL, `result_json` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  KEY `multimodal_exception_receipt_order` (`tenant_id`,`enterprise_id`,`order_id`),
  CONSTRAINT `multimodal_exception_receipt_operation_fk` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_receipt_order_fk` FOREIGN KEY (`tenant_id`,`order_id`) REFERENCES `multimodal_order_records` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_receipt_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_exception_receipt_schema` CHECK (`schema_version`=1)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

ALTER TABLE `multimodal_plan_records`
  ADD COLUMN `reverse_pickup_id` VARCHAR(36) NULL,
  ADD COLUMN `reverse_pickup_kind` VARCHAR(20) NULL,
  ADD COLUMN `reverse_plan_version` BIGINT UNSIGNED NULL,
  ADD COLUMN `active_reverse_pickup` VARCHAR(36) NULL,
  ADD COLUMN `draft_reverse_pickup` VARCHAR(36) NULL,
  ADD CONSTRAINT `multimodal_reverse_plan_source` CHECK (
    (`kind`='reverse_plan' AND `project_id` IS NULL AND `enterprise_id` IS NOT NULL AND `order_id` IS NOT NULL
      AND `reverse_pickup_id` IS NOT NULL AND `reverse_pickup_kind` IS NOT NULL AND `reverse_pickup_kind`='disposition'
      AND `reverse_plan_version` IS NOT NULL AND `reverse_plan_version` BETWEEN 1 AND 9007199254740990)
    OR (`kind`<>'reverse_plan' AND `reverse_pickup_id` IS NULL AND `reverse_pickup_kind` IS NULL AND `reverse_plan_version` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_reverse_plan_active` CHECK (
    (`kind`='reverse_plan' AND `state`='confirmed' AND `active_reverse_pickup` IS NOT NULL AND `active_reverse_pickup`=`reverse_pickup_id`)
    OR ((`kind`<>'reverse_plan' OR `state`<>'confirmed') AND `active_reverse_pickup` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_reverse_plan_draft` CHECK (
    (`kind`='reverse_plan' AND `state`='draft' AND `draft_reverse_pickup` IS NOT NULL AND `draft_reverse_pickup`=`reverse_pickup_id`)
    OR ((`kind`<>'reverse_plan' OR `state`<>'draft') AND `draft_reverse_pickup` IS NULL)
  ),
  ADD CONSTRAINT `multimodal_reverse_plan_pickup_fk` FOREIGN KEY (`tenant_id`,`reverse_pickup_id`,`reverse_pickup_kind`)
    REFERENCES `multimodal_exception_records` (`tenant_id`,`id`,`kind`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD UNIQUE KEY `multimodal_reverse_plan_version` (`tenant_id`,`reverse_pickup_id`,`reverse_plan_version`),
  ADD UNIQUE KEY `multimodal_reverse_plan_confirmed` (`tenant_id`,`active_reverse_pickup`),
  ADD UNIQUE KEY `multimodal_reverse_plan_pending` (`tenant_id`,`draft_reverse_pickup`);

ALTER TABLE `multimodal_waybill_records`
  DROP CHECK `multimodal_waybill_origin`,
  ADD CONSTRAINT `multimodal_waybill_origin` CHECK (
    (`kind`='waybill' AND `order_id` IS NOT NULL AND `plan_id` IS NOT NULL AND (
      (`commission_id` IS NOT NULL AND ((`project_id` IS NULL AND `execution_basis` IS NULL)
        OR (`project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='commission')))
      OR (`commission_id` IS NULL AND `project_id` IS NOT NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='direct_contract' AND `operator_enterprise_id`=`enterprise_id`)
      OR (`commission_id` IS NULL AND `execution_basis` IS NOT NULL AND `execution_basis`='reverse' AND `operator_enterprise_id`=`enterprise_id`)
    )) OR (`kind`<>'waybill' AND `order_id` IS NULL AND `plan_id` IS NULL AND `commission_id` IS NULL AND `project_id` IS NULL AND `execution_basis` IS NULL)
  );
