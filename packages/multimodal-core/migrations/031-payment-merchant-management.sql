-- 商户人工核验、企业支付绑定及已验入站证据。只保存本Core事实，沿唯一操作账。
-- 原支付配置、文件与作业继续由底座持有；此迁移不创建外部连接或资金流水。
CREATE TABLE `multimodal_payment_merchant_owners` (
  `tenant_id` VARCHAR(191) NOT NULL, `provider` VARCHAR(32) NOT NULL, `merchant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  PRIMARY KEY (`tenant_id`,`provider`,`merchant_id`), UNIQUE KEY `multimodal_merchant_owner_enterprise` (`tenant_id`,`provider`,`merchant_id`,`enterprise_id`),
  CONSTRAINT `multimodal_merchant_owner_ref` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_merchant_owner_provider` CHECK (`provider` IN ('alipay','wechat_pay','stripe'))
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_merchant_bindings` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `provider` VARCHAR(32) NOT NULL, `merchant_id` VARCHAR(191) NOT NULL, `configuration_id` VARCHAR(191) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_merchant_binding_identity` (`tenant_id`,`id`,`enterprise_id`),
  KEY `multimodal_enterprise_bindings` (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_config_bindings` (`tenant_id`,`configuration_id`,`id`),
  CONSTRAINT `multimodal_merchant_binding_owner` FOREIGN KEY (`tenant_id`,`provider`,`merchant_id`,`enterprise_id`) REFERENCES `multimodal_payment_merchant_owners` (`tenant_id`,`provider`,`merchant_id`,`enterprise_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_merchant_binding_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_merchant_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_merchant_version_ref` FOREIGN KEY (`tenant_id`,`id`,`enterprise_id`) REFERENCES `multimodal_payment_merchant_bindings` (`tenant_id`,`id`,`enterprise_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_merchant_version_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_payment_evidence` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `item_id` VARCHAR(36) NOT NULL,
  `source_key` CHAR(64) NOT NULL, `received_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_provider_event` (`tenant_id`,`source_key`), KEY `multimodal_item_evidence` (`tenant_id`,`item_id`,`received_at`,`id`),
  CONSTRAINT `multimodal_payment_evidence_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_payment_evidence_item` FOREIGN KEY (`tenant_id`,`item_id`) REFERENCES `multimodal_payment_items` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_merchant_verifications` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL,
  `provider` VARCHAR(32) NOT NULL, `merchant_id` VARCHAR(191) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `state` VARCHAR(20) NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`), UNIQUE KEY `multimodal_verification_identity` (`tenant_id`,`id`,`enterprise_id`),
  KEY `multimodal_enterprise_verifications` (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_merchant_current` (`tenant_id`,`provider`,`merchant_id`,`state`,`id`),
  CONSTRAINT `multimodal_verification_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_verification_provider` CHECK (`provider` IN ('alipay','wechat_pay','stripe')),
  CONSTRAINT `multimodal_verification_state` CHECK (`state` IN ('draft','verified','disabled')),
  CONSTRAINT `multimodal_verification_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_merchant_verification_versions` (
  `tenant_id` VARCHAR(191) NOT NULL, `id` VARCHAR(36) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`id`,`revision`),
  CONSTRAINT `multimodal_verification_version_ref` FOREIGN KEY (`tenant_id`,`id`,`enterprise_id`) REFERENCES `multimodal_merchant_verifications` (`tenant_id`,`id`,`enterprise_id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_verification_version_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_operations` ADD COLUMN `payment_integration_result` JSON NULL, ADD COLUMN `merchant_verification_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD CONSTRAINT `multimodal_payment_integration_receipt_scope` CHECK (`payment_integration_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND `member_result` IS NULL AND `party_result` IS NULL AND `qualification_result` IS NULL AND `account_result` IS NULL AND `customer_member_result` IS NULL AND `transport_result` IS NULL AND `billing_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL AND `benefits_result` IS NULL AND `orders_result` IS NULL AND `plans_result` IS NULL AND `waybill_result` IS NULL AND `settlement_result` IS NULL AND `invoice_result` IS NULL AND `reporting_result` IS NULL AND `handover_result` IS NULL AND `container_result` IS NULL AND `customer_profile_result` IS NULL AND `portal_result` IS NULL AND `merchant_verification_result` IS NULL
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`payment_integration_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`payment_integration_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`payment_integration_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`payment_integration_result`,'$.actorId'))=`actor_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`payment_integration_result`,'$.fingerprint'))=`fingerprint`,FALSE))
  ));
ALTER TABLE `multimodal_operations` ADD CONSTRAINT `multimodal_merchant_verification_receipt_scope` CHECK (`merchant_verification_result` IS NULL OR (
    `enterprise_id` IS NOT NULL AND `result` IS NOT NULL AND JSON_TYPE(`result`)='OBJECT'
    AND `member_result` IS NULL AND `party_result` IS NULL AND `qualification_result` IS NULL AND `account_result` IS NULL AND `customer_member_result` IS NULL AND `transport_result` IS NULL AND `billing_result` IS NULL AND `resource_safety_result` IS NULL AND `communications_result` IS NULL AND `benefits_result` IS NULL AND `orders_result` IS NULL AND `plans_result` IS NULL AND `waybill_result` IS NULL AND `settlement_result` IS NULL AND `invoice_result` IS NULL AND `reporting_result` IS NULL AND `handover_result` IS NULL AND `container_result` IS NULL AND `customer_profile_result` IS NULL AND `portal_result` IS NULL AND `payment_integration_result` IS NULL
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`merchant_verification_result`,'$.operationId'))=`operation_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`merchant_verification_result`,'$.tenantId'))=`tenant_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`merchant_verification_result`,'$.enterpriseId'))=`enterprise_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`merchant_verification_result`,'$.actorId'))=`actor_id`,FALSE))
    AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`merchant_verification_result`,'$.fingerprint'))=`fingerprint`,FALSE))
  ));
ALTER TABLE `multimodal_payment_merchant_versions` ADD CONSTRAINT `multimodal_merchant_version_body` CHECK (JSON_TYPE(`body`)='OBJECT'
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.tenantId'))=`tenant_id`,FALSE))
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.id'))=`id`,FALSE))
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.enterpriseId'))=`enterprise_id`,FALSE))
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.revision'))=`revision`,FALSE))
);
ALTER TABLE `multimodal_merchant_verification_versions` ADD CONSTRAINT `multimodal_verification_version_body` CHECK (JSON_TYPE(`body`)='OBJECT'
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.tenantId'))=`tenant_id`,FALSE))
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.id'))=`id`,FALSE))
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.enterpriseId'))=`enterprise_id`,FALSE))
  AND (0 <> COALESCE(JSON_UNQUOTE(JSON_EXTRACT(`body`,'$.revision'))=`revision`,FALSE))
);
