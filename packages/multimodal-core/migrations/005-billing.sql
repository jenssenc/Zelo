-- 企业计费配置及不可变发布快照；原操作账只追加结果列，不建立实际债权或票据账。
CREATE TABLE `multimodal_charge_definitions` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `code` VARCHAR(64) NOT NULL, `name` VARCHAR(160) NOT NULL, `category` VARCHAR(32) NOT NULL,
  `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_charge_code` (`tenant_id`,`enterprise_id`,`code`),
  KEY `multimodal_charge_search` (`tenant_id`,`enterprise_id`,`state`,`category`),
  CONSTRAINT `multimodal_charge_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_charge_state` CHECK (`state` IN ('draft','active','inactive','deleted')),
  CONSTRAINT `multimodal_charge_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_tax_profiles` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `code` VARCHAR(64) NOT NULL, `name` VARCHAR(160) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_tax_version` (`tenant_id`,`enterprise_id`,`code`,`version`),
  KEY `multimodal_tax_search` (`tenant_id`,`enterprise_id`,`state`),
  CONSTRAINT `multimodal_tax_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_tax_state` CHECK (`state` IN ('draft','published','retired','deleted')),
  CONSTRAINT `multimodal_tax_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991),
  CONSTRAINT `multimodal_tax_version_range` CHECK (`version` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_pricing_rules` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `code` VARCHAR(64) NOT NULL, `name` VARCHAR(160) NOT NULL, `version` BIGINT UNSIGNED NOT NULL,
  `direction` VARCHAR(20) NOT NULL, `charge_definition_id` VARCHAR(36) NOT NULL, `tax_profile_id` VARCHAR(36) NOT NULL,
  `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `updated_at` DATETIME(3) NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  UNIQUE KEY `multimodal_pricing_version` (`tenant_id`,`enterprise_id`,`code`,`version`),
  KEY `multimodal_pricing_search` (`tenant_id`,`enterprise_id`,`direction`,`state`),
  CONSTRAINT `multimodal_pricing_charge` FOREIGN KEY (`tenant_id`,`enterprise_id`,`charge_definition_id`) REFERENCES `multimodal_charge_definitions` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_pricing_tax` FOREIGN KEY (`tenant_id`,`enterprise_id`,`tax_profile_id`) REFERENCES `multimodal_tax_profiles` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_pricing_direction` CHECK (`direction` IN ('sales','purchase')),
  CONSTRAINT `multimodal_pricing_state` CHECK (`state` IN ('draft','published','retired','deleted')),
  CONSTRAINT `multimodal_pricing_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991),
  CONSTRAINT `multimodal_pricing_version_range` CHECK (`version` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_operations` ADD COLUMN `billing_result` JSON NULL;
