-- 客户/承运商与资格、人工账户分别持久化；历史迁移和原收据保持不变。
CREATE TABLE `multimodal_parties` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `kind` VARCHAR(20) NOT NULL, `legal_name` VARCHAR(160) NOT NULL, `registration_code` VARCHAR(18) NULL,
  `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`),
  KEY `multimodal_party_search` (`tenant_id`,`enterprise_id`,`kind`,`state`),
  CONSTRAINT `multimodal_party_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_party_kind` CHECK (`kind` IN ('customer','carrier')),
  CONSTRAINT `multimodal_party_state` CHECK (`state` IN ('draft','active','inactive','deleted')),
  CONSTRAINT `multimodal_party_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_qualifications` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `party_id` VARCHAR(36) NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_qualification_subject` (`tenant_id`,`enterprise_id`,`party_id`),
  CONSTRAINT `multimodal_qualification_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_qualification_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`party_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_qualification_state` CHECK (`state` IN ('draft','verified','revoked')),
  CONSTRAINT `multimodal_qualification_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_settlement_accounts` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `id` VARCHAR(36) NOT NULL,
  `party_id` VARCHAR(36) NULL, `state` VARCHAR(20) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`id`), KEY `multimodal_account_subject` (`tenant_id`,`enterprise_id`,`party_id`),
  CONSTRAINT `multimodal_account_enterprise` FOREIGN KEY (`tenant_id`,`enterprise_id`) REFERENCES `multimodal_enterprises` (`tenant_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_account_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`party_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_account_state` CHECK (`state` IN ('draft','verified','disabled')),
  CONSTRAINT `multimodal_account_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
CREATE TABLE `multimodal_customer_members` (
  `tenant_id` VARCHAR(191) NOT NULL, `enterprise_id` VARCHAR(36) NOT NULL, `party_id` VARCHAR(36) NOT NULL,
  `user_id` VARCHAR(191) NOT NULL, `revision` BIGINT UNSIGNED NOT NULL, `body` JSON NOT NULL,
  PRIMARY KEY (`tenant_id`,`enterprise_id`,`party_id`,`user_id`),
  CONSTRAINT `multimodal_customer_member_party` FOREIGN KEY (`tenant_id`,`enterprise_id`,`party_id`) REFERENCES `multimodal_parties` (`tenant_id`,`enterprise_id`,`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `multimodal_customer_member_revision` CHECK (`revision` BETWEEN 1 AND 9007199254740991)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
ALTER TABLE `multimodal_operations` ADD COLUMN `party_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD COLUMN `qualification_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD COLUMN `account_result` JSON NULL;
ALTER TABLE `multimodal_operations` ADD COLUMN `customer_member_result` JSON NULL;
