-- MM17有限政策及独立收据草稿，依赖统一operation_index；仅由PM定序迁入原链，未执行。
CREATE TABLE `multimodal_carrier_policies` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `state` VARCHAR(24) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), KEY `multimodal_carrier_policy_enterprise` (`tenant_id`,`enterprise_id`,`state`,`updated_at`),
  CONSTRAINT `multimodal_carrier_policy_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_policy_state` CHECK (`state` IN ('draft','pending_review','enabled','paused','expired','revoked')),
  CONSTRAINT `multimodal_carrier_policy_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_carrier_policy_history_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_carrier_policies` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_simulations` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `policy_id` VARCHAR(36) NOT NULL, `policy_revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`),
  CONSTRAINT `multimodal_carrier_policy_simulation_fk` FOREIGN KEY (`tenant_id`,`policy_id`,`policy_revision`) REFERENCES `multimodal_carrier_policy_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_usage` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `policy_id` VARCHAR(36) NOT NULL, `policy_revision` BIGINT UNSIGNED NOT NULL, `intent_key` VARCHAR(160) NOT NULL, `business_key` VARCHAR(160) NOT NULL, `operation_id` VARCHAR(36) NOT NULL,
  `state` VARCHAR(24) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_carrier_policy_intent` (`tenant_id`,`intent_key`),
  UNIQUE KEY `multimodal_carrier_policy_operation` (`tenant_id`,`operation_id`), KEY `multimodal_carrier_policy_usage_scope` (`tenant_id`,`policy_id`),
  KEY `multimodal_carrier_policy_business` (`tenant_id`,`enterprise_id`,`business_key`),
  CONSTRAINT `multimodal_carrier_policy_usage_fk` FOREIGN KEY (`tenant_id`,`policy_id`,`policy_revision`) REFERENCES `multimodal_carrier_policy_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_policy_usage_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_policy_usage_state` CHECK (`state` IN ('pending','unknown','recorded','not_submitted')),
  CONSTRAINT `multimodal_carrier_policy_usage_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_usage_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_carrier_policy_usage_history_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_carrier_policy_usage` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_interventions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `operation_id` VARCHAR(36) NOT NULL, `intent_key` VARCHAR(160) NULL, `locator_hash` VARCHAR(64) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_policy_intervention_operation` (`tenant_id`,`operation_id`),
  UNIQUE KEY `multimodal_policy_intervention_intent` (`tenant_id`,`intent_key`),
  UNIQUE KEY `multimodal_policy_intervention_locator` (`tenant_id`,`enterprise_id`,`locator_hash`),
  KEY `multimodal_policy_intervention_enterprise` (`tenant_id`,`enterprise_id`,`created_at`),
  CONSTRAINT `multimodal_policy_intervention_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_policy_intervention_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740990)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_intervention_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_policy_intervention_history_fk` FOREIGN KEY (`tenant_id`,`id`) REFERENCES `multimodal_carrier_policy_interventions` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_results` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `policy_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `schema_version` INT UNSIGNED NOT NULL, `result` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_carrier_policy_result_operation_fk` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_policy_result_version_fk` FOREIGN KEY (`tenant_id`,`policy_id`,`revision`) REFERENCES `multimodal_carrier_policy_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_policy_result_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_carrier_policy_result_schema` CHECK (`schema_version`=1 AND `revision` BETWEEN 1 AND 9007199254740990 AND JSON_TYPE(`result`)='OBJECT'
    AND JSON_CONTAINS_PATH(`result`,'all','$.tenantId','$.operationId','$.enterpriseId','$.policyId','$.revision','$.state','$.action','$.simulationId')
    AND JSON_TYPE(JSON_EXTRACT(`result`,'$.revision'))='INTEGER'
    AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.tenantId'))=`tenant_id` AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.operationId'))=`operation_id`
    AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.enterpriseId'))=`enterprise_id` AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.policyId'))=`policy_id`
    AND CAST(JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.revision')) AS UNSIGNED)=`revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_carrier_policy_intervention_results` (
  `tenant_id` VARCHAR(191) NOT NULL, `operation_id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `intervention_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `schema_version` INT UNSIGNED NOT NULL, `result` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`operation_id`),
  CONSTRAINT `multimodal_policy_intervention_result_operation_fk` FOREIGN KEY (`tenant_id`,`operation_id`) REFERENCES `multimodal_operation_index` (`tenant_id`,`operation_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_policy_intervention_result_version_fk` FOREIGN KEY (`tenant_id`,`intervention_id`,`revision`) REFERENCES `multimodal_carrier_policy_intervention_versions` (`tenant_id`,`id`,`revision`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_policy_intervention_result_enterprise_fk` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_policy_intervention_result_schema` CHECK (`schema_version`=1 AND `revision` BETWEEN 1 AND 9007199254740990 AND JSON_TYPE(`result`)='OBJECT'
    AND JSON_CONTAINS_PATH(`result`,'all','$.tenantId','$.operationId','$.enterpriseId','$.interventionId','$.revision','$.state','$.action')
    AND JSON_TYPE(JSON_EXTRACT(`result`,'$.revision'))='INTEGER'
    AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.tenantId'))=`tenant_id` AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.operationId'))=`operation_id`
    AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.enterpriseId'))=`enterprise_id` AND JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.interventionId'))=`intervention_id`
    AND CAST(JSON_UNQUOTE(JSON_EXTRACT(`result`,'$.revision')) AS UNSIGNED)=`revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
